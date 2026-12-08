import { assertSafeNotificationUrl, type TargetGuardOptions } from '../ssrf'

/** A short-lived JSON POST with every SSRF and resource-abuse guard in one place. */
export type PostResult = {
    readonly delivered: boolean
    readonly statusCode?: number
    readonly error?: string
    /** HTTP calls made, including the first one. */
    readonly attempts: number
}

export type RetryOptions = TargetGuardOptions & {
    /** Bounded: 1 means no retry. Kept small so one outbox attempt cannot stall a consumer. */
    readonly maxAttempts?: number
    /** Base delay; doubled after each retry. */
    readonly retryDelayMs?: number
    /** Injectable for tests. */
    readonly sleep?: (ms: number) => Promise<void>
}

const TIMEOUT_MS = 10_000
/** A notification is a few hundred bytes; a target may not stream a large body back at us. */
const MAX_RESPONSE_BYTES = 16_384
const DEFAULT_MAX_ATTEMPTS = 3
const DEFAULT_RETRY_DELAY_MS = 300

async function readCapped(response: Response): Promise<string> {
    const body = response.body
    if (body === null) return ''
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let bytes = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            const remaining = MAX_RESPONSE_BYTES - bytes
            if (remaining <= 0) break
            chunks.push(value.subarray(0, remaining))
            bytes += Math.min(value.byteLength, remaining)
        }
    } finally {
        await reader.cancel().catch(() => undefined)
    }
    return new TextDecoder().decode(
        chunks.reduce((all, chunk) => {
            const merged = new Uint8Array(all.length + chunk.length)
            merged.set(all)
            merged.set(chunk, all.length)
            return merged
        }, new Uint8Array())
    )
}

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** A 5xx, a timeout, 408 and 429 are worth another call; every other 4xx is not. */
function retryableStatus(status: number): boolean {
    return status === 408 || status === 429 || status >= 500
}

const defaultSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, ms)
    })

async function requestWithRetry(
    url: string,
    init: RequestInit,
    options: RetryOptions
): Promise<PostResult> {
    const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)
    const baseDelay = Math.max(0, options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS)
    const sleep = options.sleep ?? defaultSleep
    let attempts = 0

    for (;;) {
        attempts += 1

        try {
            await assertSafeNotificationUrl(url, options)
        } catch (error) {
            // The guard never retries: the target is refused, not slow.
            return { delivered: false, error: describe(error), attempts }
        }

        try {
            const response = await fetch(url, {
                ...init,
                // A redirect is an SSRF bypass: the second hop was never validated.
                redirect: 'manual',
                signal: AbortSignal.timeout(TIMEOUT_MS),
            })

            if (response.status >= 300 && response.status < 400)
                return {
                    delivered: false,
                    statusCode: response.status,
                    error: 'redirect refused',
                    attempts,
                }

            const body = await readCapped(response)
            if (response.ok)
                return {
                    delivered: true,
                    statusCode: response.status,
                    attempts,
                }

            if (retryableStatus(response.status) && attempts < maxAttempts) {
                await sleep(baseDelay * 2 ** (attempts - 1))
                continue
            }
            return {
                delivered: false,
                statusCode: response.status,
                error: `HTTP ${String(response.status)}${
                    body.length > 0 ? `: ${body.slice(0, 200)}` : ''
                }`,
                attempts,
            }
        } catch (error) {
            if (attempts < maxAttempts) {
                await sleep(baseDelay * 2 ** (attempts - 1))
                continue
            }
            return { delivered: false, error: describe(error), attempts }
        }
    }
}

/**
 * POST JSON to a validated target.
 *
 * Failures are RETURNED, not thrown: a channel that answers 500 or a host that does
 * not resolve is a delivery outcome the dispatcher records and retries through the
 * outbox, not a defect that should escape the consumer.
 */
export async function postJson(
    url: string,
    payload: unknown,
    headers: Record<string, string> = {},
    options: RetryOptions = {}
): Promise<PostResult> {
    return requestWithRetry(
        url,
        {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'user-agent': 'deployer-notifications/1',
                ...headers,
            },
            body: JSON.stringify(payload),
        },
        options
    )
}

/**
 * POST an `application/x-www-form-urlencoded` body.
 *
 * Pushover's message endpoint is form-encoded; keeping this beside `postJson`
 * means both transports share the SSRF guard, redirect refusal, capped response
 * and bounded retry instead of growing a second HTTP path.
 */
export async function postForm(
    url: string,
    fields: Readonly<Record<string, string>>,
    headers: Record<string, string> = {},
    options: RetryOptions = {}
): Promise<PostResult> {
    return requestWithRetry(
        url,
        {
            method: 'POST',
            headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'user-agent': 'deployer-notifications/1',
                ...headers,
            },
            body: new URLSearchParams(fields).toString(),
        },
        options
    )
}
