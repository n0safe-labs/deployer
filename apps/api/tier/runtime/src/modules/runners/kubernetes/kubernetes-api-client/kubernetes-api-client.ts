/**
 * A minimal Kubernetes API client for the runtime runner.
 *
 * It deliberately speaks the calls the runner needs — server-side apply,
 * rollout/resource reads, pod logs and exec — over `fetch` and a WebSocket, so
 * no client library or kubeconfig is required and the exact payloads are
 * testable with a fake fetch and a fake WebSocket.
 */
import { Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import type { KubernetesClusterConfig } from '../kubernetes-cluster-config'

/** Bun's fetch accepts a `tls` init for a private cluster CA. */
type KubernetesRequestInit = RequestInit & {
    readonly tls?: { readonly ca?: string }
}

export type KubernetesFetch = (
    input: string,
    init?: KubernetesRequestInit
) => Promise<Response>

export type KubernetesPodLogsOptions = {
    readonly container?: string | undefined
    readonly tailLines?: number | undefined
    readonly sinceSeconds?: number | undefined
    readonly sinceTime?: string | undefined
    readonly timestamps?: boolean | undefined
    readonly previous?: boolean | undefined
}

export type KubernetesPodMetricsOptions = {
    readonly labelSelector?: string | undefined
    readonly maxBytes?: number | undefined
}

export const KUBERNETES_POD_METRICS_DEFAULT_MAX_BYTES = 1_048_576

export type KubernetesExecOptions = {
    readonly container?: string | undefined
    readonly timeoutMs?: number | undefined
}

export type KubernetesExecResult = {
    readonly stdout: string
    readonly stderr: string
}

export type KubernetesWebSocketOptions = {
    readonly protocols: readonly string[]
    readonly headers: Readonly<Record<string, string>>
    readonly tls?: { readonly ca?: string } | undefined
}

/**
 * The slice of `WebSocket` the client uses. Real Bun/Node sockets implement it;
 * a spec supplies a fake that records the URL and pushes frames.
 */
export interface KubernetesWebSocket {
    onopen: ((event: unknown) => void) | null
    onmessage: ((event: { readonly data: unknown }) => void) | null
    onerror: ((event: unknown) => void) | null
    onclose: ((event: unknown) => void) | null
    send: (data: string | ArrayBufferLike | ArrayBufferView) => void
    close: (code?: number, reason?: string) => void
}

export type KubernetesWebSocketFactory = (
    url: string,
    options: KubernetesWebSocketOptions
) => KubernetesWebSocket

export type KubernetesApiClientOptions = KubernetesClusterConfig & {
    readonly fetchImpl?: KubernetesFetch
    readonly webSocketFactory?: KubernetesWebSocketFactory
}

export type KubernetesResourceKind =
    | 'deployments'
    | 'services'
    | 'ingresses'
    | 'httproutes'
    | 'persistentvolumeclaims'
    | 'horizontalpodautoscalers'
    | 'jobs'
    | 'cronjobs'
    | 'networkpolicies'
    | 'poddisruptionbudgets'
    | 'daemonsets'
    | 'configmaps'
    | 'pods'

const RESOURCE_PATHS: Record<KubernetesResourceKind, string> = {
    deployments: 'apis/apps/v1',
    services: 'api/v1',
    ingresses: 'apis/networking.k8s.io/v1',
    httproutes: 'apis/gateway.networking.k8s.io/v1',
    persistentvolumeclaims: 'api/v1',
    horizontalpodautoscalers: 'apis/autoscaling/v2',
    jobs: 'apis/batch/v1',
    cronjobs: 'apis/batch/v1',
    networkpolicies: 'apis/networking.k8s.io/v1',
    poddisruptionbudgets: 'apis/policy/v1',
    daemonsets: 'apis/apps/v1',
    configmaps: 'api/v1',
    pods: 'api/v1',
}

const DEFAULT_EXEC_TIMEOUT_MS = 30_000

function defaultWebSocketFactory(
    url: string,
    options: KubernetesWebSocketOptions
): KubernetesWebSocket {
    return new WebSocket(url, {
        protocols: [...options.protocols],
        headers: options.headers,
        ...(options.tls === undefined ? {} : { tls: options.tls }),
    }) as unknown as KubernetesWebSocket
}

function metadataName(manifest: Record<string, unknown>): string {
    const metadata = manifest.metadata
    const name =
        typeof metadata === 'object' && metadata !== null
            ? (metadata as Record<string, unknown>).name
            : undefined
    if (typeof name !== 'string' || name.trim() === '') {
        throw new RuntimeInvalid({
            reason: 'A Kubernetes manifest has no metadata.name',
        })
    }
    return name.trim()
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

async function readBoundedText(
    response: Response,
    maxBytes: number,
    path: string
): Promise<string> {
    const body = response.body
    if (body === null) return ''
    const reader = (body as ReadableStream<Uint8Array>).getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    let finished = false
    try {
        for (;;) {
            const step = await reader.read()
            if (step.done) {
                finished = true
                break
            }
            const value = step.value
            if (value.byteLength === 0) continue
            if (total + value.byteLength > maxBytes) {
                throw new RuntimeInvalid({
                    reason: `Kubernetes API GET ${path} response exceeded ${String(maxBytes)} bytes`,
                })
            }
            chunks.push(value)
            total += value.byteLength
        }
    } finally {
        if (!finished) {
            try {
                await reader.cancel()
            } catch {
                // The body may already be closed.
            }
        }
        try {
            reader.releaseLock()
        } catch {
            // The reader was already released.
        }
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        merged.set(chunk, offset)
        offset += chunk.byteLength
    }
    return new TextDecoder().decode(merged)
}

function responseDetail(body: string): string {
    const trimmed = body.trim()
    return trimmed.length === 0 ? '' : `: ${trimmed.slice(0, 500)}`
}

function messageBytes(data: unknown): Uint8Array | null {
    if (typeof data === 'string') return new TextEncoder().encode(data)
    if (data instanceof ArrayBuffer) return new Uint8Array(data)
    if (ArrayBuffer.isView(data)) {
        return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    }
    return null
}

function execStatus(payload: string): {
    readonly status: string | null
    readonly detail: string
} {
    const trimmed = payload.trim()
    if (trimmed === '') return { status: null, detail: '' }
    try {
        const parsed: unknown = JSON.parse(trimmed)
        if (typeof parsed !== 'object' || parsed === null) {
            return { status: null, detail: trimmed }
        }
        const record = parsed as Record<string, unknown>
        const status = typeof record.status === 'string' ? record.status : null
        const detail =
            typeof record.message === 'string'
                ? record.message
                : typeof record.reason === 'string'
                  ? record.reason
                  : trimmed
        return { status, detail: detail.slice(0, 500) }
    } catch {
        return { status: null, detail: trimmed.slice(0, 500) }
    }
}

export class KubernetesApiClient {
    private readonly apiUrl: string
    private readonly token: string
    private readonly caCert: string | null
    private readonly fetchImpl: KubernetesFetch
    private readonly webSocketFactory: KubernetesWebSocketFactory

    constructor(options: KubernetesApiClientOptions) {
        this.apiUrl = options.apiUrl.replace(/\/+$/, '')
        this.token = options.token
        this.caCert = options.caCert
        this.fetchImpl = options.fetchImpl ?? fetch
        this.webSocketFactory =
            options.webSocketFactory ?? defaultWebSocketFactory
    }

    private send(
        method: 'GET' | 'PATCH' | 'DELETE',
        path: string,
        options: {
            readonly body?: Record<string, unknown>
            readonly contentType?: string
        } = {}
    ): Effect.Effect<
        {
            readonly ok: boolean
            readonly status: number
            readonly text: string
        },
        RuntimeInvalid
    > {
        const init: KubernetesRequestInit = {
            method,
            headers: {
                Accept: 'application/json',
                Authorization: `Bearer ${this.token}`,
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
            ...(this.caCert === null ? {} : { tls: { ca: this.caCert } }),
        }
        const url = `${this.apiUrl}${path}`
        return fromAbortable(
            async (signal) => {
                const response = await this.fetchImpl(url, {
                    ...init,
                    signal,
                })
                return {
                    ok: response.ok,
                    status: response.status,
                    text: await response.text(),
                }
            },
            (error) =>
                new RuntimeInvalid({
                    reason: `Kubernetes API ${method} ${path} failed: ${errorMessage(error)}`,
                })
        )
    }

    private request(
        method: 'GET' | 'PATCH' | 'DELETE',
        path: string,
        options: {
            readonly body?: Record<string, unknown>
            readonly contentType?: string
            readonly allowNotFound?: boolean
        } = {}
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.send(method, path, options)
            if (!response.ok) {
                if (options.allowNotFound === true && response.status === 404) {
                    return null
                }
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Kubernetes API ${method} ${path} failed with HTTP ${String(response.status)}${responseDetail(response.text)}`,
                    })
                )
            }
            if (response.text.trim() === '') return null
            try {
                const parsed: unknown = JSON.parse(response.text)
                return typeof parsed === 'object' && parsed !== null
                    ? (parsed as Record<string, unknown>)
                    : null
            } catch {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Kubernetes API ${method} ${path} returned invalid JSON`,
                    })
                )
            }
        })
    }

    private requestText(
        method: 'GET',
        path: string
    ): Effect.Effect<string, RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* this.send(method, path)
            if (!response.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Kubernetes API ${method} ${path} failed with HTTP ${String(response.status)}${responseDetail(response.text)}`,
                    })
                )
            }
            return response.text
        })
    }

    private resourcePath(
        kind: KubernetesResourceKind,
        namespace: string,
        name?: string
    ): string {
        const collection = `/${RESOURCE_PATHS[kind]}/namespaces/${encodeURIComponent(namespace)}/${kind}`
        return name === undefined
            ? collection
            : `${collection}/${encodeURIComponent(name)}`
    }

    /** Server-side apply: create or update in one idempotent call. */
    applyResource(
        kind: KubernetesResourceKind,
        namespace: string,
        manifest: Record<string, unknown>
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return Effect.gen({ self: this }, function* () {
            const name = yield* Effect.try({
                try: () => metadataName(manifest),
                catch: (cause) =>
                    cause instanceof RuntimeInvalid
                        ? cause
                        : new RuntimeInvalid({
                              reason: 'A Kubernetes manifest has no metadata.name',
                          }),
            })
            return yield* this.request(
                'PATCH',
                `${this.resourcePath(kind, namespace, name)}?fieldManager=deployer&force=true`,
                {
                    body: manifest,
                    contentType: 'application/apply-patch+yaml',
                }
            )
        })
    }

    getResource(
        kind: KubernetesResourceKind,
        namespace: string,
        name: string
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return this.request('GET', this.resourcePath(kind, namespace, name), {
            allowNotFound: true,
        })
    }

    listResources(
        kind: KubernetesResourceKind,
        namespace: string,
        labelSelector: string
    ): Effect.Effect<Record<string, unknown>[], RuntimeInvalid> {
        return this.request(
            'GET',
            `${this.resourcePath(kind, namespace)}?labelSelector=${encodeURIComponent(labelSelector)}`
        ).pipe(
            Effect.map((body) => {
                const items = body?.items
                return Array.isArray(items)
                    ? items.filter(
                          (item): item is Record<string, unknown> =>
                              typeof item === 'object' && item !== null
                      )
                    : []
            })
        )
    }

    /** Deletion is idempotent: a resource already gone is not an error. */
    deleteResource(
        kind: KubernetesResourceKind,
        namespace: string,
        name: string
    ): Effect.Effect<void, RuntimeInvalid> {
        return this.request(
            'DELETE',
            `${this.resourcePath(kind, namespace, name)}?propagationPolicy=Background`,
            { allowNotFound: true }
        ).pipe(Effect.asVoid)
    }

    /** GET `/version` — the closest honest answer to "is the control plane there?". */
    getVersion(): Effect.Effect<Record<string, unknown>, RuntimeInvalid> {
        return this.request('GET', '/version').pipe(
            Effect.flatMap((version) =>
                version === null
                    ? Effect.fail(
                          new RuntimeInvalid({
                              reason: 'Kubernetes API GET /version returned an empty body',
                          })
                      )
                    : Effect.succeed(version)
            )
        )
    }

    /** GET a pod's log stream as text. */
    getPodLogs(
        namespace: string,
        pod: string,
        options: KubernetesPodLogsOptions = {}
    ): Effect.Effect<string, RuntimeInvalid> {
        const query = new URLSearchParams()
        if (options.container !== undefined && options.container !== '') {
            query.set('container', options.container)
        }
        if (options.tailLines !== undefined) {
            query.set('tailLines', String(Math.max(0, options.tailLines)))
        }
        if (options.sinceSeconds !== undefined) {
            query.set('sinceSeconds', String(Math.max(0, options.sinceSeconds)))
        }
        if (options.sinceTime !== undefined && options.sinceTime !== '') {
            query.set('sinceTime', options.sinceTime)
        }
        if (options.timestamps === true) query.set('timestamps', 'true')
        if (options.previous === true) query.set('previous', 'true')
        const suffix = query.toString() === '' ? '' : `?${query.toString()}`
        return this.requestText(
            'GET',
            `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(pod)}/log${suffix}`
        )
    }

    /**
     * Read pod usage from metrics.k8s.io (`v1beta1`). The response is bounded
     * and malformed JSON or an oversized body is a typed `RuntimeInvalid`, never
     * an empty "no metrics" success.
     */
    listPodMetrics(
        namespace: string,
        options: KubernetesPodMetricsOptions = {}
    ): Effect.Effect<Record<string, unknown>[], RuntimeInvalid> {
        const query = new URLSearchParams()
        if (
            options.labelSelector !== undefined &&
            options.labelSelector !== ''
        ) {
            query.set('labelSelector', options.labelSelector)
        }
        const suffix = query.toString() === '' ? '' : `?${query.toString()}`
        const path = `/apis/metrics.k8s.io/v1beta1/namespaces/${encodeURIComponent(namespace)}/pods${suffix}`
        const maxBytes = Math.max(
            1,
            Math.trunc(
                options.maxBytes ?? KUBERNETES_POD_METRICS_DEFAULT_MAX_BYTES
            )
        )
        const url = `${this.apiUrl}${path}`
        return fromAbortable(
            async (signal) => {
                const response = await this.fetchImpl(url, {
                    method: 'GET',
                    headers: {
                        Accept: 'application/json',
                        Authorization: `Bearer ${this.token}`,
                    },
                    ...(this.caCert === null
                        ? {}
                        : { tls: { ca: this.caCert } }),
                    signal,
                })
                const text = await readBoundedText(response, maxBytes, path)
                if (!response.ok) {
                    return {
                        ok: false as const,
                        status: response.status,
                        text,
                    }
                }
                return { ok: true as const, status: response.status, text }
            },
            (error) =>
                error instanceof RuntimeInvalid
                    ? error
                    : new RuntimeInvalid({
                          reason: `Kubernetes API GET ${path} failed: ${errorMessage(error)}`,
                      })
        ).pipe(
            Effect.flatMap((response) => {
                if (!response.ok) {
                    return Effect.fail(
                        new RuntimeInvalid({
                            reason: `Kubernetes API GET ${path} failed with HTTP ${String(response.status)}${responseDetail(response.text)}`,
                        })
                    )
                }
                if (response.text.trim() === '') return Effect.succeed([])
                try {
                    const parsed: unknown = JSON.parse(response.text)
                    if (
                        typeof parsed !== 'object' ||
                        parsed === null ||
                        Array.isArray(parsed)
                    ) {
                        return Effect.fail(
                            new RuntimeInvalid({
                                reason: `Kubernetes API GET ${path} returned an unexpected body`,
                            })
                        )
                    }
                    const items = (parsed as Record<string, unknown>).items
                    if (!Array.isArray(items)) return Effect.succeed([])
                    return Effect.succeed(
                        items.filter(
                            (item): item is Record<string, unknown> =>
                                typeof item === 'object' && item !== null
                        )
                    )
                } catch {
                    return Effect.fail(
                        new RuntimeInvalid({
                            reason: `Kubernetes API GET ${path} returned invalid JSON`,
                        })
                    )
                }
            })
        )
    }

    /** POST-less exec over the v4 channel protocol (`v4.channel.k8s.io`). */
    exec(
        namespace: string,
        pod: string,
        command: readonly string[],
        options: KubernetesExecOptions = {}
    ): Effect.Effect<KubernetesExecResult, RuntimeInvalid> {
        return fromAbortable(
            async (signal) =>
                this.execOverWebSocket(
                    namespace,
                    pod,
                    command,
                    options,
                    signal
                ),
            (error) =>
                error instanceof RuntimeInvalid
                    ? error
                    : new RuntimeInvalid({
                          reason: `Kubernetes exec in '${namespace}/${pod}' failed: ${errorMessage(error)}`,
                      })
        )
    }

    private execUrl(
        namespace: string,
        pod: string,
        command: readonly string[],
        container: string | undefined
    ): string {
        const query = new URLSearchParams()
        for (const part of command) query.append('command', part)
        query.set('stdout', '1')
        query.set('stderr', '1')
        query.set('tty', '0')
        if (container !== undefined && container !== '') {
            query.set('container', container)
        }
        const wsBase = this.apiUrl
            .replace(/^http:/, 'ws:')
            .replace(/^https:/, 'wss:')
        return `${wsBase}/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(pod)}/exec?${query.toString()}`
    }

    private execOverWebSocket(
        namespace: string,
        pod: string,
        command: readonly string[],
        options: KubernetesExecOptions,
        signal: AbortSignal
    ): Promise<KubernetesExecResult> {
        if (command.length === 0) {
            return Promise.reject(
                new RuntimeInvalid({
                    reason: 'Kubernetes exec needs at least one command argument',
                })
            )
        }
        if (signal.aborted) {
            return Promise.reject(
                new RuntimeInvalid({
                    reason: `Kubernetes exec in '${namespace}/${pod}' was aborted before it started`,
                })
            )
        }
        const timeoutMs = Math.max(
            1,
            Math.trunc(options.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS)
        )
        const url = this.execUrl(namespace, pod, command, options.container)
        return new Promise<KubernetesExecResult>((resolve, reject) => {
            let stdout = ''
            let stderr = ''
            let settled = false
            let socket: KubernetesWebSocket
            const decoder = new TextDecoder()
            const finish = (settle: () => void, close: boolean): void => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                signal.removeEventListener('abort', onAbort)
                if (close) {
                    try {
                        socket.close()
                    } catch {
                        // A socket that already closed is not a failure.
                    }
                }
                settle()
            }
            const onAbort = (): void => {
                finish(() => {
                    reject(
                        new RuntimeInvalid({
                            reason: `Kubernetes exec in '${namespace}/${pod}' was aborted`,
                        })
                    )
                }, true)
            }
            const timer = setTimeout(() => {
                finish(() => {
                    reject(
                        new RuntimeInvalid({
                            reason: `Kubernetes exec in '${namespace}/${pod}' timed out after ${String(timeoutMs)}ms`,
                        })
                    )
                }, true)
            }, timeoutMs)
            signal.addEventListener('abort', onAbort, { once: true })
            try {
                socket = this.webSocketFactory(url, {
                    protocols: ['v4.channel.k8s.io'],
                    headers: {
                        Authorization: `Bearer ${this.token}`,
                    },
                    ...(this.caCert === null
                        ? {}
                        : { tls: { ca: this.caCert } }),
                })
            } catch (error) {
                finish(() => {
                    reject(
                        new RuntimeInvalid({
                            reason: `Kubernetes exec in '${namespace}/${pod}' could not open a WebSocket: ${errorMessage(error)}`,
                        })
                    )
                }, false)
                return
            }
            socket.onmessage = (event) => {
                const bytes = messageBytes(event.data)
                if (bytes === null || bytes.length === 0) return
                const channel = bytes[0]
                const payload = bytes.subarray(1)
                if (channel === 1) {
                    stdout += decoder.decode(payload)
                    return
                }
                if (channel === 2) {
                    stderr += decoder.decode(payload)
                    return
                }
                if (channel !== 3) return
                const status = execStatus(decoder.decode(payload))
                if (status.status === 'Success') {
                    finish(() => {
                        resolve({ stdout, stderr })
                    }, true)
                    return
                }
                finish(() => {
                    reject(
                        new RuntimeInvalid({
                            reason: `Kubernetes exec in '${namespace}/${pod}' failed${status.detail === '' ? '' : `: ${status.detail}`}`,
                        })
                    )
                }, true)
            }
            socket.onerror = () => {
                finish(() => {
                    reject(
                        new RuntimeInvalid({
                            reason: `Kubernetes exec in '${namespace}/${pod}' closed with an error before reporting Success`,
                        })
                    )
                }, true)
            }
            socket.onclose = () => {
                finish(() => {
                    reject(
                        new RuntimeInvalid({
                            reason: `Kubernetes exec in '${namespace}/${pod}' closed before reporting Success`,
                        })
                    )
                }, false)
            }
        })
    }
}
