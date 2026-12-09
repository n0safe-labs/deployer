import { renderDeployerConfigYaml } from '../render'

import { LiveImportError } from './types'

import type { ConfigImportDraft, ConfigImportResult } from '../types'
import type { LiveFetch, LiveImportResult, LiveProvider } from './types'

export type LiveRequestContext = {
    readonly provider: LiveProvider
    readonly token: string
    readonly fetch: LiveFetch
    /** The caller's fiber signal; combined with the per-request timeout. */
    readonly signal?: AbortSignal
    readonly now: () => Date
    readonly timeoutMs: number
    readonly maxRetries: number
}

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_RETRIES = 2

export function requestContext(
    provider: LiveProvider,
    options: {
        readonly token: string
        readonly fetch?: LiveFetch
        readonly signal?: AbortSignal
        readonly now?: () => Date
        readonly timeoutMs?: number
        readonly maxRetries?: number
    }
): LiveRequestContext {
    if (options.token.trim() === '') {
        throw new LiveImportError(
            provider,
            null,
            `${provider}: the API token is empty`
        )
    }
    const globalFetch = (globalThis as { fetch?: LiveFetch }).fetch
    const fetchImpl = options.fetch ?? globalFetch
    if (fetchImpl === undefined) {
        throw new LiveImportError(
            provider,
            null,
            `${provider}: no fetch implementation is available`
        )
    }
    return {
        provider,
        token: options.token,
        fetch: fetchImpl,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        now: options.now ?? (() => new Date()),
        timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    }
}

/** Remove the token and bearer form from any text that could reach an error. */
export function redact(value: string, token: string): string {
    let text = value
    if (token !== '') {
        text = text.split(token).join('[redacted]')
        text = text.split(encodeURIComponent(token)).join('[redacted]')
        text = text.split(`Bearer ${token}`).join('[redacted]')
    }
    return text
}

function timeoutSignal(timeoutMs: number): AbortSignal | undefined {
    if (typeof AbortSignal === 'undefined') return undefined
    if (typeof AbortSignal.timeout !== 'function') return undefined
    return AbortSignal.timeout(timeoutMs)
}

/**
 * The per-request signal: the caller's fiber signal plus the bounded timeout.
 * `AbortSignal.any` is used when the runtime has it; otherwise the timeout wins
 * (the caller can still stop between retries because each attempt is checked).
 */
function requestSignal(ctx: LiveRequestContext): AbortSignal | undefined {
    const timeout = timeoutSignal(ctx.timeoutMs)
    if (ctx.signal === undefined) return timeout
    if (timeout === undefined) return ctx.signal
    const anyOf = (
        AbortSignal as unknown as {
            any?: (signals: AbortSignal[]) => AbortSignal
        }
    ).any
    return anyOf === undefined ? timeout : anyOf([ctx.signal, timeout])
}

function retryable(status: number): boolean {
    return (
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504
    )
}

function responseMessage(text: string, token: string): string {
    const redacted = redact(text, token).replace(/\s+/g, ' ').trim()
    return redacted.length > 300 ? `${redacted.slice(0, 297)}...` : redacted
}

function readJson(text: string, ctx: LiveRequestContext): unknown {
    if (text.trim() === '') return null
    try {
        return JSON.parse(text) as unknown
    } catch {
        throw new LiveImportError(
            ctx.provider,
            null,
            `${ctx.provider}: the API returned a response that is not JSON`
        )
    }
}

/**
 * A bounded GET with an injected fetch: no infinite loops, no auth retry and
 * no token in any error. A 401/403 fails immediately with "token rejected".
 */
export async function requestJson(
    ctx: LiveRequestContext,
    url: string,
    accept = 'application/json'
): Promise<unknown> {
    let attempt = 0
    for (;;) {
        if (ctx.signal?.aborted === true) {
            throw new LiveImportError(
                ctx.provider,
                null,
                `${ctx.provider}: the live import was cancelled`
            )
        }
        const signal = requestSignal(ctx)
        let response
        try {
            response = await ctx.fetch(url, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${ctx.token}`,
                    Accept: accept,
                },
                ...(signal === undefined ? {} : { signal }),
            })
        } catch (error: unknown) {
            if (attempt < ctx.maxRetries) {
                attempt += 1
                continue
            }
            const message = redact(
                error instanceof Error ? error.message : String(error),
                ctx.token
            )
            throw new LiveImportError(
                ctx.provider,
                null,
                `${ctx.provider}: the API request failed after ${String(attempt + 1)} attempt(s): ${message}`
            )
        }

        if (response.status === 401 || response.status === 403) {
            throw new LiveImportError(
                ctx.provider,
                response.status,
                `${ctx.provider}: the API rejected the token (${String(response.status)} ${response.statusText}); check the token and its scopes`
            )
        }

        let text: string
        try {
            text = await response.text()
        } catch (error: unknown) {
            throw new LiveImportError(
                ctx.provider,
                response.status,
                `${ctx.provider}: the API response could not be read: ${redact(
                    error instanceof Error ? error.message : String(error),
                    ctx.token
                )}`
            )
        }
        if (response.ok) {
            return readJson(text, ctx)
        }

        if (retryable(response.status) && attempt < ctx.maxRetries) {
            attempt += 1
            continue
        }

        const detail = responseMessage(text, ctx.token)
        throw new LiveImportError(
            ctx.provider,
            response.status,
            `${ctx.provider}: the API returned ${String(response.status)} ${response.statusText}${detail === '' ? '' : `: ${detail}`}`
        )
    }
}

export function liveResult(
    provider: LiveProvider,
    draft: ConfigImportDraft,
    now: Date
): LiveImportResult {
    const warnings = [
        {
            code: `${provider}/live-read`,
            path: '$',
            message: `Read from the ${provider} API at ${now.toISOString()}; the generated file is a snapshot and must still be reviewed before apply.`,
        },
        ...draft.warnings,
    ]
    const result: ConfigImportResult = {
        ...draft,
        warnings,
        source: provider,
        yaml: renderDeployerConfigYaml(draft.config),
    }
    return { result }
}
