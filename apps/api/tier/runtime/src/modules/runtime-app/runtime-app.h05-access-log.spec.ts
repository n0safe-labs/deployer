import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    AccessLogQuery,
    AccessLogSource,
} from '@deployer/runtime-app-contracts/modules/access-log/index'

import {
    RuntimeAppAccessLogRepository,
    type RuntimeAppAccessLogFilters,
    type RuntimeAppAccessLogRepositoryShape,
    type RuntimeAppAccessLogRow,
} from './runtime-app.access-log.repository'
import { RuntimeAppAccessLogService } from './runtime-app.access-log.service'
import {
    RuntimeAccessLogAdapters,
    createDockerAccessLogAdapter,
    createKubernetesAccessLogAdapter,
    createNomadAccessLogAdapter,
    createTraefikAccessLogAdapter,
    liveKubernetesAccessLogRuntime,
    liveNomadAccessLogRuntime,
    type AccessLogSourceAdapter,
    type DockerAccessLogContainer,
    type DockerAccessLogPort,
    type KubernetesAccessLogRuntime,
    type NomadAccessLogRuntime,
} from './runtime-app.h05-access-log.adapters'
import {
    RuntimeAccessLogRepository,
    accessLogEventToInsert,
    type RuntimeAccessLogRepositoryShape,
    type RuntimeAccessLogSourceRunInsert,
    type RuntimeAccessLogSourceStateSave,
} from './runtime-app.h05-access-log.repository'
import {
    RUNTIME_ACCESS_LOG_COLLECTOR_DEFAULT_INTERVAL_MS,
    RUNTIME_ACCESS_LOG_SOURCES,
    buildAccessLogSourceInfos,
    resolveRuntimeAccessLogCollectorConfig,
    type RuntimeAccessLogCollectorConfig,
} from './runtime-app.h05-access-log.rules'
import {
    RuntimeAccessLogDrainPort,
    RuntimeAccessLogService,
    type RuntimeAccessLogDrainPortShape,
} from './runtime-app.h05-access-log.service'
import { RuntimeAccessLogCollectorWorker } from './runtime-app.h05-access-log.worker'

const NOW = new Date('2026-12-16T10:00:00.000Z')
const CONFIG = resolveRuntimeAccessLogCollectorConfig({
    RUNTIME_ACCESS_LOG_KUBERNETES_NAMESPACE: 'deployer',
})

const TRAEFIK_LINE = JSON.stringify({
    StartUTC: '2026-12-16T09:59:00.000Z',
    RequestMethod: 'GET',
    RequestHost: 'api.example.com',
    RequestPath: '/a?token=secret',
    DownstreamStatus: 200,
    Duration: 5_000_000,
    DownstreamContentSize: 10,
})

function dockerPort(
    overrides: Partial<DockerAccessLogPort> = {}
): DockerAccessLogPort {
    return {
        listContainers: async () => {
            await Promise.resolve()
            return []
        },
        readContainerLogs: async () => {
            await Promise.resolve()
            return ''
        },
        ...overrides,
    }
}

function collection(
    adapter: AccessLogSourceAdapter,
    overrides: Partial<{
        readonly now: Date
        readonly since: Date
        readonly config: RuntimeAccessLogCollectorConfig
    }> = {}
) {
    return adapter.collectOnce({
        now: overrides.now ?? NOW,
        since: overrides.since ?? new Date(NOW.getTime() - 60_000),
        config: overrides.config ?? CONFIG,
        maxLines: 100,
        maxBytes: 64 * 1024,
    })
}

describe('H05 access-log adapters', () => {
    it('collects Traefik JSON and refuses disabled/non-JSON ingress', async () => {
        const ingress: DockerAccessLogContainer = {
            id: 'traefik-1',
            name: 'traefik',
            image: 'traefik:v3',
            labels: { 'deployer.platform.role': 'ingress' },
        }
        const adapter = createTraefikAccessLogAdapter({
            docker: dockerPort({
                listContainers: async () => {
                    await Promise.resolve()
                    return [ingress]
                },
                inspectContainer: async () => {
                    await Promise.resolve()
                    return {
                        Args: ['--accesslog=true', '--accesslog.format=json'],
                    }
                },
                readContainerLogs: async () => {
                    await Promise.resolve()
                    return `${TRAEFIK_LINE}\nINFO started`
                },
            }),
        })
        const success = await collection(adapter)
        expect(success).toMatchObject({
            status: 'succeeded',
            parsed: 1,
            malformed: 1,
        })
        expect(success.events[0]).toMatchObject({
            source: 'traefik',
            path: '/a',
        })

        const disabled = await collection(
            createTraefikAccessLogAdapter({
                docker: dockerPort({
                    listContainers: async () => {
                        await Promise.resolve()
                        return [ingress]
                    },
                    inspectContainer: async () => {
                        await Promise.resolve()
                        return {
                            Args: ['--accesslog=false'],
                        }
                    },
                }),
            })
        )
        expect(disabled).toMatchObject({
            status: 'refused',
            refusalReason: 'traefik_access_log_unconfigured',
            dependency: 'traefik-access-log',
        })
        expect(disabled.manualPath).toContain('--accesslog')

        const missing = await collection(
            createTraefikAccessLogAdapter({ docker: dockerPort() })
        )
        expect(missing).toMatchObject({
            status: 'refused',
            refusalReason: 'traefik_ingress_not_found',
        })
    })

    it('collects labelled Docker containers, partial on one failure, refuses when unconfigured', async () => {
        const combined =
            '203.0.113.10 - - [10/Oct/2000:13:55:36 -0700] "GET /b HTTP/1.1" 200 5 "-" "-"'
        const container: DockerAccessLogContainer = {
            id: 'c1',
            name: 'nginx',
            image: 'nginx',
            labels: {
                'deployer.access_log': 'true',
                'deployer.access_log.format': 'combined',
            },
        }
        const second: DockerAccessLogContainer = {
            id: 'c2',
            name: 'caddy',
            image: 'caddy',
            labels: { 'deployer.access_log': 'true' },
        }
        const adapter = createDockerAccessLogAdapter({
            docker: dockerPort({
                listContainers: async (input) => {
                    await Promise.resolve()
                    return input.labels?.includes('deployer.access_log=true')
                        ? [container, second]
                        : []
                },
                readContainerLogs: async (id) => {
                    await Promise.resolve()
                    if (id === 'c2') throw new Error('read failed')
                    return combined
                },
            }),
        })
        const partial = await collection(adapter)
        expect(partial).toMatchObject({
            status: 'partial',
            parsed: 1,
            error: 'read failed',
        })
        expect(partial.events[0]?.source).toBe('docker')

        const failed = await collection(
            createDockerAccessLogAdapter({
                docker: dockerPort({
                    listContainers: async () => {
                        await Promise.resolve()
                        return [container]
                    },
                    readContainerLogs: () => Promise.reject(new Error('down')),
                }),
            })
        )
        expect(failed).toMatchObject({
            status: 'failed',
            reason: 'docker_log_read_failed',
        })

        const refused = await collection(
            createDockerAccessLogAdapter({ docker: dockerPort() })
        )
        expect(refused).toMatchObject({
            status: 'refused',
            refusalReason: 'docker_access_log_source_unconfigured',
            dependency: 'docker-engine',
        })
        expect(refused.manualPath).toContain('deployer.access_log=true')
    })

    it('collects Kubernetes pods, reports partial failures and typed config refusals', async () => {
        const config = {
            apiUrl: 'https://k8s.example.com',
            token: 'token',
            caCert: null,
            namespace: 'deployer',
            routeBaseUrl: null,
        }
        const runtime: KubernetesAccessLogRuntime = {
            resolve: async () => {
                await Promise.resolve()
                return {
                    ok: true,
                    config,
                    namespace: 'deployer',
                }
            },
            listPods: async () => {
                await Promise.resolve()
                return [{ name: 'ingress-1' }, { name: 'ingress-2' }]
            },
            getPodLogs: async (_config, _namespace, pod) => {
                await Promise.resolve()
                if (pod === 'ingress-2') throw new Error('pod gone')
                return TRAEFIK_LINE
            },
        }
        const adapter = createKubernetesAccessLogAdapter({ runtime })
        const partial = await collection(adapter)
        expect(partial).toMatchObject({
            status: 'partial',
            parsed: 1,
            error: 'pod gone',
        })
        expect(partial.events[0]?.source).toBe('kubernetes')

        const refused = await collection(
            createKubernetesAccessLogAdapter({
                runtime: {
                    ...runtime,
                    resolve: async () => {
                        await Promise.resolve()
                        return {
                            ok: false,
                            reason: 'kubernetes_namespace_unconfigured',
                            dependency: 'kubernetes-namespace',
                            manualPath: 'Set namespace',
                        }
                    },
                },
            })
        )
        expect(refused).toMatchObject({
            status: 'refused',
            refusalReason: 'kubernetes_namespace_unconfigured',
            dependency: 'kubernetes-namespace',
            manualPath: 'Set namespace',
        })

        const liveMissingNamespace = await liveKubernetesAccessLogRuntime({
            env: {},
        }).resolve({ env: {}, namespace: null })
        expect(liveMissingNamespace).toMatchObject({
            ok: false,
            dependency: 'kubernetes-namespace',
        })
        const liveMissingCreds = await liveKubernetesAccessLogRuntime({
            env: {},
        }).resolve({
            env: { RUNTIME_ACCESS_LOG_KUBERNETES_NAMESPACE: 'deployer' },
            namespace: 'deployer',
        })
        expect(liveMissingCreds).toMatchObject({
            ok: false,
            dependency: 'kubernetes-cluster',
        })
        const liveOk = await liveKubernetesAccessLogRuntime({
            env: {},
            fetchImpl: async () => {
                await Promise.resolve()
                return new Response('ok')
            },
            readFileImpl: async () => {
                await Promise.resolve()
                return null
            },
        }).resolve({
            env: {
                RUNTIME_ACCESS_LOG_KUBERNETES_NAMESPACE: 'deployer',
                KUBERNETES_API_URL: 'https://k8s.example.com',
                KUBERNETES_TOKEN: 'token',
            },
            namespace: 'deployer',
        })
        expect(liveOk).toMatchObject({ ok: true, namespace: 'deployer' })
    })

    it('collects Nomad allocations and reports missing Nomad config/token refusals', async () => {
        const runtime: NomadAccessLogRuntime = {
            resolve: async () => {
                await Promise.resolve()
                return {
                    ok: true,
                    config: {
                        address: 'http://nomad:4646',
                        token: 'token',
                        namespace: null,
                        datacenter: 'dc1',
                        routeBaseUrl: null,
                    },
                }
            },
            listAllocations: async () => {
                await Promise.resolve()
                return [
                    { id: 'alloc-1', task: 'ingress' },
                    { id: 'alloc-2', task: 'ingress' },
                ]
            },
            logs: async (_config, id) => {
                await Promise.resolve()
                if (id === 'alloc-2') throw new Error('alloc gone')
                return TRAEFIK_LINE
            },
        }
        const adapter = createNomadAccessLogAdapter({ runtime })
        const partial = await collection(adapter)
        expect(partial).toMatchObject({
            status: 'partial',
            parsed: 1,
            error: 'alloc gone',
        })
        expect(partial.events[0]?.source).toBe('nomad')

        const missingAddr = await liveNomadAccessLogRuntime().resolve({
            env: {},
        })
        expect(missingAddr).toMatchObject({
            ok: false,
            dependency: 'NOMAD_ADDR',
        })
        const missingToken = await liveNomadAccessLogRuntime().resolve({
            env: { NOMAD_ADDR: 'http://nomad:4646' },
        })
        expect(missingToken).toMatchObject({
            ok: false,
            dependency: 'NOMAD_TOKEN',
        })
        const fetched = liveNomadAccessLogRuntime({
            fetchImpl: async (input) => {
                await Promise.resolve()
                if (input.includes('/v1/jobs')) {
                    return new Response(JSON.stringify([{ ID: 'ingress' }]))
                }
                if (input.includes('/allocations')) {
                    return new Response(
                        JSON.stringify([
                            {
                                ID: 'alloc-1',
                                ClientStatus: 'running',
                                TaskStates: { ingress: {} },
                            },
                        ])
                    )
                }
                return new Response(TRAEFIK_LINE)
            },
        })
        const liveResolved = await fetched.resolve({
            env: {
                NOMAD_ADDR: 'http://nomad:4646',
                NOMAD_TOKEN: 'token',
            },
        })
        expect(liveResolved.ok).toBe(true)
        if (liveResolved.ok) {
            const allocations = await fetched.listAllocations(
                liveResolved.config
            )
            expect(allocations).toEqual([
                {
                    id: 'alloc-1',
                    task: 'ingress',
                    jobId: 'ingress',
                    namespace: null,
                },
            ])
            await expect(
                fetched.logs(liveResolved.config, 'alloc-1', 'ingress', {
                    tailLines: 10,
                })
            ).resolves.toContain('RequestMethod')
        }
    })
})

class FakeSourceRepository implements RuntimeAccessLogRepositoryShape {
    readonly inserts: ReturnType<typeof accessLogEventToInsert>[] = []
    readonly states = new Map<
        AccessLogSource,
        RuntimeAccessLogSourceStateSave
    >()
    readonly runs: RuntimeAccessLogSourceRunInsert[] = []
    leases = new Map<AccessLogSource, string>()
    duplicateAll = false

    async insertEvents(
        events: readonly ReturnType<typeof accessLogEventToInsert>[]
    ): Promise<number> {
        await Promise.resolve()
        this.inserts.push(...events)
        return this.duplicateAll ? 0 : events.length
    }
    async listSourceStates() {
        await Promise.resolve()
        return [...this.states.values()].map((state) => ({
            source: state.source,
            enabled: state.enabled,
            lastRunAt: state.lastRunAt,
            lastSuccessAt: state.lastSuccessAt,
            lastError: state.lastError,
            refusalReason: state.refusalReason,
            dependency: state.dependency,
            manualPath: state.manualPath,
            cursor: state.cursor,
            leaseOwner: null,
            leaseExpiresAt: null,
            updatedAt: state.now,
        }))
    }
    async getSourceState(source: AccessLogSource) {
        await Promise.resolve()
        const state = this.states.get(source)
        if (state === undefined) return null
        return {
            source: state.source,
            enabled: state.enabled,
            lastRunAt: state.lastRunAt,
            lastSuccessAt: state.lastSuccessAt,
            lastError: state.lastError,
            refusalReason: state.refusalReason,
            dependency: state.dependency,
            manualPath: state.manualPath,
            cursor: state.cursor,
            leaseOwner: null,
            leaseExpiresAt: null,
            updatedAt: state.now,
        }
    }
    async claimSourceLease(input: {
        readonly source: AccessLogSource
        readonly owner: string
    }) {
        await Promise.resolve()
        if (this.leases.has(input.source)) return false
        this.leases.set(input.source, input.owner)
        return true
    }
    async releaseSourceLease(input: { readonly source: AccessLogSource }) {
        await Promise.resolve()
        this.leases.delete(input.source)
    }
    async saveSourceState(input: RuntimeAccessLogSourceStateSave) {
        await Promise.resolve()
        this.states.set(input.source, input)
    }
    async insertSourceRun(input: RuntimeAccessLogSourceRunInsert) {
        await Promise.resolve()
        this.runs.push(input)
        return {
            ...input,
            id: `run-${String(this.runs.length)}`,
            createdAt: NOW,
        }
    }
    async countEventsBySource() {
        await Promise.resolve()
        return {}
    }
}

function fakeAdapter(
    source: AccessLogSource,
    result: Awaited<ReturnType<AccessLogSourceAdapter['collectOnce']>>
): AccessLogSourceAdapter {
    return {
        source,
        collectOnce: async () => {
            await Promise.resolve()
            return result
        },
    }
}

function adaptersWith(
    overrides: Partial<Record<AccessLogSource, AccessLogSourceAdapter>>
) {
    const base = Object.fromEntries(
        RUNTIME_ACCESS_LOG_SOURCES.map((source) => [
            source,
            fakeAdapter(source, {
                status: 'succeeded',
                events: [],
                parsed: 0,
                malformed: 0,
                skipped: 0,
                bytesRead: 0,
                truncated: false,
                reason: null,
                error: null,
                refusalReason: null,
                dependency: null,
                manualPath: null,
            }),
        ])
    ) as Record<AccessLogSource, AccessLogSourceAdapter>
    return { adapters: { ...base, ...overrides } }
}

function collect(
    source: AccessLogSource,
    repo: FakeSourceRepository,
    adapters: ReturnType<typeof adaptersWith>,
    drainPort?: RuntimeAccessLogDrainPortShape,
    config: RuntimeAccessLogCollectorConfig = CONFIG
) {
    const service = new RuntimeAccessLogService.live({
        now: () => NOW,
    })
    let context = Context.empty().pipe(
        Context.add(RuntimeAccessLogRepository, repo),
        Context.add(RuntimeAccessLogAdapters, adapters)
    )
    if (drainPort !== undefined) {
        context = Context.add(RuntimeAccessLogDrainPort, drainPort)(context)
    }
    return Effect.runPromise(
        service
            .collectSource(source, { now: NOW, config, leaseOwner: 'worker-1' })
            .pipe(Effect.provide(context))
    )
}

describe('H05 access-log collector service/worker', () => {
    it('persists source-tagged events, updates state/runs and reports missing drain honestly', async () => {
        const repo = new FakeSourceRepository()
        const event = await createTraefikAccessLogAdapter({
            docker: dockerPort({
                listContainers: async () => {
                    await Promise.resolve()
                    return [
                        {
                            id: 't1',
                            image: 'traefik',
                            labels: { 'deployer.platform.role': 'ingress' },
                        },
                    ]
                },
                readContainerLogs: async () => {
                    await Promise.resolve()
                    return TRAEFIK_LINE
                },
            }),
        }).collectOnce({
            now: NOW,
            since: new Date(NOW.getTime() - 60_000),
            config: CONFIG,
            maxLines: 10,
            maxBytes: 64 * 1024,
        })
        const result = await collect(
            'traefik',
            repo,
            adaptersWith({ traefik: fakeAdapter('traefik', event) })
        )
        expect(result).toMatchObject({
            source: 'traefik',
            status: 'succeeded',
            parsed: 1,
            persisted: 1,
            skipped: 0,
            refusal: null,
        })
        expect(result.drain).toMatchObject({
            configured: false,
            dependency: 'log-drains',
            enqueued: 0,
        })
        expect(result.drain.manualPath).toBeTruthy()
        expect(repo.inserts[0]).toMatchObject({
            source: 'traefik',
            host: 'api.example.com',
            path: '/a',
        })
        expect(repo.states.get('traefik')).toMatchObject({
            enabled: true,
            lastSuccessAt: NOW,
            lastError: null,
            refusalReason: null,
        })
        expect(repo.runs[0]).toMatchObject({
            source: 'traefik',
            status: 'succeeded',
            parsed: 1,
            persisted: 1,
        })
        expect(repo.leases.size).toBe(0)
    })

    it('records refusal state/run honestly and never persists or fakes events', async () => {
        const repo = new FakeSourceRepository()
        const refused = await collect(
            'kubernetes',
            repo,
            adaptersWith({
                kubernetes: fakeAdapter('kubernetes', {
                    status: 'refused',
                    events: [],
                    parsed: 0,
                    malformed: 0,
                    skipped: 0,
                    bytesRead: 0,
                    truncated: false,
                    reason: 'kubernetes_namespace_unconfigured',
                    error: null,
                    refusalReason: 'kubernetes_namespace_unconfigured',
                    dependency: 'kubernetes-namespace',
                    manualPath: 'Set RUNTIME_ACCESS_LOG_KUBERNETES_NAMESPACE',
                }),
            })
        )
        expect(refused).toMatchObject({
            status: 'refused',
            refusal: {
                reason: 'kubernetes_namespace_unconfigured',
                dependency: 'kubernetes-namespace',
            },
            persisted: 0,
        })
        expect(repo.inserts).toHaveLength(0)
        expect(repo.states.get('kubernetes')).toMatchObject({
            refusalReason: 'kubernetes_namespace_unconfigured',
            dependency: 'kubernetes-namespace',
        })
        expect(repo.runs[0]).toMatchObject({
            status: 'refused',
            refusalReason: 'kubernetes_namespace_unconfigured',
        })
    })

    it('emits to the optional drain port and counts duplicate fingerprints as skipped', async () => {
        const repo = new FakeSourceRepository()
        const recorded: unknown[] = []
        const result = await collect(
            'docker',
            repo,
            adaptersWith({
                docker: fakeAdapter('docker', {
                    status: 'succeeded',
                    events: [
                        {
                            source: 'docker',
                            occurredAt: NOW,
                            method: 'GET',
                            hostname: 'api.example.com',
                            path: '/',
                            status: 200,
                            statusClass: '2xx',
                            durationMs: 1,
                            bytes: 1,
                            clientAddress: null,
                            upstream: null,
                            service: null,
                            requestId: null,
                            router: null,
                            entryPoint: null,
                            fingerprint: 'fp-1',
                        },
                    ],
                    parsed: 1,
                    malformed: 0,
                    skipped: 0,
                    bytesRead: 100,
                    truncated: false,
                    reason: null,
                    error: null,
                    refusalReason: null,
                    dependency: null,
                    manualPath: null,
                }),
            }),
            {
                record: (records) => {
                    recorded.push(...records)
                },
            }
        )
        expect(result.drain).toMatchObject({ configured: true, enqueued: 1 })
        expect(recorded).toHaveLength(1)
        expect(repo.states.get('docker')?.lastSuccessAt).toEqual(NOW)

        repo.duplicateAll = true
        const duplicates = await collect(
            'docker',
            repo,
            adaptersWith({
                docker: fakeAdapter('docker', {
                    status: 'succeeded',
                    events: [
                        {
                            source: 'docker',
                            occurredAt: NOW,
                            method: 'GET',
                            hostname: 'api.example.com',
                            path: '/',
                            status: 200,
                            statusClass: '2xx',
                            durationMs: 1,
                            bytes: 1,
                            clientAddress: null,
                            upstream: null,
                            service: null,
                            requestId: null,
                            router: null,
                            entryPoint: null,
                            fingerprint: 'fp-1',
                        },
                    ],
                    parsed: 1,
                    malformed: 0,
                    skipped: 0,
                    bytesRead: 100,
                    truncated: false,
                    reason: null,
                    error: null,
                    refusalReason: null,
                    dependency: null,
                    manualPath: null,
                }),
            })
        )
        expect(duplicates).toMatchObject({ persisted: 0, skipped: 1 })
    })

    it('runs a sleep-first worker tick across enabled sources and catches per-source errors', async () => {
        expect(resolveRuntimeAccessLogCollectorConfig({})).toMatchObject({
            enabled: true,
            intervalMs: RUNTIME_ACCESS_LOG_COLLECTOR_DEFAULT_INTERVAL_MS,
        })
        const repo = new FakeSourceRepository()
        const adapters = adaptersWith({
            traefik: fakeAdapter('traefik', {
                status: 'succeeded',
                events: [],
                parsed: 0,
                malformed: 0,
                skipped: 0,
                bytesRead: 0,
                truncated: false,
                reason: null,
                error: null,
                refusalReason: null,
                dependency: null,
                manualPath: null,
            }),
            docker: {
                source: 'docker',
                collectOnce: () => Promise.reject(new Error('boom')),
            },
        })
        const service = new RuntimeAccessLogService.live({ now: () => NOW })
        const worker = new RuntimeAccessLogCollectorWorker.live({
            env: {
                RUNTIME_ACCESS_LOG_TRAEFIK_ENABLED: 'true',
                RUNTIME_ACCESS_LOG_DOCKER_ENABLED: 'true',
                RUNTIME_ACCESS_LOG_KUBERNETES_ENABLED: 'false',
                RUNTIME_ACCESS_LOG_NOMAD_ENABLED: 'false',
            },
            now: () => NOW,
            workerId: 'worker-1',
        })
        const context = Context.empty().pipe(
            Context.add(RuntimeAccessLogRepository, repo),
            Context.add(RuntimeAccessLogAdapters, adapters),
            Context.add(RuntimeAccessLogService, service)
        )
        const result = await Effect.runPromise(
            worker.tick({ now: NOW }).pipe(Effect.provide(context))
        )
        expect(result.ran).toBe(true)
        expect(result.results.map((entry) => entry.source)).toEqual([
            'traefik',
            'docker',
        ])
        expect(result.results[0]?.status).toBe('succeeded')
        expect(result.results[1]?.status).toBe('failed')
    })
})

class FakeQueryRepository implements RuntimeAppAccessLogRepositoryShape {
    constructor(
        private state: {
            ownedHosts: string[]
            rows: RuntimeAppAccessLogRow[]
            states?: import('./runtime-app.h05-access-log.rules').AccessLogSourceStateLike[]
            counts?: Partial<Record<AccessLogSource, number>>
        }
    ) {}
    async ownedHosts() {
        await Promise.resolve()
        return this.state.ownedHosts
    }
    private matches(
        row: RuntimeAppAccessLogRow,
        filters: RuntimeAppAccessLogFilters
    ) {
        if (row.occurredAt < filters.from || row.occurredAt > filters.to)
            return false
        if (
            filters.source !== undefined &&
            filters.source !== 'all' &&
            row.source !== filters.source
        )
            return false
        const host = row.host.toLowerCase()
        return (
            filters.exactHosts.includes(host) ||
            filters.wildcardSuffixes.some((suffix) =>
                host.endsWith(`.${suffix}`)
            )
        )
    }
    async countEvents(filters: RuntimeAppAccessLogFilters) {
        await Promise.resolve()
        return this.state.rows.filter((row) => this.matches(row, filters))
            .length
    }
    async listEvents(filters: RuntimeAppAccessLogFilters, limit: number) {
        await Promise.resolve()
        return this.state.rows
            .filter((row) => this.matches(row, filters))
            .sort(
                (left, right) =>
                    right.occurredAt.getTime() - left.occurredAt.getTime() ||
                    right.id.localeCompare(left.id)
            )
            .slice(0, limit)
    }
    async listSourceStates() {
        await Promise.resolve()
        return this.state.states ?? []
    }
    async countEventsBySource() {
        await Promise.resolve()
        return this.state.counts ?? {}
    }
}

const claims = {
    v: 1 as const,
    kind: 'workload-delegation' as const,
    aud: 'runtime' as const,
    sub: 'wl_api',
    serviceId: 'svc_api',
    deploymentId: 'dep',
    node: 'node-a',
    projectId: 'prj',
    organizationId: 'org',
    environment: 'production',
    environmentId: 'env',
    scopes: ['identity' as const],
    act: 'node-agent' as const,
    jti: 'jti',
    requestId: 'req',
    traceparent: null,
    iat: 0,
    exp: 0,
}

describe('H05 access-log query source filter and source info', () => {
    it('filters events by source and aggregates honest source statuses', async () => {
        const states = [
            {
                source: 'docker' as const,
                enabled: true,
                lastRunAt: NOW,
                lastSuccessAt: NOW,
                lastError: null,
                refusalReason: null,
                dependency: null,
                manualPath: null,
            },
            {
                source: 'kubernetes' as const,
                enabled: true,
                lastRunAt: NOW,
                lastSuccessAt: null,
                lastError: null,
                refusalReason: 'kubernetes_namespace_unconfigured',
                dependency: 'kubernetes-namespace',
                manualPath: 'Set env',
            },
        ]
        const repo = new FakeQueryRepository({
            ownedHosts: ['api.example.com'],
            states,
            counts: { traefik: 1, docker: 2 },
            rows: [
                {
                    id: '00000000-0000-4000-8000-000000000001',
                    occurredAt: new Date(NOW.getTime() - 60_000),
                    method: 'GET',
                    host: 'api.example.com',
                    path: '/traefik',
                    status: 200,
                    statusClass: '2xx',
                    durationMs: 5,
                    bytes: 10,
                    source: 'traefik',
                },
                {
                    id: '00000000-0000-4000-8000-000000000002',
                    occurredAt: new Date(NOW.getTime() - 30_000),
                    method: 'POST',
                    host: 'api.example.com',
                    path: '/docker',
                    status: 201,
                    statusClass: '2xx',
                    durationMs: 7,
                    bytes: 20,
                    source: 'docker',
                },
            ],
        })
        const service = new RuntimeAppAccessLogService.live({
            now: () => NOW,
        })
        const query: AccessLogQuery = {
            window: '1h',
            limit: 100,
            source: 'docker',
        }
        const context = Context.empty().pipe(
            Context.add(RuntimeAppAccessLogRepository, repo)
        )
        const response = await Effect.runPromise(
            service.query(claims, query).pipe(Effect.provide(context))
        )
        expect(response.totalRequests).toBe(1)
        expect(response.events.map((event) => event.path)).toEqual(['/docker'])
        expect(response.sources).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    source: 'docker',
                    available: true,
                    status: 'available',
                }),
                expect.objectContaining({
                    source: 'kubernetes',
                    available: false,
                    status: 'refused',
                    dependency: 'kubernetes-namespace',
                    manualPath: 'Set env',
                }),
                expect.objectContaining({
                    source: 'traefik',
                    available: true,
                    status: 'available',
                    eventCount: 1,
                }),
            ])
        )
    })

    it('reports traefik refused when no hosts are configured and not_checked otherwise', async () => {
        const service = new RuntimeAppAccessLogService.live({ now: () => NOW })
        const emptyRepo = new FakeQueryRepository({
            ownedHosts: [],
            rows: [],
        })
        const context = Context.empty().pipe(
            Context.add(RuntimeAppAccessLogRepository, emptyRepo)
        )
        const response = await Effect.runPromise(
            service.sources(claims).pipe(Effect.provide(context))
        )
        expect(response.sources).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    source: 'traefik',
                    available: false,
                    status: 'refused',
                    reason: 'access_log_source_unconfigured',
                }),
                expect.objectContaining({
                    source: 'docker',
                    available: false,
                    status: 'not_checked',
                }),
            ])
        )
        expect(
            buildAccessLogSourceInfos({
                states: [],
                eventCounts: {},
                ownedHostsConfigured: true,
            })
        ).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    source: 'traefik',
                    status: 'not_checked',
                    available: false,
                }),
            ])
        )
    })
})
