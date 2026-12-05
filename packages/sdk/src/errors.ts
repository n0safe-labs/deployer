import {
    COMMON_ERROR_STATUS_MAP,
    MalformedResponseError,
    ORPCError,
    ResponseError,
} from '@orpc/client'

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

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

const numberOrUndefined = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined

/**
 * Remove the token (and conventional credential spellings) from any text an
 * error may show. Upstream error messages are otherwise passed through: they
 * are the server's explanation and the caller needs them.
 */
export function redactSecret(value: string, token: string | undefined): string {
    let redacted = value
    if (token !== undefined && token.length >= 4) {
        redacted = redacted.split(token).join('[REDACTED]')
    }
    // `Bearer …` / `Basic …` / `x-api-key: …` in a server message.
    redacted = redacted.replace(
        /\b(Bearer|Basic)\s+[^\s,;]+/giu,
        '$1 [REDACTED]'
    )
    redacted = redacted.replace(
        /(x-api-key|authorization)(["']?\s*[:=]\s*["']?)[^\s"',;}]+/giu,
        '$1$2[REDACTED]'
    )
    return redacted
}

/**
 * Redact every string in a decoded error body. A body is server-controlled, so
 * it is not enough to redact the message we write ourselves.
 */
export function redactBody(value: unknown, token: string | undefined): unknown {
    if (typeof value === 'string') return redactSecret(value, token)
    if (Array.isArray(value))
        return value.map((item) => redactBody(item, token))
    if (isRecord(value)) {
        const result: Record<string, unknown> = {}
        for (const [key, entry] of Object.entries(value)) {
            result[key] = redactBody(entry, token)
        }
        return result
    }
    return value
}

function statusFromOrpcError(error: ORPCError<string, unknown>): number {
    const cause = (error as { cause?: unknown }).cause
    if (cause instanceof ResponseError) return cause.response.status
    if (isRecord(error.data)) {
        const fromData = numberOrUndefined(error.data.statusCode)
        if (fromData !== undefined) return fromData
    }
    const fromCode = numberOrUndefined(
        (COMMON_ERROR_STATUS_MAP as Record<string, number | undefined>)[
            error.code
        ]
    )
    return fromCode ?? 500
}

function bodyFromOrpcError(
    error: ORPCError<string, unknown>
): DeployerErrorBody {
    return {
        defined: error.defined,
        code: error.code,
        message: error.message,
        data: error.data,
    }
}

const isAbortError = (error: unknown): boolean => {
    if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
        return error.name === 'AbortError'
    }
    return isRecord(error) && error.name === 'AbortError'
}

function procedureLabel(procedure: readonly string[] | undefined): string {
    return procedure !== undefined && procedure.length > 0
        ? ` for ${procedure.join('.')}`
        : ''
}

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

    if (context.callerSignal?.aborted === true) {
        return new DeployerAbortError(
            `The Deployer API request${label} was aborted.`
        )
    }

    if (context.timedOut === true) {
        const timeout =
            context.timeoutMs === undefined
                ? 'the configured timeout'
                : `${String(context.timeoutMs)}ms`
        return new DeployerTimeoutError(
            `The Deployer API did not answer${label} within ${timeout}.`
        )
    }

    if (isAbortError(error)) {
        return new DeployerAbortError(
            `The Deployer API request${label} was aborted.`
        )
    }

    if (error instanceof ORPCError) {
        // `instanceof` narrows to the default `ORPCError<any, any>`; the code
        // and data are the wire fields the body helpers already validate.
        const orpcError = error as ORPCError<string, unknown>
        const status = statusFromOrpcError(orpcError)
        const body = bodyFromOrpcError(orpcError)
        return new DeployerHttpError({
            status,
            code: orpcError.code,
            body: redactBody(body, token),
            message: redact(
                `The Deployer API answered ${String(status)} (${orpcError.code})${label}: ${orpcError.message}`
            ),
        })
    }

    // `MalformedResponseError` extends `ResponseError`, so it must be matched
    // first: a 200 whose body cannot be parsed is an invalid response, not a
    // successful HTTP status with a weird body.
    if (error instanceof MalformedResponseError) {
        const status = error.response.status
        // A non-2xx whose body is not oRPC JSON (a guard's plain-text 401) is
        // still an HTTP refusal. Only a successful-but-unreadable answer is an
        // "invalid response".
        if (status >= 400) {
            return new DeployerHttpError({
                status,
                body: redactBody(error.response.body, token),
                message: redact(
                    `The Deployer API answered ${String(status)}${label}: ${error.message}`
                ),
            })
        }
        return new DeployerInvalidResponseError(
            redact(
                `The Deployer API returned a response the SDK could not read${label} (status ${String(status)}).`
            ),
            { status, body: redactBody(error.response.body, token) }
        )
    }

    if (error instanceof ResponseError) {
        const status = error.response.status
        const body = error.response.body
        const code =
            isRecord(body) && typeof body.code === 'string'
                ? body.code
                : undefined
        return new DeployerHttpError({
            status,
            code,
            body: redactBody(body, token),
            message: redact(
                `The Deployer API answered ${String(status)}${code === undefined ? '' : ` (${code})`}${label}: ${error.message}`
            ),
        })
    }

    // The OpenAPI link does not wrap a JSON parse failure from its serializer
    // in `MalformedResponseError` in every runtime; a SyntaxError here can only
    // come from reading a response body.
    if (error instanceof SyntaxError) {
        return new DeployerInvalidResponseError(
            redact(
                `The Deployer API returned a response the SDK could not read${label}.`
            )
        )
    }

    if (error instanceof Error) {
        return new DeployerNetworkError(
            redact(`Could not reach the Deployer API${label}: ${error.message}`)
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
        isRecord(body) && typeof body.code === 'string' ? body.code : undefined
    const upstreamMessage =
        isRecord(body) && typeof body.message === 'string'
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
