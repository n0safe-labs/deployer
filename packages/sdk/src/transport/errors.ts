import {
    classifyError,
    procedureLabel,
} from '@deployer/orpc-utils/client/normalize-error'
import { redactBody, redactSecret } from '@deployer/orpc-utils/client/redact'

import { isObjectLike } from '@n0safe-labs/type-guards'

export { redactBody, redactSecret }

/**
 * Everything the SDK throws derives from one class, so a caller can catch the
 * transport boundary once and still switch on a machine-readable `kind`.
 *
 * The SDK deliberately does NOT retain the raw upstream error as `cause`: an
 * error response body and a transport error can both carry request details,
 * and the one thing an error must never do here is print the API token.
 */
export type DeployerErrorKind =
    'http' | 'network' | 'timeout' | 'aborted' | 'invalid-response' | 'stream'

export type DeployerErrorInit = {
    readonly kind: DeployerErrorKind
    readonly message: string
    readonly status?: number | undefined
    readonly code?: string | undefined
    readonly body?: unknown
    readonly retryable?: boolean | undefined
}

export class DeployerError extends Error {
    readonly kind: DeployerErrorKind
    readonly status: number | undefined
    readonly code: string | undefined
    readonly body: unknown
    /**
     * Whether a caller may reasonably attempt the SAME operation again.
     *
     * `network`, `429` and most `5xx` answers are marked retryable; a `4xx`
     * refusal and a timeout are not (a timeout may have applied the write). The
     * SDK never retries on its own: a replayed POST is a duplicate release.
     */
    readonly retryable: boolean

    constructor(init: DeployerErrorInit) {
        super(init.message)
        this.name = new.target.name
        this.kind = init.kind
        this.status = init.status
        this.code = init.code
        this.body = init.body
        this.retryable =
            init.retryable ??
            (init.kind === 'network' ||
                init.kind === 'stream' ||
                init.status === 429 ||
                (init.status !== undefined &&
                    init.status >= 500 &&
                    init.status !== 501))
    }
}

export class DeployerHttpError extends DeployerError {
    declare readonly kind: 'http'
    declare readonly status: number

    constructor(
        init: Omit<DeployerErrorInit, 'kind' | 'status'> & {
            readonly status: number
        }
    ) {
        super({ ...init, kind: 'http' })
    }
}

export class DeployerNetworkError extends DeployerError {
    declare readonly kind: 'network'

    constructor(message: string) {
        super({ kind: 'network', message })
    }
}

export class DeployerTimeoutError extends DeployerError {
    declare readonly kind: 'timeout'

    constructor(message: string) {
        super({ kind: 'timeout', message, retryable: false })
    }
}

export class DeployerAbortError extends DeployerError {
    declare readonly kind: 'aborted'

    constructor(message = 'The Deployer API request was aborted.') {
        super({ kind: 'aborted', message, retryable: false })
    }
}

export class DeployerInvalidResponseError extends DeployerError {
    declare readonly kind: 'invalid-response'

    constructor(
        message: string,
        options: { readonly status?: number; readonly body?: unknown } = {}
    ) {
        super({
            kind: 'invalid-response',
            message,
            status: options.status,
            body: options.body,
            retryable: false,
        })
    }
}

export class DeployerStreamError extends DeployerError {
    declare readonly kind: 'stream'

    constructor(
        init: Omit<DeployerErrorInit, 'kind'> & {
            readonly message: string
        }
    ) {
        super({ ...init, kind: 'stream' })
    }
}

export function isDeployerError(value: unknown): value is DeployerError {
    return value instanceof DeployerError
}

/** What the BFF's oRPC error body looks like on the wire. */
export type DeployerErrorBody = {
    readonly defined?: boolean
    readonly code?: string
    readonly message?: string
    readonly data?: unknown
}

export type ErrorContext = {
    readonly token?: string | undefined
    readonly timeoutMs?: number | undefined
    readonly timedOut?: boolean | undefined
    readonly callerSignal?: AbortSignal | undefined
    readonly procedure?: readonly string[] | undefined
}

/**
 * The status/code/body reading of an upstream failure lives in the shared
 * `classifyError` core (`@deployer/orpc-utils/client`); this module keeps only
 * the SDK-specific mapping onto its public error classes, messages and
 * retryable rules. Redaction is likewise the shared implementation, re-exported
 * above for the module's existing call sites.
 */

/**
 * Convert any failure at the transport boundary into the SDK's one error shape.
 *
 * This is the only place that reads an upstream error, so status/code/body
 * extraction lives once: oRPC-defined errors, bare response errors (a guard's
 * plain 401), parser failures and fetch-level network errors all end here.
 */
export function normalizeError(
    error: unknown,
    context: ErrorContext = {}
): DeployerError {
    if (error instanceof DeployerError) return error

    const token = context.token
    const label = procedureLabel(context.procedure)
    const redact = (value: string): string => redactSecret(value, token)
    const classified = classifyError(error, {
        token,
        timedOut: context.timedOut,
        callerSignal: context.callerSignal,
        procedure: context.procedure,
    })

    if (classified.outcome === 'aborted') {
        return new DeployerAbortError(
            `The Deployer API request${label} was aborted.`
        )
    }

    if (classified.outcome === 'timeout') {
        const timeout =
            context.timeoutMs === undefined
                ? 'the configured timeout'
                : `${String(context.timeoutMs)}ms`
        return new DeployerTimeoutError(
            `The Deployer API did not answer${label} within ${timeout}.`
        )
    }

    if (classified.outcome === 'http') {
        // An `http` reading always carries a status by construction.
        const status = classified.status ?? 500
        // A non-2xx whose body is not oRPC JSON (a guard's plain-text 401) is
        // still an HTTP refusal, reported without a code. Only a
        // successful-but-unreadable answer is an "invalid response" (below).
        if (classified.malformed) {
            return new DeployerHttpError({
                status,
                body: classified.body,
                message: redact(
                    `The Deployer API answered ${String(status)}${label}: ${classified.originalMessage ?? ''}`
                ),
            })
        }
        const codePart =
            classified.code === undefined ? '' : ` (${classified.code})`
        return new DeployerHttpError({
            status,
            code: classified.code,
            body: classified.body,
            message: redact(
                `The Deployer API answered ${String(status)}${codePart}${label}: ${classified.originalMessage ?? ''}`
            ),
        })
    }

    // A successful-but-unreadable answer (`malformed` below 400): an invalid
    // response carrying the status and the redacted body it arrived with.
    if (classified.malformed) {
        return new DeployerInvalidResponseError(
            redact(
                `The Deployer API returned a response the SDK could not read${label} (status ${String(classified.status)}).`
            ),
            { status: classified.status, body: classified.body }
        )
    }

    // The OpenAPI link does not wrap a JSON parse failure from its serializer
    // in `MalformedResponseError` in every runtime; a SyntaxError here can only
    // come from reading a response body. Unlike the malformed case it carries
    // no status.
    if (classified.syntaxError) {
        return new DeployerInvalidResponseError(
            redact(
                `The Deployer API returned a response the SDK could not read${label}.`
            )
        )
    }

    if (classified.originalMessage !== undefined) {
        return new DeployerNetworkError(
            redact(
                `Could not reach the Deployer API${label}: ${classified.originalMessage}`
            )
        )
    }

    return new DeployerNetworkError(
        redact(`Could not reach the Deployer API${label}.`)
    )
}

/**
 * Build an HTTP error from an already-read error response. Used by the SSE
 * transport, which bypasses the oRPC link and therefore decodes its own body.
 */
export function httpErrorFromResponse(
    status: number,
    body: unknown,
    context: ErrorContext = {}
): DeployerHttpError {
    const token = context.token
    const label = procedureLabel(context.procedure)
    const code =
        isObjectLike(body) && typeof body.code === 'string'
            ? body.code
            : undefined
    const upstreamMessage =
        isObjectLike(body) && typeof body.message === 'string'
            ? body.message
            : undefined
    return new DeployerHttpError({
        status,
        code,
        body: redactBody(body, token),
        message: redactSecret(
            `The Deployer API answered ${String(status)}${code === undefined ? '' : ` (${code})`}${label}${upstreamMessage === undefined ? '.' : `: ${upstreamMessage}`}`,
            token
        ),
    })
}

/** Decode an error body without throwing on an empty or malformed payload. */
export function parseErrorBody(text: string): unknown {
    if (text.trim() === '') return undefined
    try {
        return JSON.parse(text) as unknown
    } catch {
        return text
    }
}
