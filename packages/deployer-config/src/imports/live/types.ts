import type { ConfigImportSource, ConfigImportResult } from '../types'

export type LiveProvider = 'heroku' | 'render' | 'vercel' | 'fly'

export const LIVE_PROVIDERS = ['heroku', 'render', 'vercel', 'fly'] as const

/** The subset of `fetch` the clients use; tests pass a fake. */
export type LiveFetchResponse = {
    readonly ok: boolean
    readonly status: number
    readonly statusText: string
    text(): Promise<string>
}

export type LiveFetchInit = {
    readonly method: 'GET'
    readonly headers: Readonly<Record<string, string>>
    readonly signal?: AbortSignal
}

export type LiveFetch = (
    url: string,
    init: LiveFetchInit
) => Promise<LiveFetchResponse>

export type LiveImportOptions = {
    /** The provider API token. Never stored, logged or echoed in errors. */
    readonly token: string
    /** Optional app/project name (or id for Render/Vercel). */
    readonly appName?: string
    /** Injected for tests; defaults to the global fetch. */
    readonly fetch?: LiveFetch
    /** The caller's fiber signal; cancelling it aborts the provider HTTP call. */
    readonly signal?: AbortSignal
    /** Injected clock; defaults to `() => new Date()`. */
    readonly now?: () => Date
    /** Per-request timeout; defaults to 15 seconds. */
    readonly timeoutMs?: number
    /** Transient retries; defaults to 2 (three attempts total). Auth is never retried. */
    readonly maxRetries?: number
    /** Page cap; defaults to 10. */
    readonly maxPages?: number
}

export type LiveImportResult = {
    readonly result: ConfigImportResult
}

export class LiveImportError extends Error {
    readonly provider: LiveProvider
    readonly status: number | null

    constructor(
        provider: LiveProvider,
        status: number | null,
        message: string
    ) {
        super(message)
        this.name = 'LiveImportError'
        this.provider = provider
        this.status = status
    }
}

export function liveSource(provider: LiveProvider): ConfigImportSource {
    return provider
}
