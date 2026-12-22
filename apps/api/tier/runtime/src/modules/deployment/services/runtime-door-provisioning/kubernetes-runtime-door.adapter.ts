import { Context, Effect } from 'effect'

import { KubernetesClusterRegistry } from '../../../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import { RunnerEnvPort } from '../../../runners/runners.ports'

import {
    dependencyMissing,
    KUBERNETES_MANUAL_PATH,
    KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
    upstreamFailed,
    type RuntimeDoorUpstreamFailed,
} from './runtime-door-provisioning.errors'
import { deriveRuntimeResourceName } from './runtime-door.rules'

import type { RuntimeDoorDependencyMissing } from './runtime-door-provisioning.errors'
import type { RuntimeDoorResourceKind } from './runtime-door.rules'
import type { KubernetesClusterConfig } from '../../../runners/kubernetes/kubernetes-cluster-config'

export type KubernetesAdapterFetch = (
    input: string,
    init?: RequestInit & { readonly tls?: { readonly ca?: string } }
) => Promise<Response>

export type KubernetesProvisioningResourceKind =
    | 'deployments'
    | 'services'
    | 'jobs'
    | 'networkpolicies'
    | 'poddisruptionbudgets'
    | 'daemonsets'
    | 'configmaps'
    | 'cronjobs'

const API_PATHS: Record<KubernetesProvisioningResourceKind, string> = {
    deployments: 'apis/apps/v1',
    services: 'api/v1',
    jobs: 'apis/batch/v1',
    networkpolicies: 'apis/networking.k8s.io/v1',
    poddisruptionbudgets: 'apis/policy/v1',
    daemonsets: 'apis/apps/v1',
    configmaps: 'api/v1',
    cronjobs: 'apis/batch/v1',
}

export function kubernetesResourceKindOf(
    resourceKind: RuntimeDoorResourceKind
): KubernetesProvisioningResourceKind | null {
    switch (resourceKind) {
        case 'deployment':
            return 'deployments'
        case 'service':
            return 'services'
        case 'job':
            return 'jobs'
        case 'network_policy':
            return 'networkpolicies'
        case 'pod_disruption_budget':
            return 'poddisruptionbudgets'
        case 'daemonset':
            return 'daemonsets'
        case 'config_map':
            return 'configmaps'
        default:
            return null
    }
}

export type KubernetesAppliedResource = {
    readonly uid: string | null
    readonly name: string
    readonly generation: number | null
    readonly resourceVersion: string | null
    readonly body: Record<string, unknown> | null
}

export type KubernetesRuntimeDoorAdapterOptions = {
    readonly fetchImpl?: KubernetesAdapterFetch
}

export type KubernetesRuntimeDoorAdapterShape = {
    readonly resolveConfig: (
        clusterId?: string
    ) => Effect.Effect<
        KubernetesClusterConfig,
        RuntimeDoorDependencyMissing,
        KubernetesClusterRegistry | RunnerEnvPort
    >
    readonly resolveRuntimeDoorHostPath: () => Effect.Effect<
        string,
        RuntimeDoorDependencyMissing,
        RunnerEnvPort
    >
    readonly applyResource: (input: {
        readonly config: KubernetesClusterConfig
        readonly namespace: string
        readonly kind: KubernetesProvisioningResourceKind
        readonly manifest: Record<string, unknown>
    }) => Effect.Effect<KubernetesAppliedResource, RuntimeDoorUpstreamFailed>
    readonly getResource: (input: {
        readonly config: KubernetesClusterConfig
        readonly namespace: string
        readonly kind: KubernetesProvisioningResourceKind
        readonly name: string
    }) => Effect.Effect<
        Record<string, unknown> | null,
        RuntimeDoorUpstreamFailed
    >
    readonly deleteResource: (input: {
        readonly config: KubernetesClusterConfig
        readonly namespace: string
        readonly kind: KubernetesProvisioningResourceKind
        readonly name: string
        readonly uid?: string | null
    }) => Effect.Effect<void, RuntimeDoorUpstreamFailed>
}

type FetchedResponse = {
    readonly ok: boolean
    readonly status: number
    readonly text: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function numberField(
    record: Record<string, unknown> | null,
    key: string
): number | null {
    const value = record?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function metadataName(manifest: Record<string, unknown>): string {
    const metadata = asRecord(manifest.metadata)
    const name = stringField(metadata, 'name')
    if (name === null) {
        throw new Error('Kubernetes manifest has no metadata.name')
    }
    return name
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function reasonOf(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        const reason = (error as { readonly reason?: unknown }).reason
        if (typeof reason === 'string' && reason.trim() !== '') return reason
        const message = (error as { readonly message?: unknown }).message
        if (typeof message === 'string' && message.trim() !== '') {
            return message
        }
    }
    return String(error)
}

function mapConfigError(error: unknown): RuntimeDoorDependencyMissing {
    const reason = reasonOf(error)
    const dependency =
        /No Kubernetes cluster configuration|KUBERNETES_API_URL|absolute http/i.test(
            reason
        )
            ? 'KUBERNETES_API_URL'
            : /token|credential|service-account/i.test(reason)
              ? 'KUBERNETES_TOKEN'
              : /cluster|registry|does not exist|disabled/i.test(reason)
                ? 'kubernetes-cluster-registry'
                : 'KUBERNETES_API_URL'
    return dependencyMissing({
        dependency,
        manualPath: KUBERNETES_MANUAL_PATH,
        reason: `${reason}; configure a Kubernetes cluster registry row or KUBERNETES_API_URL + KUBERNETES_TOKEN (and KUBERNETES_CA_FILE for a private CA)`,
    })
}

class KubernetesRuntimeDoorAdapterImpl implements KubernetesRuntimeDoorAdapterShape {
    private readonly fetchImpl: KubernetesAdapterFetch

    constructor(options: KubernetesRuntimeDoorAdapterOptions = {}) {
        this.fetchImpl = options.fetchImpl ?? fetch
    }

    resolveConfig(
        clusterId?: string
    ): ReturnType<KubernetesRuntimeDoorAdapterShape['resolveConfig']> {
        return Effect.gen(function* () {
            const registry = yield* KubernetesClusterRegistry
            const resolver = registry as unknown as {
                resolve: (
                    id?: string
                ) => Effect.Effect<KubernetesClusterConfig, unknown>
            }
            const config = yield* resolver
                .resolve(clusterId)
                .pipe(Effect.mapError((error) => mapConfigError(error)))
            return config
        })
    }

    resolveRuntimeDoorHostPath(): ReturnType<
        KubernetesRuntimeDoorAdapterShape['resolveRuntimeDoorHostPath']
    > {
        return Effect.gen(function* () {
            const env = yield* RunnerEnvPort
            const reader = env as unknown as {
                get: (key: string) => string | undefined
            }
            const fromPort = (
                reader.get('KUBERNETES_RUNTIME_DOOR_HOST_PATH') ?? ''
            ).trim()
            // Fallback: apiEnvSchema/EnvService do not yet declare
            // KUBERNETES_RUNTIME_DOOR_HOST_PATH, so the injected env port can
            // filter the key out. Read process.env directly until the shared env
            // schema adds it; keep the injectable port as the primary source.
            const fromProcess = (
                // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime host path fallback, not a build input
                process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH ?? ''
            ).trim()
            const hostPath = fromPort !== '' ? fromPort : fromProcess
            if (hostPath === '') {
                return yield* Effect.fail(
                    dependencyMissing({
                        dependency: 'kubernetes-runtime-door-host-path',
                        manualPath: KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
                        reason: 'Kubernetes runtime socket door is not configured: set KUBERNETES_RUNTIME_DOOR_HOST_PATH to the absolute node-local runtime socket directory (for example /var/lib/deployer/node-agent/runtime)',
                    })
                )
            }
            return hostPath
        })
    }

    private send(
        config: KubernetesClusterConfig,
        method: 'GET' | 'PATCH' | 'DELETE',
        path: string,
        options: {
            readonly body?: Record<string, unknown>
            readonly contentType?: string
        } = {}
    ): Effect.Effect<FetchedResponse, RuntimeDoorUpstreamFailed> {
        const apiUrl = config.apiUrl.replace(/\/+$/, '')
        const url = `${apiUrl}${path}`
        const init: RequestInit & { readonly tls?: { readonly ca?: string } } =
            {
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
                ...(config.caCert === null
                    ? {}
                    : { tls: { ca: config.caCert } }),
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
                upstreamFailed({
                    provider: 'kubernetes',
                    operation: `${method} ${path}`,
                    status: null,
                    reason: `Kubernetes API ${method} ${path} failed: ${errorMessage(error)}`,
                }),
        })
    }

    private fail(
        method: string,
        path: string,
        response: FetchedResponse
    ): RuntimeDoorUpstreamFailed {
        const detail = response.text.trim()
        return upstreamFailed({
            provider: 'kubernetes',
            operation: `${method} ${path}`,
            status: response.status,
            reason: `Kubernetes API ${method} ${path} failed with HTTP ${String(response.status)}${detail === '' ? '' : `: ${detail.slice(0, 500)}`}`,
        })
    }

    private parseObject(
        method: string,
        path: string,
        response: FetchedResponse
    ): Effect.Effect<
        Record<string, unknown> | null,
        RuntimeDoorUpstreamFailed
    > {
        if (response.text.trim() === '') return Effect.succeed(null)
        try {
            const parsed: unknown = JSON.parse(response.text)
            if (parsed === null) return Effect.succeed(null)
            const record = asRecord(parsed)
            if (record === null) {
                return Effect.fail(
                    upstreamFailed({
                        provider: 'kubernetes',
                        operation: `${method} ${path}`,
                        status: response.status,
                        reason: `Kubernetes API ${method} ${path} returned a non-object JSON body`,
                    })
                )
            }
            return Effect.succeed(record)
        } catch {
            return Effect.fail(
                upstreamFailed({
                    provider: 'kubernetes',
                    operation: `${method} ${path}`,
                    status: response.status,
                    reason: `Kubernetes API ${method} ${path} returned invalid JSON`,
                })
            )
        }
    }

    private resourcePath(
        kind: KubernetesProvisioningResourceKind,
        namespace: string,
        name?: string
    ): string {
        const collection = `/${API_PATHS[kind]}/namespaces/${encodeURIComponent(namespace)}/${kind}`
        return name === undefined
            ? collection
            : `${collection}/${encodeURIComponent(name)}`
    }

    applyResource(
        input: Parameters<KubernetesRuntimeDoorAdapterShape['applyResource']>[0]
    ): ReturnType<KubernetesRuntimeDoorAdapterShape['applyResource']> {
        return Effect.gen({ self: this }, function* () {
            let name: string
            try {
                name = metadataName(input.manifest)
            } catch (error) {
                return yield* Effect.fail(
                    upstreamFailed({
                        provider: 'kubernetes',
                        operation: 'PATCH',
                        status: null,
                        reason: errorMessage(error),
                    })
                )
            }
            const path = `${this.resourcePath(input.kind, input.namespace, name)}?fieldManager=deployer-runtime-door&force=true`
            const response = yield* this.send(input.config, 'PATCH', path, {
                body: input.manifest,
                contentType: 'application/apply-patch+yaml',
            })
            if (!response.ok) {
                return yield* Effect.fail(this.fail('PATCH', path, response))
            }
            const body = yield* this.parseObject('PATCH', path, response)
            const metadata = asRecord(body?.metadata)
            const generation = numberField(metadata, 'generation')
            return {
                uid: stringField(metadata, 'uid'),
                name: stringField(metadata, 'name') ?? name,
                generation:
                    generation !== null && Number.isInteger(generation)
                        ? generation
                        : null,
                resourceVersion: stringField(metadata, 'resourceVersion'),
                body,
            }
        })
    }

    getResource(
        input: Parameters<KubernetesRuntimeDoorAdapterShape['getResource']>[0]
    ): ReturnType<KubernetesRuntimeDoorAdapterShape['getResource']> {
        return Effect.gen({ self: this }, function* () {
            const path = this.resourcePath(
                input.kind,
                input.namespace,
                input.name
            )
            const response = yield* this.send(input.config, 'GET', path)
            if (!response.ok) {
                if (response.status === 404) return null
                return yield* Effect.fail(this.fail('GET', path, response))
            }
            return yield* this.parseObject('GET', path, response)
        })
    }

    deleteResource(
        input: Parameters<
            KubernetesRuntimeDoorAdapterShape['deleteResource']
        >[0]
    ): ReturnType<KubernetesRuntimeDoorAdapterShape['deleteResource']> {
        return Effect.gen({ self: this }, function* () {
            const basePath = this.resourcePath(
                input.kind,
                input.namespace,
                input.name
            )
            const path = `${basePath}?propagationPolicy=Background`
            const body =
                input.uid === undefined || input.uid === null
                    ? { propagationPolicy: 'Background' }
                    : {
                          propagationPolicy: 'Background',
                          preconditions: { uid: input.uid },
                      }
            const response = yield* this.send(input.config, 'DELETE', path, {
                body,
            })
            if (!response.ok && response.status !== 404) {
                return yield* Effect.fail(this.fail('DELETE', path, response))
            }
        })
    }
}

export class KubernetesRuntimeDoorAdapter extends Context.Service<
    KubernetesRuntimeDoorAdapter,
    KubernetesRuntimeDoorAdapterShape
>()('runtime/KubernetesRuntimeDoorAdapter') {
    static readonly live = KubernetesRuntimeDoorAdapterImpl
}

export { deriveRuntimeResourceName }
