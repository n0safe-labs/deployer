import { Context, Effect } from 'effect'

import {
    resolveNomadClusterConfig,
    type NomadEnvReader,
    type NomadClusterConfig,
} from '../runners/nomad/nomad-cluster-config'
import { RunnerEnvPort } from '../runners/runners.ports'
import {
    KubernetesClusterRegistry,
    type KubernetesClusterRegistryRequirements,
} from '../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import type { KubernetesClusterConfig } from '../runners/kubernetes/kubernetes-cluster-config'

import {
    dependencyMissing,
    KUBERNETES_MANUAL_PATH,
    NOMAD_MANUAL_PATH,
    upstreamFailed,
    type ScheduleExecutorDependencyMissing,
    type ScheduleExecutorProvider,
    type ScheduleExecutorUpstreamFailed,
} from './schedule-executor.errors'

type KubernetesRequestInit = RequestInit & {
    readonly tls?: { readonly ca?: string }
}

export type KubernetesScheduleFetch = (
    input: string,
    init?: KubernetesRequestInit
) => Promise<Response>

export type NomadScheduleFetch = (
    input: string,
    init?: RequestInit
) => Promise<Response>

export type NomadExecutorConfig = NomadClusterConfig & {
    readonly token: string
}

type FetchedResponse = {
    readonly ok: boolean
    readonly status: number
    readonly text: string
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function responseDetail(text: string): string {
    const trimmed = text.trim()
    return trimmed === '' ? '' : `: ${trimmed.slice(0, 500)}`
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function errorOf(
    provider: ScheduleExecutorProvider,
    operation: string,
    status: number | null,
    path: string,
    detail: string
): ScheduleExecutorUpstreamFailed {
    const prefix = provider === 'kubernetes' ? 'Kubernetes API' : 'Nomad API'
    return upstreamFailed({
        provider,
        operation,
        status,
        reason: `${prefix} ${operation} ${path} failed${status === null ? '' : ` with HTTP ${String(status)}`}${detail}`,
    })
}

function parseObjectBody(
    provider: ScheduleExecutorProvider,
    operation: string,
    path: string,
    status: number,
    text: string
): Effect.Effect<
    Record<string, unknown> | null,
    ScheduleExecutorUpstreamFailed
> {
    if (text.trim() === '') return Effect.succeed(null)
    try {
        const parsed: unknown = JSON.parse(text)
        if (parsed === null) return Effect.succeed(null)
        const record = asRecord(parsed)
        if (record === null) {
            return Effect.fail(
                errorOf(
                    provider,
                    operation,
                    status,
                    path,
                    ' returned a non-object JSON body'
                )
            )
        }
        return Effect.succeed(record)
    } catch {
        return Effect.fail(
            errorOf(provider, operation, status, path, ' returned invalid JSON')
        )
    }
}

function parseArrayBody(
    provider: ScheduleExecutorProvider,
    operation: string,
    path: string,
    status: number,
    text: string
): Effect.Effect<Record<string, unknown>[], ScheduleExecutorUpstreamFailed> {
    if (text.trim() === '') return Effect.succeed([])
    try {
        const parsed: unknown = JSON.parse(text)
        if (!Array.isArray(parsed)) {
            return Effect.fail(
                errorOf(
                    provider,
                    operation,
                    status,
                    path,
                    ' returned a non-array JSON body'
                )
            )
        }
        return Effect.succeed(
            parsed.filter(
                (item): item is Record<string, unknown> =>
                    typeof item === 'object' && item !== null
            )
        )
    } catch {
        return Effect.fail(
            errorOf(provider, operation, status, path, ' returned invalid JSON')
        )
    }
}

/**
 * Dedicated Kubernetes batch/v1 API adapter. It reuses the runner's resolved
 * cluster config shape (apiUrl/token/caCert/namespace) and sends the real
 * CronJob/Job requests: server-side apply for CronJob, merge patch for
 * suspend/resume, POST Job for trigger-now, GET for status sync.
 */
export class KubernetesScheduleApi {
    private readonly fetchImpl: KubernetesScheduleFetch

    constructor(
        options: { readonly fetchImpl?: KubernetesScheduleFetch } = {}
    ) {
        this.fetchImpl = options.fetchImpl ?? fetch
    }

    private send(
        config: KubernetesClusterConfig,
        method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
        path: string,
        options: {
            readonly body?: Record<string, unknown>
            readonly contentType?: string
        } = {}
    ): Effect.Effect<FetchedResponse, ScheduleExecutorUpstreamFailed> {
        const apiUrl = config.apiUrl.replace(/\/+$/, '')
        const url = `${apiUrl}${path}`
        const init: KubernetesRequestInit = {
            method,
            headers: {
                Accept: 'application/json',
                Authorization: `Bearer ${config.token}`,
                ...(options.body === undefined
                    ? {}
                    : {
                          'Content-Type':
                              options.contentType ?? 'application/json',
                      }),
            },
            ...(options.body === undefined
                ? {}
                : { body: JSON.stringify(options.body) }),
            ...(config.caCert === null ? {} : { tls: { ca: config.caCert } }),
        }
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const response = await this.fetchImpl(url, init)
                return {
                    ok: response.ok,
                    status: response.status,
                    text: await response.text(),
                }
            },
            catch: (error) =>
                errorOf(
                    'kubernetes',
                    `${method} ${path.split('?')[0] ?? path}`,
                    null,
                    path,
                    `: ${errorMessage(error)}`
                ),
        })
    }

    private fail(
        method: string,
        path: string,
        response: FetchedResponse
    ): ScheduleExecutorUpstreamFailed {
        return errorOf(
            'kubernetes',
            `${method} ${path.split('?')[0] ?? path}`,
            response.status,
            path,
            responseDetail(response.text)
        )
    }

    applyCronJob(
        config: KubernetesClusterConfig,
        namespace: string,
        name: string,
        manifest: Record<string, unknown>
    ): Effect.Effect<
        {
            readonly uid: string | null
            readonly name: string
            readonly resourceVersion: string | null
            readonly body: Record<string, unknown> | null
        },
        ScheduleExecutorUpstreamFailed
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `/apis/batch/v1/namespaces/${encodeURIComponent(namespace)}/cronjobs/${encodeURIComponent(name)}?fieldManager=deployer-schedule-executor&force=true`
            const response = yield* this.send(config, 'PATCH', path, {
                body: manifest,
                contentType: 'application/apply-patch+yaml',
            })
            if (!response.ok) {
                return yield* Effect.fail(this.fail('PATCH', path, response))
            }
            const body = yield* parseObjectBody(
                'kubernetes',
                `PATCH ${path.split('?')[0] ?? path}`,
                path,
                response.status,
                response.text
            )
            const metadata = asRecord(body?.metadata)
            return {
                uid: typeof metadata?.uid === 'string' ? metadata.uid : null,
                name: typeof metadata?.name === 'string' ? metadata.name : name,
                resourceVersion:
                    typeof metadata?.resourceVersion === 'string'
                        ? metadata.resourceVersion
                        : null,
                body,
            }
        })
    }

    getCronJob(
        config: KubernetesClusterConfig,
        namespace: string,
        name: string
    ): Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `/apis/batch/v1/namespaces/${encodeURIComponent(namespace)}/cronjobs/${encodeURIComponent(name)}`
            const response = yield* this.send(config, 'GET', path)
            if (!response.ok) {
                if (response.status === 404) return null
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            return yield* parseObjectBody(
                'kubernetes',
                `GET ${path}`,
                path,
                response.status,
                response.text
            )
        })
    }

    setCronJobSuspend(
        config: KubernetesClusterConfig,
        namespace: string,
        name: string,
        suspend: boolean
    ): Effect.Effect<Record<string, unknown>, ScheduleExecutorUpstreamFailed> {
        return Effect.gen({ self: this }, function* () {
            const path = `/apis/batch/v1/namespaces/${encodeURIComponent(namespace)}/cronjobs/${encodeURIComponent(name)}`
            const response = yield* this.send(config, 'PATCH', path, {
                body: { spec: { suspend } },
                contentType: 'application/merge-patch+json',
            })
            if (!response.ok) {
                return yield* Effect.fail(this.fail('PATCH', path, response))
            }
            const body = yield* parseObjectBody(
                'kubernetes',
                `PATCH ${path}`,
                path,
                response.status,
                response.text
            )
            return body ?? {}
        })
    }

    deleteCronJob(
        config: KubernetesClusterConfig,
        namespace: string,
        name: string
    ): Effect.Effect<void, ScheduleExecutorUpstreamFailed> {
        return Effect.gen({ self: this }, function* () {
            const path = `/apis/batch/v1/namespaces/${encodeURIComponent(namespace)}/cronjobs/${encodeURIComponent(name)}?propagationPolicy=Background`
            const response = yield* this.send(config, 'DELETE', path)
            if (!response.ok && response.status !== 404) {
                return yield* Effect.fail(this.fail('DELETE', path, response))
            }
        })
    }

    createJob(
        config: KubernetesClusterConfig,
        namespace: string,
        manifest: Record<string, unknown>
    ): Effect.Effect<
        { readonly created: boolean; readonly body: Record<string, unknown> },
        ScheduleExecutorUpstreamFailed
    > {
        return Effect.gen({ self: this }, function* () {
            const metadata = asRecord(manifest.metadata)
            const name = typeof metadata?.name === 'string' ? metadata.name : ''
            const path = `/apis/batch/v1/namespaces/${encodeURIComponent(namespace)}/jobs`
            const response = yield* this.send(config, 'POST', path, {
                body: manifest,
            })
            if (response.status === 409 && name !== '') {
                const existing = yield* this.getJob(config, namespace, name)
                if (existing !== null) return { created: false, body: existing }
                return yield* Effect.fail(this.fail('POST', path, response))
            }
            if (!response.ok) {
                return yield* Effect.fail(this.fail('POST', path, response))
            }
            const body = yield* parseObjectBody(
                'kubernetes',
                `POST ${path}`,
                path,
                response.status,
                response.text
            )
            return { created: true, body: body ?? {} }
        })
    }

    getJob(
        config: KubernetesClusterConfig,
        namespace: string,
        name: string
    ): Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `/apis/batch/v1/namespaces/${encodeURIComponent(namespace)}/jobs/${encodeURIComponent(name)}`
            const response = yield* this.send(config, 'GET', path)
            if (!response.ok) {
                if (response.status === 404) return null
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            return yield* parseObjectBody(
                'kubernetes',
                `GET ${path}`,
                path,
                response.status,
                response.text
            )
        })
    }

    listJobs(
        config: KubernetesClusterConfig,
        namespace: string,
        labelSelector: string
    ): Effect.Effect<
        Record<string, unknown>[],
        ScheduleExecutorUpstreamFailed
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `/apis/batch/v1/namespaces/${encodeURIComponent(namespace)}/jobs?labelSelector=${encodeURIComponent(labelSelector)}`
            const response = yield* this.send(config, 'GET', path)
            if (!response.ok) {
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            const body = yield* parseObjectBody(
                'kubernetes',
                `GET ${path.split('?')[0] ?? path}`,
                path,
                response.status,
                response.text
            )
            const items = body?.items
            return Array.isArray(items)
                ? items.filter(
                      (item): item is Record<string, unknown> =>
                          typeof item === 'object' && item !== null
                  )
                : []
        })
    }
}

/**
 * Dedicated Nomad periodic/batch API adapter over the runtime's env-only Nomad
 * config. Speaks the real HTTP API: submit/read/stop, allocations/deployment
 * reads, and idempotent one-shot batch job submission for trigger-now.
 */
export class NomadScheduleApi {
    private readonly fetchImpl: NomadScheduleFetch

    constructor(options: { readonly fetchImpl?: NomadScheduleFetch } = {}) {
        this.fetchImpl = options.fetchImpl ?? fetch
    }

    private pathWithNamespace(
        config: NomadExecutorConfig,
        path: string
    ): string {
        const namespace = config.namespace
        if (
            namespace === null ||
            namespace === '' ||
            path.includes('namespace=')
        ) {
            return path
        }
        return `${path}${path.includes('?') ? '&' : '?'}namespace=${encodeURIComponent(namespace)}`
    }

    private send(
        config: NomadExecutorConfig,
        method: 'GET' | 'POST' | 'DELETE',
        path: string,
        body?: Record<string, unknown>
    ): Effect.Effect<FetchedResponse, ScheduleExecutorUpstreamFailed> {
        const url = `${config.address.replace(/\/+$/, '')}${this.pathWithNamespace(config, path)}`
        const init: RequestInit = {
            method,
            headers: {
                Accept: 'application/json',
                'X-Nomad-Token': config.token,
                ...(body === undefined
                    ? {}
                    : { 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const response = await this.fetchImpl(url, init)
                return {
                    ok: response.ok,
                    status: response.status,
                    text: await response.text(),
                }
            },
            catch: (error) =>
                errorOf(
                    'nomad',
                    method,
                    null,
                    path,
                    `: ${errorMessage(error)}`
                ),
        })
    }

    private fail(
        method: string,
        path: string,
        response: FetchedResponse
    ): ScheduleExecutorUpstreamFailed {
        return errorOf(
            'nomad',
            method,
            response.status,
            path,
            responseDetail(response.text)
        )
    }

    submitJob(
        config: NomadExecutorConfig,
        job: Record<string, unknown>
    ): Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    > {
        return Effect.gen({ self: this }, function* () {
            const path = '/v1/jobs'
            const response = yield* this.send(config, 'POST', path, {
                Job: job,
            })
            if (!response.ok) {
                return yield* Effect.fail(this.fail('POST', path, response))
            }
            return yield* parseObjectBody(
                'nomad',
                'POST /v1/jobs',
                path,
                response.status,
                response.text
            )
        })
    }

    getJob(
        config: NomadExecutorConfig,
        jobId: string
    ): Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `/v1/job/${encodeURIComponent(jobId)}`
            const response = yield* this.send(config, 'GET', path)
            if (!response.ok) {
                if (response.status === 404) return null
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            return yield* parseObjectBody(
                'nomad',
                `GET ${path}`,
                path,
                response.status,
                response.text
            )
        })
    }

    stopJob(
        config: NomadExecutorConfig,
        jobId: string,
        purge = false
    ): Effect.Effect<void, ScheduleExecutorUpstreamFailed> {
        return Effect.gen({ self: this }, function* () {
            const path = `/v1/job/${encodeURIComponent(jobId)}?purge=${purge ? 'true' : 'false'}`
            const response = yield* this.send(config, 'DELETE', path)
            if (!response.ok && response.status !== 404) {
                return yield* Effect.fail(this.fail('DELETE', path, response))
            }
        })
    }

    listAllocations(
        config: NomadExecutorConfig,
        jobId: string
    ): Effect.Effect<
        Record<string, unknown>[],
        ScheduleExecutorUpstreamFailed
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `/v1/job/${encodeURIComponent(jobId)}/allocations?all=true`
            const response = yield* this.send(config, 'GET', path)
            if (!response.ok) {
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            return yield* parseArrayBody(
                'nomad',
                `GET ${path.split('?')[0] ?? path}`,
                path,
                response.status,
                response.text
            )
        })
    }

    getDeployment(
        config: NomadExecutorConfig,
        jobId: string
    ): Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `/v1/job/${encodeURIComponent(jobId)}/deployment`
            const response = yield* this.send(config, 'GET', path)
            if (!response.ok) {
                if (response.status === 404) return null
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            return yield* parseObjectBody(
                'nomad',
                `GET ${path}`,
                path,
                response.status,
                response.text
            )
        })
    }
}

export type ScheduleExecutorAdaptersRequirements =
    | RunnerEnvPort
    | KubernetesClusterRegistry
    | KubernetesClusterRegistryRequirements

export type ScheduleExecutorAdaptersShape = {
    readonly resolveKubernetes: (
        clusterId: string
    ) => Effect.Effect<
        KubernetesClusterConfig,
        ScheduleExecutorDependencyMissing,
        ScheduleExecutorAdaptersRequirements
    >
    readonly resolveNomad: () => Effect.Effect<
        NomadExecutorConfig,
        ScheduleExecutorDependencyMissing,
        ScheduleExecutorAdaptersRequirements
    >
    readonly applyKubernetesCronJob: (
        config: KubernetesClusterConfig,
        namespace: string,
        name: string,
        manifest: Record<string, unknown>
    ) => Effect.Effect<
        {
            readonly uid: string | null
            readonly name: string
            readonly resourceVersion: string | null
            readonly body: Record<string, unknown> | null
        },
        ScheduleExecutorUpstreamFailed
    >
    readonly getKubernetesCronJob: (
        config: KubernetesClusterConfig,
        namespace: string,
        name: string
    ) => Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
    readonly setKubernetesSuspend: (
        config: KubernetesClusterConfig,
        namespace: string,
        name: string,
        suspend: boolean
    ) => Effect.Effect<Record<string, unknown>, ScheduleExecutorUpstreamFailed>
    readonly deleteKubernetesCronJob: (
        config: KubernetesClusterConfig,
        namespace: string,
        name: string
    ) => Effect.Effect<void, ScheduleExecutorUpstreamFailed>
    readonly createKubernetesJob: (
        config: KubernetesClusterConfig,
        namespace: string,
        manifest: Record<string, unknown>
    ) => Effect.Effect<
        { readonly created: boolean; readonly body: Record<string, unknown> },
        ScheduleExecutorUpstreamFailed
    >
    readonly listKubernetesJobs: (
        config: KubernetesClusterConfig,
        namespace: string,
        labelSelector: string
    ) => Effect.Effect<
        Record<string, unknown>[],
        ScheduleExecutorUpstreamFailed
    >
    readonly submitNomadJob: (
        config: NomadExecutorConfig,
        job: Record<string, unknown>
    ) => Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
    readonly getNomadJob: (
        config: NomadExecutorConfig,
        jobId: string
    ) => Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
    readonly stopNomadJob: (
        config: NomadExecutorConfig,
        jobId: string,
        purge?: boolean
    ) => Effect.Effect<void, ScheduleExecutorUpstreamFailed>
    readonly listNomadAllocations: (
        config: NomadExecutorConfig,
        jobId: string
    ) => Effect.Effect<
        Record<string, unknown>[],
        ScheduleExecutorUpstreamFailed
    >
    readonly getNomadDeployment: (
        config: NomadExecutorConfig,
        jobId: string
    ) => Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
}

const KUBERNETES_MISSING_CREDENTIAL =
    /No Kubernetes (?:cluster configuration|credentials)|service-account|has no token|does not exist|No Kubernetes cluster/i

/**
 * Live adapter wiring: Kubernetes resolves via the existing cluster registry
 * (`KubernetesClusterRegistry.resolve`), Nomad via the existing env config
 * (`resolveNomadClusterConfig`) and requires both address and token. Missing
 * dependencies become typed refusals naming the dependency and manual path.
 */
export class ScheduleExecutorAdapters extends Context.Service<
    ScheduleExecutorAdapters,
    ScheduleExecutorAdaptersShape
>()('runtime/ScheduleExecutorAdapters') {
    static readonly live = class ScheduleExecutorAdaptersImpl implements ScheduleExecutorAdaptersShape {
        private readonly kubernetes = new KubernetesScheduleApi()
        private readonly nomad = new NomadScheduleApi()

        resolveKubernetes(
            clusterId: string
        ): ReturnType<ScheduleExecutorAdaptersShape['resolveKubernetes']> {
            return Effect.gen(function* () {
                const registry = yield* KubernetesClusterRegistry
                return yield* registry.resolve(clusterId).pipe(
                    Effect.mapError((error) =>
                        dependencyMissing({
                            dependency: KUBERNETES_MISSING_CREDENTIAL.test(
                                error.reason
                            )
                                ? 'kubernetes-cluster-credentials'
                                : 'kubernetes-cluster',
                            manualPath: KUBERNETES_MANUAL_PATH,
                            reason: error.reason,
                        })
                    )
                )
            }) as Effect.Effect<
                KubernetesClusterConfig,
                ScheduleExecutorDependencyMissing,
                ScheduleExecutorAdaptersRequirements
            >
        }

        resolveNomad(): ReturnType<
            ScheduleExecutorAdaptersShape['resolveNomad']
        > {
            return Effect.gen(function* () {
                const env = yield* RunnerEnvPort
                const envReader = env as unknown as NomadEnvReader
                const config = yield* resolveNomadClusterConfig({
                    env: envReader,
                }).pipe(
                    Effect.mapError((error) =>
                        dependencyMissing({
                            dependency: /NOMAD_ADDR/.test(error.reason)
                                ? 'NOMAD_ADDR'
                                : 'nomad-config',
                            manualPath: NOMAD_MANUAL_PATH,
                            reason: error.reason,
                        })
                    )
                )
                if (config.token === null || config.token.trim() === '') {
                    return yield* Effect.fail(
                        dependencyMissing({
                            dependency: 'NOMAD_TOKEN',
                            manualPath: NOMAD_MANUAL_PATH,
                            reason: 'No Nomad token is configured; set NOMAD_TOKEN (or disable ACLs explicitly and use the manual path)',
                        })
                    )
                }
                return { ...config, token: config.token }
            }) as Effect.Effect<
                NomadExecutorConfig,
                ScheduleExecutorDependencyMissing,
                ScheduleExecutorAdaptersRequirements
            >
        }

        applyKubernetesCronJob(
            config: KubernetesClusterConfig,
            namespace: string,
            name: string,
            manifest: Record<string, unknown>
        ): ReturnType<ScheduleExecutorAdaptersShape['applyKubernetesCronJob']> {
            return this.kubernetes.applyCronJob(
                config,
                namespace,
                name,
                manifest
            )
        }

        getKubernetesCronJob(
            config: KubernetesClusterConfig,
            namespace: string,
            name: string
        ): ReturnType<ScheduleExecutorAdaptersShape['getKubernetesCronJob']> {
            return this.kubernetes.getCronJob(config, namespace, name)
        }

        setKubernetesSuspend(
            config: KubernetesClusterConfig,
            namespace: string,
            name: string,
            suspend: boolean
        ): ReturnType<ScheduleExecutorAdaptersShape['setKubernetesSuspend']> {
            return this.kubernetes.setCronJobSuspend(
                config,
                namespace,
                name,
                suspend
            )
        }

        deleteKubernetesCronJob(
            config: KubernetesClusterConfig,
            namespace: string,
            name: string
        ): ReturnType<
            ScheduleExecutorAdaptersShape['deleteKubernetesCronJob']
        > {
            return this.kubernetes.deleteCronJob(config, namespace, name)
        }

        createKubernetesJob(
            config: KubernetesClusterConfig,
            namespace: string,
            manifest: Record<string, unknown>
        ): ReturnType<ScheduleExecutorAdaptersShape['createKubernetesJob']> {
            return this.kubernetes.createJob(config, namespace, manifest)
        }

        listKubernetesJobs(
            config: KubernetesClusterConfig,
            namespace: string,
            labelSelector: string
        ): ReturnType<ScheduleExecutorAdaptersShape['listKubernetesJobs']> {
            return this.kubernetes.listJobs(config, namespace, labelSelector)
        }

        submitNomadJob(
            config: NomadExecutorConfig,
            job: Record<string, unknown>
        ): ReturnType<ScheduleExecutorAdaptersShape['submitNomadJob']> {
            return this.nomad.submitJob(config, job)
        }

        getNomadJob(
            config: NomadExecutorConfig,
            jobId: string
        ): ReturnType<ScheduleExecutorAdaptersShape['getNomadJob']> {
            return this.nomad.getJob(config, jobId)
        }

        stopNomadJob(
            config: NomadExecutorConfig,
            jobId: string,
            purge = false
        ): ReturnType<ScheduleExecutorAdaptersShape['stopNomadJob']> {
            return this.nomad.stopJob(config, jobId, purge)
        }

        listNomadAllocations(
            config: NomadExecutorConfig,
            jobId: string
        ): ReturnType<ScheduleExecutorAdaptersShape['listNomadAllocations']> {
            return this.nomad.listAllocations(config, jobId)
        }

        getNomadDeployment(
            config: NomadExecutorConfig,
            jobId: string
        ): ReturnType<ScheduleExecutorAdaptersShape['getNomadDeployment']> {
            return this.nomad.getDeployment(config, jobId)
        }
    }
}
