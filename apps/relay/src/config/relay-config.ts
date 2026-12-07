import { Context } from 'effect'

/** How the relay is deployed. `hosted` requires a public URL, UI URL and a real pepper. */
export type RelayMode = 'hosted' | 'local'

/**
 * The relay's process-wide configuration.
 *
 * Everything the store, the tunnel gateway and the reaper need is read once,
 * here, so there is no second `process.env` reader in the domain. The
 * production checks are fail-fast: a hosted relay with a loopback public URL,
 * no UI template or the local development pepper refuses to boot.
 */
export type RelayConfigShape = {
    readonly mode: RelayMode
    readonly host: string
    readonly port: number
    /** Public origin, no trailing slash, e.g. `https://relay.example.com`. */
    readonly publicUrl: string
    /** Browser artifact template. Must contain `{sessionId}`. */
    readonly uiUrlTemplate: string
    /** Exact browser origins accepted by CORS; empty means same-origin only. */
    readonly allowedOrigins: readonly string[]
    /** HMAC pepper for tunnel credentials and browser cookie tickets. Never logged. */
    readonly credentialPepper: string
    readonly supportedProtocols: readonly number[]
    readonly sessionMaxTtlMs: number
    /** A session that never receives its CLI tunnel is dropped after this window. */
    readonly cliAttachGraceMs: number
    /** A session whose CLI socket is gone is kept this long for a reconnect. */
    readonly cliGoneGraceMs: number
    /** Terminal sessions stay readable (and revocable) for this grace period. */
    readonly terminalGraceMs: number
    readonly reaperIntervalMs: number
    readonly tunnelMaxFrameBytes: number
    readonly heartbeatMs: number
    readonly drainMs: number
    readonly envelopeMaxBytes: number
    readonly envelopeMaxFutureMs: number
    readonly envelopeClockSkewMs: number
    readonly handshakeMaxAttempts: number
    readonly handshakeLockMs: number
    readonly commandsPerWindow: number
    readonly commandsWindowMs: number
    /** Path the CLI dials for the oRPC tunnel. */
    readonly tunnelPath: string
    /** Cookie is always `Secure`; `__Host-` requires it. */
    readonly cookieName: string
}

export class RelayConfig extends Context.Service<
    RelayConfig,
    RelayConfigShape
>()('relay/Config') {
    static readonly live = class RelayConfigImpl implements RelayConfigShape {
        readonly mode: RelayMode
        readonly host: string
        readonly port: number
        readonly publicUrl: string
        readonly uiUrlTemplate: string
        readonly allowedOrigins: readonly string[]
        readonly credentialPepper: string
        readonly supportedProtocols: readonly number[]
        readonly sessionMaxTtlMs: number
        readonly cliAttachGraceMs: number
        readonly cliGoneGraceMs: number
        readonly terminalGraceMs: number
        readonly reaperIntervalMs: number
        readonly tunnelMaxFrameBytes: number
        readonly heartbeatMs: number
        readonly drainMs: number
        readonly envelopeMaxBytes: number
        readonly envelopeMaxFutureMs: number
        readonly envelopeClockSkewMs: number
        readonly handshakeMaxAttempts: number
        readonly handshakeLockMs: number
        readonly commandsPerWindow: number
        readonly commandsWindowMs: number
        readonly tunnelPath = '/relay/ws'
        readonly cookieName = '__Host-deployer_relay'

        constructor(env: NodeJS.ProcessEnv = process.env) {
            this.mode =
                env.RELAY_MODE === 'hosted'
                    ? 'hosted'
                    : env.RELAY_MODE === 'local'
                      ? 'local'
                      : env.NODE_ENV === 'production'
                        ? 'hosted'
                        : 'local'

            this.port = positiveInt(env.RELAY_PORT, 3021)
            this.host =
                env.RELAY_HOST ??
                (this.mode === 'local' ? '127.0.0.1' : '0.0.0.0')
            this.publicUrl = trimTrailingSlash(
                env.RELAY_PUBLIC_URL ??
                    (this.mode === 'local'
                        ? `http://127.0.0.1:${String(this.port)}`
                        : required(env, 'RELAY_PUBLIC_URL'))
            )
            assertUrl(this.publicUrl, 'RELAY_PUBLIC_URL')

            const uiTemplate =
                env.RELAY_UI_URL_TEMPLATE ??
                (env.RELAY_UI_URL === undefined
                    ? this.mode === 'local'
                        ? 'http://setup.deployer.localhost/s/{sessionId}'
                        : required(env, 'RELAY_UI_URL_TEMPLATE')
                    : `${trimTrailingSlash(env.RELAY_UI_URL)}/s/{sessionId}`)
            if (!uiTemplate.includes('{sessionId}')) {
                throw new Error(
                    'RELAY_UI_URL_TEMPLATE must contain the {sessionId} placeholder'
                )
            }
            this.uiUrlTemplate = uiTemplate

            this.allowedOrigins =
                env.RELAY_ALLOWED_ORIGINS === undefined
                    ? this.mode === 'local'
                        ? [
                              'http://setup.deployer.localhost',
                              'http://localhost:3016',
                          ]
                        : []
                    : env.RELAY_ALLOWED_ORIGINS.split(',')
                          .map((origin) => origin.trim())
                          .filter((origin) => origin.length > 0)

            const pepper =
                env.RELAY_CREDENTIAL_PEPPER ??
                (this.mode === 'local'
                    ? 'deployer-local-relay-pepper'
                    : required(env, 'RELAY_CREDENTIAL_PEPPER'))
            if (this.mode === 'hosted' && pepper.length < 32) {
                throw new Error(
                    'RELAY_CREDENTIAL_PEPPER must be at least 32 characters in hosted mode'
                )
            }
            this.credentialPepper = pepper

            this.supportedProtocols = (env.RELAY_SUPPORTED_PROTOCOLS ?? '1')
                .split(',')
                .map((value) => Number.parseInt(value.trim(), 10))
                .filter((value) => Number.isSafeInteger(value) && value > 0)
            if (this.supportedProtocols.length === 0) {
                throw new Error(
                    'RELAY_SUPPORTED_PROTOCOLS must contain at least one positive integer'
                )
            }

            this.sessionMaxTtlMs = positiveInt(
                env.RELAY_SESSION_MAX_TTL_MS,
                2 * 60 * 60 * 1_000
            )
            this.cliAttachGraceMs = positiveInt(
                env.RELAY_CLI_ATTACH_GRACE_MS,
                5 * 60 * 1_000
            )
            this.cliGoneGraceMs = positiveInt(
                env.RELAY_CLI_GONE_GRACE_MS,
                5 * 60 * 1_000
            )
            this.terminalGraceMs = positiveInt(
                env.RELAY_TERMINAL_GRACE_MS,
                5 * 60 * 1_000
            )
            this.reaperIntervalMs = positiveInt(
                env.RELAY_REAPER_INTERVAL_MS,
                30 * 1_000
            )
            this.tunnelMaxFrameBytes = positiveInt(
                env.RELAY_MAX_FRAME_BYTES,
                1_048_576
            )
            this.heartbeatMs = positiveInt(env.RELAY_HEARTBEAT_MS, 15_000)
            this.drainMs = positiveInt(env.RELAY_DRAIN_MS, 30_000)
            this.envelopeMaxBytes = positiveInt(
                env.RELAY_ENVELOPE_MAX_BYTES,
                256 * 1_024
            )
            this.envelopeMaxFutureMs = positiveInt(
                env.RELAY_ENVELOPE_MAX_FUTURE_MS,
                10 * 60 * 1_000
            )
            this.envelopeClockSkewMs = positiveInt(
                env.RELAY_ENVELOPE_CLOCK_SKEW_MS,
                60 * 1_000
            )
            this.handshakeMaxAttempts = positiveInt(
                env.RELAY_HANDSHAKE_MAX_ATTEMPTS,
                20
            )
            this.handshakeLockMs = positiveInt(
                env.RELAY_HANDSHAKE_LOCK_MS,
                15 * 60 * 1_000
            )
            this.commandsPerWindow = positiveInt(
                env.RELAY_COMMANDS_PER_WINDOW,
                60
            )
            this.commandsWindowMs = positiveInt(
                env.RELAY_COMMANDS_WINDOW_MS,
                60 * 1_000
            )
        }
    }
}

// Build-stamped by the image, not a runtime input: no turbo task declares it.
export const RELAY_VERSION =
    process.env.RELAY_VERSION ??
    // eslint-disable-next-line turbo/no-undeclared-env-vars
    process.env.DEPLOYER_BUILD_VERSION ??
    '0.0.0-dev'

function required(env: NodeJS.ProcessEnv, name: string): string {
    const value = env[name]
    if (value === undefined || value.trim().length === 0) {
        throw new Error(`${name} is required when RELAY_MODE=hosted`)
    }
    return value
}

function positiveInt(value: string | undefined, fallback: number): number {
    if (value === undefined) return fallback
    const parsed = Number.parseInt(value, 10)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

function trimTrailingSlash(value: string): string {
    return value.replace(/\/+$/, '')
}

function assertUrl(value: string, name: string): void {
    try {
        const url = new URL(value)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new Error('unsupported protocol')
        }
    } catch {
        throw new Error(`${name} must be an absolute http(s) URL`)
    }
}
