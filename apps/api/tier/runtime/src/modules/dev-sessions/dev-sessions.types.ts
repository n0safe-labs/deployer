/**
 * Dev-session records and constants (D04, shared spec S081–S091).
 *
 * These types are the runtime tier's own copy of the shared spec. The contracts
 * worker owns the wire schemas (`@deployer/runtime-contracts`); the primary
 * aligns the two when wiring the barrels. Development is NEVER implicit: no
 * capability row, or `enabled=false`, or `allowDevSession=false` all mean the
 * typed refusal `development_not_enabled`.
 */

export const DEV_SESSION_TOKEN_TTL_MS = 15 * 60 * 1000
export const DEV_SESSION_SESSION_TTL_MS = 4 * 60 * 60 * 1000
export const DEV_SESSION_HEARTBEAT_TIMEOUT_MS = 90 * 1000

/** Aliases named in the shared spec. */
export const TOKEN_TTL_MS = DEV_SESSION_TOKEN_TTL_MS
export const SESSION_TTL_MS = DEV_SESSION_SESSION_TTL_MS
export const HEARTBEAT_TIMEOUT_MS = DEV_SESSION_HEARTBEAT_TIMEOUT_MS

export type DevSessionState =
    | 'requested'
    | 'provisioning'
    | 'running'
    | 'degraded'
    | 'stopping'
    | 'stopped'
    | 'expired'
    | 'failed'

export const DEV_SESSION_LIVE_STATES: readonly DevSessionState[] = [
    'requested',
    'provisioning',
    'running',
    'degraded',
]

export type DevSessionRefusalCode =
    | 'dev_sessions_unsupported'
    | 'development_not_enabled'
    | 'environment_forbids_deployment'
    | 'environment_not_found'
    | 'dev_session_not_found'
    | 'dev_session_token_expired'
    | 'dev_session_token_revoked'
    | 'service_not_found'

export const DEV_SESSION_REFUSAL_CODES: readonly DevSessionRefusalCode[] = [
    'dev_sessions_unsupported',
    'development_not_enabled',
    'environment_forbids_deployment',
    'environment_not_found',
    'dev_session_not_found',
    'dev_session_token_expired',
    'dev_session_token_revoked',
    'service_not_found',
]

/**
 * One row of `service_environment_capabilities` (schema worker owns the table,
 * migration slot 0188). Persisted via the repository port; the in-memory
 * repository in this module is the fake seam until the DB binding lands.
 */
export type ServiceEnvironmentCapability = {
    readonly serviceId: string
    readonly environment: string
    readonly kind: string
    readonly enabled: boolean
    readonly allowDeployment: boolean
    readonly allowPreview: boolean
    readonly allowDevSession: boolean
    /** Set when `enabled` transitions false → true (audit who turned it on). */
    readonly enabledBy: string | null
    readonly enabledAt: Date | null
    readonly updatedBy: string
    readonly updatedAt: Date
}

export type ServiceEnvironmentCapabilityInput = {
    readonly serviceId: string
    readonly environment: string
    readonly kind: string
    readonly enabled: boolean
    readonly allowDeployment: boolean
    readonly allowPreview: boolean
    readonly allowDevSession: boolean
}

/**
 * The persisted session row. Only the SHA-256 hash of the token is stored
 * (`tokenHash`); the plaintext exists exactly once, in the fresh-start
 * response. Token claims are bound to this row: `{ sessionId, tokenId,
 * serviceId, projectId, subjectUserId }` — possession is proven by hash
 * equality and scope is checked against these fields (S083/S084), because the
 * token itself is an opaque random secret that encodes no claims.
 */
export type DevSessionRecord = {
    readonly id: string
    readonly serviceId: string
    readonly projectId: string | null
    readonly environment: 'development'
    readonly environmentSuffix: string
    readonly imageTag: string
    readonly workloadRef: string | null
    readonly state: DevSessionState
    readonly subjectUserId: string
    readonly tokenId: string
    readonly tokenHash: string
    readonly tokenExpiresAt: Date
    readonly tokenRevokedAt: Date | null
    readonly startedAt: Date
    readonly lastHeartbeatAt: Date
    readonly expiresAt: Date
    readonly stoppedAt: Date | null
    readonly stopReason: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type DevSessionLedgerEventType =
    | 'requested'
    | 'provisioning_started'
    | 'provisioning_failed'
    | 'token_issued'
    | 'running'
    | 'heartbeat'
    | 'stopping'
    | 'stopped'
    | 'token_revoked'
    | 'expired'
    | 'stop_workload_failed'
    | 'command'
    | 'exit'

export type DevSessionLedgerEvent = {
    readonly id: string
    readonly sessionId: string
    readonly eventType: string
    readonly actor: string
    readonly reason: string | null
    readonly at: Date
    /** Redacted command/exit metadata for `command`/`exit` ledger rows. */
    readonly metadata?: Record<string, unknown> | null
}

export type DevSessionHistoryEventView = {
    readonly id: string
    readonly sessionId: string
    readonly eventType: string
    readonly actor: string
    readonly reason: string | null
    readonly at: string
    readonly metadata: Record<string, unknown> | null
}

export type DevSessionHistoryCommandView = {
    readonly id: string
    readonly sessionId: string
    readonly command: string | null
    readonly exitCode: number | null
    readonly at: string
}

export type DevSessionHistoryResult = {
    readonly session: DevSessionPublicView
    readonly events: readonly DevSessionHistoryEventView[]
    readonly commands: readonly DevSessionHistoryCommandView[]
}

/**
 * The public wire view: no token, no token hash — ever. `logTail` comes from
 * the provisioner port and defaults to `[]`; logs are never fabricated.
 */
export type DevSessionPublicView = {
    readonly id: string
    readonly serviceId: string
    readonly projectId: string | null
    readonly environment: 'development'
    readonly environmentSuffix: string
    readonly imageTag: string
    readonly workloadRef: string | null
    readonly state: DevSessionState
    readonly subjectUserId: string
    readonly tokenId: string
    readonly tokenExpiresAt: string
    readonly tokenRevokedAt: string | null
    readonly startedAt: string
    readonly lastHeartbeatAt: string
    readonly expiresAt: string
    readonly stoppedAt: string | null
    readonly stopReason: string | null
    readonly createdAt: string
    readonly updatedAt: string
    readonly logTail: readonly string[]
}

export type StartDevSessionResponse = {
    readonly session: DevSessionPublicView
    /** Plaintext ONCE, only on a fresh start; null when returning a live session. */
    readonly token: string | null
    readonly tokenExpiresAt: string
    readonly alreadyRunning: boolean
}

export type ServiceEnvironmentCapabilityView = {
    readonly serviceId: string
    readonly environment: string
    readonly kind: string
    readonly enabled: boolean
    readonly allowDeployment: boolean
    readonly allowPreview: boolean
    readonly allowDevSession: boolean
    readonly enabledBy: string | null
    readonly enabledAt: string | null
    readonly updatedBy: string
    readonly updatedAt: string
}

export function toCapabilityView(
    row: ServiceEnvironmentCapability
): ServiceEnvironmentCapabilityView {
    return {
        serviceId: row.serviceId,
        environment: row.environment,
        kind: row.kind,
        enabled: row.enabled,
        allowDeployment: row.allowDeployment,
        allowPreview: row.allowPreview,
        allowDevSession: row.allowDevSession,
        enabledBy: row.enabledBy,
        enabledAt: row.enabledAt?.toISOString() ?? null,
        updatedBy: row.updatedBy,
        updatedAt: row.updatedAt.toISOString(),
    }
}
