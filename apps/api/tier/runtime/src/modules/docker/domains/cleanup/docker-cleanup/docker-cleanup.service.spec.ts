import { Deferred, Effect, Fiber } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine, DockerHost } from '@deployer/docker'
import {
    dockerCleanupPolicySchema,
    type DockerCleanupPolicy,
    type DockerCleanupRun,
} from '@deployer/runtime-contracts/modules/docker/cleanup'

import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'

import { DockerCleanupDisk } from './docker-cleanup.disk'
import {
    DockerCleanupEngine,
    DockerCleanupEngineFailure,
    type DockerCleanupEngineShape,
} from './docker-cleanup.engine'
import { DockerCleanupRunsStore } from './docker-cleanup.history'
import { DockerCleanupPolicyStore } from './docker-cleanup.policy.store'
import { DockerCleanupProtectedResources } from './docker-cleanup.protected-resources'
import {
    DockerCleanup,
    type DockerCleanupRequirements,
} from './docker-cleanup.service'

import type {
    CleanupContainer,
    CleanupImage,
    CleanupNetwork,
    CleanupProtectedResources,
    CleanupVolume,
} from './docker-cleanup.policy'

const NOW = new Date()
const OLD = new Date(NOW.getTime() - 48 * 60 * 60 * 1000)

const policy = (
    overrides: Partial<DockerCleanupPolicy> = {}
): DockerCleanupPolicy =>
    dockerCleanupPolicySchema.parse({
        enabled: true,
        diskThresholdPercent: 80,
        minAgeHours: 0,
        danglingImagesOnly: false,
        ...overrides,
    })

const disk = (usedPercent: number) => ({
    totalBytes: 1000,
    usedBytes: usedPercent * 10,
    freeBytes: 1000 - usedPercent * 10,
    usedPercent,
})

const container = (
    overrides: Partial<CleanupContainer> & Pick<CleanupContainer, 'id'>
): CleanupContainer => ({
    id: overrides.id,
    name: overrides.name ?? overrides.id,
    image: overrides.image ?? 'deployer/app:old',
    imageId: overrides.imageId ?? 'sha256:old',
    state: overrides.state ?? 'exited',
    createdAt: overrides.createdAt ?? OLD,
    labels: overrides.labels ?? {},
    volumeNames: overrides.volumeNames ?? [],
})

const image = (
    overrides: Partial<CleanupImage> & Pick<CleanupImage, 'id'>
): CleanupImage => ({
    id: overrides.id,
    tags: overrides.tags ?? [],
    digests: overrides.digests ?? [],
    createdAt: overrides.createdAt ?? OLD,
    sizeBytes: overrides.sizeBytes ?? 10,
})

const volume = (name: string): CleanupVolume => ({
    name,
    driver: 'local',
    createdAt: OLD,
    labels: {},
    usageBytes: 5,
})

const network = (id: string): CleanupNetwork => ({
    id,
    name: id,
    driver: 'bridge',
    scope: 'local',
    createdAt: OLD,
    labels: {},
    containerIds: [],
})

const noProtectedResources: CleanupProtectedResources = {
    imageReferences: [],
    deploymentIds: [],
    containerNames: [],
    containerNamePrefixes: [],
    volumeNames: [],
    networkNames: [],
}

type FakeEngine = DockerCleanupEngineShape & {
    readonly removed: {
        containers: string[]
        images: string[]
        volumes: string[]
        networks: string[]
        builder: number
    }
}

function engine(
    input: {
        containers?: readonly CleanupContainer[]
        images?: readonly CleanupImage[]
        volumes?: readonly CleanupVolume[]
        networks?: readonly CleanupNetwork[]
        listContainers?: () => Effect.Effect<
            readonly CleanupContainer[],
            DockerCleanupEngineFailure
        >
        listImages?: () => Effect.Effect<
            readonly CleanupImage[],
            DockerCleanupEngineFailure
        >
    } = {}
): FakeEngine {
    const removed = {
        containers: [] as string[],
        images: [] as string[],
        volumes: [] as string[],
        networks: [] as string[],
        builder: 0,
    }
    return {
        removed,
        listContainers: vi.fn(
            input.listContainers ??
                (() => Effect.succeed(input.containers ?? []))
        ),
        listImages: vi.fn(
            input.listImages ?? (() => Effect.succeed(input.images ?? []))
        ),
        listVolumes: vi.fn(() => Effect.succeed(input.volumes ?? [])),
        listNetworks: vi.fn(() => Effect.succeed(input.networks ?? [])),
        removeContainer: vi.fn((id: string) => {
            removed.containers.push(id)
            return Effect.succeed(true)
        }),
        removeImage: vi.fn((reference: string) => {
            removed.images.push(reference)
            return Effect.succeed(true)
        }),
        removeVolume: vi.fn((name: string) => {
            removed.volumes.push(name)
            return Effect.succeed(true)
        }),
        removeNetwork: vi.fn((name: string) => {
            removed.networks.push(name)
            return Effect.succeed(true)
        }),
        pruneBuilderCache: vi.fn(() => {
            removed.builder += 1
            return Effect.succeed(7)
        }),
    }
}

function runStore(lastScheduled: Date | null = null) {
    const starts: { run: DockerCleanupRun; actorId: string | null }[] = []
    const finishes: DockerCleanupRun[] = []
    return {
        starts,
        finishes,
        start: vi.fn((run: DockerCleanupRun, actorId: string | null) => {
            starts.push({ run, actorId })
            return Effect.void
        }),
        finish: vi.fn((run: DockerCleanupRun) => {
            finishes.push(run)
            return Effect.void
        }),
        listRecent: vi.fn(() => Effect.succeed([...finishes].reverse())),
        findById: vi.fn(() => Effect.succeed(null)),
        latestScheduledStartedAt: vi.fn(() => Effect.succeed(lastScheduled)),
    }
}

type RunInput = {
    engine: FakeEngine
    policy: DockerCleanupPolicy
    runs: ReturnType<typeof runStore>
    resources?: CleanupProtectedResources
    diskPercent?: number
}

const provide = <A, E>(
    effect: Effect.Effect<A, E, DockerCleanupRequirements>,
    input: RunInput
): Effect.Effect<A, E> =>
    effect.pipe(
        Effect.provideService(DockerCleanupEngine, input.engine),
        Effect.provideService(DockerCleanupPolicyStore, {
            get: () => Effect.succeed(input.policy),
            save: () => Effect.die('not used'),
        }),
        Effect.provideService(DockerCleanupRunsStore, input.runs),
        Effect.provideService(DockerCleanupProtectedResources, {
            collect: () =>
                Effect.succeed(input.resources ?? noProtectedResources),
        }),
        Effect.provideService(DockerCleanupDisk, {
            read: () => Effect.succeed(disk(input.diskPercent ?? 90)),
        }),
        // The engine wrapper and the stores declare the tags they yield. The
        // fakes above answer without using them, but the program's environment
        // still has to name them.
        Effect.provideService(DockerEngine, {} as never),
        Effect.provideService(DockerHost, {} as never),
        Effect.provideService(DatabasePort, {} as never),
        Effect.provideService(PlatformDatabasePort, {} as never)
    )

const runWith = <A>(
    effect: Effect.Effect<A, never, DockerCleanupRequirements>,
    input: RunInput
): Promise<A> => Effect.runPromise(provide(effect, input))

describe('DockerCleanup sweeper', () => {
    it('plans from the engine, executes removals and records the run', async () => {
        const fake = engine({
            containers: [
                container({ id: 'c-run', state: 'running' }),
                container({ id: 'c-old' }),
            ],
            images: [
                image({ id: 'sha256:old', tags: ['deployer/app:old'] }),
                image({ id: 'sha256:dangling' }),
            ],
            volumes: [volume('vol-old')],
            networks: [network('net-old')],
        })
        const runs = runStore()
        const service = new DockerCleanup.live()

        const result = await runWith(service.run('scheduled'), {
            engine: fake,
            policy: policy(),
            runs,
        })

        expect(result.accepted).toBe(true)
        expect(result.run).toMatchObject({
            trigger: 'scheduled',
            status: 'completed',
            dryRun: false,
            error: null,
            reclaimedBytes: 22,
        })
        expect(result.run?.counts).toEqual({
            images: { planned: 1, removed: 1 },
            containers: { planned: 1, removed: 1 },
            volumes: { planned: 1, removed: 1 },
            networks: { planned: 1, removed: 1 },
            builderCache: { planned: 1, removed: 1 },
        })
        expect(fake.removed.containers).toEqual(['c-old'])
        expect(fake.removed.images).toEqual(['sha256:dangling'])
        expect(fake.removed.volumes).toEqual(['vol-old'])
        expect(fake.removed.networks).toEqual(['net-old'])
        expect(fake.removed.builder).toBe(1)
        expect(runs.starts).toHaveLength(1)
        expect(runs.finishes).toHaveLength(1)
        expect(runs.finishes[0]?.status).toBe('completed')
    })

    it('dry-run records the plan but removes nothing', async () => {
        const fake = engine({
            containers: [container({ id: 'c-old' })],
            images: [image({ id: 'sha256:dangling' })],
            volumes: [volume('vol-old')],
            networks: [network('net-old')],
        })
        const runs = runStore()
        const service = new DockerCleanup.live()

        const result = await runWith(service.run('manual'), {
            engine: fake,
            policy: policy({ dryRun: true }),
            runs,
        })

        expect(result.accepted).toBe(true)
        expect(result.run).toMatchObject({
            dryRun: true,
            status: 'completed',
            reclaimedBytes: 0,
            counts: {
                images: { planned: 1, removed: 0 },
                containers: { planned: 1, removed: 0 },
                volumes: { planned: 1, removed: 0 },
                networks: { planned: 1, removed: 0 },
                builderCache: { planned: 1, removed: 0 },
            },
        })
        expect(fake.removed.containers).toEqual([])
        expect(fake.removed.images).toEqual([])
        expect(fake.removed.volumes).toEqual([])
        expect(fake.removed.networks).toEqual([])
        expect(fake.removed.builder).toBe(0)
        expect(runs.finishes[0]).toMatchObject({
            dryRun: true,
            status: 'completed',
        })
    })

    it('reports the last run and clears the busy flag when the sweep finishes', async () => {
        const fake = engine({
            containers: [container({ id: 'c-old' })],
        })
        const runs = runStore()
        const service = new DockerCleanup.live()
        const policyValue = policy()

        const completed = await runWith(service.run('manual'), {
            engine: fake,
            policy: policyValue,
            runs,
        })
        const status = await runWith(service.status(), {
            engine: fake,
            policy: policyValue,
            runs,
        })

        expect(status.running).toBe(false)
        expect(status.policy).toEqual(policyValue)
        expect(status.lastRun?.id).toBe(completed.run?.id)
        expect(status.lastRun?.status).toBe('completed')
    })

    it('does nothing while the policy is disabled', async () => {
        const fake = engine()
        const runs = runStore()
        const service = new DockerCleanup.live()

        const result = await runWith(service.run('manual'), {
            engine: fake,
            policy: policy({ enabled: false }),
            runs,
        })

        expect(result).toEqual({
            accepted: false,
            reason: 'policy-disabled',
            run: null,
        })
        expect(fake.listContainers).not.toHaveBeenCalled()
        expect(runs.starts).toEqual([])
    })

    it('skips a scheduled run below threshold but accepts a manual run', async () => {
        const fake = engine({
            containers: [container({ id: 'c-old' })],
        })
        const runs = runStore()
        const service = new DockerCleanup.live()

        const scheduled = await runWith(service.run('scheduled'), {
            engine: fake,
            policy: policy(),
            runs,
            diskPercent: 20,
        })
        expect(scheduled).toEqual({
            accepted: false,
            reason: 'below-threshold',
            run: null,
        })
        expect(runs.starts).toEqual([])

        const manual = await runWith(service.run('manual'), {
            engine: fake,
            policy: policy(),
            runs,
            diskPercent: 20,
        })
        expect(manual.accepted).toBe(true)
        expect(manual.run?.trigger).toBe('manual')
    })

    it('does not run a scheduled sweep before the policy interval', async () => {
        const fake = engine()
        const runs = runStore(new Date(Date.now() - 1_000))
        const service = new DockerCleanup.live()

        const result = await runWith(service.runIfDue(), {
            engine: fake,
            policy: policy({ intervalSeconds: 3600 }),
            runs,
        })

        expect(result).toBeNull()
        expect(fake.listContainers).not.toHaveBeenCalled()
        expect(runs.starts).toEqual([])
    })

    it('runs one sweep at a time', async () => {
        const started = await Effect.runPromise(Deferred.make<null>())
        const release = await Effect.runPromise(Deferred.make<null>())
        const fake = engine({
            listContainers: () =>
                Effect.gen(function* () {
                    yield* Deferred.succeed(started, null)
                    yield* Deferred.await(release)
                    return []
                }),
        })
        const runs = runStore()
        const service = new DockerCleanup.live()
        const input: RunInput = {
            engine: fake,
            policy: policy(),
            runs,
        }
        const first = await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(
                    provide(service.run('manual'), input)
                )
                yield* Deferred.await(started)
                const second = yield* provide(service.run('manual'), input)
                yield* Deferred.succeed(release, null)
                const finished = yield* Fiber.join(fiber)
                return { second, finished }
            })
        )

        expect(first.second).toEqual({
            accepted: false,
            reason: 'already-running',
            run: null,
        })
        expect(first.finished.accepted).toBe(true)
        expect(runs.starts).toHaveLength(1)
        expect(runs.finishes).toHaveLength(1)
    })

    it('records an error when the engine cannot be listed', async () => {
        const fake = engine({
            listImages: () =>
                Effect.fail(
                    new DockerCleanupEngineFailure({
                        reason: 'engine unavailable',
                    })
                ),
        })
        const runs = runStore()
        const service = new DockerCleanup.live()

        const result = await runWith(service.run('scheduled'), {
            engine: fake,
            policy: policy(),
            runs,
        })

        expect(result.accepted).toBe(true)
        expect(result.run).toMatchObject({
            status: 'error',
            error: 'engine unavailable',
            reclaimedBytes: 0,
        })
        expect(fake.removed.containers).toEqual([])
        expect(runs.finishes[0]?.status).toBe('error')
    })

    it('does not prune when the protected-resource read fails', async () => {
        const fake = engine({
            containers: [container({ id: 'c-old' })],
        })
        const runs = runStore()
        const service = new DockerCleanup.live()

        const result = await Effect.runPromise(
            service.run('scheduled').pipe(
                Effect.provideService(DockerCleanupEngine, fake),
                Effect.provideService(DockerCleanupPolicyStore, {
                    get: () => Effect.succeed(policy()),
                    save: () => Effect.die('not used'),
                }),
                Effect.provideService(DockerCleanupRunsStore, runs),
                Effect.provideService(DockerCleanupProtectedResources, {
                    collect: () => Effect.fail('database unavailable' as never),
                }),
                Effect.provideService(DockerCleanupDisk, {
                    read: () => Effect.succeed(disk(90)),
                }),
                Effect.provideService(DockerEngine, {} as never),
                Effect.provideService(DockerHost, {} as never),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(PlatformDatabasePort, {} as never)
            )
        )

        expect(result.run?.status).toBe('error')
        expect(result.run?.error).toContain('database unavailable')
        expect(fake.removed.containers).toEqual([])
    })
})
