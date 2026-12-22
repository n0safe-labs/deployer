import { Context, Effect } from 'effect'

import {
    KubernetesApiClient,
    type KubernetesFetch,
} from '../../runners/kubernetes/kubernetes-api-client/kubernetes-api-client'
import type { KubernetesClusterConfig } from '../../runners/kubernetes/kubernetes-cluster-config'
import {
    KubernetesClusterRegistry,
    type KubernetesClusterRegistryRequirements,
} from '../../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import {
    NomadApiClient,
    type NomadAllocationLogsOptions,
    type NomadFetch,
} from '../../runners/nomad/nomad-api-client/nomad-api-client'
import {
    resolveNomadClusterConfig,
    type NomadClusterConfig,
    type NomadEnvReader,
} from '../../runners/nomad/nomad-cluster-config'

import {
    normalizeNomadAllocation,
    normalizeNomadJob,
    type NomadAllocationRecord,
    type NomadJobRecord,
} from './collectors.rules'

export type CollectorResolution =
    | { readonly ok: true; readonly config: KubernetesClusterConfig }
    | {
          readonly ok: false
          readonly dependency: string
          readonly message: string
          readonly manualPath?: string
      }

export type NomadCollectorResolution =
    | { readonly ok: true; readonly config: NomadClusterConfig }
    | {
          readonly ok: false
          readonly dependency: string
          readonly message: string
          readonly manualPath?: string
      }

export type KubernetesCollectorLogOptions = {
    readonly container?: string | undefined
    readonly sinceTime?: string | undefined
    readonly sinceSeconds?: number | undefined
    readonly tailLines?: number | undefined
    readonly timestamps?: boolean | undefined
}

export type KubernetesCollectorAdapterShape = {
    readonly resolveCluster: () => Effect.Effect<
        CollectorResolution,
        never,
        KubernetesClusterRegistry | KubernetesClusterRegistryRequirements
    >
    readonly listPods: (
        config: KubernetesClusterConfig,
        namespace: string,
        labelSelector: string
    ) => Effect.Effect<Record<string, unknown>[], Error>
    readonly getPodLogs: (
        config: KubernetesClusterConfig,
        namespace: string,
        pod: string,
        options: KubernetesCollectorLogOptions
    ) => Effect.Effect<string, Error>
    readonly listPodMetrics: (
        config: KubernetesClusterConfig,
        namespace: string,
        options: { readonly labelSelector?: string; readonly maxBytes?: number }
    ) => Effect.Effect<Record<string, unknown>[], Error>
}

export type NomadCollectorAdapterShape = {
    readonly resolveNomad: () => Effect.Effect<NomadCollectorResolution>
    readonly listJobs: (
        config: NomadClusterConfig
    ) => Effect.Effect<NomadJobRecord[], Error>
    readonly listJobAllocations: (
        config: NomadClusterConfig,
        jobId: string
    ) => Effect.Effect<NomadAllocationRecord[], Error>
    readonly getAllocationLogs: (
        config: NomadClusterConfig,
        allocationId: string,
        options: NomadAllocationLogsOptions
    ) => Effect.Effect<string, Error>
    readonly getAllocationStats: (
        config: NomadClusterConfig,
        allocationId: string
    ) => Effect.Effect<Record<string, unknown> | null, Error>
}

export class KubernetesCollectorAdapter extends Context.Service<
    KubernetesCollectorAdapter,
    KubernetesCollectorAdapterShape
>()('runtime/KubernetesCollectorAdapter') {
    static readonly live = class KubernetesCollectorAdapterImpl implements KubernetesCollectorAdapterShape {
        private readonly fetchImpl: KubernetesFetch | undefined

        constructor(options: { readonly fetchImpl?: KubernetesFetch } = {}) {
            this.fetchImpl = options.fetchImpl
        }

        private client(config: KubernetesClusterConfig): KubernetesApiClient {
            return new KubernetesApiClient({
                ...config,
                ...(this.fetchImpl === undefined
                    ? {}
                    : { fetchImpl: this.fetchImpl }),
            })
        }

        resolveCluster(): ReturnType<
            KubernetesCollectorAdapterShape['resolveCluster']
        > {
            return Effect.gen(function* () {
                const registry = yield* KubernetesClusterRegistry
                const outcome = yield* Effect.result(registry.resolve())
                if (outcome._tag === 'Failure') {
                    const cause = outcome.failure
                    const reason =
                        cause instanceof Error ? cause.message : String(cause)
                    const lower = reason.toLowerCase()
                    const dependency =
                        lower.includes('token') ||
                        lower.includes('credential') ||
                        lower.includes('service-account')
                            ? 'kubernetes-cluster-credentials'
                            : 'kubernetes-cluster'
                    return {
                        ok: false as const,
                        dependency,
                        message: reason.slice(0, 500),
                    }
                }
                const config = outcome.success
                if (
                    typeof config.namespace !== 'string' ||
                    config.namespace.trim() === ''
                ) {
                    return {
                        ok: false as const,
                        dependency: 'kubernetes-namespace',
                        message:
                            'Kubernetes collector needs a non-empty namespace',
                    }
                }
                return { ok: true as const, config }
            })
        }

        listPods(
            config: KubernetesClusterConfig,
            namespace: string,
            labelSelector: string
        ): ReturnType<KubernetesCollectorAdapterShape['listPods']> {
            return this.client(config)
                .listResources('pods', namespace, labelSelector)
                .pipe(
                    Effect.mapError(
                        (error) => new Error(String(error.message ?? error))
                    )
                )
        }

        getPodLogs(
            config: KubernetesClusterConfig,
            namespace: string,
            pod: string,
            options: KubernetesCollectorLogOptions
        ): ReturnType<KubernetesCollectorAdapterShape['getPodLogs']> {
            return this.client(config)
                .getPodLogs(namespace, pod, options)
                .pipe(
                    Effect.mapError(
                        (error) => new Error(String(error.message ?? error))
                    )
                )
        }

        listPodMetrics(
            config: KubernetesClusterConfig,
            namespace: string,
            options: {
                readonly labelSelector?: string
                readonly maxBytes?: number
            }
        ): ReturnType<KubernetesCollectorAdapterShape['listPodMetrics']> {
            return this.client(config)
                .listPodMetrics(namespace, options)
                .pipe(
                    Effect.mapError(
                        (error) => new Error(String(error.message ?? error))
                    )
                )
        }
    }
}

function envReaderOf(
    env: Readonly<Record<string, string | undefined>>
): NomadEnvReader {
    return {
        get: (key) => env[key],
    }
}

export class NomadCollectorAdapter extends Context.Service<
    NomadCollectorAdapter,
    NomadCollectorAdapterShape
>()('runtime/NomadCollectorAdapter') {
    static readonly live = class NomadCollectorAdapterImpl implements NomadCollectorAdapterShape {
        private readonly env: Readonly<Record<string, string | undefined>>
        private readonly fetchImpl: NomadFetch | undefined

        constructor(
            options: {
                readonly env?: Readonly<Record<string, string | undefined>>
                readonly fetchImpl?: NomadFetch
            } = {}
        ) {
            this.env = options.env ?? process.env
            this.fetchImpl = options.fetchImpl
        }

        private client(config: NomadClusterConfig): NomadApiClient {
            return new NomadApiClient({
                ...config,
                ...(this.fetchImpl === undefined
                    ? {}
                    : { fetchImpl: this.fetchImpl }),
            })
        }

        resolveNomad(): ReturnType<NomadCollectorAdapterShape['resolveNomad']> {
            const env = envReaderOf(this.env)
            const rawAddress = (this.env.NOMAD_ADDR ?? '').trim()
            if (rawAddress === '') {
                return Effect.succeed({
                    ok: false as const,
                    dependency: 'NOMAD_ADDR',
                    message:
                        'No Nomad configuration is present: set NOMAD_ADDR (for example http://nomad.service.consul:4646) and NOMAD_TOKEN when ACLs are enabled',
                })
            }
            const rawToken = (this.env.NOMAD_TOKEN ?? '').trim()
            if (rawToken === '') {
                return Effect.succeed({
                    ok: false as const,
                    dependency: 'NOMAD_TOKEN',
                    message:
                        'Nomad collector needs NOMAD_TOKEN when ACLs are enabled; set it on the runtime service',
                })
            }
            return resolveNomadClusterConfig({ env }).pipe(
                Effect.match({
                    onFailure: (error) => ({
                        ok: false as const,
                        dependency: 'NOMAD_ADDR',
                        message:
                            error instanceof Error
                                ? error.message.slice(0, 500)
                                : String(error).slice(0, 500),
                    }),
                    onSuccess: (config) => ({ ok: true as const, config }),
                })
            )
        }

        listJobs(
            config: NomadClusterConfig
        ): ReturnType<NomadCollectorAdapterShape['listJobs']> {
            return this.client(config)
                .listJobs()
                .pipe(
                    Effect.map((rows) =>
                        rows
                            .map(normalizeNomadJob)
                            .filter(
                                (job): job is NomadJobRecord => job !== null
                            )
                    ),
                    Effect.mapError(
                        (error) => new Error(String(error.message ?? error))
                    )
                )
        }

        listJobAllocations(
            config: NomadClusterConfig,
            jobId: string
        ): ReturnType<NomadCollectorAdapterShape['listJobAllocations']> {
            return this.client(config)
                .listJobAllocations(jobId)
                .pipe(
                    Effect.map((rows) =>
                        rows
                            .map(normalizeNomadAllocation)
                            .filter(
                                (
                                    allocation
                                ): allocation is NomadAllocationRecord =>
                                    allocation !== null
                            )
                    ),
                    Effect.mapError(
                        (error) => new Error(String(error.message ?? error))
                    )
                )
        }

        getAllocationLogs(
            config: NomadClusterConfig,
            allocationId: string,
            options: NomadAllocationLogsOptions
        ): ReturnType<NomadCollectorAdapterShape['getAllocationLogs']> {
            return this.client(config)
                .getAllocationLogs(allocationId, options)
                .pipe(
                    Effect.mapError(
                        (error) => new Error(String(error.message ?? error))
                    )
                )
        }

        getAllocationStats(
            config: NomadClusterConfig,
            allocationId: string
        ): ReturnType<NomadCollectorAdapterShape['getAllocationStats']> {
            return this.client(config)
                .getAllocationStats(allocationId)
                .pipe(
                    Effect.mapError(
                        (error) => new Error(String(error.message ?? error))
                    )
                )
        }
    }
}
