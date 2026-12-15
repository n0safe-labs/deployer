import { MalformedResponseError, ORPCError, ResponseError } from '@orpc/client'

import {
    classifyError,
    procedureLabel,
} from '@deployer/orpc-utils/client/normalize-error'
import { redactSecret, redactValue } from '@deployer/orpc-utils/client/redact'

/**
 * Everything this SDK throws derives from one class, so a caller can catch the
 * transport boundary once and still switch on a machine-readable `kind`.
 *
 * The SDK deliberately does NOT retain the raw upstream error as `cause`: a
 * response body and a transport error can both carry request details, and the
 * one thing an error must never do here is print the runtime token.
 */
export type RuntimeErrorKind =
    | 'http'
    | 'network'
    | 'timeout'
    | 'aborted'
    | 'stream'
    | 'protocol'
    | 'platform-absent'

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

export type RuntimeHttpErrorInit = Omit<RuntimeErrorInit, 'kind' | 'status'> & {
    readonly status: number
    readonly requestId?: string | undefined
    readonly retryAfterMs?: number | undefined
    readonly details?: unknown
    readonly operationId?: string | undefined
}

export class RuntimeHttpError extends RuntimeError {
    declare readonly kind: 'http'
    declare readonly status: number
    readonly requestId: string | undefined
    readonly retryAfterMs: number | undefined
    readonly details: unknown
    readonly operationId: string | undefined

    constructor(init: RuntimeHttpErrorInit) {
        super({ ...init, kind: 'http' })
        this.requestId = init.requestId
        this.retryAfterMs = init.retryAfterMs
        this.details = init.details
        this.operationId = init.operationId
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
        super({ kind: 'network', message: init.message, retryable: true })
        this.errno = init.errno
        this.socketPath = init.socketPath
    }
}

export class RuntimeTimeoutError extends RuntimeError {
    declare readonly kind: 'timeout'
    readonly timeoutMs: number | undefined
    readonly operationId: string | undefined

    constructor(message: string, timeoutMs?: number, operationId?: string) {
        super({ kind: 'timeout', message, retryable: false })
        this.timeoutMs = timeoutMs
        this.operationId = operationId
    }
}

export class RuntimeAbortError extends RuntimeError {
    declare readonly kind: 'aborted'

    constructor(message = 'The Deployer Runtime API request was aborted.') {
        super({ kind: 'aborted', message, retryable: false })
    }
}

export type RuntimeStreamErrorInit = {
    readonly message?: string | undefined
    readonly reason: string
    readonly lastEventId?: string | undefined
    readonly retryable?: boolean | undefined
}

export class RuntimeStreamError extends RuntimeError {
    declare readonly kind: 'stream'
    readonly reason: string
    readonly lastEventId: string | undefined

    constructor(init: RuntimeStreamErrorInit) {
        super({
            kind: 'stream',
            message:
                init.message ??
                `The Deployer Runtime API log stream failed (${init.reason}).`,
            code: init.reason,
            retryable: init.retryable ?? false,
        })
        this.reason = init.reason
        this.lastEventId = init.lastEventId
    }
}

export type RuntimeProtocolReason =
    | 'version-mismatch'
    | 'feature-unsupported'
    | 'invalid-version'
    | 'repeated-cursor'
    | (string & {})

export type RuntimeProtocolSource = 'server' | 'platform'

export type RuntimeProtocolErrorInit = {
    readonly expectedVersion?: string | number | undefined
    readonly actualVersion?: string | number | undefined
    readonly minVersion?: string | number | undefined
    readonly maxVersion?: string | number | undefined
    readonly reason?: RuntimeProtocolReason | undefined
    readonly feature?: string | undefined
    readonly supportedFeatures?: readonly string[] | undefined
    readonly source?: RuntimeProtocolSource | undefined
    readonly status?: number | undefined
    readonly code?: string | undefined
    readonly message?: string | undefined
}

export class RuntimeProtocolError extends RuntimeError {
    declare readonly kind: 'protocol'
    readonly expectedVersion: string
    readonly actualVersion: string | undefined
    readonly minVersion: string | undefined
    readonly maxVersion: string | undefined
    readonly reason: string | undefined
    readonly feature: string | undefined
    readonly supportedFeatures: readonly string[] | undefined
    readonly source: RuntimeProtocolSource

    constructor(init: RuntimeProtocolErrorInit = {}) {
        const expectedVersion = versionString(init.expectedVersion) ?? '1'
        const actualVersion = versionString(init.actualVersion)
        const minVersion = versionString(init.minVersion)
        const maxVersion = versionString(init.maxVersion)
        super({
            kind: 'protocol',
            status: init.status,
            code: init.code,
            message:
                init.message ??
                protocolMessage({
                    expectedVersion,
                    actualVersion,
                    minVersion,
                    maxVersion,
                    reason: init.reason,
                    feature: init.feature,
                    supportedFeatures: init.supportedFeatures,
                }),
            retryable: false,
        })
        this.expectedVersion = expectedVersion
        this.actualVersion = actualVersion
        this.minVersion = minVersion
        this.maxVersion = maxVersion
        this.reason = init.reason
        this.feature = init.feature
        this.supportedFeatures = init.supportedFeatures
        this.source = init.source ?? 'server'
    }
}

/**
 * The platform environment declared a protocol this SDK does not speak. Kept
 * as its own class (and a `RuntimeProtocolError` subclass) so callers can tell
 * a local pre-I/O refusal from a server 426.
 */
export class PlatformProtocolError extends RuntimeProtocolError {
    constructor(init: Omit<RuntimeProtocolErrorInit, 'source'> = {}) {
        super({ ...init, source: 'platform' })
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

function versionString(value: string | number | undefined): string | undefined {
    if (value === undefined) return undefined
    const text = String(value).trim()
    return text === '' ? undefined : text
}

function protocolMessage(init: {
    readonly expectedVersion: string
    readonly actualVersion: string | undefined
    readonly minVersion: string | undefined
    readonly maxVersion: string | undefined
    readonly reason: string | undefined
    readonly feature: string | undefined
    readonly supportedFeatures: readonly string[] | undefined
}): string {
    if (init.reason === 'feature-unsupported' && init.feature !== undefined) {
        const supported =
            init.supportedFeatures === undefined ||
            init.supportedFeatures.length === 0
                ? 'none'
                : init.supportedFeatures.join(', ')
        return `The Deployer Runtime API does not support the "${init.feature}" feature; advertised features: ${supported}.`
    }
    if (
        init.minVersion !== undefined ||
        init.maxVersion !== undefined ||
        init.reason === 'version-mismatch'
    ) {
        const range =
            init.minVersion !== undefined && init.maxVersion !== undefined
                ? `${init.minVersion}..${init.maxVersion}`
                : (init.minVersion ??
                  init.maxVersion ??
                  init.actualVersion ??
                  'unknown')
        return `The Deployer Runtime API accepts runtime protocol ${range}; this SDK requires ${init.expectedVersion}.`
    }
    if (init.actualVersion === undefined) {
        return `The Deployer Runtime API did not declare a protocol version; this SDK requires ${init.expectedVersion}.`
    }
    return `The Deployer Runtime API declared protocol ${init.actualVersion}; this SDK requires ${init.expectedVersion}.`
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

type RawHttpFailure = {
    readonly status: number | undefined
    readonly headers: Record<string, string>
    readonly body: unknown
    readonly orpcError: ORPCError<string, unknown> | undefined
    readonly responseMessage: string | undefined
}

function normalizeHeaders(input: unknown): Record<string, string> {
    const result: Record<string, string> = {}
    if (input === undefined || input === null) return result
    if (input instanceof Headers) {
        input.forEach((value, key) => {
            result[key.toLowerCase()] = value
        })
        return result
    }
    if (typeof input !== 'object') return result
    for (const [key, value] of Object.entries(
        input as Record<string, unknown>
    )) {
        if (typeof value === 'string') {
            result[key.toLowerCase()] = value
        } else if (Array.isArray(value)) {
            const joined = value.filter(
                (entry): entry is string => typeof entry === 'string'
            )
            if (joined.length > 0) result[key.toLowerCase()] = joined.join(', ')
        }
    }
    return result
}

function parseMaybeJson(value: unknown): unknown {
    if (typeof value !== 'string') return value
    const trimmed = value.trim()
    if (
        trimmed === '' ||
        (!trimmed.startsWith('{') && !trimmed.startsWith('['))
    ) {
        return value
    }
    try {
        return JSON.parse(trimmed) as unknown
    } catch {
        return value
    }
}

function rawHttpFailure(
    error: unknown,
    fallbackStatus?: number
): RawHttpFailure | undefined {
    if (error instanceof ORPCError) {
        const orpcError = error as ORPCError<string, unknown>
        const cause = (error as { readonly cause?: unknown }).cause
        const response =
            cause instanceof ResponseError ? cause.response : undefined
        const headers = normalizeHeaders(response?.headers)
        const body = parseMaybeJson(response?.body) ?? {
            defined: orpcError.defined,
            code: orpcError.code,
            message: orpcError.message,
            data: orpcError.data,
        }
        return {
            status: response?.status ?? fallbackStatus,
            headers,
            body,
            orpcError,
            responseMessage: orpcError.message,
        }
    }
    if (
        error instanceof MalformedResponseError ||
        error instanceof ResponseError
    ) {
        const response = error.response
        return {
            status: response.status,
            headers: normalizeHeaders(response.headers),
            body: parseMaybeJson(response.body),
            orpcError: undefined,
            responseMessage: error.message,
        }
    }
    return undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringField(
    records: readonly Record<string, unknown>[],
    key: string
): string | undefined {
    for (const record of records) {
        const value = record[key]
        if (typeof value === 'string' && value.length > 0) return value
    }
    return undefined
}

function versionField(
    records: readonly Record<string, unknown>[],
    key: string
): string | undefined {
    for (const record of records) {
        const value = record[key]
        if (typeof value === 'string' && value.length > 0) return value
        if (typeof value === 'number' && Number.isFinite(value)) {
            return String(value)
        }
    }
    return undefined
}

function numberField(
    records: readonly Record<string, unknown>[],
    key: string
): number | undefined {
    for (const record of records) {
        const value = record[key]
        if (typeof value === 'number' && Number.isFinite(value)) return value
    }
    return undefined
}

function booleanField(
    records: readonly Record<string, unknown>[],
    key: string
): boolean | undefined {
    for (const record of records) {
        const value = record[key]
        if (typeof value === 'boolean') return value
    }
    return undefined
}

function objectField(
    records: readonly Record<string, unknown>[],
    key: string
): Record<string, unknown> | undefined {
    for (const record of records) {
        const value = record[key]
        if (isRecord(value)) return value
    }
    return undefined
}

function canonicalCode(code: string | undefined): string | undefined {
    if (code === undefined) return undefined
    switch (code) {
        case 'FORBIDDEN':
            return 'PERMISSION_DENIED'
        case 'UNAUTHORIZED':
            return 'UNAUTHENTICATED'
        case 'BAD_REQUEST':
            return 'INVALID_ARGUMENT'
        case 'PAYLOAD_TOO_LARGE':
            return 'RESOURCE_EXHAUSTED'
        case 'INTERNAL_SERVER_ERROR':
            return 'INTERNAL'
        case 'CONFLICT':
        case 'NOT_FOUND':
        case 'FAILED_PRECONDITION':
        case 'RESOURCE_EXHAUSTED':
        case 'UNAVAILABLE':
        case 'DEADLINE_EXCEEDED':
        case 'INTERNAL':
        case 'ABORTED':
        case 'INVALID_ARGUMENT':
        case 'UNAUTHENTICATED':
        case 'PERMISSION_DENIED':
            return code
        default:
            return code
    }
}

const STATUS_BY_CODE: Readonly<Record<string, number>> = {
    INVALID_ARGUMENT: 400,
    UNAUTHENTICATED: 401,
    PERMISSION_DENIED: 403,
    NOT_FOUND: 404,
    CONFLICT: 409,
    FAILED_PRECONDITION: 412,
    RESOURCE_EXHAUSTED: 429,
    UNAVAILABLE: 503,
    DEADLINE_EXCEEDED: 504,
    INTERNAL: 500,
    ABORTED: 408,
}

function parseRetryAfter(value: string | undefined): number | undefined {
    if (value === undefined) return undefined
    const trimmed = value.trim()
    if (trimmed === '') return undefined
    const seconds = Number(trimmed)
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.ceil(seconds * 1000)
    }
    const at = Date.parse(trimmed)
    if (Number.isFinite(at)) {
        return Math.max(0, at - Date.now())
    }
    return undefined
}

function buildHttpError(
    failure: RawHttpFailure,
    options: {
        readonly token?: string | undefined
        readonly label: string
    }
): RuntimeError {
    const token = options.token
    const redact = (value: string): string => redactSecret(value, token)
    const body = redactValue(parseMaybeJson(failure.body), token)
    const records: Record<string, unknown>[] = []
    const visit = (value: unknown, depth: number): void => {
        if (!isRecord(value) || depth > 3) return
        records.push(value)
        if (value.data !== undefined) visit(value.data, depth + 1)
    }
    visit(body, 0)
    if (failure.orpcError?.data !== undefined) {
        visit(failure.orpcError.data, 1)
    }

    const codeCandidate =
        stringField(records, 'code') ?? failure.orpcError?.code
    const code = canonicalCode(codeCandidate)
    const messageCandidate =
        failure.orpcError?.message ??
        stringField(records, 'message') ??
        failure.responseMessage
    const message = messageCandidate ?? 'Unknown error'
    const detailsRaw = (() => {
        for (const record of records) {
            if (record.details !== undefined) return record.details
        }
        return undefined
    })()
    const details =
        detailsRaw === undefined ? undefined : redactValue(detailsRaw, token)
    const nestedDetails = isRecord(detailsRaw) ? detailsRaw : undefined
    const requestId =
        stringField(records, 'requestId') ?? failure.headers['x-request-id']
    const reason = stringField(records, 'reason')
    const retryableOverride = booleanField(records, 'retryable')
    const retryAfterMs =
        numberField(records, 'retryAfterMs') ??
        parseRetryAfter(failure.headers['retry-after'])
    const operationId =
        stringField(records, 'operationId') ??
        (nestedDetails === undefined
            ? undefined
            : stringField([nestedDetails], 'operationId'))
    const minVersionRaw =
        versionField(records, 'minVersion') ??
        failure.headers['x-deployer-runtime-version-min']
    const maxVersionRaw =
        versionField(records, 'maxVersion') ??
        failure.headers['x-deployer-runtime-version-max']
    const actualVersionRaw = versionField(records, 'actualVersion')
    const featureRaw = (() => {
        const direct = stringField(records, 'feature')
        if (direct !== undefined) return direct
        if (nestedDetails !== undefined) {
            return stringField([nestedDetails], 'feature')
        }
        return undefined
    })()
    const supportedFeatures = (() => {
        for (const candidateRecord of [
            detailsRaw,
            ...records,
        ] as readonly unknown[]) {
            if (!isRecord(candidateRecord)) continue
            const candidate = candidateRecord.supportedFeatures
            if (
                Array.isArray(candidate) &&
                candidate.every((entry) => typeof entry === 'string')
            ) {
                return [...candidate] as string[]
            }
        }
        return undefined
    })()
    const status =
        failure.status ??
        (code === undefined ? undefined : STATUS_BY_CODE[code]) ??
        500

    if (
        status === 426 ||
        (code === 'FAILED_PRECONDITION' && reason === 'version-mismatch')
    ) {
        return new RuntimeProtocolError({
            expectedVersion: '1',
            actualVersion: actualVersionRaw,
            minVersion: minVersionRaw,
            maxVersion: maxVersionRaw,
            reason: reason ?? 'version-mismatch',
            source: 'server',
            status: status === 426 ? 426 : status,
            code: 'FAILED_PRECONDITION',
            message: redact(
                `The Deployer Runtime API answered ${String(status)}${options.label}: ${message}`
            ),
        })
    }

    if (
        code === 'FAILED_PRECONDITION' &&
        (status === 412 || status === 400) &&
        featureRaw !== undefined
    ) {
        return new RuntimeProtocolError({
            expectedVersion: '1',
            actualVersion: actualVersionRaw,
            minVersion: minVersionRaw,
            maxVersion: maxVersionRaw,
            reason: 'feature-unsupported',
            feature: featureRaw,
            supportedFeatures,
            source: 'server',
            status,
            code: 'FAILED_PRECONDITION',
            message: redact(
                `The Deployer Runtime API answered ${String(status)} (FAILED_PRECONDITION)${options.label}: ${message}`
            ),
        })
    }

    const codePart = code === undefined ? '' : ` (${code})`
    return new RuntimeHttpError({
        status,
        code,
        body,
        requestId,
        retryAfterMs,
        details,
        operationId,
        message: redact(
            `The Deployer Runtime API answered ${String(status)}${codePart}${options.label}: ${message}`
        ),
        retryable:
            retryableOverride ??
            (status === 429 ||
                (status >= 500 && status !== 501 && status !== 505)),
    })
}

function normalizeMaybeHttp(
    error: unknown,
    context: RuntimeErrorContext,
    label: string,
    fallbackStatus: number
): RuntimeError | undefined {
    const failure = rawHttpFailure(error, fallbackStatus)
    if (failure === undefined || failure.status === undefined) return undefined
    return buildHttpError(failure, {
        token: context.token,
        label,
    })
}

/**
 * Normalize an already-read HTTP error response (used by the streaming
 * transport, which does not go through the oRPC OpenAPI codec).
 */
export function normalizeHttpResponseError(input: {
    readonly status: number
    readonly headers?: Headers | Record<string, unknown> | undefined
    readonly body: unknown
    readonly token?: string | undefined
    readonly procedure?: readonly string[] | undefined
    readonly socketPath?: string | undefined
}): RuntimeError {
    const label = procedureLabel(input.procedure)
    return buildHttpError(
        {
            status: input.status,
            headers: normalizeHeaders(input.headers),
            body: input.body,
            orpcError: undefined,
            responseMessage: undefined,
        },
        {
            token: input.token,
            label,
        }
    )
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

    if (error instanceof RuntimeStreamError) return error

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
        const status = classified.status ?? 500
        if (classified.malformed) {
            // A non-2xx whose body is not oRPC JSON (a guard's plain-text 401)
            // is still an HTTP refusal. Normalize its canonical fields when the
            // body is structured; otherwise keep the status and message.
            const failure = rawHttpFailure(error)
            if (failure !== undefined) {
                return buildHttpError(failure, {
                    token,
                    label,
                })
            }
            return new RuntimeHttpError({
                status,
                code: classified.code,
                body: classified.body,
                message: redact(
                    `The Deployer Runtime API answered ${String(status)}${label}: ${classified.originalMessage ?? ''}`
                ),
            })
        }
        const http = normalizeMaybeHttp(error, context, label, status)
        if (http !== undefined) return http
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
            body: classified.body,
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
