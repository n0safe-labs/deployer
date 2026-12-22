import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import {
    RUNTIME_USAGE_QUOTA_DEFAULTS,
    type RuntimeLogLine,
} from '@deployer/runtime-app-contracts'

import {
    DockerEngine,
    type ContainerLogOptions,
    type ContainerLogSummary,
    type DockerEngineShape,
} from '../../../network/doors/docker-engine/docker-engine'
import { MeshNoReplica } from '../../mesh/mesh.errors'
import {
    MeshDirectoryRepository,
    type MeshDirectoryRepositoryShape,
} from '../../mesh/repositories/directory.repository'
import {
    MeshDirectory,
    type MeshDirectoryShape,
} from '../../mesh/services/directory/directory.service'
import {
    MeshClock,
    type MeshClockShape,
} from '../../mesh/services/mesh-clock.service'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDiscoveryHealth,
    RuntimeDiscoveryWaitTimeoutError,
    type RuntimeDiscoveryHealthShape,
} from './runtime-discovery-health.service'
import { RuntimeDomainGateway } from './runtime-domain-gateway.service'
import { RuntimeGovernanceGateway } from './runtime-governance-gateway.service'
import { RuntimeLogCursorInvalid } from './runtime-log-cursor'
import { RuntimePolicyService } from './runtime-policy.service'
import {
    RuntimeQuotaPolicyService,
    type RuntimeQuotaPolicyResolution,
    type RuntimeQuotaPolicyServiceShape,
} from './runtime-quota-policy.service'
import { RUNTIME_QUOTA_DEFAULTS } from './runtime-quota.service'
import {
    resolveRuntimeFeatures,
    RuntimeFeatureConfigError,
    RuntimeService,
} from './runtime.service'

import type { LogFrame } from '../../../network/doors/log-frames/log-frames'
import type { ReplicaRecord } from '../../mesh/rules/replica-record'

const FIXED_NOW = 1_700_000_000_000
const FAR_FUTURE = 4_102_444_800_000

const replica = (overrides: Partial<ReplicaRecord> = {}): ReplicaRecord => ({
    service: 'api',
    replicaId: 'api-1',
    nodeId: 'node-a',
    address: 'http://api-1',
    load: 0.2,
    keys: [],
    generation: 1,
    expiresAt: FAR_FUTURE,
    ...overrides,
})

/**
 * A plain-shape `MeshDirectory` fake: only `snapshot` and `resolve` carry
 * behaviour (the two `RuntimeService` actually calls); the rest are typed
 * stubs returning inert values. `resolve` mirrors the real directory's
 * least-loaded choice so the endpoint `RuntimeService` reports is the
 * load leader's address.
 */
function fakeDirectory(records: readonly ReplicaRecord[]): MeshDirectoryShape {
    return {
        register: (registration) =>
            Effect.succeed({
                service: registration.service,
                replicaId: registration.replicaId,
                nodeId: 'node-a',
                address: registration.address,
                load: registration.load,
                keys: registration.keys,
                generation: 1,
                expiresAt: FIXED_NOW + registration.ttlMs,
            }),
        unregister: () => Effect.succeed(false),
        get: () => Effect.succeed(undefined),
        snapshot: () => Effect.succeed(records),
        merge: () => Effect.succeed(0),
        resolve: (query) => {
            const matching = records.filter(
                (record) => record.service === query.service
            )
            const best = matching.reduce<ReplicaRecord | undefined>(
                (current, candidate) =>
                    current === undefined ||
                    candidate.load < current.load ||
                    (candidate.load === current.load &&
                        candidate.replicaId < current.replicaId)
                        ? candidate
                        : current,
                undefined
            )
            return best === undefined
                ? Effect.fail(new MeshNoReplica({ service: query.service }))
                : Effect.succeed({
                      replica: best,
                      reason: 'least-loaded' as const,
                  })
        },
    }
}

/**
 * The repository fake is never called by the fake directory; it exists only
 * because `resolve`/`list` carry it in their requirement channel.
 */
const fakeRepository = (
    records: readonly ReplicaRecord[] = []
): MeshDirectoryRepositoryShape => ({
    upsert: () => Effect.succeed(true),
    remove: () => Effect.succeed(false),
    get: () => Effect.succeed(undefined),
    snapshot: () => Effect.succeed(records),
})

const fakeClock: MeshClockShape = { now: () => FIXED_NOW }

const frame = (stream: LogFrame['stream'], line: string): LogFrame => ({
    stream,
    line,
})

async function* framesOf(
    ...values: readonly LogFrame[]
): AsyncGenerator<LogFrame> {
    // Async to match the engine's streamed iterator.
    await Promise.resolve()
    for (const value of values) yield value
}

type LogCall = {
    readonly id: string
    readonly options: ContainerLogOptions
}

/** The engine fake: only `listContainers` and `containerLogs` carry behaviour. */
const engineOver = (
    options: {
        readonly containers?: readonly ContainerLogSummary[]
        readonly framesById?: Readonly<Record<string, readonly LogFrame[]>>
        readonly logCalls?: LogCall[]
    } = {}
): DockerEngineShape => ({
    inspectContainer: () => Effect.succeed(null),
    listContainers: () => Effect.succeed([...(options.containers ?? [])]),
    containerLogs: (id, logOptions) => {
        options.logCalls?.push({ id, options: logOptions ?? {} })
        return Effect.succeed(framesOf(...(options.framesById?.[id] ?? [])))
    },
    execInContainer: () =>
        Effect.succeed({ exitCode: 0, output: '', timedOut: false }),
    swarmNodeId: () => Effect.succeed(null),
    listNetworks: () => Effect.succeed([]),
    listServices: () => Effect.succeed([]),
    listTasks: () => Effect.succeed([]),
    createContainer: () => Effect.succeed(''),
    startContainer: () => Effect.void,
    removeContainer: () => Effect.void,
    imageExists: () => Effect.succeed(false),
    pullImage: () => Effect.void,
    networkExists: () => Effect.succeed(false),
    findPortHolder: () => Effect.succeed(null),
})

const container = (
    overrides: Partial<ContainerLogSummary> = {}
): ContainerLogSummary => ({
    id: 'c1',
    names: ['svc-api.1.abc'],
    labels: { 'deployer.deployment_id': 'dep-1' },
    running: true,
    ...overrides,
})

const healthProbe = (
    healthy: boolean | ((address: string) => boolean)
): RuntimeDiscoveryHealthShape => ({
    probe: (address) =>
        Effect.succeed(
            typeof healthy === 'function' ? healthy(address) : healthy
        ),
})

/** Provides every requirement the service declares, including the engine and health probe. */
const run = <A, E>(
    records: readonly ReplicaRecord[],
    effect: Effect.Effect<
        A,
        E,
        | MeshDirectory
        | MeshDirectoryRepository
        | NodeIdentity
        | MeshClock
        | DockerEngine
        | RuntimeDiscoveryHealth
    >,
    docker: DockerEngineShape = engineOver(),
    health: RuntimeDiscoveryHealthShape = healthProbe(true)
) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(MeshDirectory, fakeDirectory(records)),
            Effect.provideService(
                MeshDirectoryRepository,
                fakeRepository(records)
            ),
            Effect.provideService(NodeIdentity, { nodeId: 'node-a' }),
            Effect.provideService(MeshClock, fakeClock),
            Effect.provideService(DockerEngine, docker),
            Effect.provideService(RuntimeDiscoveryHealth, health)
        )
    )

const principal: WorkloadPrincipal = {
    workloadId: 'wl-1',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-a',
    scopes: ['identity', 'discovery'],
    expiresAt: FAR_FUTURE,
}

const defaultQuotaResolution = (
    overrides: Partial<RuntimeQuotaPolicyResolution> = {}
): RuntimeQuotaPolicyResolution => ({
    config: RUNTIME_QUOTA_DEFAULTS,
    source: 'default',
    policyId: null,
    scopeKind: null,
    scopeRef: null,
    revision: null,
    fetchedAt: FIXED_NOW,
    workloadKey: JSON.stringify([principal.workloadId, principal.deploymentId]),
    ...overrides,
})

function fakeQuotaPolicy(
    overrides: Partial<RuntimeQuotaPolicyServiceShape> = {}
): RuntimeQuotaPolicyServiceShape {
    return {
        failureMode: 'fail_closed',
        syncEnabled: true,
        sync: () => Effect.succeed(defaultQuotaResolution()),
        syncIfNeeded: () => Effect.succeed(defaultQuotaResolution()),
        resolveConfig: () => Effect.succeed(RUNTIME_QUOTA_DEFAULTS),
        cached: () => null,
        invalidate: () => undefined,
        ...overrides,
    }
}

function runWhoami(
    service: RuntimeService['Service'],
    workload: WorkloadPrincipal,
    input?: Parameters<RuntimeService['Service']['whoami']>[1],
    options: {
        readonly policy?: RuntimePolicyService['Service']
        readonly quotaPolicy?: RuntimeQuotaPolicyService['Service']
    } = {}
) {
    let effect = service.whoami(workload, input)
    if (options.policy !== undefined) {
        effect = effect.pipe(
            Effect.provideService(RuntimePolicyService, options.policy)
        )
    }
    if (options.quotaPolicy !== undefined) {
        effect = effect.pipe(
            Effect.provideService(
                RuntimeQuotaPolicyService,
                options.quotaPolicy
            ),
            Effect.provideService(
                RuntimeGovernanceGateway,
                {} as RuntimeGovernanceGateway['Service']
            ),
            Effect.provideService(
                RuntimeDomainGateway,
                {} as RuntimeDomainGateway['Service']
            ),
            Effect.provideService(NodeState, {} as NodeState['Service'])
        )
    }
    return Effect.runPromise(effect)
}

const collect = async (
    iterable: AsyncIterable<RuntimeLogLine>
): Promise<RuntimeLogLine[]> => {
    const lines: RuntimeLogLine[] = []
    for await (const line of iterable) lines.push(line)
    return lines
}

describe('RuntimeService', () => {
    it('answers info with the protocol constants and features', async () => {
        await expect(
            Effect.runPromise(new RuntimeService.live().info())
        ).resolves.toEqual({
            protocolVersion: 1,
            minProtocolVersion: 1,
            maxProtocolVersion: 1,
            features: [
                'identity',
                'discovery',
                'config',
                'flags',
                'logs',
                'metrics',
                'usage',
                'health',
                'storage',
                'database',
                'secrets',
                'processes',
                'jobs',
                'schedules',
                'events',
                'auth',
                'access_log',
                'gateway',
                'network',
                'webhooks',
                'cdn',
                'sidecars',
            ],
        })
    })

    it('advertises a configured feature subset', async () => {
        await expect(
            Effect.runPromise(
                new RuntimeService.live({ features: ['identity'] }).info()
            )
        ).resolves.toMatchObject({ features: ['identity'] })
    })

    it('parses runtime feature env values and refuses unknown features', () => {
        expect(resolveRuntimeFeatures(undefined)).toEqual([
            'identity',
            'discovery',
            'config',
            'flags',
            'logs',
            'metrics',
            'usage',
            'health',
            'storage',
            'database',
            'secrets',
            'processes',
            'jobs',
            'schedules',
            'events',
            'auth',
            'access_log',
            'gateway',
            'network',
            'webhooks',
            'cdn',
            'sidecars',
        ])
        expect(resolveRuntimeFeatures('')).toEqual([
            'identity',
            'discovery',
            'config',
            'flags',
            'logs',
            'metrics',
            'usage',
            'health',
            'storage',
            'database',
            'secrets',
            'processes',
            'jobs',
            'schedules',
            'events',
            'auth',
            'access_log',
            'gateway',
            'network',
            'webhooks',
            'cdn',
            'sidecars',
        ])
        expect(resolveRuntimeFeatures(' Logs , IDENTITY,logs ')).toEqual([
            'logs',
            'identity',
        ])
        expect(resolveRuntimeFeatures('storage,database,secrets')).toEqual([
            'storage',
            'database',
            'secrets',
        ])
        expect(() => resolveRuntimeFeatures('identity,bogus')).toThrow(
            RuntimeFeatureConfigError
        )
        for (const feature of ['nope', 'bogus']) {
            try {
                resolveRuntimeFeatures(feature)
                expect.unreachable(`expected ${feature} to be rejected`)
            } catch (error) {
                expect(error).toBeInstanceOf(RuntimeFeatureConfigError)
                const configError = error as RuntimeFeatureConfigError
                expect(configError.code).toBe('RUNTIME_FEATURE_CONFIG_INVALID')
                expect(configError.envVar).toBe('NODE_AGENT_RUNTIME_FEATURES')
                expect(configError.feature).toBe(feature)
                expect(configError.message).toContain(
                    'NODE_AGENT_RUNTIME_FEATURES'
                )
                expect(configError.message).toContain(feature)
                expect(configError.message).toContain(
                    'identity, discovery, config, flags, logs, metrics, usage, health, storage, database, secrets, processes, jobs, schedules, events, auth, access_log, gateway, network, webhooks, cdn, sidecars'
                )
            }
        }
    })

    it('maps the principal to whoami and adds the protocol version', async () => {
        const whoami = await Effect.runPromise(
            new RuntimeService.live().whoami(principal)
        )

        expect(whoami).toEqual({
            workloadId: 'wl-1',
            serviceId: 'api',
            deploymentId: 'dep-1',
            projectId: 'proj-1',
            environment: 'production',
            node: 'node-a',
            scopes: ['identity', 'discovery'],
            protocolVersion: 1,
            features: [
                'identity',
                'discovery',
                'config',
                'flags',
                'logs',
                'metrics',
                'usage',
                'health',
                'storage',
                'database',
                'secrets',
                'processes',
                'jobs',
                'schedules',
                'events',
                'auth',
                'access_log',
                'gateway',
                'network',
                'webhooks',
                'cdn',
                'sidecars',
            ],
        })
        // Scopes are copied, not aliased.
        expect(whoami.scopes).not.toBe(principal.scopes)
    })

    it('includes organizationId and environmentId in whoami when present and non-empty', async () => {
        const whoami = await Effect.runPromise(
            new RuntimeService.live().whoami({
                ...principal,
                organizationId: '00000000-0000-4000-8000-000000000001',
                environmentId: '00000000-0000-4000-8000-000000000002',
            })
        )

        expect(whoami).toMatchObject({
            organizationId: '00000000-0000-4000-8000-000000000001',
            environmentId: '00000000-0000-4000-8000-000000000002',
        })

        const empty = await Effect.runPromise(
            new RuntimeService.live().whoami({
                ...principal,
                organizationId: '',
                environmentId: '',
            })
        )
        expect(empty).not.toHaveProperty('organizationId')
        expect(empty).not.toHaveProperty('environmentId')
    })

    it('includes configured features, claims, effective policy and quota introspection', async () => {
        const claimed = {
            ...principal,
            gen: 3,
            exp: 1_900_000_000,
            jti: 'credential-1',
            aud: 'deployer-runtime',
            nodes: ['node-a', 'node-b'],
        } as WorkloadPrincipal
        const effectivePolicy = {
            allowedFeatures: ['identity', 'usage'],
            deniedProcedures: ['logs.query'],
            allowedScopes: ['identity', 'usage.read'],
            scopeKind: 'organization',
            scopeRef: 'org-1',
            revision: 5,
        }
        const policy = new RuntimePolicyService.live({
            effectivePolicy,
        })
        const resolution = defaultQuotaResolution({
            config: {
                requestWindowMs: 120_000,
                requestMax: 10,
                mutationWindowMs: 60_000,
                mutationMax: 4,
                maxConcurrency: 3,
                maxStreams: 1,
                leaseRetryAfterMs: 500,
            },
            source: 'policy',
            policyId: 'policy-1',
            scopeKind: 'workload',
            scopeRef: 'wl-1',
            revision: 9,
            fetchedAt: Date.parse('2026-01-01T00:00:00.000Z'),
        })
        const quotaPolicy = fakeQuotaPolicy({
            syncIfNeeded: () => Effect.succeed(resolution),
        })
        const call = {
            workload: claimed,
            requestId: 'req-whoami',
            traceparent: null,
        }
        const whoami = await runWhoami(
            new RuntimeService.live({ features: ['identity', 'usage'] }),
            claimed,
            {
                call,
                policy: {
                    workload: claimed,
                    method: 'GET',
                    pathname: '/api/v1/meta/whoami',
                    procedure: '/v1/meta/whoami',
                    mutation: false,
                    requestId: 'req-whoami',
                },
            },
            { policy, quotaPolicy }
        )
        expect(whoami).toMatchObject({
            workloadId: 'wl-1',
            features: ['identity', 'usage'],
            gen: 3,
            exp: 1_900_000_000,
            jti: 'credential-1',
            aud: 'deployer-runtime',
            nodes: ['node-a', 'node-b'],
            effectivePolicy,
            quota: {
                source: 'runtime_policy',
                requestWindowMs: 120_000,
                requestMax: 10,
                mutationWindowMs: 60_000,
                mutationMax: 4,
                maxConcurrency: 3,
                maxStreams: 1,
                policyId: 'policy-1',
                scopeKind: 'workload',
                scopeRef: 'wl-1',
                revision: 9,
                fetchedAt: '2026-01-01T00:00:00.000Z',
            },
        })
    })

    it('omits unavailable policy and quota instead of fabricating them', async () => {
        const failingPolicy = new RuntimePolicyService.live({
            loadEffectivePolicy: () => Effect.fail(new Error('policy down')),
        })
        const failingQuota = fakeQuotaPolicy({
            syncIfNeeded: () =>
                Effect.succeed(
                    defaultQuotaResolution({ source: 'default_fallback' })
                ),
        })
        const whoami = await runWhoami(
            new RuntimeService.live({ features: ['identity'] }),
            principal,
            {
                call: {
                    workload: principal,
                    requestId: 'req-1',
                    traceparent: null,
                },
                policy: {
                    workload: principal,
                    method: 'GET',
                    pathname: '/api/v1/meta/whoami',
                    procedure: '/v1/meta/whoami',
                    mutation: false,
                    requestId: 'req-1',
                },
            },
            { policy: failingPolicy, quotaPolicy: failingQuota }
        )
        expect(whoami).toMatchObject({ features: ['identity'] })
        expect(whoami).not.toHaveProperty('effectivePolicy')
        expect(whoami).not.toHaveProperty('quota')

        const disabled = await runWhoami(
            new RuntimeService.live({ features: ['identity'] }),
            principal,
            {
                call: {
                    workload: principal,
                    requestId: 'req-1',
                    traceparent: null,
                },
            },
            {
                policy: new RuntimePolicyService.live(),
                quotaPolicy: fakeQuotaPolicy({ syncEnabled: false }),
            }
        )
        expect(disabled.effectivePolicy).toBeUndefined()
        expect(disabled.quota).toEqual(RUNTIME_USAGE_QUOTA_DEFAULTS)
    })

    it('resolves a service to the least-loaded replica and counts its replicas', async () => {
        const records = [
            replica({ replicaId: 'api-1', address: 'http://api-1', load: 0.5 }),
            replica({ replicaId: 'api-2', address: 'http://api-2', load: 0.2 }),
            replica({
                service: 'worker',
                replicaId: 'worker-1',
                address: 'http://worker-1',
                load: 0.1,
            }),
        ]

        await expect(
            run(records, new RuntimeService.live().resolve('api'))
        ).resolves.toEqual({
            name: 'api',
            endpoint: 'http://api-2',
            healthy: true,
            replicas: 2,
            deploymentId: null,
        })
    })

    it('fails with MeshNoReplica for an unknown service', async () => {
        const records = [replica()]

        const error = await run(
            records,
            Effect.flip(new RuntimeService.live().resolve('nope'))
        )

        expect(error).toBeInstanceOf(MeshNoReplica)
        expect(error.service).toBe('nope')
    })

    it('lists services grouped by name, sorted, with the least-loaded endpoint', async () => {
        const records = [
            replica({
                service: 'worker',
                replicaId: 'worker-1',
                address: 'http://worker-1',
                load: 0.1,
            }),
            replica({ replicaId: 'api-1', address: 'http://api-1', load: 0.5 }),
            replica({ replicaId: 'api-2', address: 'http://api-2', load: 0.2 }),
        ]

        await expect(
            run(records, new RuntimeService.live().list())
        ).resolves.toEqual({
            services: [
                {
                    name: 'api',
                    endpoint: 'http://api-2',
                    healthy: true,
                    replicas: 2,
                    deploymentId: null,
                },
                {
                    name: 'worker',
                    endpoint: 'http://worker-1',
                    healthy: true,
                    replicas: 1,
                    deploymentId: null,
                },
            ],
        })
    })

    it('breaks a load tie in list by the lowest replica id', async () => {
        const records = [
            replica({
                service: 'tied',
                replicaId: 'tied-b',
                address: 'http://tied-b',
                load: 0.3,
            }),
            replica({
                service: 'tied',
                replicaId: 'tied-a',
                address: 'http://tied-a',
                load: 0.3,
            }),
        ]

        await expect(
            run(records, new RuntimeService.live().list())
        ).resolves.toEqual({
            services: [
                {
                    name: 'tied',
                    endpoint: 'http://tied-a',
                    healthy: true,
                    replicas: 2,
                    deploymentId: null,
                },
            ],
        })
    })

    it('reports unhealthy when the selected replica health probe fails, without dropping list rows', async () => {
        const records = [
            replica({ replicaId: 'api-1', address: 'http://api-1' }),
        ]

        await expect(
            run(
                records,
                new RuntimeService.live().resolve('api'),
                engineOver(),
                healthProbe(false)
            )
        ).resolves.toEqual({
            name: 'api',
            endpoint: 'http://api-1',
            healthy: false,
            replicas: 1,
            deploymentId: null,
        })

        await expect(
            run(
                records,
                new RuntimeService.live().list(),
                engineOver(),
                healthProbe(false)
            )
        ).resolves.toEqual({
            services: [
                {
                    name: 'api',
                    endpoint: 'http://api-1',
                    healthy: false,
                    replicas: 1,
                    deploymentId: null,
                },
            ],
        })
    })

    it('probes the selected endpoint address for resolve and list', async () => {
        const probed: string[] = []
        const records = [
            replica({ replicaId: 'api-1', address: 'http://api-1', load: 0.5 }),
            replica({ replicaId: 'api-2', address: 'http://api-2', load: 0.2 }),
        ]
        const health: RuntimeDiscoveryHealthShape = {
            probe: (address) => {
                probed.push(address)
                return Effect.succeed(true)
            },
        }

        await run(
            records,
            new RuntimeService.live().resolve('api'),
            engineOver(),
            health
        )
        await run(
            records,
            new RuntimeService.live().list(),
            engineOver(),
            health
        )
        expect(probed).toEqual(['http://api-2', 'http://api-2'])
    })

    it('waits for a healthy discovery service and returns its row', async () => {
        const records = [
            replica({ replicaId: 'api-1', address: 'http://api-1' }),
        ]

        await expect(
            run(
                records,
                new RuntimeService.live().wait('api', {
                    timeoutMs: 200,
                    pollIntervalMs: 5,
                })
            )
        ).resolves.toEqual({
            name: 'api',
            endpoint: 'http://api-1',
            healthy: true,
            replicas: 1,
            deploymentId: null,
        })
    })

    it('waits through unhealthy probes until the service becomes healthy', async () => {
        const records = [
            replica({ replicaId: 'api-1', address: 'http://api-1' }),
        ]
        let probes = 0
        const health: RuntimeDiscoveryHealthShape = {
            probe: () =>
                Effect.sync(() => {
                    probes += 1
                    return probes >= 2
                }),
        }

        const result = await run(
            records,
            new RuntimeService.live().wait('api', {
                timeoutMs: 200,
                pollIntervalMs: 5,
            }),
            engineOver(),
            health
        )
        expect(result.healthy).toBe(true)
        expect(probes).toBeGreaterThanOrEqual(2)
    })

    it('fails with RuntimeDiscoveryWaitTimeoutError when the service never becomes healthy', async () => {
        const error = await run(
            [],
            Effect.flip(
                new RuntimeService.live().wait('nope', {
                    timeoutMs: 20,
                    pollIntervalMs: 5,
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeDiscoveryWaitTimeoutError)
        expect(error.service).toBe('nope')
        expect(error.timeoutMs).toBe(20)
    })

    it('merges containers, sorts ascending, keeps the last limit and reports truncation', async () => {
        const page = await run(
            [],
            new RuntimeService.live().logs('dep-1', { limit: 3 }),
            engineOver({
                containers: [
                    container({ id: 'c1', names: ['one'] }),
                    container({ id: 'c2', names: ['two'] }),
                ],
                framesById: {
                    c1: [
                        frame('stdout', '2026-01-01T00:00:00.000Z first'),
                        frame('stdout', '2026-01-01T00:00:02.000Z third'),
                    ],
                    c2: [
                        frame('stdout', '2026-01-01T00:00:01.000Z second'),
                        frame('stderr', '2026-01-01T00:00:03.000Z fourth'),
                    ],
                },
            })
        )

        expect(page.truncated).toBe(true)
        expect(page.lines.map((line) => line.text)).toEqual([
            'second',
            'third',
            'fourth',
        ])
        expect(page.lines.map((line) => line.containerId)).toEqual([
            'c2',
            'c1',
            'c2',
        ])
    })

    it('reads only the caller deployment and answers empty without reading logs', async () => {
        const logCalls: LogCall[] = []
        const engine = engineOver({
            containers: [
                container({ id: 'c1' }),
                container({
                    id: 'c2',
                    labels: { 'deployer.deployment_id': 'dep-2' },
                }),
                container({ id: 'c3', labels: {} }),
            ],
            framesById: {
                c1: [frame('stdout', 'mine')],
                c2: [frame('stdout', 'not mine')],
            },
            logCalls,
        })

        const page = await run(
            [],
            new RuntimeService.live().logs('dep-1', { limit: 10 }),
            engine
        )
        expect(page.truncated).toBe(false)
        expect(page.lines.map((line) => line.containerId)).toEqual(['c1'])
        expect(logCalls.map((call) => call.id)).toEqual(['c1'])

        const empty = await run(
            [],
            new RuntimeService.live().logs('dep-missing', { limit: 10 }),
            engine
        )
        expect(empty).toEqual({ lines: [], truncated: false })
        expect(logCalls.map((call) => call.id)).toEqual(['c1'])
    })

    it('passes the tail, timestamps and epoch-seconds since to the engine', async () => {
        const logCalls: LogCall[] = []

        await run(
            [],
            new RuntimeService.live().logs('dep-1', {
                limit: 7,
                since: new Date('2026-01-01T00:00:00.999Z'),
            }),
            engineOver({ containers: [container()], logCalls })
        )

        expect(logCalls).toEqual([
            {
                id: 'c1',
                options: {
                    tail: 7,
                    timestamps: true,
                    since: '1767225600',
                },
            },
        ])
    })

    it('derives level from text and stream from the engine framing', async () => {
        const page = await run(
            [],
            new RuntimeService.live().logs('dep-1', { limit: 10 }),
            engineOver({
                containers: [container({ names: [] })],
                framesById: {
                    c1: [
                        frame('stderr', 'WARN slow'),
                        frame('stdout', 'error: boom'),
                        frame('stdout', 'ready'),
                    ],
                },
            })
        )

        expect(page.lines.map((line) => [line.stream, line.level])).toEqual([
            ['stderr', 'warn'],
            ['stdout', 'error'],
            ['stdout', 'info'],
        ])
        // No names on the engine summary: the contract still names the
        // container, falling back to its id.
        expect(page.lines.every((line) => line.containerName === 'c1')).toBe(
            true
        )
    })

    it('streams merged lines with sortable cursor ids, filters and cursor resume', async () => {
        const logCalls: LogCall[] = []
        const engine = engineOver({
            containers: [
                container({ id: 'c1', names: ['one'] }),
                container({ id: 'c2', names: ['two'] }),
            ],
            framesById: {
                c1: [
                    frame('stdout', '2026-01-01T00:00:00.000Z first'),
                    frame('stdout', '2026-01-01T00:00:02.000Z third'),
                ],
                c2: [
                    frame('stdout', '2026-01-01T00:00:01.000Z error second'),
                    frame('stderr', '2026-01-01T00:00:03.000Z warn fourth'),
                ],
            },
            logCalls,
        })
        const service = new RuntimeService.live()

        const lines = await run(
            [],
            Effect.flatMap(
                service.stream('dep-1', {
                    tail: 10,
                    follow: false,
                }),
                (iterable) =>
                    Effect.promise(async () => await collect(iterable))
            ),
            engine
        )
        expect(lines.map((line) => line.text)).toEqual([
            'first',
            'error second',
            'third',
            'warn fourth',
        ])
        expect(lines.map((line) => line.id)).toEqual([
            '2026-01-01T00:00:00.000Z|c1|0',
            '2026-01-01T00:00:01.000Z|c2|0',
            '2026-01-01T00:00:02.000Z|c1|1',
            '2026-01-01T00:00:03.000Z|c2|1',
        ])
        expect(logCalls.map((call) => call.id).sort()).toEqual(['c1', 'c2'])
        expect(
            logCalls.every(
                (call) =>
                    call.options.follow === false &&
                    call.options.timestamps === true &&
                    call.options.tail === 10
            )
        ).toBe(true)

        const afterFirst = lines[0]?.id ?? ''
        logCalls.length = 0
        const resumed = await run(
            [],
            Effect.flatMap(
                service.stream('dep-1', {
                    tail: 10,
                    follow: false,
                    after: afterFirst,
                }),
                (iterable) =>
                    Effect.promise(async () => await collect(iterable))
            ),
            engine
        )
        // Docker since is derived from the cursor timestamp (epoch seconds).
        expect(
            logCalls.every((call) => call.options.since === '1767225600')
        ).toBe(true)
        expect(resumed.map((line) => line.text)).toEqual([
            'error second',
            'third',
            'warn fourth',
        ])

        const filtered = await run(
            [],
            Effect.flatMap(
                service.stream('dep-1', {
                    tail: 10,
                    follow: false,
                    level: 'error',
                    stream: 'stdout',
                }),
                (iterable) =>
                    Effect.promise(async () => await collect(iterable))
            ),
            engine
        )
        expect(filtered.map((line) => line.text)).toEqual(['error second'])
    })

    it('merges live follow streams from multiple containers and ends when they finish', async () => {
        const engine = engineOver({
            containers: [
                container({ id: 'c1', names: ['one'] }),
                container({ id: 'c2', names: ['two'] }),
            ],
            framesById: {
                c1: [frame('stdout', '2026-01-01T00:00:00.000Z one')],
                c2: [frame('stderr', '2026-01-01T00:00:01.000Z two')],
            },
        })
        const lines = await run(
            [],
            Effect.flatMap(
                new RuntimeService.live().stream('dep-1', {
                    tail: 10,
                    follow: true,
                }),
                (iterable) =>
                    Effect.promise(async () => await collect(iterable))
            ),
            engine
        )
        expect(lines.map((line) => line.text).sort()).toEqual(['one', 'two'])
    })

    it('rejects a malformed stream cursor before touching the engine', async () => {
        const logCalls: LogCall[] = []
        const engine = engineOver({ containers: [container()], logCalls })
        const error = await run(
            [],
            Effect.flip(
                new RuntimeService.live().stream('dep-1', {
                    tail: 10,
                    follow: false,
                    after: 'not-a-cursor',
                })
            ),
            engine
        )
        expect(error).toBeInstanceOf(RuntimeLogCursorInvalid)
        expect(logCalls).toHaveLength(0)
    })

    it('ends an empty stream cleanly when the deployment has no containers', async () => {
        const logCalls: LogCall[] = []
        const lines = await run(
            [],
            Effect.flatMap(
                new RuntimeService.live().stream('dep-missing', {
                    tail: 10,
                    follow: false,
                }),
                (iterable) =>
                    Effect.promise(async () => await collect(iterable))
            ),
            engineOver({ containers: [container({ id: 'other' })], logCalls })
        )
        expect(lines).toEqual([])
        expect(logCalls).toHaveLength(0)
    })

    it('uses the engine timestamp when present and the read time otherwise', async () => {
        const before = Date.now()
        const page = await run(
            [],
            new RuntimeService.live().logs('dep-1', { limit: 10 }),
            engineOver({
                containers: [container()],
                framesById: {
                    c1: [
                        frame(
                            'stdout',
                            '2026-05-05T05:05:05.123456789Z stamped'
                        ),
                        frame('stdout', 'unstamped'),
                    ],
                },
            })
        )
        const after = Date.now()

        const stamped = page.lines.find((line) => line.text === 'stamped')
        const plain = page.lines.find((line) => line.text === 'unstamped')
        expect(stamped?.at).toBe('2026-05-05T05:05:05.123Z')
        const plainAt = Date.parse(plain?.at ?? '')
        expect(plainAt).toBeGreaterThanOrEqual(before)
        expect(plainAt).toBeLessThanOrEqual(after)
        // The engine-stamped line sorts before the read-time fallback.
        expect(page.lines.map((line) => line.text)).toEqual([
            'stamped',
            'unstamped',
        ])
    })
})
