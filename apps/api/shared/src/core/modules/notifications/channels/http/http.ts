import { Duration } from 'effect'

import {
    EgressDenied,
    EgressPolicy,
    HttpFailed,
    HttpTimeout,
    ResponseTooLarge,
    SafeHttpClient,
    TooManyRedirects,
    type EgressPolicy as Policy,
    type HttpReq,
    type HttpRes,
} from '@deployer/effect-infra'

import type { ResolvedTargetAddress, TargetGuardOptions } from '../../ssrf/ssrf'

/** A short-lived JSON POST with every SSRF and resource-abuse guard in one place. */
export type PostResult = {
    readonly delivered: boolean
    readonly statusCode?: number
    readonly error?: string
    /** HTTP calls made, including the first one. */
    readonly attempts: number
}

/** The Promise boundary of `SafeHttp`; injectable so specs never touch the network. */
export type NotificationHttpRequest = (
    req: HttpReq,
    policy: Policy
) => Promise<HttpRes>

export type RetryOptions = Pick<TargetGuardOptions, 'resolve'> & {
    /** Bounded: 1 means no retry. Kept small so one outbox attempt cannot stall a consumer. */
    readonly maxAttempts?: number
    /** Base delay; doubled after each retry. */
    readonly retryDelayMs?: number
    /** Per-call override of the policy timeout (a channel test's send budget). */
    readonly timeoutMs?: number
    /** Injectable for tests. */
    readonly sleep?: (ms: number) => Promise<void>
    /** Injectable for tests; production uses `SafeHttpClient`. */
    readonly request?: NotificationHttpRequest
}

/**
 * The send budget a dispatcher may pass down. Spelled structurally instead of
 * importing `ChannelSendOptions` so the leaf transport does not reach back into
 * the adapter type set.
 */
export type RetryBudget = {
    readonly maxAttempts?: number
    readonly budgetMs?: number
}

/**
 * Project a send budget onto the HTTP retry policy: the attempt cap stays a cap,
 * and the total budget becomes the per-call timeout.
 */
export function retryOptionsOf(options?: RetryBudget): RetryOptions {
    if (options === undefined) return {}
    return {
        ...(options.maxAttempts === undefined
            ? {}
            : { maxAttempts: options.maxAttempts }),
        ...(options.budgetMs === undefined
            ? {}
            : { timeoutMs: options.budgetMs }),
    }
}

export const NOTIFICATION_HTTP_TIMEOUT_MS = 10_000
/** A notification is a few hundred bytes; a target may not stream a large body back at us. */
export const MAX_RESPONSE_BYTES = 16_384
export const DEFAULT_MAX_ATTEMPTS = 3
export const DEFAULT_RETRY_DELAY_MS = 300

/**
 * Worst-case wall clock for one HTTP delivery at the production retry budget
 * (`DEFAULT_MAX_ATTEMPTS`): the timeout times the attempts plus the backoff
 * between them. A channel test overrides both with `retryOptionsOf`, so its own
 * ceiling is `CHANNEL_TEST_BUDGET_MS`, not this one.
 */
export const NOTIFICATION_HTTP_BUDGET_MS =
    NOTIFICATION_HTTP_TIMEOUT_MS * DEFAULT_MAX_ATTEMPTS +
    DEFAULT_RETRY_DELAY_MS * (2 ** DEFAULT_MAX_ATTEMPTS - 1)

/**
 * The egress policy for an operator-supplied notification URL.
 *
 * `SafeHttp` resolves once, validates every answer, connects to the pinned address,
 * refuses redirects (an unvalidated second hop is an SSRF bypass), caps the response
 * and enforces the timeout. Notification targets are https-only, unlike the generic
 * user-supplied policy.
 */
export const NOTIFICATION_HTTP_POLICY: Policy = {
    ...EgressPolicy.userSupplied,
    schemes: ['https'],
    timeout: Duration.millis(NOTIFICATION_HTTP_TIMEOUT_MS),
    maxBytes: MAX_RESPONSE_BYTES,
    followRedirects: 0,
}

const safeHttp = new SafeHttpClient()

/**
 * The policy for THIS call: the shared production policy, or the same policy with
 * the caller's budget as its timeout (a test send does not get the 10 s default).
 */
function policyFor(options: RetryOptions): Policy {
    if (options.timeoutMs === undefined) return NOTIFICATION_HTTP_POLICY
    return {
        ...NOTIFICATION_HTTP_POLICY,
        timeout: Duration.millis(options.timeoutMs),
    }
}

/** A 5xx, a timeout, 408 and 429 are worth another call; every other 4xx is not. */
function retryableStatus(status: number): boolean {
    return status === 408 || status === 429 || status >= 500
}

const defaultSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, ms)
    })

/** Safe sentences: a raw transport error can name the address a host resolved to. */
function failureReason(error: unknown): string {
    if (error instanceof EgressDenied)
        return 'target refused: not allowed by the network policy'
    if (error instanceof HttpTimeout) return 'target timed out'
    if (error instanceof ResponseTooLarge) return 'response body is too large'
    if (error instanceof TooManyRedirects) return 'redirect refused'
    if (error instanceof HttpFailed) return 'connection failed'
    return 'delivery failed'
}

function retryableFailure(error: unknown): boolean {
    return error instanceof HttpTimeout || error instanceof HttpFailed
}

async function requestWithRetry(
    request: HttpReq,
    options: RetryOptions
): Promise<PostResult> {
    const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)
    const baseDelay = Math.max(
        0,
        options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
    )
    const sleep = options.sleep ?? defaultSleep
    const resolve = options.resolve
    const client =
        resolve === undefined
            ? safeHttp
            : new SafeHttpClient({
                  resolve: async (host: string) => {
                      const answer = await resolve(host)
                      const answers = Array.isArray(answer)
                          ? (answer as readonly ResolvedTargetAddress[])
                          : [answer as ResolvedTargetAddress]
                      return answers.map(({ address }) => ({ address }))
                  },
              })
    const send =
        options.request ??
        ((req: HttpReq, policy: Policy) => client.request(req, policy))
    const policy = policyFor(options)
    let attempts = 0

    for (;;) {
        attempts += 1

        let response: HttpRes
        try {
            response = await send(request, policy)
        } catch (error) {
            if (!retryableFailure(error) || attempts >= maxAttempts)
                return {
                    delivered: false,
                    error: failureReason(error),
                    attempts,
                }
            await sleep(baseDelay * 2 ** (attempts - 1))
            continue
        }

        if (response.status >= 300 && response.status < 400)
            return {
                delivered: false,
                statusCode: response.status,
                error: 'redirect refused',
                attempts,
            }

        if (response.status >= 200 && response.status < 300)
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
            // Never echo the target's response body: it is an attacker-controlled read-back channel.
            error: `HTTP ${String(response.status)}`,
            attempts,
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
        {
            method: 'POST',
            url,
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
        {
            method: 'POST',
            url,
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
