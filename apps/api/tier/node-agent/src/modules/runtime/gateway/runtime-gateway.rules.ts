import { createHash, randomBytes } from 'node:crypto'

import {
    RUNTIME_SCOPE_CATALOGUE,
    runtimeScopeSchema,
} from '@deployer/runtime-app-contracts'
import type {
    RuntimeGatewayTokenExchangeInput,
    RuntimeScope,
} from '@deployer/runtime-app-contracts'

export const RUNTIME_GATEWAY_DEFAULT_HOST = '127.0.0.1'
export const RUNTIME_GATEWAY_DEFAULT_PORT = 8443
export const RUNTIME_GATEWAY_DEFAULT_AUDIENCE = 'runtime-gateway'
export const RUNTIME_GATEWAY_DEFAULT_SOCKET_PATH =
    '/run/deployer-runtime/runtime.sock'
export const RUNTIME_GATEWAY_DEFAULT_SESSION_TTL_SECONDS = 900
export const RUNTIME_GATEWAY_MIN_SESSION_TTL_SECONDS = 60
export const RUNTIME_GATEWAY_MAX_SESSION_TTL_SECONDS = 3600
export const RUNTIME_GATEWAY_DEFAULT_EXCHANGE_RATE_LIMIT_PER_MINUTE = 30
export const RUNTIME_GATEWAY_DEFAULT_BODY_LIMIT_BYTES = 16 * 1024 * 1024
export const RUNTIME_GATEWAY_DEFAULT_REQUEST_TIMEOUT_MS = 30_000
export const RUNTIME_GATEWAY_DEFAULT_SSE_SILENCE_TIMEOUT_MS = 45_000

export const GATEWAY_TLS_UNAVAILABLE_CODE = 'gateway_tls_unavailable' as const
export const GATEWAY_TLS_DEPENDENCY = 'gateway-tls' as const
export const GATEWAY_TLS_MANUAL_PATH =
    'Provide readable PEM certificate and key files via RUNTIME_GATEWAY_TLS_CERT_FILE and RUNTIME_GATEWAY_TLS_KEY_FILE, or terminate TLS in a reverse proxy and keep the gateway on a loopback listener with RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV=true for local development only.'

export const GATEWAY_APP_INSTANCE_VERIFIER_UNAVAILABLE_CODE =
    'gateway_app_instance_verifier_unavailable' as const
export const GATEWAY_APP_INSTANCE_VERIFIER_DEPENDENCY =
    'runtime-domain' as const
export const GATEWAY_APP_INSTANCE_VERIFIER_MANUAL_PATH =
    'Configure a reachable runtime domain origin (DEPLOYER_APP_ORIGIN_RUNTIME or the default runtime service URL) whose /app/v1/runtime/gateway/app-instance/verify route verifies app-instance tokens with a node-signed assertion and the platform secret ring.'

export const GATEWAY_SESSION_TOKEN_PREFIX = 'dgs_' as const
export const GATEWAY_SESSION_TOKEN_BYTES = 32
export const GATEWAY_SESSION_TOKEN_PATTERN = /^dgs_[A-Za-z0-9_-]{43}$/
export const GATEWAY_NONCE_MAX_LENGTH = 256

export type RuntimeGatewayConfig = {
    readonly enabled: boolean
    readonly listenHost: string
    readonly listenPort: number
    readonly tlsCertFile: string | null
    readonly tlsKeyFile: string | null
    readonly allowInsecureLoopbackDev: boolean
    readonly audience: string
    readonly sessionTtlSeconds: number
    readonly exchangeRateLimitPerMinute: number
    readonly bodyLimitBytes: number
    readonly requestTimeoutMs: number
    readonly sseSilenceTimeoutMs: number
    readonly trustProxyHeaders: boolean
    readonly unixSocketPath: string
}

const envFlag = (value: string | undefined): boolean =>
    value === 'true' || value === '1'

const nonEmptyEnv = (value: string | undefined): string | null => {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

const positiveIntOr = (value: string | undefined, fallback: number): number => {
    if (value === undefined || value.trim() === '') return fallback
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

const clampInt = (
    value: string | undefined,
    fallback: number,
    min: number,
    max: number
): number => {
    if (value === undefined || value.trim() === '') return fallback
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed)) return fallback
    return Math.min(max, Math.max(min, parsed))
}

const parsePort = (value: string | undefined): number => {
    if (value === undefined || value.trim() === '') {
        return RUNTIME_GATEWAY_DEFAULT_PORT
    }
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 65535) {
        throw new RangeError(
            `RUNTIME_GATEWAY_LISTEN_PORT must be an integer between 1 and 65535, got ${JSON.stringify(value)}`
        )
    }
    return parsed
}

/** Reads the runtime gateway configuration from the node process environment. */
export function resolveRuntimeGatewayConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeGatewayConfig {
    return {
        enabled: envFlag(env.RUNTIME_GATEWAY_ENABLED),
        listenHost:
            nonEmptyEnv(env.RUNTIME_GATEWAY_LISTEN_HOST) ??
            RUNTIME_GATEWAY_DEFAULT_HOST,
        listenPort: parsePort(env.RUNTIME_GATEWAY_LISTEN_PORT),
        tlsCertFile: nonEmptyEnv(env.RUNTIME_GATEWAY_TLS_CERT_FILE),
        tlsKeyFile: nonEmptyEnv(env.RUNTIME_GATEWAY_TLS_KEY_FILE),
        allowInsecureLoopbackDev: envFlag(
            env.RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV
        ),
        audience:
            nonEmptyEnv(env.RUNTIME_GATEWAY_AUDIENCE) ??
            RUNTIME_GATEWAY_DEFAULT_AUDIENCE,
        sessionTtlSeconds: clampInt(
            env.RUNTIME_GATEWAY_SESSION_TTL_SECONDS,
            RUNTIME_GATEWAY_DEFAULT_SESSION_TTL_SECONDS,
            RUNTIME_GATEWAY_MIN_SESSION_TTL_SECONDS,
            RUNTIME_GATEWAY_MAX_SESSION_TTL_SECONDS
        ),
        exchangeRateLimitPerMinute: positiveIntOr(
            env.RUNTIME_GATEWAY_EXCHANGE_RATE_LIMIT_PER_MINUTE,
            RUNTIME_GATEWAY_DEFAULT_EXCHANGE_RATE_LIMIT_PER_MINUTE
        ),
        bodyLimitBytes: positiveIntOr(
            env.RUNTIME_GATEWAY_BODY_LIMIT_BYTES,
            RUNTIME_GATEWAY_DEFAULT_BODY_LIMIT_BYTES
        ),
        requestTimeoutMs: positiveIntOr(
            env.RUNTIME_GATEWAY_REQUEST_TIMEOUT_MS,
            RUNTIME_GATEWAY_DEFAULT_REQUEST_TIMEOUT_MS
        ),
        sseSilenceTimeoutMs: positiveIntOr(
            env.RUNTIME_GATEWAY_SSE_SILENCE_TIMEOUT_MS,
            RUNTIME_GATEWAY_DEFAULT_SSE_SILENCE_TIMEOUT_MS
        ),
        trustProxyHeaders: envFlag(env.RUNTIME_GATEWAY_TRUST_PROXY_HEADERS),
        unixSocketPath:
            nonEmptyEnv(env.NODE_AGENT_RUNTIME_SOCKET) ??
            RUNTIME_GATEWAY_DEFAULT_SOCKET_PATH,
    }
}

export function isLoopbackHost(host: string): boolean {
    const normalized = host.trim().toLowerCase()
    return (
        normalized === '127.0.0.1' ||
        normalized === '::1' ||
        normalized === '[::1]' ||
        normalized === 'localhost'
    )
}

export type GatewayListenerSecurity =
    | {
          readonly ok: true
          readonly mode: 'tls' | 'insecure_loopback_dev'
          readonly host: string
          readonly port: number
          readonly certFile: string | null
          readonly keyFile: string | null
      }
    | {
          readonly ok: false
          readonly code: typeof GATEWAY_TLS_UNAVAILABLE_CODE
          readonly dependency: typeof GATEWAY_TLS_DEPENDENCY
          readonly manualPath: string
          readonly message: string
          readonly missing: readonly string[]
      }

/**
 * Decides how the gateway listener is secured. Plaintext is allowed only
 * when the explicit loopback development flag is on and the host is loopback.
 */
export function resolveGatewayListenerSecurity(
    config: Pick<
        RuntimeGatewayConfig,
        | 'listenHost'
        | 'listenPort'
        | 'tlsCertFile'
        | 'tlsKeyFile'
        | 'allowInsecureLoopbackDev'
    >
): GatewayListenerSecurity {
    const { listenHost, listenPort, tlsCertFile, tlsKeyFile } = config
    const hasCert = tlsCertFile !== null
    const hasKey = tlsKeyFile !== null

    if (hasCert && hasKey) {
        return {
            ok: true,
            mode: 'tls',
            host: listenHost,
            port: listenPort,
            certFile: tlsCertFile,
            keyFile: tlsKeyFile,
        }
    }

    if (
        !hasCert &&
        !hasKey &&
        config.allowInsecureLoopbackDev &&
        isLoopbackHost(listenHost)
    ) {
        return {
            ok: true,
            mode: 'insecure_loopback_dev',
            host: listenHost,
            port: listenPort,
            certFile: null,
            keyFile: null,
        }
    }

    const missing: string[] = []
    if (!hasCert) missing.push('RUNTIME_GATEWAY_TLS_CERT_FILE')
    if (!hasKey) missing.push('RUNTIME_GATEWAY_TLS_KEY_FILE')

    const reason =
        !hasCert && !hasKey && config.allowInsecureLoopbackDev
            ? `Plaintext gateway listener is only allowed on a loopback host (got ${JSON.stringify(listenHost)}).`
            : !hasCert && !hasKey
              ? 'Runtime gateway TLS certificate and key files are not configured.'
              : 'Runtime gateway TLS configuration is incomplete.'

    return {
        ok: false,
        code: GATEWAY_TLS_UNAVAILABLE_CODE,
        dependency: GATEWAY_TLS_DEPENDENCY,
        manualPath: GATEWAY_TLS_MANUAL_PATH,
        message: `${reason} Set RUNTIME_GATEWAY_TLS_CERT_FILE and RUNTIME_GATEWAY_TLS_KEY_FILE.`,
        missing,
    }
}

/** A workload token is a three-segment compact token; app-instance tokens are opaque. */
export function isWorkloadTokenFormat(token: string): boolean {
    if (typeof token !== 'string') return false
    const parts = token.split('.')
    return parts.length === 3 && parts.every((part) => part.length > 0)
}

/** Mint a fresh opaque gateway session token (`dgs_` + 32 random bytes base64url). */
export function mintGatewaySessionToken(): string {
    return `${GATEWAY_SESSION_TOKEN_PREFIX}${randomBytes(
        GATEWAY_SESSION_TOKEN_BYTES
    ).toString('base64url')}`
}

/** SHA-256 hex of a gateway session token; only this hash is persisted. */
export function hashGatewaySessionToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

const BEARER_PATTERN = /^Bearer +(\S+)$/i

export function parseBearerToken(
    header: string | readonly string[] | undefined | null
): string | undefined {
    if (header === undefined || header === null) return undefined
    const raw = typeof header === 'string' ? header : header[0]
    if (typeof raw !== 'string') return undefined
    return BEARER_PATTERN.exec(raw.trim())?.[1]
}

export type GatewayExchangePrincipal = {
    readonly kind: 'workload' | 'app_instance'
    readonly scopes: readonly string[]
}

export type GatewayExchangeValidationFailure = {
    readonly ok: false
    readonly status: 400 | 403 | 412
    readonly code:
        'INVALID_ARGUMENT' | 'PERMISSION_DENIED' | 'FAILED_PRECONDITION'
    readonly reason:
        | 'invalid_argument'
        | 'gateway_scope_denied'
        | 'gateway_audience_mismatch'
    readonly message: string
}

export type GatewayExchangeValidation =
    | {
          readonly ok: true
          readonly audience: string
          readonly scopes: readonly RuntimeScope[]
          readonly ttlSeconds: number
          readonly expiresAt: number
          readonly nonce: string | null
      }
    | GatewayExchangeValidationFailure

const CATALOGUE = new Set<string>(RUNTIME_SCOPE_CATALOGUE)

const invalid = (message: string): GatewayExchangeValidationFailure => ({
    ok: false,
    status: 400,
    code: 'INVALID_ARGUMENT',
    reason: 'invalid_argument',
    message,
})

/**
 * Validates one token exchange request against the verified principal and
 * gateway config. Pure; no token or secret enters the result.
 */
export function validateExchangeRequest(
    input: RuntimeGatewayTokenExchangeInput,
    principal: GatewayExchangePrincipal,
    config: Pick<RuntimeGatewayConfig, 'audience' | 'sessionTtlSeconds'>,
    now: number
): GatewayExchangeValidation {
    const requestedAudience = input.audience ?? config.audience
    if (
        typeof requestedAudience !== 'string' ||
        requestedAudience.length === 0 ||
        requestedAudience !== config.audience
    ) {
        return {
            ok: false,
            status: 412,
            code: 'FAILED_PRECONDITION',
            reason: 'gateway_audience_mismatch',
            message:
                'The requested gateway audience does not match this node gateway.',
        }
    }

    const ttlSeconds = input.ttlSeconds ?? config.sessionTtlSeconds
    if (
        typeof ttlSeconds !== 'number' ||
        !Number.isSafeInteger(ttlSeconds) ||
        ttlSeconds < RUNTIME_GATEWAY_MIN_SESSION_TTL_SECONDS ||
        ttlSeconds > RUNTIME_GATEWAY_MAX_SESSION_TTL_SECONDS
    ) {
        return invalid(
            `ttlSeconds must be an integer between ${String(RUNTIME_GATEWAY_MIN_SESSION_TTL_SECONDS)} and ${String(RUNTIME_GATEWAY_MAX_SESSION_TTL_SECONDS)}.`
        )
    }

    let nonce: string | null = null
    if (input.nonce !== undefined) {
        if (
            typeof input.nonce !== 'string' ||
            input.nonce.length === 0 ||
            input.nonce.length > GATEWAY_NONCE_MAX_LENGTH ||
            input.nonce.trim() !== input.nonce
        ) {
            return invalid(
                `nonce must be a non-empty string of at most ${String(GATEWAY_NONCE_MAX_LENGTH)} characters without surrounding whitespace.`
            )
        }
        nonce = input.nonce
    }

    const isCatalogueScope = (scope: string): boolean =>
        CATALOGUE.has(scope) && runtimeScopeSchema.safeParse(scope).success

    const principalScopes = Array.from(
        new Set(
            principal.scopes.filter(
                (scope): scope is string =>
                    typeof scope === 'string' && scope.length > 0
            )
        )
    )
    const appInstanceAllowed = principalScopes.filter(isCatalogueScope)

    let selected: string[]
    if (input.scopes === undefined) {
        // App-instance default is catalogue ∩ claims and may be empty: the
        // session still authenticates session/revoke endpoints, while a
        // workload session defaults to every scope its token holds.
        selected =
            principal.kind === 'app_instance'
                ? [...appInstanceAllowed]
                : [...principalScopes]
    } else {
        if (
            !Array.isArray(input.scopes) ||
            input.scopes.some(
                (scope) => typeof scope !== 'string' || scope.length === 0
            )
        ) {
            return invalid('scopes must be an array of non-empty strings.')
        }
        selected = Array.from(new Set(input.scopes))
        for (const scope of selected) {
            const allowed =
                principal.kind === 'app_instance'
                    ? principalScopes.includes(scope) && isCatalogueScope(scope)
                    : principalScopes.includes(scope)
            if (!allowed) {
                return {
                    ok: false,
                    status: 403,
                    code: 'PERMISSION_DENIED',
                    reason: 'gateway_scope_denied',
                    message:
                        'The requested scopes exceed the verified principal scopes.',
                }
            }
        }
    }

    return {
        ok: true,
        audience: requestedAudience,
        scopes: selected as RuntimeScope[],
        ttlSeconds,
        expiresAt: now + ttlSeconds * 1000,
        nonce,
    }
}

export function shouldStream(
    contentTypeOrHeaders:
        string | Readonly<Record<string, unknown>> | undefined | null
): boolean {
    let contentType: unknown = contentTypeOrHeaders
    if (
        contentTypeOrHeaders !== null &&
        typeof contentTypeOrHeaders === 'object'
    ) {
        const headers = contentTypeOrHeaders
        contentType =
            headers['content-type'] ??
            headers['Content-Type'] ??
            (
                headers.headers as Readonly<Record<string, unknown>> | undefined
            )?.['content-type']
    }
    if (typeof contentType !== 'string') return false
    return contentType.toLowerCase().includes('text/event-stream')
}

export const HOP_BY_HOP_HEADERS = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
])

const HTTP_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

export function trustedForwardedHeaders(
    headers: Readonly<Record<string, string | readonly string[] | undefined>>,
    peerAddress: string | undefined,
    trustProxyHeaders: boolean
): Record<string, string> {
    if (!trustProxyHeaders) return {}
    const first = (name: string): string | undefined => {
        const value = headers[name]
        if (typeof value === 'string') return value.trim()
        if (Array.isArray(value) && typeof value[0] === 'string') {
            return value[0].trim()
        }
        return undefined
    }
    const cleanHeaderValue = (
        value: string | undefined
    ): string | undefined => {
        if (value === undefined || value.length === 0) return undefined
        if (/[\r\n]/.test(value)) return undefined
        return value
    }
    const forwardedFor =
        cleanHeaderValue(first('x-forwarded-for')) ??
        (peerAddress !== undefined && peerAddress.length > 0
            ? peerAddress
            : undefined)
    const protoRaw = first('x-forwarded-proto')?.toLowerCase()
    const forwardedProto =
        protoRaw === 'http' || protoRaw === 'https' ? protoRaw : undefined
    const forwardedHost = cleanHeaderValue(first('x-forwarded-host'))
    const result: Record<string, string> = {}
    if (forwardedFor !== undefined) result['x-forwarded-for'] = forwardedFor
    if (forwardedProto !== undefined)
        result['x-forwarded-proto'] = forwardedProto
    if (forwardedHost !== undefined) result['x-forwarded-host'] = forwardedHost
    return result
}

/** Builds upstream headers for the local Unix socket, stripping hop-by-hop and untrusted forwarded headers. */
export function sanitizeProxyHeaders(
    headers: Readonly<Record<string, string | readonly string[] | undefined>>,
    options: {
        readonly trustProxyHeaders: boolean
        readonly peerAddress?: string
        readonly sessionToken: string
    }
): Record<string, string | string[]> {
    const connectionTokens = new Set<string>()
    const connectionValue = headers.connection
    const connectionRaw =
        typeof connectionValue === 'string'
            ? connectionValue
            : Array.isArray(connectionValue)
              ? connectionValue.join(',')
              : undefined
    if (connectionRaw !== undefined) {
        for (const token of connectionRaw.split(',')) {
            const name = token.trim().toLowerCase()
            if (name.length > 0) connectionTokens.add(name)
        }
    }

    const result: Record<string, string | string[]> = {}
    for (const [rawName, value] of Object.entries(headers)) {
        if (value === undefined) continue
        const name = rawName.toLowerCase()
        if (!HTTP_TOKEN.test(name)) continue
        if (HOP_BY_HOP_HEADERS.has(name) || connectionTokens.has(name)) continue
        if (
            name === 'authorization' ||
            name === 'x-forwarded-for' ||
            name === 'x-forwarded-proto' ||
            name === 'x-forwarded-host'
        ) {
            continue
        }
        if (typeof value === 'string') {
            result[name] = value
        } else {
            const values = value.filter(
                (entry): entry is string => typeof entry === 'string'
            )
            if (values.length > 0) result[name] = values
        }
    }
    result.authorization = `Bearer ${options.sessionToken}`
    Object.assign(
        result,
        trustedForwardedHeaders(
            headers,
            options.peerAddress,
            options.trustProxyHeaders
        )
    )
    return result
}

export type SilenceTimer = {
    readonly reset: () => void
    readonly clear: () => void
    readonly triggered: () => boolean
}

/** Fires `onTimeout` once after `timeoutMs` without a `reset()`. */
export function createSilenceTimer(options: {
    readonly timeoutMs: number
    readonly onTimeout: () => void
}): SilenceTimer {
    let handle: ReturnType<typeof setTimeout> | null = null
    let fired = false
    let cleared = false

    const arm = () => {
        if (cleared || fired) return
        handle = setTimeout(() => {
            handle = null
            if (cleared || fired) return
            fired = true
            options.onTimeout()
        }, options.timeoutMs)
        if (
            typeof handle === 'object' &&
            'unref' in handle &&
            typeof (handle as { unref?: () => void }).unref === 'function'
        ) {
            ;(handle as { unref: () => void }).unref()
        }
    }

    const reset = () => {
        if (cleared || fired) return
        if (handle !== null) {
            clearTimeout(handle)
            handle = null
        }
        arm()
    }

    arm()

    return {
        reset,
        clear: () => {
            cleared = true
            if (handle !== null) {
                clearTimeout(handle)
                handle = null
            }
        },
        triggered: () => fired,
    }
}

export const SSE_HEARTBEAT_FRAME = ': heartbeat\n\n'

export function createSseEventFrame(event: string, data: string): string {
    const normalizedData = data.endsWith('\n') ? data.slice(0, -1) : data
    const dataLines = normalizedData
        .split('\n')
        .map((line) => `data: ${line}`)
        .join('\n')
    return `event: ${event}\n${dataLines}\n\n`
}
