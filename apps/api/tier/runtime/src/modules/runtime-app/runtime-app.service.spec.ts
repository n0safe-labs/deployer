import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RUNTIME_SCOPE_CATALOGUE,
    RUNTIME_SERVED_FEATURES,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { FeatureFlagRow } from '@deployer/schema/global/platform/feature-flag'
import type { RuntimeCapabilityPolicyRow } from '@deployer/schema/global/runtime/capability-policy'

import { createMemoryWatchPersistence } from './runtime-app.h05-watch.test-helpers'
import {
    RuntimeAppRepository,
    type RuntimeAppRepositoryShape,
    type RuntimeDeploymentRecord,
    type RuntimeEnvironmentVariableRow,
} from './runtime-app.repository'
import {
    RuntimeAppInvalidSubjectError,
    RuntimeAppNotFoundError,
    RuntimeAppService,
    RuntimeAppUnavailableError,
    RuntimeAppWatchCursorError,
} from './runtime-app.service'
import { SnapshotWatchHub } from './runtime-app.watch'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000002',
    scopes: ['identity', 'config.read', 'flags.read'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

const manifestV1 = {
    planHash: 'plan_hash_1',
    createdAt: '2026-01-01T00:00:00.000Z',
    effectiveConfig: {
        logLevel: 'info',
        apiToken: 'manifest-secret-value',
    },
    environmentVariables: {
        DATABASE_URL: { ref: 'secret_ref', hash: 'hash' },
    },
}

function deploymentRecord(
    manifest: Record<string, unknown> | null = manifestV1
): RuntimeDeploymentRecord {
    return {
        deployment: {
            id: claims.deploymentId,
            organizationId: claims.organizationId,
            serviceId: claims.serviceId,
            environment: claims.environment,
            environmentId: claims.environmentId,
            releaseManifest: manifest,
            containerImage: 'ghcr.io/acme/app:v1',
            imageDigest: 'sha256:abc',
            deployStartedAt: new Date('2026-01-02T00:00:00.000Z'),
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        service: {
            id: claims.serviceId,
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            replicas: 2,
        },
    }
}

function flagRow(
    overrides: Partial<Record<string, unknown>> = {}
): FeatureFlagRow {
    return {
        id: 'flag_1',
        organizationId: claims.organizationId,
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

function policyRow(
    overrides: Partial<Record<string, unknown>> = {}
): RuntimeCapabilityPolicyRow {
    return {
        id: 'policy_1',
        organizationId: claims.organizationId,
        scopeKind: 'organization',
        scopeRef: claims.organizationId,
        projectId: null,
        deploymentId: null,
        allowedFeatures: ['identity', 'config'],
        deniedProcedures: [],
        allowedScopes: ['identity', 'config.read'],
        revision: 2,
        updatedBy: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides,
    } as unknown as RuntimeCapabilityPolicyRow
}

type RepoState = {
    record: RuntimeDeploymentRecord | null
    environmentRows: RuntimeEnvironmentVariableRow[]
    flags: FeatureFlagRow[]
    policies: RuntimeCapabilityPolicyRow[]
    failDeployment?: boolean
    failFlags?: boolean
    failListen?: boolean
    onChange?: () => void
    closeListener?: ReturnType<typeof vi.fn>
}

function createRepo(state: RepoState) {
    const repo: RuntimeAppRepositoryShape = {
        ...createMemoryWatchPersistence().persistence,
        deployment: () => {
            if (state.failDeployment) {
                return Promise.reject(new Error('database unavailable'))
            }
            return Promise.resolve(state.record)
        },
        nonSecretEnvironmentValues: () =>
            Promise.resolve(state.environmentRows),
        flagsForWorkload: () => {
            if (state.failFlags) {
                return Promise.reject(new Error('database unavailable'))
            }
            return Promise.resolve(state.flags)
        },
        flagsForKey: (_claims, key) => {
            if (state.failFlags) {
                return Promise.reject(new Error('database unavailable'))
            }
            return Promise.resolve(
                state.flags.filter((row) => row.key === key)
            )
        },
        policiesForWorkload: () => Promise.resolve(state.policies),
        listenRuntimeAppChanges: (onChange) => {
            if (state.failListen) {
                return Promise.reject(new Error('listen unavailable'))
            }
            state.onChange = onChange
            const close = vi.fn(() => Promise.resolve())
            state.closeListener = close
            return Promise.resolve(close)
        },
        emitLogs: () => Promise.resolve([]),
        readLogRetentionPolicy: () => Promise.resolve(null),
        logHistoryPage: () =>
            Promise.resolve({ rows: [], truncated: false }),
        logHistoryTail: () => Promise.resolve([]),
        logHistoryAfter: () => Promise.resolve([]),
        listenLogChanges: () => Promise.resolve(() => Promise.resolve()),
        scrapeSettings: () => Promise.resolve(null),
        metricCatalog: () => Promise.resolve([]),
        metricSeriesData: () =>
            Promise.resolve({
                source: 'none' as const,
                points: [],
                retentionFrom: null,
            }),
        recordUsageSamples: () => Promise.resolve(0),
        usageSeries: () => Promise.resolve([]),
    }
    return repo
}

function service(
    options: {
        hub?: SnapshotWatchHub
        now?: () => Date
        env?: Readonly<Record<string, string | undefined>>
    } = {}
) {
    return new RuntimeAppService.live({
        hub: options.hub ?? new SnapshotWatchHub(),
        now: options.now ?? (() => new Date('2026-01-05T00:00:00.000Z')),
        ...(options.env === undefined ? {} : { env: options.env }),
    })
}

function provide<A, E>(
    effect: Effect.Effect<A, E, RuntimeAppService | RuntimeAppRepository>,
    impl: RuntimeAppServiceShapeInstance,
    repo: RuntimeAppRepositoryShape
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(RuntimeAppService, impl),
        Effect.provideService(RuntimeAppRepository, repo)
    )
}

type RuntimeAppServiceShapeInstance = InstanceType<
    typeof RuntimeAppService.live
>

async function run<A, E>(
    effect: Effect.Effect<A, E, RuntimeAppService | RuntimeAppRepository>,
    impl: RuntimeAppServiceShapeInstance,
    repo: RuntimeAppRepositoryShape
): Promise<A> {
    return Effect.runPromise(provide(effect, impl, repo))
}

async function runFailure<A, E>(
    effect: Effect.Effect<A, E, RuntimeAppService | RuntimeAppRepository>,
    impl: RuntimeAppServiceShapeInstance,
    repo: RuntimeAppRepositoryShape
): Promise<E> {
    return Effect.runPromise(Effect.flip(provide(effect, impl, repo)))
}

function stateOf(overrides: Partial<RepoState> = {}): RepoState {
    return {
        record: deploymentRecord(),
        environmentRows: [
            {
                key: 'PUBLIC_URL',
                value: 'https://example.test',
                serviceId: null,
                updatedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
            {
                key: 'PUBLIC_URL',
                value: 'https://service.example.test',
                serviceId: claims.serviceId,
                updatedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
        ],
        flags: [flagRow()],
        policies: [],
        ...overrides,
    }
}

describe('RuntimeAppService', () => {
    it('returns the workload context', async () => {
        const state = stateOf()
        const repo = createRepo(state)
        const result = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.context(claims)
            }),
            service(),
            repo
        )
        expect(result).toEqual({
            service: 'runtime',
            audience: 'runtime',
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            environmentId: claims.environmentId,
            environment: claims.environment,
            deploymentId: claims.deploymentId,
            serviceId: claims.serviceId,
            workloadId: claims.sub,
            scopes: claims.scopes,
            requestId: claims.requestId,
            traceparent: claims.traceparent,
        })
    })

    it('returns deployment metadata and typed not-found failures', async () => {
        const state = stateOf()
        const repo = createRepo(state)
        const meta = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.deployment(claims)
            }),
            service(),
            repo
        )
        expect(meta).toMatchObject({
            deploymentId: claims.deploymentId,
            projectId: claims.projectId,
            release: 'plan_hash_1',
            image: 'ghcr.io/acme/app:v1',
            replicas: 2,
            startedAt: '2026-01-02T00:00:00.000Z',
        })

        const nullState = stateOf({ record: null })
        const missing = await runFailure(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.deployment(claims)
            }),
            service(),
            createRepo(nullState)
        )
        expect(missing).toBeInstanceOf(RuntimeAppNotFoundError)
        expect((missing as RuntimeAppNotFoundError).reason).toBe(
            'deployment_not_found'
        )

        const foreignState = stateOf({
            record: {
                ...deploymentRecord(),
                service: {
                    ...deploymentRecord().service,
                    projectId: 'other_prj',
                },
            },
        })
        const foreign = await runFailure(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.deployment(claims)
            }),
            service(),
            createRepo(foreignState)
        )
        expect(foreign).toBeInstanceOf(RuntimeAppNotFoundError)
        expect((foreign as RuntimeAppNotFoundError).reason).toBe(
            'deployment_foreign'
        )
    })

    it('builds a redacted config snapshot and returns typed errors', async () => {
        const state = stateOf()
        const repo = createRepo(state)
        const snapshot = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configSnapshot(claims)
            }),
            service(),
            repo
        )
        expect(snapshot).toMatchObject({
            revision: 'plan_hash_1',
            etag: '"plan_hash_1"',
            updatedAt: '2026-01-01T00:00:00.000Z',
            settings: { logLevel: 'info' },
        })
        expect(snapshot.env.PUBLIC_URL).toBe('https://service.example.test')
        expect(snapshot.env.DEPLOYER_SERVICE_ID).toBe('svc_1')
        expect(snapshot.redactedKeys).toEqual(['DATABASE_URL', 'apiToken'])
        expect(JSON.stringify(snapshot)).not.toContain('manifest-secret-value')

        const missingManifest = await runFailure(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configSnapshot(claims)
            }),
            service(),
            createRepo(stateOf({ record: deploymentRecord(null) }))
        )
        expect(missingManifest).toBeInstanceOf(RuntimeAppNotFoundError)
        expect((missingManifest as RuntimeAppNotFoundError).reason).toBe(
            'release_manifest_missing'
        )

        const unavailable = await runFailure(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.configSnapshot(claims)
            }),
            service(),
            createRepo(stateOf({ failDeployment: true }))
        )
        expect(unavailable).toBeInstanceOf(RuntimeAppUnavailableError)
        expect((unavailable as RuntimeAppUnavailableError).reason).toBe(
            'runtime_app_unavailable'
        )
    })

    it('serves normalized flag snapshots and evaluates with header/body subjects', async () => {
        const state = stateOf()
        const repo = createRepo(state)
        const snapshot = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsSnapshot(claims, '  subject-1  ')
            }),
            service(),
            repo
        )
        expect(snapshot).toMatchObject({
            subjectId: 'subject-1',
            generatedAt: '2026-01-05T00:00:00.000Z',
        })
        expect(snapshot.flags).toHaveLength(1)
        expect(snapshot.flags[0]).not.toHaveProperty('createdBy')

        const unknown = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsEvaluate(
                    claims,
                    { key: 'missing.flag', fallback: 'fallback' },
                    'header-subject'
                )
            }),
            service(),
            repo
        )
        expect(unknown).toEqual({
            key: 'missing.flag',
            value: 'fallback',
            kind: 'string',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        })

        const matched = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsEvaluate(
                    claims,
                    {
                        key: 'checkout.new',
                        fallback: false,
                        subjectId: 'body-subject',
                    },
                    'header-subject'
                )
            }),
            service(),
            repo
        )
        expect(matched).toMatchObject({
            key: 'checkout.new',
            value: true,
            source: 'flag',
            reason: 'matched',
            flagId: 'flag_1',
        })

        const invalid = await runFailure(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsSnapshot(claims, 'bad\nsubject')
            }),
            service(),
            repo
        )
        expect(invalid).toBeInstanceOf(RuntimeAppInvalidSubjectError)

        const unavailable = await runFailure(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.flagsSnapshot(claims)
            }),
            service(),
            createRepo(stateOf({ failFlags: true }))
        )
        expect(unavailable).toBeInstanceOf(RuntimeAppUnavailableError)
    })

    it('returns effective policy with precedence and defaults', async () => {
        const state = stateOf({
            policies: [
                policyRow(),
                policyRow({
                    id: 'project',
                    scopeKind: 'project',
                    scopeRef: claims.projectId,
                    projectId: claims.projectId,
                    allowedFeatures: ['identity', 'flags'],
                    allowedScopes: [...RUNTIME_SCOPE_CATALOGUE],
                    revision: 5,
                }),
            ],
        })
        const repo = createRepo(state)
        const result = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.effectivePolicy(claims)
            }),
            service(),
            repo
        )
        expect(result).toMatchObject({
            scopeKind: 'project',
            scopeRef: claims.projectId,
            allowedFeatures: ['identity', 'flags'],
            allowedScopes: [...RUNTIME_SCOPE_CATALOGUE],
            revision: 5,
        })

        const defaults = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.effectivePolicy(claims)
            }),
            service(),
            createRepo(stateOf())
        )
        expect(defaults).toEqual({
            organizationId: claims.organizationId,
            scopeKind: 'organization',
            scopeRef: claims.organizationId,
            allowedFeatures: [...RUNTIME_SERVED_FEATURES],
            deniedProcedures: [],
            allowedScopes: [...RUNTIME_SCOPE_CATALOGUE],
            revision: 1,
        })
    })

    it('watches config: initial event, live change, resume and unavailable listener', async () => {
        const state = stateOf()
        const repo = createRepo(state)
        const hub = new SnapshotWatchHub()
        const impl = service({ hub })
        const iterator = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.watchConfig(claims)
            }),
            impl,
            repo
        )
        const first = await iterator.next()
        expect(first.done).toBe(false)
        expect(first.value?.cursor).toMatch(/^wcur_[A-Za-z0-9_-]{8,}$/)
        expect(first.value?.event).toMatchObject({
            revision: 'plan_hash_1',
            etag: '"plan_hash_1"',
            env: expect.objectContaining({
                DEPLOYER_PLATFORM: 'deployer',
                DEPLOYER_SERVICE_ID: 'svc_1',
            }),
            settings: { logLevel: 'info' },
            redactedKeys: ['DATABASE_URL', 'apiToken'],
        })
        expect(first.value?.event.changedKeys).toContain('logLevel')

        state.record = deploymentRecord({
            ...manifestV1,
            planHash: 'plan_hash_2',
            effectiveConfig: {
                logLevel: 'debug',
                apiToken: 'manifest-secret-value',
            },
        })
        state.onChange?.()
        const second = await iterator.next()
        expect(second.value?.cursor).toMatch(/^wcur_[A-Za-z0-9_-]{8,}$/)
        expect(second.value?.cursor).not.toBe(first.value?.cursor)
        expect(second.value?.event).toMatchObject({
            revision: 'plan_hash_2',
            changedKeys: ['logLevel'],
        })

        const resumed = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.watchConfig(
                    claims,
                    first.value?.cursor as string
                )
            }),
            impl,
            repo
        )
        const replayed = await resumed.next()
        expect(replayed.value?.event.revision).toBe('plan_hash_2')

        await iterator.return?.()
        expect(state.closeListener).not.toHaveBeenCalled()
        await resumed.return?.()
        expect(state.closeListener).toHaveBeenCalledOnce()

        const listenDown = await runFailure(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.watchConfig(claims)
            }),
            service(),
            createRepo(stateOf({ failListen: true }))
        )
        expect(listenDown).toBeInstanceOf(RuntimeAppUnavailableError)
    })

    it('watches flags: changedKeys, cursor replay and cursor expiry', async () => {
        const state = stateOf()
        const repo = createRepo(state)
        const hub = new SnapshotWatchHub()
        const impl = service({
            hub,
            env: { RUNTIME_APP_WATCH_MAX_EVENTS_PER_SCOPE: '1' },
        })
        const iterator = await run(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.watchFlags(claims, undefined, 'subject-1')
            }),
            impl,
            repo
        )
        const first = await iterator.next()
        expect(first.value?.cursor).toMatch(/^wcur_[A-Za-z0-9_-]{8,}$/)
        expect(first.value?.event).toMatchObject({
            subjectId: 'subject-1',
            changedKeys: ['checkout.new'],
        })

        state.flags = [
            flagRow({
                value: false,
                updatedAt: new Date('2026-01-06T00:00:00.000Z'),
            }),
        ]
        state.onChange?.()
        const second = await iterator.next()
        expect(second.value?.cursor).toMatch(/^wcur_/)
        expect(second.value?.event.changedKeys).toEqual(['checkout.new'])
        expect(second.value?.event.flags[0]).toMatchObject({ value: false })

        state.flags = [
            flagRow({
                value: false,
                enabled: false,
                updatedAt: new Date('2026-01-07T00:00:00.000Z'),
            }),
        ]
        state.onChange?.()
        const third = await iterator.next()
        expect(third.value?.cursor).toMatch(/^wcur_/)

        const expired = await runFailure(
            Effect.gen(function* () {
                const app = yield* RuntimeAppService
                return yield* app.watchFlags(
                    claims,
                    first.value?.cursor as string,
                    'subject-1'
                )
            }),
            impl,
            repo
        )
        expect(expired).toBeInstanceOf(RuntimeAppWatchCursorError)
        expect((expired as RuntimeAppWatchCursorError).kind).toBe('expired')
        await iterator.return?.()
    })
})
