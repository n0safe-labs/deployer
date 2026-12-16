/**
 * Development-session shapes for the dashboard domain.
 *
 * The BFF contract (`@deployer/bff-contracts/modules/dev-sessions`, built by
 * the parallel D04 backend lane) is the source of truth, so the public types
 * are re-exported from it under the domain's names. `DevSession` is the
 * PUBLIC view: it never carries a token. The token exists only in the
 * `start` result, exactly once. Once `devSessions` is registered in the
 * `bffContract` barrel (primary integration), the import below can move to
 * the package root — the names stay the same.
 */
import type {
    DevSession,
    DevSessionHistoryCommand,
    DevSessionHistoryEvent,
    DevSessionState,
    DevSessionsCurrent,
    DevSessionsCurrentInput,
    DevSessionsHeartbeatInput,
    DevSessionsHistoryInput,
    GetDevSessionHistoryResponse,
    DevSessionsSetCapabilityInput,
    HeartbeatDevSessionResponse,
    ServiceEnvironmentCapability,
    StartDevSessionRequest,
    StartDevSessionResponse,
    StopDevSessionRequest,
    StopDevSessionResponse,
    SetServiceEnvironmentCapabilityResponse,
} from '@deployer/bff-contracts/modules/dev-sessions'

export type {
    DevSession,
    DevSessionHistoryCommand,
    DevSessionHistoryEvent,
    DevSessionState,
}
export type DevSessionCapability = ServiceEnvironmentCapability
export type CurrentDevSession = DevSessionsCurrent
export type DevSessionHistoryResult = GetDevSessionHistoryResponse
export type DevSessionHistoryInput = DevSessionsHistoryInput

/** `start` result. `token` is present ONLY here, and only on first issue. */
export type StartDevSessionResult = StartDevSessionResponse

/** `stop` result: the stopped session's public view. */
export type StopDevSessionResult = StopDevSessionResponse

/** `heartbeat` result: the session's public view after the lease extends. */
export type HeartbeatDevSessionResult = HeartbeatDevSessionResponse

/** `setCapability` result: the capability row as written. */
export type SetDevSessionCapabilityResult =
    SetServiceEnvironmentCapabilityResponse

export type StartDevSessionInput = StartDevSessionRequest
export type StopDevSessionInput = StopDevSessionRequest
export type HeartbeatDevSessionInput = DevSessionsHeartbeatInput
export type CurrentDevSessionInput = DevSessionsCurrentInput
export type SetDevSessionCapabilityInput = DevSessionsSetCapabilityInput

/** The panel-side toggle payload: `serviceId` is bound by the hook. */
export type SetDevSessionCapabilityBody = Omit<
    SetDevSessionCapabilityInput,
    'serviceId'
>
