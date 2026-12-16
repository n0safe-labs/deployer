/**
 * Dev-session screen shapes (D04 shared spec S081–S091), BFF-side.
 *
 * The contracts worker owns the wire schemas (`@deployer/bff-contracts` +
 * `@deployer/runtime-contracts`); these types mirror the shared spec so the
 * service and its specs do not depend on contract files that land in
 * parallel. The mapper whitelists every field, so a runtime payload that
 * leaks `token`/`tokenHash` can never reach a screen through this module.
 */

export type DevSessionRefusalCode =
    | 'dev_sessions_unsupported'
    | 'development_not_enabled'
    | 'environment_forbids_deployment'
    | 'environment_not_found'
    | 'dev_session_not_found'
    | 'dev_session_token_expired'
    | 'dev_session_token_revoked'
    | 'service_not_found'
    /** Runtime `DevSessionProvisioningFailed` passthrough (see runtime errors). */
    | 'dev_session_provisioning_failed'

export const DEV_SESSION_REFUSAL_CODES: readonly DevSessionRefusalCode[] = [
    'dev_sessions_unsupported',
    'development_not_enabled',
    'environment_forbids_deployment',
    'environment_not_found',
    'dev_session_not_found',
    'dev_session_token_expired',
    'dev_session_token_revoked',
    'service_not_found',
    'dev_session_provisioning_failed',
]

export type DevSessionState =
    | 'requested'
    | 'provisioning'
    | 'running'
    | 'degraded'
    | 'stopping'
    | 'stopped'
    | 'expired'
    | 'failed'

/** The public session view: never carries a token or a token hash. */
export type DevSessionView = {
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
    readonly startedAt: string
    readonly lastHeartbeatAt: string
    readonly expiresAt: string
    readonly stoppedAt: string | null
    readonly stopReason: string | null
    readonly createdAt: string
    readonly updatedAt: string
    readonly logTail: string[]
}

export type StartDevSessionResult = {
    readonly session: DevSessionView
    /** The one-time plaintext token — present ONLY in this response. */
    readonly token: string | null
    readonly tokenExpiresAt: string
    readonly alreadyRunning: boolean
}

export type HeartbeatDevSessionResult = {
    readonly session: DevSessionView
    readonly tokenExpiresAt: string
}

export type DevEnvironmentKind =
    'production' | 'preview' | 'development' | 'custom'

export type ServiceEnvironmentCapabilityView = {
    readonly serviceId: string
    readonly environment: string
    readonly kind: DevEnvironmentKind
    readonly enabled: boolean
    readonly allowDeployment: boolean
    readonly allowPreview: boolean
    readonly allowDevSession: boolean
    readonly enabledBy: string | null
    readonly enabledAt: string | null
    readonly updatedBy: string
    readonly updatedAt: string
}

/**
 * The BFF edge input (`devSessionsSetCapabilityInputSchema`): `kind` may be
 * omitted to keep the row's existing kind, and every flag defaults to deny.
 */
export type SetDevSessionCapabilityInput = {
    readonly serviceId: string
    readonly environment: string
    readonly kind?: string
    readonly enabled?: boolean
    readonly allowDeployment?: boolean
    readonly allowPreview?: boolean
    readonly allowDevSession?: boolean
}

export type CurrentDevSessionResult = {
    readonly session: DevSessionView | null
    readonly capability: ServiceEnvironmentCapabilityView | null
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
    readonly session: DevSessionView
    readonly events: DevSessionHistoryEventView[]
    readonly commands: DevSessionHistoryCommandView[]
}
