import { Effect, Fiber } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { FeatureFlagRow } from '@deployer/schema/global/platform/feature-flag'

import {
    watchScopeForConfig,
    watchScopeForFlags,
} from './runtime-app.h05-watch.rules'
import {
    WatchWaitHub,
    issueWatchCursor,
    pruneWatchHistory,
} from './runtime-app.h05-watch.service'
import {
    createMemoryWatchPersistence,
    createMemoryWatchState,
    createTestRuntimeAppRepository,
} from './runtime-app.h05-watch.test-helpers'
import {
    RuntimeAppRepository,
    type RuntimeAppRepositoryShape,
    type RuntimeDeploymentRecord,
    type RuntimeEnvironmentVariableRow,
} from './runtime-app.repository'
import {
    RuntimeAppInvalidSubjectError,
    RuntimeAppService,
    RuntimeAppUnavailableError,
    RuntimeAppWatchCursorError,
} from './runtime-app.service'
import { SnapshotWatchHub } from './runtime-app.watch'

const ORGANIZATION = '00000000-0000-4000-8000-000000000001'
const ORGANIZATION_2 = '00000000-0000-4000-8000-000000000099'
const ENVIRONMENT_ID = '00000000-0000-4000-8000-000000000002'
const PROJECT = '00000000-0000-4000-8000-000000000003'
const SERVICE = '00000000-0000-4000-8000-000000000004'
const DEPLOYMENT = 'dep_1'
const NOW = new Date('2026-01-05T00:00:00.000Z')

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: SERVICE,
    deploymentId: DEPLOYMENT,
    node: 'node_a',
    projectId: PROJECT,
    organizationId: ORGANIZATION,
    environment: 'production',
    environmentId: ENVIRONMENT_ID,
    scopes: ['identity', 'config.read', 'flags.read'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

function deploymentRecord(
    planHash = 'plan_hash_1',
    logLevel = 'info'
): RuntimeDeploymentRecord {
    return {
        deployment: {
            id: DEPLOYMENT,
            organizationId: ORGANIZATION,
            serviceId: SERVICE,
            environment: 'production',
            environmentId: ENVIRONMENT_ID,
            releaseManifest: {
                planHash,
                createdAt: '2026-01-01T00:00:00.000Z',
                effectiveConfig: {
                    logLevel,
                    apiToken: 'manifest-secret-value',
                },
                environmentVariables: {
                    DATABASE_URL: { ref: 'secret_ref', hash: 'hash' },
                },
            },
            containerImage: 'ghcr.io/acme/app:v1',
            imageDigest: 'sha256:abc',
            deployStartedAt: new Date('2026-01-02T00:00:00.000Z'),
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        service: {
            id: SERVICE,
            organizationId: ORGANIZATION,
            projectId: PROJECT,
            replicas: 2,
        },
    }
}

function flagRow(
    overrides: Partial<Record<string, unknown>> = {}
): FeatureFlagRow {
    return {
        id: 'flag_1',
        organizationId: ORGANIZATION,
        key: 'checkout.new',
        name: 'Checkout new',
        description: '',
        kind: 'boolean',
        value: true,
        enabled: true,
        scopeKind: 'platform',
        scopeRef: 'platform',
        projectId: null,
        environmentId: null,
        serviceId: null,
        priority: 0,
        rolloutPercentage: 100,
        rowVersion: 1,
        createdBy: null,
        updatedBy: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides,
    } as unknown as FeatureFlagRow
}

function createHarness(
    options: {
        readonly env?: Readonly<Record<string, string | undefined>>
        readonly nowRef?: { current: Date }
        readonly waitHub?: WatchWaitHub
        readonly record?: RuntimeDeploymentRecord
        readonly flags?: FeatureFlagRow[]
    } = {}
) {
    const watchState = createMemoryWatchState()
    const nowRef = options.nowRef ?? { current: NOW }
    const state = {
        record: options.record ?? deploymentRecord(),
        environmentRows: [
            {
                key: 'PUBLIC_URL',
                value: 'https://example.test',
                serviceId: null,
                updatedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
        ] as RuntimeEnvironmentVariableRow[],
        flags: options.flags ?? [flagRow()],
    }
    const waitHub = options.waitHub ?? new WatchWaitHub()

    const makeRepo = (): RuntimeAppRepositoryShape => {
        const base = createTestRuntimeAppRepository({
            claims,
            watchState,
        })
        return {
            ...base,
            deployment: () => Promise.resolve(state.record),
            nonSecretEnvironmentValues: () =>
                Promise.resolve(state.environmentRows),
            flagsForWorkload: () => Promise.resolve(state.flags),
            flagsForKey: (_claims, key) =>
                Promise.resolve(
                    state.flags.filter((row) => row.key === key)
                ),
            listenRuntimeAppChanges: (onChange) => {
                const listeners =
                    watchState.listeners.get('global') ?? new Set()
                listeners.add(onChange)
                watchState.listeners.set('global', listeners)
                return Promise.resolve(() => {
                    listeners.delete(onChange)
                    if (listeners.size === 0) {
                        watchState.listeners.delete('global')
                    }
                    watchState.listenerCloseCount += 1
                    return Promise.resolve()
                })
            },
        }
    }

    const makeService = () => {
        const repo = makeRepo()
        const impl = new RuntimeAppService.live({
            hub: new SnapshotWatchHub(),
            waitHub,
            now: () => nowRef.current,
            ...(options.env === undefined ? {} : { env: options.env }),
        })
        return { repo, impl }
    }

    return {
        watchState,
        state,
        nowRef,
        waitHub,
        makeRepo,
        makeService,
        triggerChange: () => {
            for (const listeners of watchState.listeners.values()) {
                for (const listener of [...listeners]) listener()
            }
        },
    }
}

async function run<A, E>(
    effect: Effect.Effect<A, E, RuntimeAppService | RuntimeAppRepository>,
    impl: InstanceType<typeof RuntimeAppService.live>,
    repo: RuntimeAppRepositoryShape
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeAppService, impl),
            Effect.provideService(RuntimeAppRepository, repo)
        )
    )
}

async function fail<A, E>(
    effect: Effect.Effect<A, E, RuntimeAppService | RuntimeAppRepository>,
    impl: InstanceType<typeof RuntimeAppService.live>,
    repo: RuntimeAppRepositoryShape
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(RuntimeAppService, impl),
            Effect.provideService(RuntimeAppRepository, repo)
        )
    )
}

async function waitFor(check: () => boolean, timeoutMs = 1000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!check()) {
        if (Date.now() > deadline) throw new Error('waitFor timed out')
        await new Promise((resolve) => setTimeout(resolve, 1))
    }
}

describe('H05 durable config watch history', () => {
    it('persists deduped heads/events and survives a new service/hub/repository instance', async () => {
        const harness = createHarness()
        const first = harness.makeService()
        const scope = watchScopeForConfig(claims)
        const iterator = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.watchConfig(claims)
            }),
            first.impl,
            first.repo
        )
        const initial = await iterator.next()
        expect(initial.value?.cursor).toMatch(/^wcur_/)
        expect(initial.value?.event).toMatchObject({
            revision: 'plan_hash_1',
            changedKeys: expect.arrayContaining(['logLevel']),
        })
        expect(harness.watchState.heads.get(scope.scopeKey)).toMatchObject({
            sequence: 1,
            revision: 'plan_hash_1',
            etag: '"plan_hash_1"',
            lastModified: NOW,
        })
        expect(
            harness.watchState.events.filter(
                (event) => event.scopeKey === scope.scopeKey
            )
        ).toHaveLength(1)

        // Same snapshot commit does not duplicate an event or move lastModified.
        harness.nowRef.current = new Date(NOW.getTime() + 5000)
        const unchanged = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims)
            }),
            first.impl,
            first.repo
        )
        expect(unchanged.events).toHaveLength(1)
        expect(unchanged.events[0]?.sequence).toBe(1)
        expect(
            harness.watchState.events.filter(
                (event) => event.scopeKey === scope.scopeKey
            )
        ).toHaveLength(1)
        expect(
            harness.watchState.heads.get(scope.scopeKey)?.lastModified
        ).toEqual(NOW)

        harness.nowRef.current = new Date(NOW.getTime() + 10_000)
        harness.state.record = deploymentRecord('plan_hash_1', 'debug')
        // Same planHash means same revision even if config changed? config
        // revision is the planHash; change both for a real deploy revision.
        harness.state.record = deploymentRecord('plan_hash_2', 'debug')
        const secondChange = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configWatchPoll(claims, {
                    after: initial.value?.cursor ?? null,
                })
            }),
            first.impl,
            first.repo
        )
        expect(secondChange.httpStatus).toBe(200)
        expect(secondChange.event?.sequence).toBe(2)
        expect(secondChange.event?.revision).toBe('plan_hash_2')
        expect(secondChange.event?.changedKeys).toEqual(['logLevel'])
        expect(secondChange.lastModified).toBe(
            new Date(NOW.getTime() + 10_000).toISOString()
        )

        // New service, repository and hub instance replay persisted history.
        const secondInstance = harness.makeService()
        const replay = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.watchConfig(
                    claims,
                    initial.value?.cursor ?? null
                )
            }),
            secondInstance.impl,
            secondInstance.repo
        )
        const replayed = await replay.next()
        expect(replayed.value?.event).toMatchObject({
            revision: 'plan_hash_2',
            changedKeys: ['logLevel'],
        })
        expect(replayed.value?.cursor).toMatch(/^wcur_/)

        // Live change on the new instance continues with sequence 3.
        harness.nowRef.current = new Date(NOW.getTime() + 20_000)
        harness.state.record = deploymentRecord('plan_hash_3', 'warn')
        harness.triggerChange()
        const live = await replay.next()
        expect(live.value?.event).toMatchObject({
            revision: 'plan_hash_3',
            changedKeys: ['logLevel'],
        })
        expect(harness.watchState.heads.get(scope.scopeKey)?.sequence).toBe(3)
        await iterator.return?.()
        await replay.return?.()
    })

    it('pages persisted config history with server cursors and flags history subject scope', async () => {
        const harness = createHarness()
        const first = harness.makeService()
        const initial = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims, { limit: 1 })
            }),
            first.impl,
            first.repo
        )
        expect(initial.events).toHaveLength(1)
        expect(initial.hasMore).toBe(false)
        expect(initial.nextCursor).toMatch(/^wcur_/)
        expect(initial.events[0]).toMatchObject({
            sequence: 1,
            revision: 'plan_hash_1',
            cursor: initial.nextCursor,
            lastModified: NOW.toISOString(),
        })

        harness.nowRef.current = new Date(NOW.getTime() + 1000)
        harness.state.record = deploymentRecord('plan_hash_2', 'debug')
        const page1 = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims, { limit: 1 })
            }),
            first.impl,
            first.repo
        )
        expect(page1.events.map((event) => event.sequence)).toEqual([1])
        expect(page1.hasMore).toBe(true)
        expect(page1.nextCursor).toMatch(/^wcur_/)
        const page2 = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims, {
                    after: page1.nextCursor ?? undefined,
                    limit: 1,
                })
            }),
            first.impl,
            first.repo
        )
        expect(page2.events.map((event) => event.sequence)).toEqual([2])
        expect(page2.events[0]?.revision).toBe('plan_hash_2')
        expect(page2.hasMore).toBe(false)

        const flagHistory = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsHistory(claims, {
                    subjectId: 'subject-1',
                })
            }),
            first.impl,
            first.repo
        )
        expect(flagHistory.events).toHaveLength(1)
        expect(flagHistory.events[0]).toMatchObject({
            subjectId: 'subject-1',
            sequence: 1,
            changedKeys: ['checkout.new'],
        })
        const otherSubject = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsHistory(claims, {
                    subjectId: 'subject-2',
                })
            }),
            first.impl,
            first.repo
        )
        expect(otherSubject.events).toHaveLength(1)
        expect(otherSubject.events[0]?.subjectId).toBe('subject-2')
        expect(otherSubject.events[0]?.cursor).not.toBe(
            flagHistory.events[0]?.cursor
        )
    })

    it('issues, validates and expires opaque server cursors without leaking foreign tenants', async () => {
        const harness = createHarness({
            env: { RUNTIME_APP_WATCH_CURSOR_TTL_SECONDS: '1' },
        })
        const first = harness.makeService()
        const scope = watchScopeForConfig(claims)
        const initial = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims)
            }),
            first.impl,
            first.repo
        )
        const cursor = initial.nextCursor!
        expect(cursor).toMatch(/^wcur_/)
        expect(harness.watchState.cursors.get(cursor)).toMatchObject({
            kind: 'config',
            scopeKey: scope.scopeKey,
            organizationId: ORGANIZATION,
            lastSequence: 1,
            expiresAt: new Date(NOW.getTime() + 1000),
        })

        for (const malformed of [
            'bogus',
            'config_deadbeefdeadbeef_1',
            'wcur_short',
        ]) {
            const error = await fail(
                Effect.gen(function* () {
                    const app = yield* RuntimeAppService
                    return yield* app.configHistory(claims, {
                        after: malformed,
                    })
                }),
                first.impl,
                first.repo
            )
            expect(error).toBeInstanceOf(RuntimeAppWatchCursorError)
            expect((error as RuntimeAppWatchCursorError).kind).toBe('invalid')
        }

        const unknown = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims, {
                    after: 'wcur_unknowncursor123',
                })
            }),
            first.impl,
            first.repo
        )
        expect(unknown).toMatchObject({ kind: 'invalid' })

        // Cursor issued for another organization/scope is invalid, not expired.
        const foreignClaims: WorkloadAssertionClaims = {
            ...claims,
            organizationId: ORGANIZATION_2,
        }
        const foreignScope = watchScopeForConfig(foreignClaims)
        const foreignCursor = await issueWatchCursor(
            first.repo,
            foreignScope,
            1,
            NOW,
            {}
        )
        const foreign = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims, {
                    after: foreignCursor,
                })
            }),
            first.impl,
            first.repo
        )
        expect(foreign).toMatchObject({ kind: 'invalid' })

        // Cursor issued for another kind/scope is invalid.
        const flagsScope = watchScopeForFlags(claims, null)
        const kindCursor = await issueWatchCursor(
            first.repo,
            flagsScope,
            1,
            NOW,
            {}
        )
        const wrongKind = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims, {
                    after: kindCursor,
                })
            }),
            first.impl,
            first.repo
        )
        expect(wrongKind).toMatchObject({ kind: 'invalid' })

        // Expired by TTL.
        harness.nowRef.current = new Date(NOW.getTime() + 2000)
        const expired = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configWatchPoll(claims, { after: cursor })
            }),
            first.impl,
            first.repo
        )
        expect(expired).toBeInstanceOf(RuntimeAppWatchCursorError)
        expect((expired as RuntimeAppWatchCursorError).kind).toBe('expired')
    })

    it('prunes bounded batches past retention, per-scope max and expired cursors', async () => {
        const harness = createHarness({
            env: { RUNTIME_APP_WATCH_MAX_EVENTS_PER_SCOPE: '1' },
        })
        const service = harness.makeService()
        await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims)
            }),
            service.impl,
            service.repo
        )
        const scope = watchScopeForConfig(claims)
        const firstCursor = await issueWatchCursor(
            service.repo,
            scope,
            1,
            NOW,
            {}
        )

        harness.nowRef.current = new Date(NOW.getTime() + 1000)
        harness.state.record = deploymentRecord('plan_hash_2', 'debug')
        harness.triggerChange()
        await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configWatchPoll(claims, { waitMs: 0 })
            }),
            service.impl,
            service.repo
        )
        expect(
            harness.watchState.events.filter(
                (event) => event.scopeKey === scope.scopeKey
            )
        ).toHaveLength(1)

        // Third event prunes the oldest so the cursor at sequence 1 is expired.
        harness.nowRef.current = new Date(NOW.getTime() + 2000)
        harness.state.record = deploymentRecord('plan_hash_3', 'warn')
        harness.triggerChange()
        await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configWatchPoll(claims, { waitMs: 0 })
            }),
            service.impl,
            service.repo
        )
        expect(
            harness.watchState.events
                .filter((event) => event.scopeKey === scope.scopeKey)
                .map((event) => event.sequence)
        ).toEqual([3])
        const pruned = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims, {
                    after: firstCursor,
                })
            }),
            service.impl,
            service.repo
        )
        expect(pruned).toMatchObject({ kind: 'expired' })

        // Retention prune deletes old events in bounded batches.
        const now = new Date(NOW.getTime() + 200 * 60 * 60 * 1000)
        const prunedEvents = await pruneWatchHistory(service.repo, now, {
            RUNTIME_APP_WATCH_RETENTION_HOURS: '1',
            RUNTIME_APP_WATCH_MAX_EVENTS_PER_SCOPE: '1000',
        })
        expect(prunedEvents.eventsDeleted).toBe(1)
        expect(prunedEvents.cursorsDeleted).toBeGreaterThan(0)
        expect(
            harness.watchState.events.filter(
                (event) => event.scopeKey === scope.scopeKey
            )
        ).toHaveLength(0)

        // Expired cursors were deleted; old cursors now fail as unknown.
        harness.nowRef.current = new Date(now.getTime() + 10 * 60 * 60 * 1000)
        expect(harness.watchState.cursors.size).toBe(0)
        const missing = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configHistory(claims, {
                    after: firstCursor,
                })
            }),
            service.impl,
            service.repo
        )
        expect(missing).toMatchObject({ kind: 'invalid' })
    })

    it('bounds prune batches for events and expired cursors', async () => {
        const state = createMemoryWatchState()
        const { persistence } = createMemoryWatchPersistence(state)
        const scope = watchScopeForConfig(claims)
        let revisionCounter = 0
        const commit = () => {
            revisionCounter += 1
            const revision = `rev_${String(revisionCounter)}`
            return persistence.commitWatchSnapshot({
                scope,
                revision,
                etag: `"${revision}"`,
                lastModified: NOW,
                now: new Date('2020-01-01T00:00:00.000Z'),
                event: { revision },
                initialChangedKeys: ['key'],
                diff: () => ['key'],
                maxEventsPerScope: 1000,
                retentionHours: 24 * 365 * 10,
                pruneBatchLimit: 0,
            })
        }
        await commit()
        await commit()
        await commit()
        expect(
            state.events.filter((event) => event.scopeKey === scope.scopeKey)
        ).toHaveLength(3)
        const overMax1 = await persistence.pruneWatch(NOW, {
            retentionHours: 24 * 365 * 10,
            maxEventsPerScope: 1,
            batchLimit: 1,
        })
        expect(overMax1.eventsDeleted).toBe(1)
        expect(
            state.events.filter((event) => event.scopeKey === scope.scopeKey)
        ).toHaveLength(2)
        const overMax2 = await persistence.pruneWatch(NOW, {
            retentionHours: 24 * 365 * 10,
            maxEventsPerScope: 1,
            batchLimit: 1,
        })
        expect(overMax2.eventsDeleted).toBe(1)
        const retention1 = await persistence.pruneWatch(
            new Date('2021-01-01T00:00:00.000Z'),
            {
                retentionHours: 1,
                maxEventsPerScope: 1000,
                batchLimit: 1,
            }
        )
        expect(retention1.eventsDeleted).toBe(1)
        expect(
            state.events.filter((event) => event.scopeKey === scope.scopeKey)
        ).toHaveLength(0)

        for (let index = 0; index < 3; index += 1) {
            await persistence.createWatchCursor({
                kind: 'config',
                scopeKey: scope.scopeKey,
                organizationId: ORGANIZATION,
                lastSequence: 1,
                now: NOW,
                ttlSeconds: 1,
            })
        }
        expect(state.cursors.size).toBe(3)
        const cursors1 = await persistence.pruneWatch(
            new Date(NOW.getTime() + 5000),
            {
                retentionHours: 168,
                maxEventsPerScope: 1000,
                batchLimit: 1,
            }
        )
        expect(cursors1.cursorsDeleted).toBe(1)
        expect(state.cursors.size).toBe(2)
    })

    it('detects flag row changes across a restarted service', async () => {
        const harness = createHarness()
        const first = harness.makeService()
        const scope = watchScopeForFlags(claims, 'subject-1')
        const iterator = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.watchFlags(claims, undefined, 'subject-1')
            }),
            first.impl,
            first.repo
        )
        const initial = await iterator.next()
        expect(initial.value?.event.changedKeys).toEqual(['checkout.new'])
        harness.nowRef.current = new Date(NOW.getTime() + 7000)
        harness.state.flags = [
            flagRow({
                value: false,
                updatedAt: new Date('2026-01-06T00:00:00.000Z'),
            }),
        ]
        harness.triggerChange()
        const changed = await iterator.next()
        expect(changed.value?.event).toMatchObject({
            changedKeys: ['checkout.new'],
            flags: [{ value: false }],
        })
        expect(harness.watchState.heads.get(scope.scopeKey)?.sequence).toBe(2)

        const second = harness.makeService()
        const replay = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.watchFlags(
                    claims,
                    initial.value?.cursor ?? null,
                    'subject-1'
                )
            }),
            second.impl,
            second.repo
        )
        const replayed = await replay.next()
        expect(replayed.value?.event).toMatchObject({
            changedKeys: ['checkout.new'],
            flags: [{ value: false }],
        })
        await iterator.return?.()
        await replay.return?.()
    })
})

describe('H05 conditional headers and watchPoll', () => {
    it('returns 304 for If-None-Match strong/weak/list/* and If-Modified-Since, with IMS ignored when INM present', async () => {
        const harness = createHarness()
        const service = harness.makeService()
        const poll = (
            query: Parameters<
                InstanceType<typeof RuntimeAppService.live>['configWatchPoll']
            >[1]
        ) =>
            run(
                Effect.gen(function* () {
                    const app = yield* RuntimeAppService
                    return yield* app.configWatchPoll(claims, query)
                }),
                service.impl,
                service.repo
            )

        const initial = await poll({})
        expect(initial.httpStatus).toBe(200)
        expect(initial.notModified).toBe(false)
        expect(initial.timedOut).toBe(false)
        expect(initial.cursor).toMatch(/^wcur_/)
        expect(initial.etag).toBe('"plan_hash_1"')
        expect(initial.snapshot?.revision).toBe('plan_hash_1')
        expect(initial.lastModified).toBe(NOW.toISOString())

        for (const ifNoneMatch of [
            '"plan_hash_1"',
            'W/"plan_hash_1"',
            '"other", W/"plan_hash_1"',
            '*',
        ]) {
            const result = await poll({
                after: initial.cursor,
                ifNoneMatch,
            })
            expect(result.httpStatus).toBe(304)
            expect(result.notModified).toBe(true)
            expect(result.timedOut).toBe(false)
            expect(result.etag).toBe('"plan_hash_1"')
            expect(result.snapshot).toBeUndefined()
            expect(result.event).toBeUndefined()
        }

        const ims = await poll({
            after: initial.cursor,
            ifModifiedSince: NOW.toUTCString(),
        })
        expect(ims.httpStatus).toBe(304)
        expect(ims.notModified).toBe(true)

        const precedence = await poll({
            after: initial.cursor,
            ifNoneMatch: '"other"',
            ifModifiedSince: NOW.toUTCString(),
        })
        expect(precedence.httpStatus).toBe(200)
        expect(precedence.notModified).toBe(false)
        expect(precedence.snapshot?.revision).toBe('plan_hash_1')

        const malformed = await poll({
            after: initial.cursor,
            ifModifiedSince: 'not-a-date',
        })
        expect(malformed.httpStatus).toBe(200)

        // A newer event wins over matching conditional headers.
        const cursorBeforeChange = initial.cursor
        harness.nowRef.current = new Date(NOW.getTime() + 1000)
        harness.state.record = deploymentRecord('plan_hash_2', 'debug')
        const changed = await poll({
            after: cursorBeforeChange,
            ifNoneMatch: '"plan_hash_2"',
        })
        expect(changed.httpStatus).toBe(200)
        expect(changed.event).toMatchObject({
            sequence: 2,
            revision: 'plan_hash_2',
            changedKeys: ['logLevel'],
        })
        expect(changed.changedKeys).toEqual(['logLevel'])
        expect(changed.lastModified).toBe(
            new Date(NOW.getTime() + 1000).toISOString()
        )
    })

    it('returns typed 200/304 for flags conditional headers and subject scope', async () => {
        const harness = createHarness()
        const service = harness.makeService()
        const poll = (
            query: Parameters<
                InstanceType<typeof RuntimeAppService.live>['flagsWatchPoll']
            >[1]
        ) =>
            run(
                Effect.gen(function* () {
                    const app = yield* RuntimeAppService
                    return yield* app.flagsWatchPoll(claims, query)
                }),
                service.impl,
                service.repo
            )
        const initial = await poll({ subjectId: 'subject-1' })
        expect(initial.httpStatus).toBe(200)
        expect(initial.snapshot?.subjectId).toBe('subject-1')
        expect(initial.version).toBe(initial.snapshot?.version)
        expect(initial.etag).toBe(initial.snapshot?.etag)

        const notModified = await poll({
            subjectId: 'subject-1',
            after: initial.cursor,
            ifNoneMatch: `W/"${initial.etag}"`,
        })
        expect(notModified.httpStatus).toBe(304)
        expect(notModified.version).toBe(initial.version)
        expect(notModified.lastModified).toBe(NOW.toISOString())

        harness.nowRef.current = new Date(NOW.getTime() + 1000)
        harness.state.flags = [
            flagRow({
                value: false,
                updatedAt: new Date('2026-01-06T00:00:00.000Z'),
            }),
        ]
        const changed = await poll({
            subjectId: 'subject-1',
            after: initial.cursor,
            // stale etag does not suppress a newer event
            ifNoneMatch: initial.etag,
        })
        expect(changed.httpStatus).toBe(200)
        expect(changed.event?.changedKeys).toEqual(['checkout.new'])
        expect(changed.changedKeys).toEqual(['checkout.new'])
        expect(changed.snapshot?.flags[0]).toMatchObject({ value: false })
    })

    it('waits event-driven, times out without fake change, and aborts cleanly', async () => {
        const harness = createHarness()
        const service = harness.makeService()
        const poll = (
            query: Parameters<
                InstanceType<typeof RuntimeAppService.live>['configWatchPoll']
            >[1]
        ) =>
            run(
                Effect.gen(function* () {
                    const app = yield* RuntimeAppService
                    return yield* app.configWatchPoll(claims, query)
                }),
                service.impl,
                service.repo
            )

        const initial = await poll({})
        const timeout = await poll({
            after: initial.cursor,
            ifNoneMatch: '"plan_hash_1"',
            waitMs: 20,
        })
        expect(timeout.httpStatus).toBe(304)
        expect(timeout.notModified).toBe(true)
        expect(timeout.timedOut).toBe(true)
        expect(timeout.etag).toBe('"plan_hash_1"')
        expect(timeout.lastModified).toBe(NOW.toISOString())
        expect(harness.watchState.listeners.size).toBe(0)
        expect(harness.watchState.listenerCloseCount).toBeGreaterThanOrEqual(1)

        // Notification without a real change does not fabricate a 200.
        const p = poll({
            after: initial.cursor,
            ifNoneMatch: '"plan_hash_1"',
            waitMs: 60,
        })
        await waitFor(() => harness.watchState.listeners.size > 0)
        harness.triggerChange()
        const timedOutAgain = await p
        expect(timedOutAgain.httpStatus).toBe(304)
        expect(timedOutAgain.timedOut).toBe(true)
        expect(timedOutAgain.etag).toBe('"plan_hash_1"')

        // Real change while waiting returns 200.
        const waiting = poll({
            after: initial.cursor,
            ifNoneMatch: '"plan_hash_1"',
            waitMs: 2000,
        })
        await waitFor(() => harness.watchState.listeners.size > 0)
        harness.nowRef.current = new Date(NOW.getTime() + 1000)
        harness.state.record = deploymentRecord('plan_hash_2', 'debug')
        harness.triggerChange()
        const changed = await waiting
        expect(changed.httpStatus).toBe(200)
        expect(changed.timedOut).toBe(false)
        expect(changed.event?.revision).toBe('plan_hash_2')
        expect(harness.watchState.listeners.size).toBe(0)

        // Effect interruption aborts the bounded wait and closes LISTEN.
        const beforeClose = harness.watchState.listenerCloseCount
        const fiber = Effect.runFork(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configWatchPoll(claims, {
                    after: changed.cursor,
                    ifNoneMatch: '"plan_hash_2"',
                    waitMs: 5000,
                })
            }).pipe(
                Effect.provideService(RuntimeAppService, service.impl),
                Effect.provideService(RuntimeAppRepository, service.repo)
            )
        )
        await waitFor(() => harness.watchState.listeners.size > 0)
        await Effect.runPromise(Fiber.interrupt(fiber))
        await waitFor(() => harness.watchState.listeners.size === 0)
        expect(harness.watchState.listenerCloseCount).toBeGreaterThan(
            beforeClose
        )
    })

    it('bounds waitMs by server env and propagates listener failure as unavailable', async () => {
        const harness = createHarness({
            env: { RUNTIME_APP_WATCH_WAIT_MAX_MS: '5' },
        })
        const service = harness.makeService()
        const initial = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configWatchPoll(claims)
            }),
            service.impl,
            service.repo
        )
        const started = Date.now()
        const bounded = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configWatchPoll(claims, {
                    after: initial.cursor,
                    ifNoneMatch: '"plan_hash_1"',
                    waitMs: 30_000,
                })
            }),
            service.impl,
            service.repo
        )
        expect(bounded.httpStatus).toBe(304)
        expect(bounded.timedOut).toBe(true)
        expect(Date.now() - started).toBeLessThan(1000)

        const unavailableRepo = {
            ...harness.makeRepo(),
            listenRuntimeAppChanges: () => {
                throw new Error('listen unavailable')
            },
        }
        const error = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configWatchPoll(claims, {
                    after: initial.cursor,
                    ifNoneMatch: '"plan_hash_1"',
                    waitMs: 1000,
                })
            }),
            service.impl,
            unavailableRepo
        )
        expect(error).toBeInstanceOf(RuntimeAppUnavailableError)
    })
})

describe('H05 batch flag evaluation', () => {
    const rows = [
        flagRow(),
        flagRow({
            id: 'flag_disable',
            key: 'disabled.flag',
            enabled: false,
        }),
        flagRow({
            id: 'flag_text',
            key: 'banner.text',
            kind: 'string',
            value: 'hello',
        }),
        flagRow({
            id: 'flag_foreign',
            organizationId: ORGANIZATION_2,
            key: 'foreign.flag',
            value: true,
        }),
    ]

    it('evaluates in input order with partial errors, unknown/disabled/kind mismatch and top-level etag', async () => {
        const harness = createHarness({ flags: rows })
        const service = harness.makeService()
        const result = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsEvaluateBatch(
                    claims,
                    {
                        subjectId: 'top-subject',
                        items: [
                            { key: 'checkout.new', fallback: false },
                            { key: 'missing.flag', fallback: 'fallback' },
                            { key: 'disabled.flag', fallback: false },
                            { key: 'checkout.new', fallback: 'not-bool' },
                            { key: 'Bad Key', fallback: false },
                            { key: 'banner.text', fallback: 'default' },
                            { key: 'foreign.flag', fallback: false },
                            {
                                key: 'checkout.new',
                                fallback: false,
                                subjectId: 'item-subject',
                            },
                        ],
                    },
                    'header-subject'
                )
            }),
            service.impl,
            service.repo
        )
        expect(result.subjectId).toBe('top-subject')
        expect(result.etag).toBe(result.version)
        expect(result.results.map((entry) => entry.index)).toEqual([
            0, 1, 2, 3, 4, 5, 6, 7,
        ])
        expect(result.results.map((entry) => entry.key)).toEqual([
            'checkout.new',
            'missing.flag',
            'disabled.flag',
            'checkout.new',
            'Bad Key',
            'banner.text',
            'foreign.flag',
            'checkout.new',
        ])
        expect(result.results[0]).toMatchObject({
            ok: true,
            evaluation: {
                key: 'checkout.new',
                value: true,
                source: 'flag',
                reason: 'matched',
                flagId: 'flag_1',
            },
        })
        expect(result.results[1]).toMatchObject({
            ok: true,
            evaluation: {
                source: 'fallback',
                reason: 'unknown',
                value: 'fallback',
                flagId: null,
            },
        })
        expect(result.results[2]).toMatchObject({
            ok: true,
            evaluation: {
                source: 'fallback',
                reason: 'disabled',
                value: false,
                flagId: 'flag_disable',
            },
        })
        expect(result.results[3]).toMatchObject({
            ok: true,
            evaluation: {
                source: 'fallback',
                reason: 'kind_mismatch',
                value: 'not-bool',
                flagId: 'flag_1',
            },
        })
        expect(result.results[4]).toMatchObject({
            ok: false,
            error: {
                code: 'INVALID_ARGUMENT',
                reason: 'invalid_flag_key',
            },
        })
        expect(result.results[5]).toMatchObject({
            ok: true,
            evaluation: {
                source: 'flag',
                reason: 'matched',
                value: 'hello',
                flagId: 'flag_text',
            },
        })
        expect(result.results[6]).toMatchObject({
            ok: true,
            evaluation: {
                source: 'fallback',
                reason: 'unknown',
                value: false,
            },
        })
        expect(result.results[7]).toMatchObject({ ok: true })

        // Deterministic across calls.
        const second = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsEvaluateBatch(claims, {
                    items: [
                        { key: 'checkout.new', fallback: false },
                        { key: 'Bad Key', fallback: false },
                    ],
                })
            }),
            service.impl,
            service.repo
        )
        expect(second.results[0]).toMatchObject({
            ok: true,
            evaluation: { value: true, reason: 'matched' },
        })
        expect(second.results[1]).toMatchObject({
            ok: false,
            error: { reason: 'invalid_flag_key' },
        })
    })

    it('validates batch bounds, per-item subjects and top-level subjects', async () => {
        const harness = createHarness({ flags: rows })
        const service = harness.makeService()
        const empty = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsEvaluateBatch(claims, { items: [] })
            }),
            service.impl,
            service.repo
        )
        expect(empty).toMatchObject({ reason: 'invalid_batch_size' })
        const tooMany = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsEvaluateBatch(claims, {
                    items: Array.from({ length: 101 }, () => ({
                        key: 'checkout.new',
                        fallback: false,
                    })),
                })
            }),
            service.impl,
            service.repo
        )
        expect(tooMany).toMatchObject({ reason: 'invalid_batch_size' })

        const invalidTop = await fail(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsEvaluateBatch(claims, {
                    subjectId: 'bad\nsubject',
                    items: [{ key: 'checkout.new', fallback: false }],
                })
            }),
            service.impl,
            service.repo
        )
        expect(invalidTop).toBeInstanceOf(RuntimeAppInvalidSubjectError)

        const perItem = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsEvaluateBatch(claims, {
                    items: [
                        { key: 'checkout.new', fallback: false },
                        {
                            key: 'checkout.new',
                            fallback: false,
                            subjectId: 'bad\u0000subject',
                        },
                    ],
                })
            }),
            service.impl,
            service.repo
        )
        expect(perItem.results[0]).toMatchObject({ ok: true })
        expect(perItem.results[1]).toMatchObject({
            ok: false,
            error: { code: 'INVALID_ARGUMENT', reason: 'invalid_subject' },
        })
    })
})
