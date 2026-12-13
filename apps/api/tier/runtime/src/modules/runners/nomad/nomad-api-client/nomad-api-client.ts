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

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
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
            try: async () => {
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
            try: async () => {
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
