import { Effect } from 'effect'

import {
    KUBERNETES_MANAGED_DATABASE_MANUAL_PATH,
    ManagedDatabaseRuntimeDependencyError,
    ManagedDatabaseRuntimeRefusedError,
    ManagedDatabaseRuntimeUpstreamError,
} from './managed-database-non-docker.errors'
import {
    boundKubernetesNamespace,
    buildKubernetesManagedDatabaseManifests,
    hasManagedDatabaseOwnership,
    managedDatabaseOwnershipLabels,
    parseKubernetesManagedDatabaseStatus,
    type ManagedDatabaseNonDockerDatabase,
    type ManagedDatabaseRuntimeAdapter,
    type ManagedDatabaseRuntimeApplyResult,
    type ManagedDatabaseRuntimeDeleteResult,
} from './managed-database-non-docker.rules'

export type KubernetesManagedDatabaseFetch = (
    input: string,
    init?: RequestInit & { readonly tls?: { readonly ca?: string } }
) => Promise<Response>

export type KubernetesManagedDatabaseClusterConfig = {
    readonly apiUrl?: string | undefined
    readonly token?: string | undefined
    readonly caCert?: string | null | undefined
    readonly namespace?: string | null | undefined
    readonly storageClass?: string | null | undefined
}

export type KubernetesManagedDatabaseClusterRegistry = {
    readonly resolve: (
        clusterId?: string
    ) =>
        | Effect.Effect<KubernetesManagedDatabaseClusterConfig, unknown>
        | Promise<KubernetesManagedDatabaseClusterConfig>
}

export type KubernetesManagedDatabaseAdapterOptions = {
    readonly apiUrl?: string | undefined
    readonly token?: string | undefined
    readonly caCert?: string | null | undefined
    readonly namespace?: string | undefined
    readonly storageClass?: string | undefined
    readonly clusterId?: string | undefined
    readonly clusterRegistry?:
        KubernetesManagedDatabaseClusterRegistry | undefined
    readonly env?: Record<string, string | undefined>
    readonly fetchImpl?: KubernetesManagedDatabaseFetch
}

type ResolvedKubernetesConfig = {
    readonly apiUrl: string
    readonly token: string
    readonly caCert: string | null
    readonly namespace: string
    readonly storageClass: string
    readonly clusterId: string | null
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

function errorMessage(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) return error.message
    return String(error)
}

function parseObjectBody(
    provider: 'kubernetes',
    operation: string,
    status: number,
    text: string
): Effect.Effect<
    Record<string, unknown> | null,
    ManagedDatabaseRuntimeUpstreamError
> {
    if (text.trim() === '') return Effect.succeed(null)
    try {
        const parsed: unknown = JSON.parse(text)
        if (parsed === null) return Effect.succeed(null)
        const record = asRecord(parsed)
        if (record === null) {
            return Effect.fail(
                new ManagedDatabaseRuntimeUpstreamError(
                    provider,
                    operation,
                    status,
                    `Kubernetes API ${operation} returned a non-object JSON body`
                )
            )
        }
        return Effect.succeed(record)
    } catch {
        return Effect.fail(
            new ManagedDatabaseRuntimeUpstreamError(
                provider,
                operation,
                status,
                `Kubernetes API ${operation} returned invalid JSON`
            )
        )
    }
}

class KubernetesManagedDatabaseAdapterImpl implements ManagedDatabaseRuntimeAdapter {
    readonly provider = 'kubernetes' as const
    private readonly options: KubernetesManagedDatabaseAdapterOptions
    private readonly fetchImpl: KubernetesManagedDatabaseFetch
    private readonly env: Record<string, string | undefined>

    constructor(options: KubernetesManagedDatabaseAdapterOptions = {}) {
        this.options = options
        this.fetchImpl = options.fetchImpl ?? fetch
        this.env = options.env ?? process.env
    }

    private dependency(
        dependency: string,
        reason: string
    ): ManagedDatabaseRuntimeDependencyError {
        return new ManagedDatabaseRuntimeDependencyError(
            dependency,
            KUBERNETES_MANAGED_DATABASE_MANUAL_PATH,
            reason,
            'kubernetes'
        )
    }

    private resolveConfig(input: {
        readonly clusterId?: string | undefined
        readonly requestedNamespace?: string | undefined
    }): Effect.Effect<
        ResolvedKubernetesConfig,
        | ManagedDatabaseRuntimeDependencyError
        | ManagedDatabaseRuntimeRefusedError
    > {
        return Effect.gen({ self: this }, function* () {
            const options = this.options
            const env = this.env
            let clusterConfig: KubernetesManagedDatabaseClusterConfig | null =
                null
            const clusterId = input.clusterId ?? options.clusterId
            const hasDirectConfig =
                (options.apiUrl ?? env['KUBERNETES_API_URL'] ?? '').trim() !==
                ''
            if (clusterId !== undefined && clusterId.trim() !== '') {
                const registry = options.clusterRegistry
                if (registry === undefined) {
                    return yield* Effect.fail(
                        this.dependency(
                            'kubernetes-cluster',
                            `No Kubernetes cluster registry is configured to resolve clusterId '${clusterId}'`
                        )
                    )
                }
                clusterConfig = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const resolved = registry.resolve(clusterId)
                        if (
                            typeof resolved === 'object' &&
                            resolved !== null &&
                            typeof (resolved as { pipe?: unknown }).pipe ===
                                'function' &&
                            !(resolved instanceof Promise)
                        ) {
                            return await Effect.runPromise(
                                resolved as Effect.Effect<
                                    KubernetesManagedDatabaseClusterConfig,
                                    unknown
                                >
                            )
                        }
                        return await (resolved as Promise<KubernetesManagedDatabaseClusterConfig>)
                    },
                    catch: (error) =>
                        this.dependency(
                            'kubernetes-cluster',
                            `Kubernetes cluster '${clusterId}' could not be resolved: ${errorMessage(error)}`
                        ),
                })
            } else if (
                options.clusterRegistry !== undefined &&
                !hasDirectConfig
            ) {
                clusterConfig = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const resolved = options.clusterRegistry!.resolve()
                        if (
                            typeof resolved === 'object' &&
                            resolved !== null &&
                            typeof (resolved as { pipe?: unknown }).pipe ===
                                'function' &&
                            !(resolved instanceof Promise)
                        ) {
                            return await Effect.runPromise(
                                resolved as Effect.Effect<
                                    KubernetesManagedDatabaseClusterConfig,
                                    unknown
                                >
                            )
                        }
                        return await (resolved as Promise<KubernetesManagedDatabaseClusterConfig>)
                    },
                    catch: (error) =>
                        this.dependency(
                            'kubernetes-cluster',
                            `No Kubernetes cluster configuration could be resolved: ${errorMessage(error)}`
                        ),
                })
            }
            const apiUrl = (
                options.apiUrl ??
                clusterConfig?.apiUrl ??
                env['KUBERNETES_API_URL'] ??
                ''
            ).trim()
            if (apiUrl === '') {
                return yield* Effect.fail(
                    this.dependency(
                        'KUBERNETES_API_URL',
                        'Kubernetes database provisioning is not configured: set KUBERNETES_API_URL or configure a Kubernetes cluster registry row'
                    )
                )
            }
            let parsedUrl: URL
            try {
                parsedUrl = new URL(apiUrl)
                if (
                    (parsedUrl.protocol !== 'https:' &&
                        parsedUrl.protocol !== 'http:') ||
                    parsedUrl.username !== '' ||
                    parsedUrl.password !== ''
                ) {
                    throw new Error('invalid')
                }
            } catch {
                return yield* Effect.fail(
                    this.dependency(
                        'KUBERNETES_API_URL',
                        'KUBERNETES_API_URL must be an absolute http/https URL without credentials'
                    )
                )
            }
            const token = (
                options.token ??
                clusterConfig?.token ??
                env['KUBERNETES_TOKEN'] ??
                ''
            ).trim()
            if (token === '') {
                return yield* Effect.fail(
                    this.dependency(
                        'KUBERNETES_TOKEN',
                        'Kubernetes database provisioning has no token: set KUBERNETES_TOKEN or configure a Kubernetes cluster registry row'
                    )
                )
            }
            const storageClass = (
                options.storageClass ??
                clusterConfig?.storageClass ??
                env['KUBERNETES_STORAGE_CLASS'] ??
                ''
            ).trim()
            if (storageClass === '') {
                return yield* Effect.fail(
                    this.dependency(
                        'kubernetes-storage-class',
                        'Kubernetes database provisioning requires a storage class: set KUBERNETES_STORAGE_CLASS or configure a cluster storage class'
                    )
                )
            }
            const configuredNamespace =
                options.namespace ??
                clusterConfig?.namespace ??
                env['KUBERNETES_NAMESPACE'] ??
                'default'
            const namespace = yield* Effect.try({
                try: () =>
                    boundKubernetesNamespace({
                        configuredNamespace,
                        requestedNamespace: input.requestedNamespace,
                    }),
                catch: (error) =>
                    error instanceof ManagedDatabaseRuntimeRefusedError
                        ? error
                        : new ManagedDatabaseRuntimeRefusedError(
                              'namespace_not_allowed',
                              errorMessage(error),
                              'kubernetes-namespace',
                              KUBERNETES_MANAGED_DATABASE_MANUAL_PATH
                          ),
            })
            const caCert =
                options.caCert ??
                clusterConfig?.caCert ??
                (env['KUBERNETES_CA_FILE'] !== undefined &&
                env['KUBERNETES_CA_FILE'].trim() !== ''
                    ? null
                    : null)
            return {
                apiUrl: apiUrl.replace(/\/+$/u, ''),
                token,
                caCert: caCert ?? null,
                namespace,
                storageClass,
                clusterId: clusterId ?? null,
            }
        })
    }

    private send(
        config: ResolvedKubernetesConfig,
        method: 'GET' | 'PATCH' | 'DELETE',
        path: string,
        options: {
            readonly body?: Record<string, unknown>
            readonly contentType?: string
        } = {}
    ): Effect.Effect<FetchedResponse, ManagedDatabaseRuntimeUpstreamError> {
        const url = `${config.apiUrl}${path}`
        const operation = `${method} ${path.split('?')[0] ?? path}`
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
                new ManagedDatabaseRuntimeUpstreamError(
                    'kubernetes',
                    operation,
                    null,
                    `Kubernetes API ${operation} failed: ${errorMessage(error)}`
                ),
        })
    }

    private responseFailure(
        method: string,
        path: string,
        response: FetchedResponse
    ): ManagedDatabaseRuntimeUpstreamError {
        const cleanPath = path.split('?')[0] ?? path
        const operation = `${method} ${cleanPath}`
        const detail = response.text.trim()
        return new ManagedDatabaseRuntimeUpstreamError(
            'kubernetes',
            operation,
            response.status,
            `Kubernetes API ${operation} failed with HTTP ${String(response.status)}${detail === '' ? '' : `: ${detail.slice(0, 300)}`}`
        )
    }

    private corePath(
        namespace: string,
        kind: 'secrets' | 'services' | 'persistentvolumeclaims',
        name: string
    ): string {
        return `/api/v1/namespaces/${encodeURIComponent(namespace)}/${kind}/${encodeURIComponent(name)}`
    }

    private statefulSetPath(namespace: string, name: string): string {
        return `/apis/apps/v1/namespaces/${encodeURIComponent(namespace)}/statefulsets/${encodeURIComponent(name)}`
    }

    private applyResource(input: {
        readonly config: ResolvedKubernetesConfig
        readonly path: string
        readonly manifest: Record<string, unknown>
        readonly expectedLabels: Record<string, string>
    }): Effect.Effect<
        Record<string, unknown>,
        ManagedDatabaseRuntimeUpstreamError | ManagedDatabaseRuntimeRefusedError
    > {
        return Effect.gen({ self: this }, function* () {
            const path = `${input.path}?fieldManager=deployer-managed-database&force=true`
            const response = yield* this.send(input.config, 'PATCH', path, {
                body: input.manifest,
                contentType: 'application/apply-patch+yaml',
            })
            if (response.ok) {
                const body = yield* parseObjectBody(
                    'kubernetes',
                    `PATCH ${input.path}`,
                    response.status,
                    response.text
                )
                return body ?? {}
            }
            if (response.status === 409) {
                const existingResponse = yield* this.send(
                    input.config,
                    'GET',
                    input.path
                )
                if (existingResponse.status === 404) {
                    return yield* Effect.fail(
                        this.responseFailure('PATCH', input.path, response)
                    )
                }
                if (!existingResponse.ok) {
                    return yield* Effect.fail(
                        this.responseFailure(
                            'GET',
                            input.path,
                            existingResponse
                        )
                    )
                }
                const existing = yield* parseObjectBody(
                    'kubernetes',
                    `GET ${input.path}`,
                    existingResponse.status,
                    existingResponse.text
                )
                const labels = asRecord(asRecord(existing?.metadata)?.labels)
                if (
                    !hasManagedDatabaseOwnership(labels, input.expectedLabels)
                ) {
                    return yield* Effect.fail(
                        new ManagedDatabaseRuntimeRefusedError(
                            'ownership_conflict',
                            `Kubernetes resource ${input.path} exists but is not owned by this managed database`,
                            null,
                            KUBERNETES_MANAGED_DATABASE_MANUAL_PATH
                        )
                    )
                }
                return existing ?? {}
            }
            return yield* Effect.fail(
                this.responseFailure('PATCH', input.path, response)
            )
        })
    }

    private applyAll(
        database: ManagedDatabaseNonDockerDatabase,
        clusterId: string | undefined,
        requestedNamespace: string | undefined,
        operation: 'provision' | 'update'
    ): Effect.Effect<
        ManagedDatabaseRuntimeApplyResult,
        | ManagedDatabaseRuntimeDependencyError
        | ManagedDatabaseRuntimeRefusedError
        | ManagedDatabaseRuntimeUpstreamError
    > {
        return Effect.gen({ self: this }, function* () {
            const config = yield* this.resolveConfig({
                clusterId,
                requestedNamespace,
            })
            const manifests = buildKubernetesManagedDatabaseManifests({
                database,
                namespace: config.namespace,
                storageClass: config.storageClass,
            })
            const labels = managedDatabaseOwnershipLabels({
                organizationId: database.organizationId,
                projectId: database.projectId,
                serviceId: database.serviceId,
                managedDatabaseId: database.id,
            })
            const secretBody = yield* this.applyResource({
                config,
                path: this.corePath(
                    config.namespace,
                    'secrets',
                    manifests.secretName
                ),
                manifest: manifests.secret,
                expectedLabels: labels,
            })
            void secretBody
            yield* this.applyResource({
                config,
                path: this.corePath(
                    config.namespace,
                    'services',
                    manifests.serviceName
                ),
                manifest: manifests.service,
                expectedLabels: labels,
            })
            yield* this.applyResource({
                config,
                path: this.corePath(
                    config.namespace,
                    'persistentvolumeclaims',
                    manifests.pvcName
                ),
                manifest: manifests.pvc,
                expectedLabels: labels,
            })
            const statefulSetBody = yield* this.applyResource({
                config,
                path: this.statefulSetPath(
                    config.namespace,
                    manifests.externalName
                ),
                manifest: manifests.statefulSet,
                expectedLabels: labels,
            })
            const parsed = parseKubernetesManagedDatabaseStatus(
                statefulSetBody === undefined ? null : statefulSetBody
            )
            const metadata = asRecord(statefulSetBody.metadata)
            const uid =
                parsed.externalUid ??
                (typeof metadata?.uid === 'string' ? metadata.uid : null)
            void operation
            return {
                provider: 'kubernetes' as const,
                clusterId: config.clusterId,
                namespace: config.namespace,
                externalName: parsed.externalName ?? manifests.externalName,
                externalUid: uid,
                externalGeneration: parsed.externalGeneration,
                externalVolumeName: manifests.externalVolumeName,
                status: parsed.status === 'unknown' ? 'pending' : parsed.status,
                specHash: manifests.specHash,
                error: parsed.error,
                detail: parsed.detail,
            }
        })
    }

    provision(
        input: Parameters<ManagedDatabaseRuntimeAdapter['provision']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['provision']> {
        return this.applyAll(
            input.database,
            input.clusterId,
            input.requestedNamespace,
            'provision'
        )
    }

    update(
        input: Parameters<ManagedDatabaseRuntimeAdapter['update']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['update']> {
        return this.applyAll(
            input.database,
            input.clusterId,
            input.requestedNamespace,
            'update'
        )
    }

    observe(
        input: Parameters<ManagedDatabaseRuntimeAdapter['observe']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['observe']> {
        return Effect.gen({ self: this }, function* () {
            const config = yield* this.resolveConfig({
                clusterId: input.clusterId,
                requestedNamespace: input.requestedNamespace,
            })
            const manifests = buildKubernetesManagedDatabaseManifests({
                database: input.database,
                namespace: config.namespace,
                storageClass: config.storageClass,
            })
            const expectedLabels = managedDatabaseOwnershipLabels({
                organizationId: input.database.organizationId,
                projectId: input.database.projectId,
                serviceId: input.database.serviceId,
                managedDatabaseId: input.database.id,
            })
            const path = this.statefulSetPath(
                config.namespace,
                manifests.externalName
            )
            const response = yield* this.send(config, 'GET', path)
            if (response.status === 404) {
                const parsed = parseKubernetesManagedDatabaseStatus(null)
                return {
                    provider: 'kubernetes' as const,
                    clusterId: config.clusterId,
                    namespace: config.namespace,
                    externalName: manifests.externalName,
                    externalUid: null,
                    externalGeneration: null,
                    externalVolumeName: manifests.externalVolumeName,
                    status: parsed.status,
                    specHash: manifests.specHash,
                    error: parsed.error,
                    detail: parsed.detail,
                }
            }
            if (!response.ok) {
                return yield* Effect.fail(
                    this.responseFailure('GET', path, response)
                )
            }
            const body = yield* parseObjectBody(
                'kubernetes',
                `GET ${path}`,
                response.status,
                response.text
            )
            const labels = asRecord(asRecord(body?.metadata)?.labels)
            if (
                body !== null &&
                !hasManagedDatabaseOwnership(labels, expectedLabels)
            ) {
                return yield* Effect.fail(
                    new ManagedDatabaseRuntimeRefusedError(
                        'ownership_conflict',
                        'The Kubernetes StatefulSet is not owned by this managed database',
                        null,
                        KUBERNETES_MANAGED_DATABASE_MANUAL_PATH
                    )
                )
            }
            const parsed = parseKubernetesManagedDatabaseStatus(body)
            return {
                provider: 'kubernetes' as const,
                clusterId: config.clusterId,
                namespace: config.namespace,
                externalName: parsed.externalName ?? manifests.externalName,
                externalUid: parsed.externalUid,
                externalGeneration: parsed.externalGeneration,
                externalVolumeName: manifests.externalVolumeName,
                status: parsed.status,
                specHash: manifests.specHash,
                error: parsed.error,
                detail: parsed.detail,
            }
        })
    }

    remove(
        input: Parameters<ManagedDatabaseRuntimeAdapter['remove']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['remove']> {
        return Effect.gen({ self: this }, function* () {
            const config = yield* this.resolveConfig({
                clusterId: input.clusterId,
                requestedNamespace: input.requestedNamespace,
            })
            const manifests = buildKubernetesManagedDatabaseManifests({
                database: input.database,
                namespace: config.namespace,
                storageClass: config.storageClass,
            })
            const expectedLabels = managedDatabaseOwnershipLabels({
                organizationId: input.database.organizationId,
                projectId: input.database.projectId,
                serviceId: input.database.serviceId,
                managedDatabaseId: input.database.id,
            })
            const resources: Array<{
                readonly path: string
                readonly apiVersion: string
                readonly kind: string
                readonly preferUid?: string | null
            }> = [
                {
                    path: this.statefulSetPath(
                        config.namespace,
                        manifests.externalName
                    ),
                    apiVersion: 'apps/v1',
                    kind: 'StatefulSet',
                    preferUid: input.externalUid ?? null,
                },
                {
                    path: this.corePath(
                        config.namespace,
                        'services',
                        manifests.serviceName
                    ),
                    apiVersion: 'v1',
                    kind: 'Service',
                },
                {
                    path: this.corePath(
                        config.namespace,
                        'secrets',
                        manifests.secretName
                    ),
                    apiVersion: 'v1',
                    kind: 'Secret',
                },
                {
                    path: this.corePath(
                        config.namespace,
                        'persistentvolumeclaims',
                        manifests.pvcName
                    ),
                    apiVersion: 'v1',
                    kind: 'PersistentVolumeClaim',
                },
            ]
            let deletedUid: string | null = null
            for (const resource of resources) {
                const getResponse = yield* this.send(
                    config,
                    'GET',
                    resource.path
                )
                if (getResponse.status === 404) continue
                if (!getResponse.ok) {
                    return yield* Effect.fail(
                        this.responseFailure('GET', resource.path, getResponse)
                    )
                }
                const body = yield* parseObjectBody(
                    'kubernetes',
                    `GET ${resource.path}`,
                    getResponse.status,
                    getResponse.text
                )
                const labels = asRecord(asRecord(body?.metadata)?.labels)
                if (
                    body !== null &&
                    !hasManagedDatabaseOwnership(labels, expectedLabels)
                ) {
                    return yield* Effect.fail(
                        new ManagedDatabaseRuntimeRefusedError(
                            'ownership_conflict',
                            `Kubernetes resource ${resource.path} is not owned by this managed database`,
                            null,
                            KUBERNETES_MANAGED_DATABASE_MANUAL_PATH
                        )
                    )
                }
                const metadata = asRecord(body?.metadata)
                const fetchedUid =
                    typeof metadata?.uid === 'string' ? metadata.uid : null
                const uid = resource.preferUid ?? fetchedUid
                if (resource.kind === 'StatefulSet' && uid !== null) {
                    deletedUid = uid
                }
                const deletePath = `${resource.path}?propagationPolicy=Background`
                const deleteResponse = yield* this.send(
                    config,
                    'DELETE',
                    deletePath,
                    {
                        body: {
                            kind: resource.kind,
                            apiVersion: resource.apiVersion,
                            propagationPolicy: 'Background',
                            ...(uid === null ? {} : { preconditions: { uid } }),
                        },
                    }
                )
                if (!deleteResponse.ok && deleteResponse.status !== 404) {
                    return yield* Effect.fail(
                        this.responseFailure(
                            'DELETE',
                            deletePath,
                            deleteResponse
                        )
                    )
                }
            }
            return {
                deleted: true as const,
                externalUid: deletedUid,
            }
        })
    }
}

export class KubernetesManagedDatabaseAdapter implements ManagedDatabaseRuntimeAdapter {
    readonly provider = 'kubernetes' as const
    private readonly impl: KubernetesManagedDatabaseAdapterImpl

    constructor(options: KubernetesManagedDatabaseAdapterOptions = {}) {
        this.impl = new KubernetesManagedDatabaseAdapterImpl(options)
    }

    provision(
        input: Parameters<ManagedDatabaseRuntimeAdapter['provision']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['provision']> {
        return this.impl.provision(input)
    }

    update(
        input: Parameters<ManagedDatabaseRuntimeAdapter['update']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['update']> {
        return this.impl.update(input)
    }

    observe(
        input: Parameters<ManagedDatabaseRuntimeAdapter['observe']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['observe']> {
        return this.impl.observe(input)
    }

    remove(
        input: Parameters<ManagedDatabaseRuntimeAdapter['remove']>[0]
    ): ReturnType<ManagedDatabaseRuntimeAdapter['remove']> {
        return Effect.map(this.impl.remove(input), (result) => ({
            deleted: true as const,
            externalUid: result.externalUid,
        })) as ReturnType<ManagedDatabaseRuntimeAdapter['remove']>
    }
}
