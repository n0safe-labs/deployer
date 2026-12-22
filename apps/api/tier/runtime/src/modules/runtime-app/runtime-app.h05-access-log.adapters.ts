import { Effect, Context } from 'effect'

import type { AccessLogSource } from '@deployer/runtime-app-contracts/modules/access-log/index'
import type { DockerEngineShape } from '@deployer/docker'

import {
    resolveKubernetesClusterConfig,
    type KubernetesClusterConfig,
    type KubernetesEnvKey,
} from '../runners/kubernetes/kubernetes-cluster-config'
import {
    resolveNomadClusterConfig,
    type NomadClusterConfig,
    type NomadEnvKey,
} from '../runners/nomad/nomad-cluster-config'
import {
    parseAccessLogLines,
    type AccessLogFormat,
} from './runtime-app.h05-access-log.parsers'
import {
    RUNTIME_ACCESS_LOG_DOCKER_MANUAL_PATH,
    RUNTIME_ACCESS_LOG_INITIAL_LOOKBACK_MS,
    RUNTIME_ACCESS_LOG_KUBERNETES_MANUAL_PATH,
    RUNTIME_ACCESS_LOG_NOMAD_MANUAL_PATH,
    RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
    type AccessLogNormalizedEvent,
    type RuntimeAccessLogCollectorConfig,
} from './runtime-app.h05-access-log.rules'

export type AccessLogSourceCollection = {
    readonly status: 'succeeded' | 'partial' | 'failed' | 'refused'
    readonly events: readonly AccessLogNormalizedEvent[]
    readonly parsed: number
    readonly malformed: number
    readonly skipped: number
    readonly bytesRead: number
    readonly truncated: boolean
    readonly reason: string | null
    readonly error: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
}

export type AccessLogAdapterInput = {
    readonly now: Date
    readonly since: Date
    readonly config: RuntimeAccessLogCollectorConfig
    readonly maxLines: number
    readonly maxBytes: number
}

export type AccessLogSourceAdapter = {
    readonly source: AccessLogSource
    readonly collectOnce: (
        input: AccessLogAdapterInput
    ) => Promise<AccessLogSourceCollection>
}

export type RuntimeAccessLogAdaptersShape = {
    readonly adapters: Readonly<Record<AccessLogSource, AccessLogSourceAdapter>>
}

export class RuntimeAccessLogAdapters extends Context.Service<
    RuntimeAccessLogAdapters,
    RuntimeAccessLogAdaptersShape
>()('runtime/RuntimeAccessLogAdapters') {}

function emptyCollection(
    status: AccessLogSourceCollection['status']
): AccessLogSourceCollection {
    return {
        status,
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
    }
}

function refusedCollection(input: {
    readonly reason: string
    readonly dependency: string
    readonly manualPath: string
}): AccessLogSourceCollection {
    return {
        ...emptyCollection('refused'),
        reason: input.reason,
        refusalReason: input.reason,
        dependency: input.dependency,
        manualPath: input.manualPath,
    }
}

function failedCollection(
    reason: string,
    error: string,
    input: {
        readonly dependency?: string | null
        readonly manualPath?: string | null
    } = {}
): AccessLogSourceCollection {
    return {
        ...emptyCollection('failed'),
        reason,
        error,
        dependency: input.dependency ?? null,
        manualPath: input.manualPath ?? null,
    }
}

function errorMessage(cause: unknown): string {
    return (cause instanceof Error ? cause.message : String(cause)).slice(
        0,
        500
    )
}

function parseFetchedLines(input: {
    readonly lines: readonly string[]
    readonly source: AccessLogSource
    readonly format?: AccessLogFormat
    readonly maxLines: number
    readonly maxBytes: number
}): Pick<
    AccessLogSourceCollection,
    'events' | 'parsed' | 'malformed' | 'skipped' | 'bytesRead' | 'truncated'
> {
    const batch = parseAccessLogLines({
        lines: input.lines,
        options: {
            source: input.source,
            ...(input.format === undefined ? {} : { format: input.format }),
        },
        maxLines: input.maxLines,
        maxBytes: input.maxBytes,
    })
    return {
        events: batch.events,
        parsed: batch.parsed,
        malformed: batch.malformed,
        skipped: batch.skipped,
        bytesRead: batch.bytesRead,
        truncated: batch.truncated,
    }
}

function splitLines(text: string): string[] {
    return text.split(/\r?\n/)
}

// ─── Docker port (live over the shared DockerEngine) ────────────────────────

export type DockerAccessLogContainer = {
    readonly id: string
    readonly name?: string
    readonly image?: string
    readonly labels?: Readonly<Record<string, string>>
}

export type DockerAccessLogInspect = {
    readonly Args?: readonly string[]
    readonly Config?: {
        readonly Cmd?: readonly string[]
        readonly Image?: string
        readonly Labels?: Readonly<Record<string, string>>
    }
    readonly Name?: string
}

export type DockerAccessLogPort = {
    readonly listContainers: (input: {
        readonly labels?: readonly string[]
        readonly all?: boolean
    }) => Promise<readonly DockerAccessLogContainer[]>
    readonly inspectContainer?: (id: string) => Promise<DockerAccessLogInspect>
    readonly readContainerLogs: (
        id: string,
        options: { readonly since: Date; readonly tail: number }
    ) => Promise<string>
}

export function liveDockerAccessLogPort(
    docker: DockerEngineShape
): DockerAccessLogPort {
    return {
        listContainers: async (input) => {
            const options =
                input.labels === undefined || input.labels.length === 0
                    ? { all: input.all === true }
                    : {
                          all: input.all === true,
                          filters: { label: [...input.labels] },
                      }
            const containers = await Effect.runPromise(
                docker.containers.list(options)
            )
            return containers.map((container) => ({
                id: container.Id,
                name: (container.Names?.[0] ?? container.Id)
                    .replace(/^\//, '')
                    .split('.')[0],
                image: container.Image,
                labels: container.Labels ?? {},
            }))
        },
        inspectContainer: async (id) => {
            const inspected = await Effect.runPromise(
                docker.containers.inspect(id)
            )
            return {
                Args: inspected.Args,
                Config: {
                    Cmd: inspected.Config?.Cmd,
                    Image: inspected.Config?.Image,
                    Labels: inspected.Config?.Labels,
                },
                Name: inspected.Name,
            }
        },
        readContainerLogs: (id, options) =>
            Effect.runPromise(
                docker.logs.read(id, {
                    stdout: true,
                    stderr: false,
                    tail: options.tail,
                    since: Math.max(
                        0,
                        Math.floor(options.since.getTime() / 1000)
                    ),
                    timestamps: false,
                })
            ),
    }
}

// ─── Traefik adapter ────────────────────────────────────────────────────────

const INGRESS_ROLE_LABEL = 'deployer.platform.role'

function isTraefikContainer(container: DockerAccessLogContainer): boolean {
    if (container.labels?.[INGRESS_ROLE_LABEL] === 'ingress') return true
    if (container.image?.toLowerCase().includes('traefik') === true) return true
    return container.name?.toLowerCase().includes('traefik') === true
}

function flagValue(args: readonly string[], name: string): string | null {
    const prefix = `--${name}=`
    for (const arg of args) {
        if (arg.startsWith(prefix)) return arg.slice(prefix.length)
    }
    return null
}

export function createTraefikAccessLogAdapter(input: {
    readonly docker: DockerAccessLogPort
}): AccessLogSourceAdapter {
    return {
        source: 'traefik',
        async collectOnce(request) {
            let containers: readonly DockerAccessLogContainer[] = []
            try {
                const labelled = await input.docker.listContainers({
                    labels: [`${INGRESS_ROLE_LABEL}=ingress`],
                })
                const all =
                    labelled.length > 0
                        ? labelled
                        : await input.docker.listContainers({})
                containers = all.filter(isTraefikContainer)
            } catch (cause) {
                return failedCollection(
                    'traefik_discovery_failed',
                    errorMessage(cause),
                    {
                        dependency: 'docker-engine',
                        manualPath: RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
                    }
                )
            }
            const ingress = containers[0]
            if (ingress === undefined) {
                return refusedCollection({
                    reason: 'traefik_ingress_not_found',
                    dependency: 'traefik-access-log',
                    manualPath: RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
                })
            }
            if (input.docker.inspectContainer !== undefined) {
                try {
                    const inspected = await input.docker.inspectContainer(
                        ingress.id
                    )
                    const args = [
                        ...(inspected.Args ?? []),
                        ...(inspected.Config?.Cmd ?? []),
                    ]
                    const accessLogArg = args.find(
                        (arg) =>
                            arg === '--accesslog' ||
                            arg.startsWith('--accesslog=')
                    )
                    const enabled =
                        accessLogArg === '--accesslog' ||
                        accessLogArg?.toLowerCase() === '--accesslog=true'
                    if (!enabled) {
                        return refusedCollection({
                            reason: 'traefik_access_log_unconfigured',
                            dependency: 'traefik-access-log',
                            manualPath: RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
                        })
                    }
                    const filePath = flagValue(args, 'accesslog.filepath')
                    if (filePath !== null && filePath.trim() !== '') {
                        return refusedCollection({
                            reason: 'traefik_access_log_file_unsupported',
                            dependency: 'traefik-access-log',
                            manualPath: RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
                        })
                    }
                    const format = flagValue(
                        args,
                        'accesslog.format'
                    )?.toLowerCase()
                    if (format !== undefined && format !== 'json') {
                        return refusedCollection({
                            reason: 'traefik_access_log_format_unsupported',
                            dependency: 'traefik-access-log',
                            manualPath: RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
                        })
                    }
                } catch (cause) {
                    return failedCollection(
                        'traefik_inspect_failed',
                        errorMessage(cause),
                        {
                            dependency: 'docker-engine',
                            manualPath: RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
                        }
                    )
                }
            }
            let text: string
            try {
                text = await input.docker.readContainerLogs(ingress.id, {
                    since: request.since,
                    tail: Math.min(request.maxLines, 5_000),
                })
            } catch (cause) {
                return failedCollection(
                    'traefik_log_read_failed',
                    errorMessage(cause),
                    {
                        dependency: 'docker-engine',
                        manualPath: RUNTIME_ACCESS_LOG_TRAEFIK_MANUAL_PATH,
                    }
                )
            }
            const parsed = parseFetchedLines({
                lines: splitLines(text),
                source: 'traefik',
                format: 'traefik',
                maxLines: request.maxLines,
                maxBytes: request.maxBytes,
            })
            return {
                ...emptyCollection('succeeded'),
                ...parsed,
            }
        },
    }
}

// ─── Docker adapter ─────────────────────────────────────────────────────────

function dockerFormatOf(
    container: DockerAccessLogContainer,
    config: RuntimeAccessLogCollectorConfig
): AccessLogFormat {
    const raw = (
        container.labels?.['deployer.access_log.format'] ??
        config.dockerFormat ??
        'auto'
    ).toLowerCase()
    if (raw === 'traefik') return 'traefik'
    if (raw === 'gelf') return 'gelf'
    if (raw === 'combined' || raw === 'common') return 'combined'
    if (raw === 'json') return 'json'
    return 'auto'
}

export function createDockerAccessLogAdapter(input: {
    readonly docker: DockerAccessLogPort
}): AccessLogSourceAdapter {
    return {
        source: 'docker',
        async collectOnce(request) {
            let containers: DockerAccessLogContainer[] = []
            try {
                const byAccess = await input.docker.listContainers({
                    labels: ['deployer.access_log=true'],
                })
                const byIngress = await input.docker.listContainers({
                    labels: [`${INGRESS_ROLE_LABEL}=ingress`],
                })
                const seen = new Set<string>()
                for (const container of [...byAccess, ...byIngress]) {
                    if (seen.has(container.id)) continue
                    seen.add(container.id)
                    // The dedicated Traefik source owns the managed ingress container's
                    // stdout when it is Traefik; other ingress containers stay here.
                    if (
                        container.labels?.[INGRESS_ROLE_LABEL] === 'ingress' &&
                        (container.image?.toLowerCase().includes('traefik') ||
                            container.name?.toLowerCase().includes('traefik'))
                    ) {
                        continue
                    }
                    containers.push(container)
                }
            } catch (cause) {
                return failedCollection(
                    'docker_discovery_failed',
                    errorMessage(cause),
                    {
                        dependency: 'docker-engine',
                        manualPath: RUNTIME_ACCESS_LOG_DOCKER_MANUAL_PATH,
                    }
                )
            }
            if (containers.length === 0) {
                return refusedCollection({
                    reason: 'docker_access_log_source_unconfigured',
                    dependency: 'docker-engine',
                    manualPath: RUNTIME_ACCESS_LOG_DOCKER_MANUAL_PATH,
                })
            }
            const events: AccessLogNormalizedEvent[] = []
            let parsed = 0
            let malformed = 0
            let skipped = 0
            let bytesRead = 0
            let truncated = false
            let failed = 0
            let firstError: string | null = null
            let remainingLines = request.maxLines
            let remainingBytes = request.maxBytes
            for (const container of containers) {
                if (remainingLines <= 0 || remainingBytes <= 0) {
                    truncated = true
                    break
                }
                try {
                    const text = await input.docker.readContainerLogs(
                        container.id,
                        {
                            since: request.since,
                            tail: Math.min(remainingLines, 5_000),
                        }
                    )
                    const result = parseFetchedLines({
                        lines: splitLines(text),
                        source: 'docker',
                        format: dockerFormatOf(container, request.config),
                        maxLines: remainingLines,
                        maxBytes: remainingBytes,
                    })
                    events.push(...result.events)
                    parsed += result.parsed
                    malformed += result.malformed
                    skipped += result.skipped
                    bytesRead += result.bytesRead
                    truncated = truncated || result.truncated
                    remainingLines -=
                        result.parsed + result.malformed + result.skipped
                    remainingBytes -= result.bytesRead
                } catch (cause) {
                    failed += 1
                    firstError ??= errorMessage(cause)
                }
            }
            if (failed === containers.length && containers.length > 0) {
                return failedCollection(
                    'docker_log_read_failed',
                    firstError ?? 'all container log reads failed',
                    {
                        dependency: 'docker-engine',
                        manualPath: RUNTIME_ACCESS_LOG_DOCKER_MANUAL_PATH,
                    }
                )
            }
            return {
                ...emptyCollection(failed > 0 ? 'partial' : 'succeeded'),
                events,
                parsed,
                malformed,
                skipped,
                bytesRead,
                truncated,
                error: firstError,
                dependency: failed > 0 ? 'docker-engine' : null,
                manualPath:
                    failed > 0 ? RUNTIME_ACCESS_LOG_DOCKER_MANUAL_PATH : null,
            }
        },
    }
}

// ─── Kubernetes adapter (narrow port; no shared client edits) ───────────────

export type KubernetesAccessLogPod = {
    readonly name: string
    readonly containers?: readonly string[]
}

export type KubernetesAccessLogRuntime = {
    readonly resolve: (input: {
        readonly env: Readonly<Record<string, string | undefined>>
        readonly namespace: string | null
    }) => Promise<
        | {
              readonly ok: true
              readonly config: KubernetesClusterConfig
              readonly namespace: string
          }
        | {
              readonly ok: false
              readonly reason: string
              readonly dependency: string
              readonly manualPath: string
          }
    >
    readonly listPods: (
        config: KubernetesClusterConfig,
        namespace: string,
        labelSelector: string
    ) => Promise<readonly KubernetesAccessLogPod[]>
    readonly getPodLogs: (
        config: KubernetesClusterConfig,
        namespace: string,
        pod: string,
        options: {
            readonly container?: string
            readonly tailLines?: number
            readonly sinceSeconds?: number
        }
    ) => Promise<string>
}

type FetchLike = (
    input: string,
    init?: RequestInit & {
        readonly tls?: { readonly ca?: string }
    }
) => Promise<Response>

function kubernetesEnvReader(
    env: Readonly<Record<string, string | undefined>>
): { readonly get: (key: KubernetesEnvKey) => string | undefined } {
    return { get: (key) => env[key] }
}

export function liveKubernetesAccessLogRuntime(
    options: {
        readonly env?: Readonly<Record<string, string | undefined>>
        readonly fetchImpl?: FetchLike
        readonly readFileImpl?: (path: string) => Promise<string | null>
    } = {}
): KubernetesAccessLogRuntime {
    const fetchImpl: FetchLike =
        options.fetchImpl ?? ((input, init) => fetch(input, init))
    return {
        resolve: async ({ env, namespace }) => {
            const resolvedNamespace = namespace?.trim() ?? ''
            if (resolvedNamespace === '') {
                return {
                    ok: false,
                    reason: 'kubernetes_namespace_unconfigured',
                    dependency: 'kubernetes-namespace',
                    manualPath: RUNTIME_ACCESS_LOG_KUBERNETES_MANUAL_PATH,
                }
            }
            try {
                const config = await Effect.runPromise(
                    resolveKubernetesClusterConfig({
                        env: kubernetesEnvReader(env),
                        namespace: resolvedNamespace,
                        ...(options.readFileImpl === undefined
                            ? {}
                            : { readFileImpl: options.readFileImpl }),
                    })
                )
                return {
                    ok: true,
                    config,
                    namespace: resolvedNamespace,
                }
            } catch (cause) {
                const message = errorMessage(cause)
                const missingCluster =
                    /No Kubernetes cluster configuration/i.test(message)
                const credentials =
                    !missingCluster &&
                    /No Kubernetes credentials|service-account|token/i.test(
                        message
                    )
                return {
                    ok: false,
                    reason: credentials
                        ? 'kubernetes_credentials_missing'
                        : 'kubernetes_cluster_unconfigured',
                    dependency: credentials
                        ? 'kubernetes-cluster-credentials'
                        : 'kubernetes-cluster',
                    manualPath: RUNTIME_ACCESS_LOG_KUBERNETES_MANUAL_PATH,
                }
            }
        },
        listPods: async (config, namespace, labelSelector) => {
            const url = `${config.apiUrl}/api/v1/namespaces/${encodeURIComponent(namespace)}/pods?labelSelector=${encodeURIComponent(labelSelector)}`
            const response = await fetchImpl(url, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${config.token}`,
                },
                ...(config.caCert === null
                    ? {}
                    : { tls: { ca: config.caCert } }),
            })
            if (!response.ok) {
                throw new Error(
                    `Kubernetes pod list failed: HTTP ${String(response.status)}`
                )
            }
            const parsed = (await response.json()) as {
                readonly items?: readonly {
                    readonly metadata?: { readonly name?: string }
                    readonly spec?: {
                        readonly containers?: readonly {
                            readonly name?: string
                        }[]
                    }
                }[]
            }
            return (parsed.items ?? [])
                .map((item) => ({
                    name: item.metadata?.name ?? '',
                    containers: (item.spec?.containers ?? [])
                        .map((container) => container.name ?? '')
                        .filter((name) => name !== ''),
                }))
                .filter((pod) => pod.name !== '')
        },
        getPodLogs: async (config, namespace, pod, opts) => {
            const query = new URLSearchParams()
            if (opts.container !== undefined && opts.container !== '')
                query.set('container', opts.container)
            if (opts.tailLines !== undefined)
                query.set('tailLines', String(Math.max(0, opts.tailLines)))
            if (opts.sinceSeconds !== undefined)
                query.set(
                    'sinceSeconds',
                    String(Math.max(0, opts.sinceSeconds))
                )
            const suffix = query.toString() === '' ? '' : `?${query.toString()}`
            const url = `${config.apiUrl}/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(pod)}/log${suffix}`
            const response = await fetchImpl(url, {
                method: 'GET',
                headers: {
                    Accept: 'text/plain',
                    Authorization: `Bearer ${config.token}`,
                },
                ...(config.caCert === null
                    ? {}
                    : { tls: { ca: config.caCert } }),
            })
            if (!response.ok) {
                throw new Error(
                    `Kubernetes pod logs failed: HTTP ${String(response.status)}`
                )
            }
            return response.text()
        },
    }
}

export function createKubernetesAccessLogAdapter(input: {
    readonly runtime: KubernetesAccessLogRuntime
    readonly selector?: string
}): AccessLogSourceAdapter {
    return {
        source: 'kubernetes',
        async collectOnce(request) {
            const resolved = await input.runtime.resolve({
                env: request.config.env,
                namespace: request.config.kubernetesNamespace,
            })
            if (!resolved.ok) {
                return refusedCollection({
                    reason: resolved.reason,
                    dependency: resolved.dependency,
                    manualPath: resolved.manualPath,
                })
            }
            const selector =
                input.selector ?? request.config.kubernetesLabelSelector
            let pods: readonly KubernetesAccessLogPod[]
            try {
                pods = await input.runtime.listPods(
                    resolved.config,
                    resolved.namespace,
                    selector
                )
            } catch (cause) {
                return failedCollection(
                    'kubernetes_pod_list_failed',
                    errorMessage(cause),
                    {
                        dependency: 'kubernetes-cluster',
                        manualPath: RUNTIME_ACCESS_LOG_KUBERNETES_MANUAL_PATH,
                    }
                )
            }
            const events: AccessLogNormalizedEvent[] = []
            let parsed = 0
            let malformed = 0
            let skipped = 0
            let bytesRead = 0
            let truncated = false
            let failed = 0
            let firstError: string | null = null
            let remainingLines = request.maxLines
            let remainingBytes = request.maxBytes
            const sinceSeconds = Math.max(
                0,
                Math.floor(
                    (request.now.getTime() - request.since.getTime()) / 1000
                )
            )
            for (const pod of pods) {
                if (remainingLines <= 0 || remainingBytes <= 0) {
                    truncated = true
                    break
                }
                try {
                    const text = await input.runtime.getPodLogs(
                        resolved.config,
                        resolved.namespace,
                        pod.name,
                        {
                            tailLines: Math.min(remainingLines, 5_000),
                            sinceSeconds,
                        }
                    )
                    const result = parseFetchedLines({
                        lines: splitLines(text),
                        source: 'kubernetes',
                        format: 'auto',
                        maxLines: remainingLines,
                        maxBytes: remainingBytes,
                    })
                    events.push(...result.events)
                    parsed += result.parsed
                    malformed += result.malformed
                    skipped += result.skipped
                    bytesRead += result.bytesRead
                    truncated = truncated || result.truncated
                    remainingLines -=
                        result.parsed + result.malformed + result.skipped
                    remainingBytes -= result.bytesRead
                } catch (cause) {
                    failed += 1
                    firstError ??= errorMessage(cause)
                }
            }
            if (failed === pods.length && pods.length > 0) {
                return failedCollection(
                    'kubernetes_pod_logs_failed',
                    firstError ?? 'all pod log reads failed',
                    {
                        dependency: 'kubernetes-cluster',
                        manualPath: RUNTIME_ACCESS_LOG_KUBERNETES_MANUAL_PATH,
                    }
                )
            }
            return {
                ...emptyCollection(failed > 0 ? 'partial' : 'succeeded'),
                events,
                parsed,
                malformed,
                skipped,
                bytesRead,
                truncated,
                error: firstError,
                dependency: failed > 0 ? 'kubernetes-cluster' : null,
                manualPath:
                    failed > 0
                        ? RUNTIME_ACCESS_LOG_KUBERNETES_MANUAL_PATH
                        : null,
            }
        },
    }
}

// ─── Nomad adapter (narrow port; fetch-based live implementation) ──────────

export type NomadAccessLogAllocation = {
    readonly id: string
    readonly task: string
    readonly jobId?: string
    readonly namespace?: string | null
}

export type NomadAccessLogRuntime = {
    readonly resolve: (input: {
        readonly env: Readonly<Record<string, string | undefined>>
    }) => Promise<
        | {
              readonly ok: true
              readonly config: NomadClusterConfig & { readonly token: string }
          }
        | {
              readonly ok: false
              readonly reason: string
              readonly dependency: string
              readonly manualPath: string
          }
    >
    readonly listAllocations: (
        config: NomadClusterConfig & { readonly token: string }
    ) => Promise<readonly NomadAccessLogAllocation[]>
    readonly logs: (
        config: NomadClusterConfig & { readonly token: string },
        allocationId: string,
        task: string,
        options: { readonly tailLines: number }
    ) => Promise<string>
}

function nomadEnvReader(env: Readonly<Record<string, string | undefined>>): {
    readonly get: (key: NomadEnvKey) => string | undefined
} {
    return { get: (key) => env[key] }
}

function nomadHeaders(
    config: NomadClusterConfig & { readonly token: string }
): Record<string, string> {
    return {
        Accept: 'application/json',
        'X-Nomad-Token': config.token,
    }
}

export function liveNomadAccessLogRuntime(
    options: {
        readonly fetchImpl?: (
            input: string,
            init?: RequestInit
        ) => Promise<Response>
    } = {}
): NomadAccessLogRuntime {
    const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    return {
        resolve: async ({ env }) => {
            let config: NomadClusterConfig
            try {
                config = await Effect.runPromise(
                    resolveNomadClusterConfig({ env: nomadEnvReader(env) })
                )
            } catch (cause) {
                const message = errorMessage(cause)
                const missingAddr = /No Nomad configuration/i.test(message)
                return {
                    ok: false,
                    reason: missingAddr
                        ? 'nomad_addr_unconfigured'
                        : 'nomad_config_invalid',
                    dependency: missingAddr ? 'NOMAD_ADDR' : 'nomad-config',
                    manualPath: RUNTIME_ACCESS_LOG_NOMAD_MANUAL_PATH,
                }
            }
            if (config.token === null || config.token.trim() === '') {
                return {
                    ok: false,
                    reason: 'nomad_token_missing',
                    dependency: 'NOMAD_TOKEN',
                    manualPath: RUNTIME_ACCESS_LOG_NOMAD_MANUAL_PATH,
                }
            }
            return { ok: true, config: { ...config, token: config.token } }
        },
        listAllocations: async (config) => {
            const namespaceQuery =
                config.namespace === null
                    ? ''
                    : `?namespace=${encodeURIComponent(config.namespace)}`
            const jobsResponse = await fetchImpl(
                `${config.address}/v1/jobs${namespaceQuery}`,
                { headers: nomadHeaders(config) }
            )
            if (!jobsResponse.ok) {
                throw new Error(
                    `Nomad job list failed: HTTP ${String(jobsResponse.status)}`
                )
            }
            const jobs = (await jobsResponse.json()) as unknown
            if (!Array.isArray(jobs)) return []
            const allocations: NomadAccessLogAllocation[] = []
            for (const job of jobs.slice(0, 100)) {
                if (typeof job !== 'object' || job === null) continue
                const record = job as Record<string, unknown>
                const jobId =
                    typeof record.ID === 'string'
                        ? record.ID
                        : typeof record.Name === 'string'
                          ? record.Name
                          : null
                if (jobId === null) continue
                const allocResponse = await fetchImpl(
                    `${config.address}/v1/job/${encodeURIComponent(jobId)}/allocations?all=true${config.namespace === null ? '' : `&namespace=${encodeURIComponent(config.namespace)}`}`,
                    { headers: nomadHeaders(config) }
                )
                if (!allocResponse.ok) continue
                const list = (await allocResponse.json()) as unknown
                if (!Array.isArray(list)) continue
                for (const item of list.slice(0, 50)) {
                    if (typeof item !== 'object' || item === null) continue
                    const alloc = item as Record<string, unknown>
                    if (
                        alloc.ClientStatus !== undefined &&
                        alloc.ClientStatus !== 'running'
                    ) {
                        continue
                    }
                    const id = typeof alloc.ID === 'string' ? alloc.ID : null
                    if (id === null) continue
                    const taskStates =
                        typeof alloc.TaskStates === 'object' &&
                        alloc.TaskStates !== null
                            ? Object.keys(
                                  alloc.TaskStates as Record<string, unknown>
                              )
                            : []
                    const task =
                        taskStates[0] ??
                        (typeof alloc.TaskGroup === 'string'
                            ? alloc.TaskGroup
                            : typeof alloc.Name === 'string'
                              ? (alloc.Name.split('.')[0] ?? 'task')
                              : 'task')
                    allocations.push({
                        id,
                        task,
                        jobId,
                        namespace: config.namespace,
                    })
                    if (allocations.length >= 100) return allocations
                }
            }
            return allocations
        },
        logs: async (config, allocationId, task, optionsValue) => {
            const query = new URLSearchParams({
                task,
                plain: 'true',
                tail: String(Math.max(1, optionsValue.tailLines)),
            })
            if (config.namespace !== null)
                query.set('namespace', config.namespace)
            const response = await fetchImpl(
                `${config.address}/v1/client/allocation/${encodeURIComponent(allocationId)}/logs?${query.toString()}`,
                { headers: nomadHeaders(config) }
            )
            if (!response.ok) {
                throw new Error(
                    `Nomad allocation logs failed: HTTP ${String(response.status)}`
                )
            }
            return response.text()
        },
    }
}

export function createNomadAccessLogAdapter(input: {
    readonly runtime: NomadAccessLogRuntime
}): AccessLogSourceAdapter {
    return {
        source: 'nomad',
        async collectOnce(request) {
            const resolved = await input.runtime.resolve({
                env: request.config.env,
            })
            if (!resolved.ok) {
                return refusedCollection({
                    reason: resolved.reason,
                    dependency: resolved.dependency,
                    manualPath: resolved.manualPath,
                })
            }
            let allocations: readonly NomadAccessLogAllocation[]
            try {
                allocations = await input.runtime.listAllocations(
                    resolved.config
                )
            } catch (cause) {
                return failedCollection(
                    'nomad_allocations_failed',
                    errorMessage(cause),
                    {
                        dependency: 'nomad-config',
                        manualPath: RUNTIME_ACCESS_LOG_NOMAD_MANUAL_PATH,
                    }
                )
            }
            const events: AccessLogNormalizedEvent[] = []
            let parsed = 0
            let malformed = 0
            let skipped = 0
            let bytesRead = 0
            let truncated = false
            let failed = 0
            let firstError: string | null = null
            let remainingLines = request.maxLines
            let remainingBytes = request.maxBytes
            for (const allocation of allocations) {
                if (remainingLines <= 0 || remainingBytes <= 0) {
                    truncated = true
                    break
                }
                try {
                    const text = await input.runtime.logs(
                        resolved.config,
                        allocation.id,
                        allocation.task,
                        { tailLines: Math.min(remainingLines, 5_000) }
                    )
                    const result = parseFetchedLines({
                        lines: splitLines(text),
                        source: 'nomad',
                        format: 'auto',
                        maxLines: remainingLines,
                        maxBytes: remainingBytes,
                    })
                    events.push(...result.events)
                    parsed += result.parsed
                    malformed += result.malformed
                    skipped += result.skipped
                    bytesRead += result.bytesRead
                    truncated = truncated || result.truncated
                    remainingLines -=
                        result.parsed + result.malformed + result.skipped
                    remainingBytes -= result.bytesRead
                } catch (cause) {
                    failed += 1
                    firstError ??= errorMessage(cause)
                }
            }
            if (failed === allocations.length && allocations.length > 0) {
                return failedCollection(
                    'nomad_allocation_logs_failed',
                    firstError ?? 'all allocation log reads failed',
                    {
                        dependency: 'nomad-config',
                        manualPath: RUNTIME_ACCESS_LOG_NOMAD_MANUAL_PATH,
                    }
                )
            }
            return {
                ...emptyCollection(failed > 0 ? 'partial' : 'succeeded'),
                events,
                parsed,
                malformed,
                skipped,
                bytesRead,
                truncated,
                error: firstError,
                dependency: failed > 0 ? 'nomad-config' : null,
                manualPath:
                    failed > 0 ? RUNTIME_ACCESS_LOG_NOMAD_MANUAL_PATH : null,
            }
        },
    }
}

export function createAccessLogAdapters(input: {
    readonly docker: DockerAccessLogPort
    readonly kubernetes?: KubernetesAccessLogRuntime
    readonly nomad?: NomadAccessLogRuntime
}): RuntimeAccessLogAdaptersShape {
    return {
        adapters: {
            traefik: createTraefikAccessLogAdapter({ docker: input.docker }),
            docker: createDockerAccessLogAdapter({ docker: input.docker }),
            kubernetes: createKubernetesAccessLogAdapter({
                runtime: input.kubernetes ?? liveKubernetesAccessLogRuntime(),
            }),
            nomad: createNomadAccessLogAdapter({
                runtime: input.nomad ?? liveNomadAccessLogRuntime(),
            }),
        },
    }
}

export const ACCESS_LOG_INITIAL_LOOKBACK_MS =
    RUNTIME_ACCESS_LOG_INITIAL_LOOKBACK_MS
