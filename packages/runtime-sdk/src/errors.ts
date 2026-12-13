import {
    classifyError,
    procedureLabel,
} from '@deployer/orpc-utils/client/normalize-error'
import { redactSecret } from '@deployer/orpc-utils/client/redact'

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

export type RuntimeErrorContext = {
    readonly token?: string | undefined
    readonly timeoutMs?: number | undefined
    readonly timedOut?: boolean | undefined
    readonly callerSignal?: AbortSignal | undefined
    readonly procedure?: readonly string[] | undefined
    /** The socket the client used, so a network error says where it looked. */
    readonly socketPath?: string | undefined
}

function timeoutMessage(label: string, timeoutMs: number | undefined): string {
    const timeout =
        timeoutMs === undefined
            ? 'the configured timeout'
            : `${String(timeoutMs)}ms`
    return `The Deployer Runtime API did not answer${label} within ${timeout}.`
}

/**
 * Convert any failure at the transport boundary into the SDK's one error
 * shape, with every string redacted against the token.
 *
 * The shared `classifyError` core reads the upstream error once — oRPC
 * errors, bare response errors (a guard's plain 401), parser failures and
 * fetch-level network errors — and this function maps that reading onto the
 * Runtime taxonomy.
 */
export function normalizeRuntimeError(
    error: unknown,
    context: RuntimeErrorContext = {}
): RuntimeError {
    if (isRuntimeError(error)) return error

    const token = context.token
    const label = procedureLabel(context.procedure)
    const redact = (value: string): string => redactSecret(value, token)
    // The status/code/body reading is the shared classification core; this
    // function keeps only the Runtime taxonomy's mapping onto its classes,
    // including its two divergences from the canonical reading (below).
    const classified = classifyError(error, {
        token,
        timedOut: context.timedOut,
        callerSignal: context.callerSignal,
        procedure: context.procedure,
    })

    if (classified.outcome === 'aborted') {
        return new RuntimeAbortError(
            `The Deployer Runtime API request${label} was aborted.`
        )
    }

    if (classified.outcome === 'timeout') {
        return new RuntimeTimeoutError(
            timeoutMessage(label, context.timeoutMs),
            context.timeoutMs
        )
    }

    if (classified.outcome === 'http') {
        // An `http` reading always carries a status by construction.
        const status = classified.status ?? 500
        if (classified.malformed) {
            // A non-2xx whose body is not oRPC JSON (a guard's plain-text 401)
            // is still an HTTP refusal. The transport writes `{ code, message,
            // requestId }`, so keep the code when it is there instead of losing
            // it to the "malformed" classification.
            return new RuntimeHttpError({
                status,
                code: classified.code,
                body: classified.body,
                message: redact(
                    `The Deployer Runtime API answered ${String(status)}${label}: ${classified.originalMessage ?? ''}`
                ),
            })
        }
        const codePart =
            classified.code === undefined ? '' : ` (${classified.code})`
        return new RuntimeHttpError({
            status,
            code: classified.code,
            body: classified.body,
            message: redact(
                `The Deployer Runtime API answered ${String(status)}${codePart}${label}: ${classified.originalMessage ?? ''}`
            ),
        })
    }

    // The taxonomy has no invalid-response kind. An unreadable successful
    // answer is reported as an HTTP failure with a stable code: it is a
    // response problem, not a network one, and retrying it is pointless.
    if (classified.malformed) {
        return new RuntimeHttpError({
            status: classified.status ?? 500,
            code: 'MALFORMED_RESPONSE',
            body: classified.body,
            retryable: false,
            message: redact(
                `The Deployer Runtime API returned a response the SDK could not read${label} (status ${String(classified.status)}).`
            ),
        })
    }

    // A SyntaxError here comes from decoding a response body. There is no
    // status to report and no invalid-response kind, so use 200: the answer was
    // otherwise successful and simply unreadable.
    if (classified.syntaxError) {
        return new RuntimeHttpError({
            status: 200,
            code: 'MALFORMED_RESPONSE',
            retryable: false,
            message: redact(
                `The Deployer Runtime API returned a response the SDK could not read${label} (status 200).`
            ),
        })
    }

    if (classified.originalMessage !== undefined) {
        return new RuntimeNetworkError({
            message: redact(
                `Could not reach the Deployer Runtime API${label}: ${classified.originalMessage}`
            ),
            errno: classified.errorCode,
            socketPath: context.socketPath,
        })
    }

    return new RuntimeNetworkError({
        message: redact(`Could not reach the Deployer Runtime API${label}.`),
        socketPath: context.socketPath,
    })
}
