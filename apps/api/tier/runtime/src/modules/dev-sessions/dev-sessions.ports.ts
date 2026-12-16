/* eslint-disable @typescript-eslint/no-unnecessary-type-arguments -- Effect's type defaults differ between the local and CI Bun linter; the explicit arguments are the contract. */
import { Context, Effect } from 'effect'

import type { DevSessionCapabilityProbeResult } from '../runners/dev-session-capability'

import type {
    DevSessionLedgerEvent,
    DevSessionRecord,
    ServiceEnvironmentCapability,
} from './dev-sessions.types'

/**
 * Persistence seam for sessions, ledger events and per-environment
 * capabilities. The schema worker owns the tables (`service_environment_capabilities`
 * plus the dev-session/ledger tables, slots 0188–0190); the primary binds a DB
 * repository here. `InMemoryDevSessionRepository` (dev-sessions.in-memory.ts)
 * is the fake-friendly seam the specs and the module default use.
 *
 * The error channel is `unknown`, not `never`: a Postgres-backed repository
 * can fail with a driver error, and claiming `never` would force it to hide
 * that failure as a defect. The in-memory fake still satisfies this shape
 * (its `Effect.sync` effects are `never`-error subtypes).
 */
export type DevSessionRepositoryShape = {
    readonly findById: (
        id: string
    ) => Effect.Effect<DevSessionRecord | null, unknown>
    /** The live session for a service, if one exists (any live state). */
    readonly findLiveByService: (
        serviceId: string
    ) => Effect.Effect<DevSessionRecord | null, unknown>
    /** The most recently created session for a service, whatever its state. */
    readonly findLatestByService: (
        serviceId: string
    ) => Effect.Effect<DevSessionRecord | null, unknown>
    /** Every session in the given states (the reaper's scan). */
    readonly listByStates: (
        states: readonly DevSessionRecord['state'][]
    ) => Effect.Effect<readonly DevSessionRecord[], unknown>
    readonly create: (
        record: DevSessionRecord
    ) => Effect.Effect<DevSessionRecord, unknown>
    readonly update: (
        id: string,
        patch: Partial<DevSessionRecord>
    ) => Effect.Effect<DevSessionRecord | null, unknown>
    readonly appendEvent: (
        event: DevSessionLedgerEvent
    ) => Effect.Effect<void, unknown>
    readonly listEvents: (
        sessionId: string
    ) => Effect.Effect<readonly DevSessionLedgerEvent[], unknown>
    readonly findCapability: (
        serviceId: string,
        environment: string
    ) => Effect.Effect<ServiceEnvironmentCapability | null, unknown>
    readonly upsertCapability: (
        row: ServiceEnvironmentCapability
    ) => Effect.Effect<ServiceEnvironmentCapability, unknown>
}

export class DevSessionRepositoryPort extends Context.Service<
    DevSessionRepositoryPort,
    DevSessionRepositoryShape
>()('runtime/DevSessionRepositoryPort') {}

/** What an isolated dev workload needs. `noProductionTraffic` is always true. */
export type ProvisionDevWorkloadInput = {
    readonly sessionId: string
    readonly serviceId: string
    readonly projectId: string | null
    readonly environmentSuffix: string
    readonly imageTag: string
    readonly noProductionTraffic: true
}

export type DevSessionWorkloadProvisionerShape = {
    readonly provision: (
        input: ProvisionDevWorkloadInput
    ) => Effect.Effect<{ readonly workloadRef: string }, unknown>
    readonly stopWorkload: (workloadRef: string) => Effect.Effect<void, unknown>
    /** Log lines for a workload; an unsupported workload answers `[]`, never invented lines. */
    readonly getLogTail: (
        workloadRef: string | null
    ) => Effect.Effect<readonly string[], unknown>
    /** Whether the bound provisioner can isolate a dev workload from production traffic. */
    readonly probeCapability?: () => Effect.Effect<
        { readonly isolationSupported: boolean; readonly reason?: string },
        unknown
    >
}

export class DevSessionWorkloadProvisionerPort extends Context.Service<
    DevSessionWorkloadProvisionerPort,
    DevSessionWorkloadProvisionerShape
>()('runtime/DevSessionWorkloadProvisionerPort') {}

/**
 * The provisioner bound until the primary wires a real Docker-backed one.
 * It fails honestly: `start` reaches it only when the runner probe already
 * reported support, so in the default binding a capable probe paired with
 * this provisioner surfaces `dev_session_provisioning_failed` naming the
 * missing binding instead of a fake running session.
 */
export const unsupportedDevSessionWorkloadProvisioner: DevSessionWorkloadProvisionerShape =
    {
        provision: () =>
            Effect.fail(
                new Error(
                    'No dev-session workload provisioner is bound in this runtime (bind a Docker-backed provisioner via DevSessionWorkloadProvisionerPort)'
                )
            ),
        stopWorkload: () => Effect.void,
        getLogTail: () => Effect.succeed([]),
    }

/** Saved-service facts a start needs: the project and the base image to derive the dev tag from. */
export type ResolvedDevSessionService = {
    readonly projectId: string | null
    readonly baseImageTag: string | null
}

export type DevSessionServiceResolverShape = {
    // `unknown` error: the DeploymentRepository-backed resolver wraps a
    // Promise API whose queries can reject; `null` means "no such service".
    readonly resolveService: (
        serviceId: string
    ) => Effect.Effect<ResolvedDevSessionService | null, unknown>
}

export class DevSessionServiceResolverPort extends Context.Service<
    DevSessionServiceResolverPort,
    DevSessionServiceResolverShape
>()('runtime/DevSessionServiceResolverPort') {}

/**
 * Until the primary binds a DeploymentRepository-backed resolver (see D04
 * report snippet), every service resolves as unknown and `start` refuses
 * `service_not_found` rather than inventing a project/image.
 */
export const unknownDevSessionServiceResolver: DevSessionServiceResolverShape =
    {
        resolveService: () => Effect.succeed(null),
    }

/** Whether this node's runner can host dev sessions (see runners/dev-session-capability.ts). */
export type DevSessionRunnerProbeShape = {
    readonly probe: () => Effect.Effect<DevSessionCapabilityProbeResult>
}

export class DevSessionRunnerProbePort extends Context.Service<
    DevSessionRunnerProbePort,
    DevSessionRunnerProbeShape
>()('runtime/DevSessionRunnerProbePort') {}

/** Injectable clock — every TTL/heartbeat decision reads `now()` from here. */
export type DevSessionClockShape = {
    readonly now: () => Effect.Effect<Date>
}

export class DevSessionClockPort extends Context.Service<
    DevSessionClockPort,
    DevSessionClockShape
>()('runtime/DevSessionClockPort') {}

export const systemDevSessionClock: DevSessionClockShape = {
    now: () => Effect.sync(() => new Date()),
}

export type DevSessionIdShape = {
    readonly newId: () => Effect.Effect<string>
}

export class DevSessionIdPort extends Context.Service<
    DevSessionIdPort,
    DevSessionIdShape
>()('runtime/DevSessionIdPort') {}

export type DevSessionTokenGeneratorShape = {
    readonly generate: () => Effect.Effect<{
        readonly token: string
        readonly tokenId: string
    }>
}

export class DevSessionTokenGeneratorPort extends Context.Service<
    DevSessionTokenGeneratorPort,
    DevSessionTokenGeneratorShape
>()('runtime/DevSessionTokenGeneratorPort') {}

/**
 * Project-role gate for dev-session actions (S082). The primary binds this to
 * `ProjectAccessService.assertProjectAccess` (the schedules binding); until
 * then the module binds `allowAllDevSessionAccess` and the controller's
 * access reason names the seam. Denials propagate as the access service's own
 * typed errors, never as dev-session refusal codes.
 */
export type DevSessionAccessAction = 'read' | 'write'

export type DevSessionAccessShape = {
    readonly assertAccess: (
        serviceId: string,
        actor: string,
        action: DevSessionAccessAction
    ) => Effect.Effect<void, unknown>
}

export class DevSessionAccessPort extends Context.Service<
    DevSessionAccessPort,
    DevSessionAccessShape
>()('runtime/DevSessionAccessPort') {}

export const allowAllDevSessionAccess: DevSessionAccessShape = {
    assertAccess: () => Effect.void,
}
