/** Frozen wire constants for the Deployer Runtime Protocol v1. */

export const RUNTIME_PROTOCOL_VERSION = 1 as const
export const RUNTIME_PROTOCOL_MIN_VERSION = 1 as const
export const RUNTIME_PROTOCOL_MAX_VERSION = 1 as const
export const RUNTIME_OPENAPI_VERSION = '3.1.0' as const
export const RUNTIME_API_PREFIX = '/api' as const
export const RUNTIME_API_VERSION_PREFIX = '/api/v1' as const
export const RUNTIME_VERSION_HEADER = 'x-deployer-runtime-version' as const
export const RUNTIME_VERSION_MIN_HEADER =
    'x-deployer-runtime-version-min' as const
export const RUNTIME_VERSION_MAX_HEADER =
    'x-deployer-runtime-version-max' as const
export const RUNTIME_REQUEST_ID_HEADER = 'x-request-id' as const
export const RUNTIME_TIMEOUT_HEADER = 'x-deployer-timeout-ms' as const
export const RUNTIME_IDEMPOTENCY_HEADER = 'idempotency-key' as const
export const RUNTIME_LAST_EVENT_ID_HEADER = 'last-event-id' as const

export const RUNTIME_OPENAPI_PATH = '/openapi.json' as const
export const RUNTIME_HEALTH_PATH = '/health' as const

export const RUNTIME_DEFAULT_BODY_LIMIT_BYTES = 16 * 1024 * 1024
export const RUNTIME_DEFAULT_SERVER_TIMEOUT_MS = 30_000
export const RUNTIME_DEFAULT_HEARTBEAT_MS = 15_000
export const RUNTIME_SSE_RECONNECT_SILENCE_MS = 45_000
export const RUNTIME_RETRY_ATTEMPTS = 3
export const RUNTIME_RETRY_MIN_DELAY_MS = 250
export const RUNTIME_RETRY_MAX_DELAY_MS = 2_000
export const RUNTIME_PAGE_LIMIT_MIN = 1
export const RUNTIME_PAGE_LIMIT_MAX = 100

/** The runtime feature vocabulary frozen for protocol v1. */
export const RUNTIME_FEATURES = ['identity', 'discovery', 'logs'] as const
export type RuntimeFeature = (typeof RUNTIME_FEATURES)[number]

export type RuntimeProcedure =
    | 'meta.info'
    | 'meta.whoami'
    | 'discovery.resolve'
    | 'discovery.list'
    | 'logs.query'
    | 'logs.stream'

/** Feature required by each procedure; `null` means always callable. */
export const RUNTIME_PROCEDURE_FEATURE: Record<
    RuntimeProcedure,
    RuntimeFeature | null
> = {
    'meta.info': null,
    'meta.whoami': 'identity',
    'discovery.resolve': 'discovery',
    'discovery.list': 'discovery',
    'logs.query': 'logs',
    'logs.stream': 'logs',
}

/** Token scope required by each procedure; `null` means authenticated only. */
export const RUNTIME_PROCEDURE_SCOPE: Record<RuntimeProcedure, string | null> =
    {
        'meta.info': null,
        'meta.whoami': null,
        'discovery.resolve': 'discovery',
        'discovery.list': 'discovery',
        'logs.query': 'logs.read',
        'logs.stream': 'logs.read',
    }

/** Numbered status for every canonical runtime error code. */
export const RUNTIME_ERROR_TAXONOMY = {
    INVALID_ARGUMENT: { status: 400, retryable: false },
    UNAUTHENTICATED: { status: 401, retryable: false },
    PERMISSION_DENIED: { status: 403, retryable: false },
    NOT_FOUND: { status: 404, retryable: false },
    CONFLICT: { status: 409, retryable: false },
    FAILED_PRECONDITION: { status: 412, retryable: false },
    RESOURCE_EXHAUSTED: { status: 429, retryable: true },
    UNAVAILABLE: { status: 503, retryable: true },
    DEADLINE_EXCEEDED: { status: 504, retryable: false },
    INTERNAL: { status: 500, retryable: true },
    ABORTED: { status: 408, retryable: false },
} as const

export type RuntimeErrorCode = keyof typeof RUNTIME_ERROR_TAXONOMY

export const RUNTIME_ERROR_CODES = Object.keys(
    RUNTIME_ERROR_TAXONOMY
) as RuntimeErrorCode[]

/** HTTP statuses that may carry `RESOURCE_EXHAUSTED` (body limit is 413). */
export const RUNTIME_BODY_LIMIT_STATUS = 413
export const RUNTIME_VERSION_MISMATCH_STATUS = 426

export const VECTOR_CATEGORIES = [
    'unary',
    'error',
    'auth',
    'version',
    'pagination',
    'idempotency',
    'unicode',
    'body-limit',
    'sse',
    'rate-limit',
    'deadline',
    'socket',
] as const

export type VectorCategory = (typeof VECTOR_CATEGORIES)[number]

export const REQUIRED_VECTOR_CATEGORIES = VECTOR_CATEGORIES
