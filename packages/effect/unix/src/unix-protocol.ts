/**
 * Frozen wire vocabulary for the runtime protocol v1.
 *
 * This package cannot depend on `@deployer/runtime-app-contracts` (the
 * contracts package is an app/test dependency, not a transport dependency),
 * so the wire constants live here as well as in the contract. They are frozen
 * protocol v1 values; a protocol bump changes both together.
 */
export const UNIX_TRANSPORT_PROTOCOL_VERSION = 1
export const UNIX_TRANSPORT_MIN_VERSION = 1
export const UNIX_TRANSPORT_MAX_VERSION = 1
export const UNIX_TRANSPORT_MAX_TIMEOUT_MS = 30_000
export const UNIX_SSE_HEARTBEAT_MS = 15_000

export const UNIX_VERSION_HEADER = 'x-deployer-runtime-version'
export const UNIX_MIN_VERSION_HEADER = 'x-deployer-runtime-version-min'
export const UNIX_MAX_VERSION_HEADER = 'x-deployer-runtime-version-max'
export const UNIX_REQUEST_ID_HEADER = 'x-request-id'
export const UNIX_TIMEOUT_HEADER = 'x-deployer-timeout-ms'

export const UNIX_ERROR_CODES = [
    'INVALID_ARGUMENT',
    'UNAUTHENTICATED',
    'PERMISSION_DENIED',
    'NOT_FOUND',
    'CONFLICT',
    'FAILED_PRECONDITION',
    'RESOURCE_EXHAUSTED',
    'UNAVAILABLE',
    'DEADLINE_EXCEEDED',
    'INTERNAL',
    'ABORTED',
] as const

export type UnixErrorCode = (typeof UNIX_ERROR_CODES)[number]

export const UNIX_ERROR_STATUS: Readonly<Record<UnixErrorCode, number>> = {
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

/**
 * Map implementation / oRPC error codes onto the canonical wire taxonomy.
 * `PAYLOAD_TOO_LARGE` keeps its 413 status but carries the canonical
 * `RESOURCE_EXHAUSTED` code.
 */
const RAW_WIRE_CODE: Readonly<Record<string, UnixErrorCode>> = {
    BAD_REQUEST: 'INVALID_ARGUMENT',
    VALIDATION_ERROR: 'INVALID_ARGUMENT',
    UNAUTHORIZED: 'UNAUTHENTICATED',
    FORBIDDEN: 'PERMISSION_DENIED',
    PRECONDITION_FAILED: 'FAILED_PRECONDITION',
    TOO_MANY_REQUESTS: 'RESOURCE_EXHAUSTED',
    PAYLOAD_TOO_LARGE: 'RESOURCE_EXHAUSTED',
    SERVICE_UNAVAILABLE: 'UNAVAILABLE',
    BAD_GATEWAY: 'UNAVAILABLE',
    GATEWAY_TIMEOUT: 'DEADLINE_EXCEEDED',
    REQUEST_TIMEOUT: 'DEADLINE_EXCEEDED',
    INTERNAL_SERVER_ERROR: 'INTERNAL',
    CLIENT_CLOSED_REQUEST: 'ABORTED',
}

const CANONICAL_CODES = new Set<string>(UNIX_ERROR_CODES)

export function canonicalCodeForStatus(status: number): UnixErrorCode {
    switch (status) {
        case 400:
            return 'INVALID_ARGUMENT'
        case 401:
            return 'UNAUTHENTICATED'
        case 403:
            return 'PERMISSION_DENIED'
        case 404:
            return 'NOT_FOUND'
        case 408:
            return 'ABORTED'
        case 409:
            return 'CONFLICT'
        case 412:
        case 426:
            return 'FAILED_PRECONDITION'
        case 413:
        case 429:
            return 'RESOURCE_EXHAUSTED'
        case 503:
            return 'UNAVAILABLE'
        case 504:
            return 'DEADLINE_EXCEEDED'
        case 500:
            return 'INTERNAL'
        default:
            return status >= 500 ? 'INTERNAL' : 'INVALID_ARGUMENT'
    }
}

/** Resolve a raw code (and optionally status) to the canonical wire code. */
export function canonicalWireCode(
    rawCode: string,
    status?: number
): UnixErrorCode | undefined {
    if (CANONICAL_CODES.has(rawCode)) return rawCode as UnixErrorCode
    const mapped =
        RAW_WIRE_CODE[rawCode] ??
        RAW_WIRE_CODE[rawCode.toUpperCase()] ??
        undefined
    if (mapped !== undefined) return mapped
    if (status !== undefined) return canonicalCodeForStatus(status)
    return undefined
}

/**
 * HTTP status an oRPC error code maps to on this transport. Kept beside the
 * code mapping so the handler's `errorStatusMap` and the fallback `sendError`
 * agree.
 */
export function unixOrpcErrorStatus(rawCode: string): number {
    if (CANONICAL_CODES.has(rawCode)) {
        return UNIX_ERROR_STATUS[rawCode as UnixErrorCode]
    }
    const canonical = canonicalWireCode(rawCode)
    if (canonical === undefined) return 500
    if (rawCode === 'PAYLOAD_TOO_LARGE') return 413
    return UNIX_ERROR_STATUS[canonical]
}

export function unixOrpcErrorStatusMap(): Record<string, number> {
    const map: Record<string, number> = {}
    for (const code of UNIX_ERROR_CODES) {
        map[code] = UNIX_ERROR_STATUS[code]
    }
    for (const raw of Object.keys(RAW_WIRE_CODE)) {
        map[raw] = unixOrpcErrorStatus(raw)
    }
    // Standard oRPC/common codes not covered above retain their common status.
    map.BAD_REQUEST = 400
    map.UNAUTHORIZED = 401
    map.FORBIDDEN = 403
    map.NOT_FOUND = 404
    map.CONFLICT = 409
    map.TOO_MANY_REQUESTS = 429
    map.PAYLOAD_TOO_LARGE = 413
    map.INTERNAL_SERVER_ERROR = 500
    map.SERVICE_UNAVAILABLE = 503
    map.GATEWAY_TIMEOUT = 504
    return map
}
