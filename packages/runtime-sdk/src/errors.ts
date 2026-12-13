import {
    COMMON_ERROR_STATUS_MAP,
    MalformedResponseError,
    ORPCError,
    ResponseError,
} from '@orpc/client'

import { redactSecret, redactValue } from './redaction'

/**
 * Everything this SDK throws derives from one class, so a caller can catch the
 * transport boundary once and still switch on a machine-readable `kind`.
 *
 * The SDK deliberately does NOT retain the raw upstream error as `cause`: a
 * response body and a transport error can both carry request details, and the
 * one thing an error must never do here is print the runtime token.
 */
export type RuntimeErrorKind =
    'http' | 'network' | 'timeout' | 'aborted' | 'protocol' | 'platform-absent'

export type RuntimeErrorInit = {
    readonly kind: RuntimeErrorKind
    readonly message: string
    readonly status?: number | undefined
    readonly code?: string | undefined
    readonly body?: unknown
    readonly retryable?: boolean | undefined
}

/**
 * Registered with `Symbol.for`, not `Symbol`, so two copies of this package
 * share the brand and a guard keeps working across a duplicated dependency.
 */
export const RUNTIME_ERROR_BRAND: unique symbol = Symbol.for(
    '@deployer/runtime-sdk/RuntimeError'
)

export class RuntimeError extends Error {
    readonly kind: RuntimeErrorKind
    readonly status: number | undefined
    readonly code: string | undefined
    readonly body: unknown
    /**
     * Whether a caller may reasonably attempt the SAME operation again.
     *
     * `network`, `429` and most `5xx` answers are retryable; a `4xx` refusal
     * and a timeout are not (a timeout may have applied the write). The SDK
     * never retries on its own: a replayed mutation is a duplicate side effect.
     */
    readonly retryable: boolean
    readonly isRuntimeError = true as const
    readonly [RUNTIME_ERROR_BRAND] = true as const

    constructor(init: RuntimeErrorInit) {
        super(init.message)
        this.name = new.target.name
        this.kind = init.kind
        this.status = init.status
        this.code = init.code
        this.body = init.body
        this.retryable =
            init.retryable ??
            (init.kind === 'network' ||
                init.status === 429 ||
                (init.status !== undefined &&
                    init.status >= 500 &&
                    init.status !== 501))
    }
}

export class RuntimeHttpError extends RuntimeError {
    declare readonly kind: 'http'
    declare readonly status: number

    constructor(
        init: Omit<RuntimeErrorInit, 'kind' | 'status'> & {
            readonly status: number
        }
    ) {
        super({ ...init, kind: 'http' })
    }
}

export class RuntimeNetworkError extends RuntimeError {
    declare readonly kind: 'network'
    readonly errno: string | undefined
    readonly socketPath: string | undefined

    constructor(init: {
        readonly message: string
        readonly errno?: string | undefined
        readonly socketPath?: string | undefined
    }) {
        super({ kind: 'network', message: init.message })
        this.errno = init.errno
        this.socketPath = init.socketPath
    }
}

export class RuntimeTimeoutError extends RuntimeError {
    declare readonly kind: 'timeout'
    readonly timeoutMs: number | undefined

    constructor(message: string, timeoutMs?: number) {
        super({ kind: 'timeout', message, retryable: false })
        this.timeoutMs = timeoutMs
    }
}

export class RuntimeAbortError extends RuntimeError {
    declare readonly kind: 'aborted'

    constructor(message = 'The Deployer Runtime API request was aborted.') {
        super({ kind: 'aborted', message, retryable: false })
    }
}

export class RuntimeProtocolError extends RuntimeError {
    declare readonly kind: 'protocol'
    readonly expectedVersion: string
    readonly actualVersion: string | undefined

    constructor(init: {
        readonly expectedVersion: string
        readonly actualVersion?: string | undefined
        readonly message?: string | undefined
    }) {
        super({
            kind: 'protocol',
            message:
                init.message ??
                (init.actualVersion === undefined
                    ? `The Deployer Runtime API did not declare a protocol version; this SDK requires ${init.expectedVersion}.`
                    : `The Deployer Runtime API declared protocol ${init.actualVersion}; this SDK requires ${init.expectedVersion}.`),
            retryable: false,
        })
        this.expectedVersion = init.expectedVersion
        this.actualVersion = init.actualVersion
    }
}

export class PlatformAbsentError extends RuntimeError {
    declare readonly kind: 'platform-absent'
    readonly envVar: string

    constructor(envVar = 'DEPLOYER_RUNTIME_SOCKET') {
        super({
            kind: 'platform-absent',
            message: `This app is not running on Deployer: ${envVar} is not set; set ${envVar} to the value the runtime injects, or pass socketPath/token to RuntimeClient.`,
            retryable: false,
        })
        this.envVar = envVar
    }
}

/**
 * Check both the shared symbol and the literal flag: a second copy of the
 * package has a different class identity, so `instanceof` alone is not enough.
 */
export function isRuntimeError(value: unknown): value is RuntimeError {
    if (value instanceof RuntimeError) return true
    if (typeof value !== 'object' || value === null) return false
    const record = value as Record<PropertyKey, unknown>
    return (
        record[RUNTIME_ERROR_BRAND] === true || record.isRuntimeError === true
    )
}

/** What the agent's oRPC error body looks like on the wire. */
type RuntimeErrorBody = {
    readonly defined: boolean
    readonly code: string
    readonly message: string
    readonly data: unknown
}

export type RuntimeErrorContext = {
    readonly token?: string | undefined
    readonly timeoutMs?: number | undefined
    readonly timedOut?: boolean | undefined
    readonly callerSignal?: AbortSignal | undefined
    readonly procedure?: readonly string[] | undefined
    /** The socket the client used, so a network error says where it looked. */
    readonly socketPath?: string | undefined
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

const numberOrUndefined = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined

function statusFromOrpcError(error: ORPCError<string, unknown>): number {
    const cause = error.cause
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
): RuntimeErrorBody {
    return {
        defined: error.defined,
        code: error.code,
        message: error.message,
        data: error.data,
    }
}

function procedureLabel(procedure: readonly string[] | undefined): string {
    return procedure !== undefined && procedure.length > 0
        ? ` for ${procedure.join('.')}`
        : ''
}

function timeoutMessage(label: string, timeoutMs: number | undefined): string {
    const timeout =
        timeoutMs === undefined
            ? 'the configured timeout'
            : `${String(timeoutMs)}ms`
    return `The Deployer Runtime API did not answer${label} within ${timeout}.`
}

function domExceptionName(error: unknown): string | undefined {
    if (typeof DOMException === 'undefined') return undefined
    return error instanceof DOMException ? error.name : undefined
}

/**
 * Convert any failure at the transport boundary into the SDK's one error
 * shape, with every string redacted against the token.
 *
 * This is the only place that reads an upstream error, so status/code/body
 * extraction lives once: oRPC errors, bare response errors (a guard's plain
 * 401), parser failures and fetch-level network errors all end here.
 */
export function normalizeRuntimeError(
    error: unknown,
    context: RuntimeErrorContext = {}
): RuntimeError {
    if (isRuntimeError(error)) return error

    const token = context.token
    const label = procedureLabel(context.procedure)
    const redact = (value: string): string => redactSecret(value, token)

    if (context.callerSignal?.aborted === true) {
        return new RuntimeAbortError(
            `The Deployer Runtime API request${label} was aborted.`
        )
    }

    if (context.timedOut === true) {
        return new RuntimeTimeoutError(
            timeoutMessage(label, context.timeoutMs),
            context.timeoutMs
        )
    }

    const domName = domExceptionName(error)
    if (domName === 'AbortError') {
        return new RuntimeAbortError(
            `The Deployer Runtime API request${label} was aborted.`
        )
    }
    if (domName === 'TimeoutError') {
        return new RuntimeTimeoutError(
            timeoutMessage(label, context.timeoutMs),
            context.timeoutMs
        )
    }

    if (error instanceof ORPCError) {
        // `instanceof` narrows to the generic default; code and data are the
        // wire fields the body helper already validates.
        const orpcError = error as ORPCError<string, unknown>
        const status = statusFromOrpcError(orpcError)
        const body = bodyFromOrpcError(orpcError)
        return new RuntimeHttpError({
            status,
            code: orpcError.code,
            body: redactValue(body, token),
            message: redact(
                `The Deployer Runtime API answered ${String(status)} (${orpcError.code})${label}: ${orpcError.message}`
            ),
        })
    }

    // `MalformedResponseError` extends `ResponseError`, so it must be matched
    // first: a 200 whose body cannot be parsed is not a successful answer.
    if (error instanceof MalformedResponseError) {
        const status = error.response.status
        const body = redactValue(error.response.body, token)
        // A non-2xx whose body is not oRPC JSON (a guard's plain-text 401) is
        // still an HTTP refusal. The transport writes `{ code, message,
        // requestId }`, so keep the code when it is there instead of losing it
        // to the "malformed" classification.
        const code =
            isRecord(error.response.body) &&
            typeof error.response.body.code === 'string'
                ? error.response.body.code
                : undefined
        if (status >= 400) {
            return new RuntimeHttpError({
                status,
                code,
                body,
                message: redact(
                    `The Deployer Runtime API answered ${String(status)}${label}: ${error.message}`
                ),
            })
        }
        // The taxonomy has no invalid-response kind. An unreadable successful
        // answer is reported as an HTTP failure with a stable code: it is a
        // response problem, not a network one, and retrying it is pointless.
        return new RuntimeHttpError({
            status,
            code: 'MALFORMED_RESPONSE',
            body,
            retryable: false,
            message: redact(
                `The Deployer Runtime API returned a response the SDK could not read${label} (status ${String(status)}).`
            ),
        })
    }

    if (error instanceof ResponseError) {
        const status = error.response.status
        const body = error.response.body
        const code =
            isRecord(body) && typeof body.code === 'string'
                ? body.code
                : undefined
        return new RuntimeHttpError({
            status,
            code,
            body: redactValue(body, token),
            message: redact(
                `The Deployer Runtime API answered ${String(status)}${code === undefined ? '' : ` (${code})`}${label}: ${error.message}`
            ),
        })
    }

    // A SyntaxError here comes from decoding a response body. There is no
    // status to report and no invalid-response kind, so use 200: the answer was
    // otherwise successful and simply unreadable.
    if (error instanceof SyntaxError) {
        return new RuntimeHttpError({
            status: 200,
            code: 'MALFORMED_RESPONSE',
            retryable: false,
            message: redact(
                `The Deployer Runtime API returned a response the SDK could not read${label} (status 200).`
            ),
        })
    }

    if (error instanceof Error) {
        const errno =
            isRecord(error) && typeof error.code === 'string'
                ? error.code
                : undefined
        return new RuntimeNetworkError({
            message: redact(
                `Could not reach the Deployer Runtime API${label}: ${error.message}`
            ),
            errno,
            socketPath: context.socketPath,
        })
    }

    return new RuntimeNetworkError({
        message: redact(`Could not reach the Deployer Runtime API${label}.`),
        socketPath: context.socketPath,
    })
}
