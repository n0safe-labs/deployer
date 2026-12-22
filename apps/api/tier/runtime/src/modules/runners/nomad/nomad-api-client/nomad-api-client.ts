/**
 * A minimal Nomad HTTP API client: submit a job, read its deployment, allocations
 * and node address. No Nomad SDK, so the exact payloads are testable with a fake
 * fetch and the runner owns the polling policy.
 */
import { Effect } from 'effect'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import type { NomadClusterConfig } from '../nomad-cluster-config'

export type NomadFetch = (
    input: string,
    init?: RequestInit
) => Promise<Response>

export type NomadApiClientOptions = NomadClusterConfig & {
    readonly fetchImpl?: NomadFetch
}

export type NomadAllocationLogsOptions = {
    readonly task?: string | undefined
    readonly logType?: 'stdout' | 'stderr' | undefined
    readonly offset?: number | undefined
    readonly plain?: boolean | undefined
    readonly maxBytes?: number | undefined
}

export const NOMAD_ALLOCATION_LOGS_DEFAULT_MAX_BYTES = 1_048_576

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
                    reason: `Nomad API GET ${path} response exceeded ${String(maxBytes)} bytes`,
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

export class NomadApiClient {
    private readonly address: string
    private readonly token: string | null
    private readonly namespace: string | null
    private readonly fetchImpl: NomadFetch

    constructor(options: NomadApiClientOptions) {
        this.address = options.address.replace(/\/+$/, '')
        this.token = options.token
        this.namespace = options.namespace
        this.fetchImpl = options.fetchImpl ?? fetch
    }

    private path(path: string): string {
        const namespace = this.namespace
        if (namespace === null || path.includes('namespace=')) return path
        return `${path}${path.includes('?') ? '&' : '?'}namespace=${encodeURIComponent(namespace)}`
    }

    private request(
        method: 'GET' | 'POST' | 'DELETE',
        path: string,
        options: {
            readonly body?: Record<string, unknown>
            readonly allowNotFound?: boolean
        } = {}
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        const url = `${this.address}${this.path(path)}`
        const init: RequestInit = {
            method,
            headers: {
                Accept: 'application/json',
                ...(this.token === null ? {} : { 'X-Nomad-Token': this.token }),
                ...(options.body === undefined
                    ? {}
                    : { 'Content-Type': 'application/json' }),
            },
            ...(options.body === undefined
                ? {}
                : { body: JSON.stringify(options.body) }),
        }
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const response = await this.fetchImpl(url, init)
                const text = await response.text()
                if (!response.ok) {
                    if (
                        options.allowNotFound === true &&
                        response.status === 404
                    ) {
                        return null
                    }
                    throw new RuntimeInvalid({
                        reason: `Nomad API ${method} ${path} failed with HTTP ${String(response.status)}${text.trim() === '' ? '' : `: ${text.trim().slice(0, 500)}`}`,
                    })
                }
                if (text.trim() === '') return null
                try {
                    const parsed: unknown = JSON.parse(text)
                    return typeof parsed === 'object' && parsed !== null
                        ? (parsed as Record<string, unknown>)
                        : null
                } catch {
                    throw new RuntimeInvalid({
                        reason: `Nomad API ${method} ${path} returned invalid JSON`,
                    })
                }
            },
            catch: (error) =>
                error instanceof RuntimeInvalid
                    ? error
                    : new RuntimeInvalid({
                          reason: `Nomad API ${method} ${path} failed: ${errorMessage(error)}`,
                      }),
        })
    }

    /** Submit (create or update) the job. */
    submitJob(
        job: Record<string, unknown>
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return this.request('POST', '/v1/jobs', {
            body: { Job: job },
        })
    }

    /** List jobs visible to the configured namespace. */
    listJobs(): Effect.Effect<Record<string, unknown>[], RuntimeInvalid> {
        const path = '/v1/jobs'
        return this.requestArray('GET', path)
    }

    private requestArray(
        method: 'GET',
        path: string
    ): Effect.Effect<Record<string, unknown>[], RuntimeInvalid> {
        const url = `${this.address}${this.path(path)}`
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const response = await this.fetchImpl(url, {
                    method,
                    headers: {
                        Accept: 'application/json',
                        ...(this.token === null
                            ? {}
                            : { 'X-Nomad-Token': this.token }),
                    },
                })
                const text = await response.text()
                if (!response.ok) {
                    throw new RuntimeInvalid({
                        reason: `Nomad API ${method} ${path} failed with HTTP ${String(response.status)}${text.trim() === '' ? '' : `: ${text.trim().slice(0, 500)}`}`,
                    })
                }
                if (text.trim() === '') return []
                try {
                    const parsed: unknown = JSON.parse(text)
                    return Array.isArray(parsed)
                        ? parsed.filter(
                              (item): item is Record<string, unknown> =>
                                  typeof item === 'object' && item !== null
                          )
                        : []
                } catch {
                    throw new RuntimeInvalid({
                        reason: `Nomad API ${method} ${path} returned invalid JSON`,
                    })
                }
            },
            catch: (error) =>
                error instanceof RuntimeInvalid
                    ? error
                    : new RuntimeInvalid({
                          reason: `Nomad API ${method} ${path} failed: ${errorMessage(error)}`,
                      }),
        })
    }

    /** The latest deployment of a job, or null when Nomad has none. */
    getJobDeployment(
        jobId: string
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return this.request(
            'GET',
            `/v1/job/${encodeURIComponent(jobId)}/deployment`,
            { allowNotFound: true }
        )
    }

    getJob(
        jobId: string
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return this.request('GET', `/v1/job/${encodeURIComponent(jobId)}`, {
            allowNotFound: true,
        })
    }

    listJobAllocations(
        jobId: string
    ): Effect.Effect<Record<string, unknown>[], RuntimeInvalid> {
        const path = `/v1/job/${encodeURIComponent(jobId)}/allocations?all=true`
        const url = `${this.address}${this.path(path)}`
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const response = await this.fetchImpl(url, {
                    method: 'GET',
                    headers: {
                        Accept: 'application/json',
                        ...(this.token === null
                            ? {}
                            : { 'X-Nomad-Token': this.token }),
                    },
                })
                const text = await response.text()
                if (!response.ok) {
                    throw new RuntimeInvalid({
                        reason: `Nomad API GET ${path} failed with HTTP ${String(response.status)}`,
                    })
                }
                if (text.trim() === '') return []
                const parsed: unknown = JSON.parse(text)
                return Array.isArray(parsed)
                    ? parsed.filter(
                          (item): item is Record<string, unknown> =>
                              typeof item === 'object' && item !== null
                      )
                    : []
            },
            catch: (error) =>
                error instanceof RuntimeInvalid
                    ? error
                    : new RuntimeInvalid({
                          reason: `Nomad API GET ${path} failed: ${errorMessage(error)}`,
                      }),
        })
    }

    getNode(
        nodeId: string
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return this.request('GET', `/v1/node/${encodeURIComponent(nodeId)}`, {
            allowNotFound: true,
        })
    }

    /** Plain-text allocation logs with offset/stream selection, bounded by `maxBytes`. */
    getAllocationLogs(
        allocationId: string,
        options: NomadAllocationLogsOptions = {}
    ): Effect.Effect<string, RuntimeInvalid> {
        const query = new URLSearchParams()
        if (options.task !== undefined && options.task !== '') {
            query.set('task', options.task)
        }
        if (options.logType !== undefined) {
            query.set('log_type', options.logType)
        }
        if (options.offset !== undefined) {
            query.set('offset', String(Math.max(0, Math.trunc(options.offset))))
        }
        if (options.plain === true) query.set('plain', 'true')
        const suffix = query.toString() === '' ? '' : `?${query.toString()}`
        const path = `/v1/client/allocation/${encodeURIComponent(allocationId)}/logs${suffix}`
        const maxBytes = Math.max(
            1,
            Math.trunc(
                options.maxBytes ?? NOMAD_ALLOCATION_LOGS_DEFAULT_MAX_BYTES
            )
        )
        const url = `${this.address}${this.path(path)}`
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const response = await this.fetchImpl(url, {
                    method: 'GET',
                    headers: {
                        Accept: 'text/plain',
                        ...(this.token === null
                            ? {}
                            : { 'X-Nomad-Token': this.token }),
                    },
                })
                if (!response.ok) {
                    const text = await response.text()
                    throw new RuntimeInvalid({
                        reason: `Nomad API GET ${path} failed with HTTP ${String(response.status)}${text.trim() === '' ? '' : `: ${text.trim().slice(0, 500)}`}`,
                    })
                }
                return await readBoundedText(response, maxBytes, path)
            },
            catch: (error) =>
                error instanceof RuntimeInvalid
                    ? error
                    : new RuntimeInvalid({
                          reason: `Nomad API GET ${path} failed: ${errorMessage(error)}`,
                      }),
        })
    }

    /** Raw allocation resource usage stats; null when Nomad has none. */
    getAllocationStats(
        allocationId: string
    ): Effect.Effect<Record<string, unknown> | null, RuntimeInvalid> {
        return this.request(
            'GET',
            `/v1/client/allocation/${encodeURIComponent(allocationId)}/stats`
        )
    }

    /** Nomad's own `/v1/metrics` snapshot (JSON), when the cluster exposes it. */
    getMetrics(): Effect.Effect<
        Record<string, unknown> | null,
        RuntimeInvalid
    > {
        return this.request('GET', '/v1/metrics')
    }

    /** Deregister (and optionally purge) a job; a job already gone is not an error. */
    stopJob(
        jobId: string,
        options: { readonly purge?: boolean } = {}
    ): Effect.Effect<void, RuntimeInvalid> {
        return this.request(
            'DELETE',
            `/v1/job/${encodeURIComponent(jobId)}${options.purge === true ? '?purge=true' : ''}`,
            { allowNotFound: true }
        ).pipe(Effect.asVoid)
    }
}
