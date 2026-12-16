import { Cause, Context, Effect, Exit } from 'effect'

import { boundTerminalHistoryData } from '../docker/domains/containers/runtime/terminal-history/terminal-redaction'

import { hashDevSessionToken } from './dev-session-token'
import {
    DevSessionInvalid,
    DevSessionProvisioningFailed,
    DevSessionRefused,
} from './dev-sessions.errors'
import {
    DevSessionAccessPort,
    DevSessionClockPort,
    DevSessionIdPort,
    DevSessionRepositoryPort,
    DevSessionRunnerProbePort,
    DevSessionServiceResolverPort,
    DevSessionTokenGeneratorPort,
    DevSessionWorkloadProvisionerPort,
} from './dev-sessions.ports'
import {
    DEV_SESSION_HEARTBEAT_TIMEOUT_MS,
    DEV_SESSION_LIVE_STATES,
    DEV_SESSION_SESSION_TTL_MS,
    DEV_SESSION_TOKEN_TTL_MS,
    toCapabilityView,
    type DevSessionHistoryCommandView,
    type DevSessionHistoryEventView,
    type DevSessionHistoryResult,
    type DevSessionLedgerEventType,
    type DevSessionRecord,
    type DevSessionState,
    type DevSessionPublicView,
    type ServiceEnvironmentCapability,
    type ServiceEnvironmentCapabilityInput,
    type ServiceEnvironmentCapabilityView,
    type StartDevSessionResponse,
} from './dev-sessions.types'

export type DevSessionsServiceRequirements =
    | DevSessionRepositoryPort
    | DevSessionWorkloadProvisionerPort
    | DevSessionServiceResolverPort
    | DevSessionRunnerProbePort
    | DevSessionClockPort
    | DevSessionIdPort
    | DevSessionTokenGeneratorPort
    | DevSessionAccessPort

export type StartDevSessionInput = {
    readonly serviceId: string
    readonly actor: string
    readonly baseImageTag?: string
    /** Caller-named project (contract body); the resolver's project wins when both are known. */
    readonly projectId?: string | null
}

export type HeartbeatDevSessionInput = {
    readonly sessionId: string
    readonly token: string
    readonly actor: string
}

export type StopDevSessionInput = {
    readonly serviceId?: string
    readonly sessionId?: string
    readonly actor: string
    readonly reason?: string
}

export type HeartbeatDevSessionResult = {
    readonly session: DevSessionPublicView
    readonly tokenExpiresAt: string
}

export type DevSessionsServiceShape = {
    readonly start: (
        input: StartDevSessionInput
    ) => Effect.Effect<
        StartDevSessionResponse,
        unknown,
        DevSessionsServiceRequirements
    >
    readonly heartbeat: (
        input: HeartbeatDevSessionInput
    ) => Effect.Effect<
        HeartbeatDevSessionResult,
        unknown,
        DevSessionsServiceRequirements
    >
    readonly stop: (
        input: StopDevSessionInput
    ) => Effect.Effect<
        DevSessionPublicView,
        unknown,
        DevSessionsServiceRequirements
    >
    readonly getHistory: (input: {
        readonly serviceId: string
        readonly sessionId: string
        readonly actor: string
        readonly limit?: number
    }) => Effect.Effect<
        DevSessionHistoryResult,
        unknown,
        DevSessionsServiceRequirements
    >
    readonly recordCommand: (input: {
        readonly sessionId: string
        readonly actor: string
        readonly command: string
        readonly exitCode?: number
    }) => Effect.Effect<void, unknown, DevSessionsServiceRequirements>
    readonly getCurrent: (
        serviceId: string,
        actor?: string
    ) => Effect.Effect<
        DevSessionPublicView | null,
        unknown,
        DevSessionsServiceRequirements
    >
    readonly reapExpired: (
        at?: Date
    ) => Effect.Effect<
        { readonly reaped: readonly string[] },
        unknown,
        DevSessionsServiceRequirements
    >
    readonly getServiceEnvironmentCapability: (
        serviceId: string,
        environment?: string
    ) => Effect.Effect<
        ServiceEnvironmentCapabilityView | null,
        unknown,
        DevSessionsServiceRequirements
    >
    readonly setServiceEnvironmentCapability: (input: {
        readonly capability: ServiceEnvironmentCapabilityInput
        readonly actor: string
    }) => Effect.Effect<
        ServiceEnvironmentCapabilityView,
        unknown,
        DevSessionsServiceRequirements
    >
    /**
     * Guard for the deployment path: no row → `environment_not_found`;
     * disabled or `allowDeployment=false` → `environment_forbids_deployment`;
     * the development environment additionally requires an enabled dev-session
     * capability. Exported for the deployment module to call (D04 report snippet).
     */
    readonly assertCanDeploy: (
        serviceId: string,
        environment: string
    ) => Effect.Effect<
        ServiceEnvironmentCapabilityView,
        unknown,
        DevSessionsServiceRequirements
    >
    /** Effective dev-session permission: a row that is enabled AND allows dev sessions. */
    readonly assertCanStartDevSession: (
        serviceId: string
    ) => Effect.Effect<
        ServiceEnvironmentCapabilityView,
        unknown,
        DevSessionsServiceRequirements
    >
}

const iso = (value: Date): string => value.toISOString()

const isLiveState = (state: DevSessionState): boolean =>
    DEV_SESSION_LIVE_STATES.includes(state)

/**
 * Live for start/current purposes at `now`: a live state, inside the session
 * TTL, and — for running/degraded sessions, which owe heartbeats — not past
 * the heartbeat timeout. `requested`/`provisioning` owe no heartbeat yet.
 * Boundary: exactly at the timeout is still live (the reaper uses `>` too).
 */
export function isLiveDevSessionAt(
    record: DevSessionRecord,
    now: Date
): boolean {
    if (!isLiveState(record.state)) return false
    const at = now.getTime()
    if (at > record.expiresAt.getTime()) return false
    if (
        (record.state === 'running' || record.state === 'degraded') &&
        at - record.lastHeartbeatAt.getTime() > DEV_SESSION_HEARTBEAT_TIMEOUT_MS
    ) {
        return false
    }
    return true
}

function toPublicView(
    record: DevSessionRecord,
    logTail: readonly string[]
): DevSessionPublicView {
    return {
        id: record.id,
        serviceId: record.serviceId,
        projectId: record.projectId,
        environment: record.environment,
        environmentSuffix: record.environmentSuffix,
        imageTag: record.imageTag,
        workloadRef: record.workloadRef,
        state: record.state,
        subjectUserId: record.subjectUserId,
        tokenId: record.tokenId,
        tokenExpiresAt: iso(record.tokenExpiresAt),
        tokenRevokedAt: record.tokenRevokedAt?.toISOString() ?? null,
        startedAt: iso(record.startedAt),
        lastHeartbeatAt: iso(record.lastHeartbeatAt),
        expiresAt: iso(record.expiresAt),
        stoppedAt: record.stoppedAt?.toISOString() ?? null,
        stopReason: record.stopReason,
        createdAt: iso(record.createdAt),
        updatedAt: iso(record.updatedAt),
        logTail,
    }
}

function errorReason(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

export class DevSessionsService extends Context.Service<
    DevSessionsService,
    DevSessionsServiceShape
>()('runtime/DevSessionsService') {
    static readonly live = class DevSessionsServiceImpl implements DevSessionsServiceShape {
        private appendEvent(
            sessionId: string,
            eventType: DevSessionLedgerEventType,
            actor: string,
            reason: string | null,
            at: Date,
            metadata?: Record<string, unknown>
        ): Effect.Effect<
            void,
            unknown,
            DevSessionRepositoryPort | DevSessionIdPort
        > {
            return Effect.gen(function* () {
                const repository = yield* DevSessionRepositoryPort
                const ids = yield* DevSessionIdPort
                const id = yield* ids.newId()
                yield* repository.appendEvent({
                    id,
                    sessionId,
                    eventType,
                    actor,
                    reason,
                    at,
                    ...(metadata === undefined ? {} : { metadata }),
                })
            })
        }

        private logTail(
            workloadRef: string | null
        ): Effect.Effect<
            readonly string[],
            never,
            DevSessionWorkloadProvisionerPort
        > {
            return Effect.gen(function* () {
                const provisioner = yield* DevSessionWorkloadProvisionerPort
                const tail = yield* provisioner
                    .getLogTail(workloadRef)
                    .pipe(
                        Effect.catch(() =>
                            Effect.succeed([] as readonly string[])
                        )
                    )
                return tail.filter(
                    (line): line is string => typeof line === 'string'
                )
            })
        }

        private view(
            record: DevSessionRecord
        ): Effect.Effect<
            DevSessionPublicView,
            never,
            DevSessionWorkloadProvisionerPort
        > {
            return Effect.gen({ self: this }, function* () {
                const tail = yield* this.logTail(record.workloadRef)
                return toPublicView(record, tail)
            })
        }

        /** Teardown best-effort: a failed stop is ledgered (`stop_workload_failed`), never hidden. */
        private teardown(
            record: DevSessionRecord,
            actor: string,
            at: Date
        ): Effect.Effect<
            void,
            unknown,
            | DevSessionWorkloadProvisionerPort
            | DevSessionRepositoryPort
            | DevSessionIdPort
        > {
            return Effect.gen({ self: this }, function* () {
                if (record.workloadRef === null) return
                const provisioner = yield* DevSessionWorkloadProvisionerPort
                const stopped = yield* Effect.exit(
                    provisioner.stopWorkload(record.workloadRef)
                )
                if (Exit.isFailure(stopped)) {
                    yield* this.appendEvent(
                        record.id,
                        'stop_workload_failed',
                        actor,
                        errorReason(Cause.squash(stopped.cause)),
                        at
                    )
                }
            })
        }

        private capabilityRow(
            serviceId: string,
            environment: string
        ): Effect.Effect<
            ServiceEnvironmentCapability | null,
            unknown,
            DevSessionRepositoryPort
        > {
            return Effect.gen(function* () {
                const repository = yield* DevSessionRepositoryPort
                return yield* repository.findCapability(serviceId, environment)
            })
        }

        private assertAccess(
            serviceId: string,
            actor: string,
            action: 'read' | 'write'
        ): Effect.Effect<void, unknown, DevSessionAccessPort> {
            return Effect.gen(function* () {
                const access = yield* DevSessionAccessPort
                yield* access.assertAccess(serviceId, actor, action)
            })
        }

        assertCanStartDevSession(serviceId: string) {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.capabilityRow(serviceId, 'development')
                if (row === null) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'development_not_enabled',
                            reason: `Development is not enabled for service '${serviceId}': no 'development' capability row exists. Development is never implicit — enable it explicitly (setCapability with environment='development', enabled=true, allowDevSession=true) before starting a dev session.`,
                        })
                    )
                }
                if (!row.enabled) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'development_not_enabled',
                            reason: `Development is not enabled for service '${serviceId}': the 'development' environment capability is disabled. Enable it explicitly before starting a dev session.`,
                        })
                    )
                }
                if (!row.allowDevSession) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'development_not_enabled',
                            reason: `Development is not enabled for service '${serviceId}': the 'development' environment capability does not allow dev sessions (allowDevSession=false). Turn it on explicitly before starting a dev session.`,
                        })
                    )
                }
                return toCapabilityView(
                    row
                ) satisfies ServiceEnvironmentCapabilityView
            })
        }

        assertCanDeploy(serviceId: string, environment: string) {
            return Effect.gen({ self: this }, function* () {
                if (environment === 'development') {
                    return yield* this.assertCanStartDevSession(serviceId)
                }
                const row = yield* this.capabilityRow(serviceId, environment)
                if (row === null) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'environment_not_found',
                            reason: `Environment '${environment}' has no capability row for service '${serviceId}'.`,
                        })
                    )
                }
                if (!row.enabled) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'environment_forbids_deployment',
                            reason: `Environment '${environment}' is disabled for service '${serviceId}'; deployment is forbidden until it is enabled.`,
                        })
                    )
                }
                if (!row.allowDeployment) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'environment_forbids_deployment',
                            reason: `Environment '${environment}' for service '${serviceId}' forbids deployment (allowDeployment=false).`,
                        })
                    )
                }
                return toCapabilityView(
                    row
                ) satisfies ServiceEnvironmentCapabilityView
            })
        }

        getServiceEnvironmentCapability(
            serviceId: string,
            environment = 'development'
        ) {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.capabilityRow(serviceId, environment)
                return row === null ? null : toCapabilityView(row)
            })
        }

        setServiceEnvironmentCapability(input: {
            readonly capability: ServiceEnvironmentCapabilityInput
            readonly actor: string
        }) {
            return Effect.gen({ self: this }, function* () {
                const { capability, actor } = input
                yield* this.assertAccess(capability.serviceId, actor, 'write')
                if (
                    capability.serviceId.trim() === '' ||
                    capability.environment.trim() === '' ||
                    capability.kind.trim() === ''
                ) {
                    return yield* Effect.fail(
                        new DevSessionInvalid({
                            reason: 'serviceId, environment and kind are required to set an environment capability.',
                        })
                    )
                }
                if (
                    capability.environment === 'development' &&
                    capability.kind !== 'development'
                ) {
                    return yield* Effect.fail(
                        new DevSessionInvalid({
                            reason: `The 'development' environment must be explicit: kind must be 'development', got '${capability.kind}'. Development is never enabled implicitly.`,
                        })
                    )
                }
                const repository = yield* DevSessionRepositoryPort
                const clock = yield* DevSessionClockPort
                const now = yield* clock.now()
                const existing = yield* this.capabilityRow(
                    capability.serviceId,
                    capability.environment
                )
                const wasEnabled = existing?.enabled ?? false
                const turnedOn = capability.enabled && !wasEnabled
                // Turning allowDevSession on while enabled=false is stored as
                // asked, but start still refuses: effective permission is
                // enabled && allowDevSession (see assertCanStartDevSession).
                const row: ServiceEnvironmentCapability = {
                    serviceId: capability.serviceId,
                    environment: capability.environment,
                    kind: capability.kind,
                    enabled: capability.enabled,
                    allowDeployment: capability.allowDeployment,
                    allowPreview: capability.allowPreview,
                    allowDevSession: capability.allowDevSession,
                    enabledBy: turnedOn ? actor : (existing?.enabledBy ?? null),
                    enabledAt: turnedOn ? now : (existing?.enabledAt ?? null),
                    updatedBy: actor,
                    updatedAt: now,
                }
                const saved = yield* repository.upsertCapability(row)
                return toCapabilityView(saved)
            })
        }

        start(input: StartDevSessionInput) {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertAccess(input.serviceId, input.actor, 'write')
                yield* this.assertCanStartDevSession(input.serviceId)

                const probePort = yield* DevSessionRunnerProbePort
                const probe = yield* probePort.probe()
                if (!probe.supported) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'dev_sessions_unsupported',
                            reason:
                                probe.reason ??
                                `dev_sessions_unsupported: this node's runner cannot host dev sessions (execSupported=${String(probe.execSupported)}, isolationSupported=${String(probe.isolationSupported)}). Manual path: run the service locally until this node reports dev-session support.`,
                        })
                    )
                }

                const repository = yield* DevSessionRepositoryPort
                const clock = yield* DevSessionClockPort
                const now = yield* clock.now()

                const live = yield* repository.findLiveByService(
                    input.serviceId
                )
                if (live !== null && isLiveDevSessionAt(live, now)) {
                    // Never re-reveal the token, never provision a duplicate.
                    const session = yield* this.view(live)
                    return {
                        session,
                        token: null,
                        tokenExpiresAt: iso(live.tokenExpiresAt),
                        alreadyRunning: true,
                    } satisfies StartDevSessionResponse
                }

                const resolver = yield* DevSessionServiceResolverPort
                const resolved = yield* resolver.resolveService(input.serviceId)
                if (resolved === null) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'service_not_found',
                            reason: `Service '${input.serviceId}' was not found; a dev session cannot be started for a service the runtime does not know.`,
                        })
                    )
                }

                const ids = yield* DevSessionIdPort
                const tokens = yield* DevSessionTokenGeneratorPort
                const sessionId = yield* ids.newId()
                const generated = yield* tokens.generate()
                const shortId =
                    (yield* ids.newId())
                        .replace(/[^a-zA-Z0-9]/g, '')
                        .slice(0, 8) || 'dev'
                const environmentSuffix = `dev-${shortId}`
                const baseImageTag =
                    input.baseImageTag ??
                    resolved.baseImageTag ??
                    input.serviceId
                const imageTag = `${baseImageTag}-dev-${environmentSuffix}`

                const record: DevSessionRecord = {
                    id: sessionId,
                    serviceId: input.serviceId,
                    projectId: resolved.projectId ?? input.projectId ?? null,
                    environment: 'development',
                    environmentSuffix,
                    imageTag,
                    workloadRef: null,
                    state: 'requested',
                    subjectUserId: input.actor,
                    tokenId: generated.tokenId,
                    tokenHash: hashDevSessionToken(generated.token),
                    tokenExpiresAt: new Date(
                        now.getTime() + DEV_SESSION_TOKEN_TTL_MS
                    ),
                    tokenRevokedAt: null,
                    startedAt: now,
                    lastHeartbeatAt: now,
                    expiresAt: new Date(
                        now.getTime() + DEV_SESSION_SESSION_TTL_MS
                    ),
                    stoppedAt: null,
                    stopReason: null,
                    createdAt: now,
                    updatedAt: now,
                }
                yield* repository.create(record)
                yield* this.appendEvent(
                    sessionId,
                    'requested',
                    input.actor,
                    null,
                    now
                )

                yield* repository.update(sessionId, {
                    state: 'provisioning',
                    updatedAt: now,
                })
                yield* this.appendEvent(
                    sessionId,
                    'provisioning_started',
                    input.actor,
                    null,
                    now
                )

                const provisioner = yield* DevSessionWorkloadProvisionerPort
                const provisioned = yield* Effect.exit(
                    provisioner.provision({
                        sessionId,
                        serviceId: input.serviceId,
                        projectId: record.projectId,
                        environmentSuffix,
                        imageTag,
                        noProductionTraffic: true,
                    })
                )
                if (Exit.isFailure(provisioned)) {
                    const reason = errorReason(Cause.squash(provisioned.cause))
                    yield* repository.update(sessionId, {
                        state: 'failed',
                        updatedAt: now,
                    })
                    yield* this.appendEvent(
                        sessionId,
                        'provisioning_failed',
                        input.actor,
                        reason,
                        now
                    )
                    return yield* Effect.fail(
                        new DevSessionProvisioningFailed({
                            reason: `Dev session provisioning failed for service '${input.serviceId}': ${reason}`,
                        })
                    )
                }

                const running = yield* repository.update(sessionId, {
                    state: 'running',
                    workloadRef: provisioned.value.workloadRef,
                    updatedAt: now,
                })
                yield* this.appendEvent(
                    sessionId,
                    'token_issued',
                    input.actor,
                    null,
                    now
                )
                yield* this.appendEvent(
                    sessionId,
                    'running',
                    input.actor,
                    null,
                    now
                )

                const finalRecord = running ?? record
                const session = yield* this.view(finalRecord)
                return {
                    session,
                    // The one and only plaintext reveal.
                    token: generated.token,
                    tokenExpiresAt: iso(finalRecord.tokenExpiresAt),
                    alreadyRunning: false,
                } satisfies StartDevSessionResponse
            })
        }

        heartbeat(input: HeartbeatDevSessionInput) {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* DevSessionRepositoryPort
                const clock = yield* DevSessionClockPort
                const now = yield* clock.now()
                const record = yield* repository.findById(input.sessionId)
                if (record === null) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'dev_session_not_found',
                            reason: `Dev session '${input.sessionId}' was not found.`,
                        })
                    )
                }
                const revoked = () =>
                    new DevSessionRefused({
                        code: 'dev_session_token_revoked',
                        reason: 'Dev session token is revoked or does not belong to this session/subject; start a new dev session.',
                    })
                if (
                    record.tokenRevokedAt !== null ||
                    hashDevSessionToken(input.token) !== record.tokenHash ||
                    input.actor !== record.subjectUserId
                ) {
                    return yield* Effect.fail(revoked())
                }
                if (now.getTime() > record.tokenExpiresAt.getTime()) {
                    if (
                        now.getTime() > record.expiresAt.getTime() &&
                        isLiveState(record.state)
                    ) {
                        // Both clocks ran out: take the reap path for this
                        // session, then refuse as an expired token.
                        yield* this.teardown(record, input.actor, now)
                        yield* repository.update(record.id, {
                            state: 'expired',
                            stoppedAt: now,
                            tokenRevokedAt: now,
                            stopReason: 'ttl_expired',
                            updatedAt: now,
                        })
                        yield* this.appendEvent(
                            record.id,
                            'expired',
                            input.actor,
                            'ttl_expired',
                            now
                        )
                        yield* this.appendEvent(
                            record.id,
                            'token_revoked',
                            input.actor,
                            'ttl_expired',
                            now
                        )
                    }
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'dev_session_token_expired',
                            reason: 'Dev session token has expired; start a new dev session (an expired token is never renewed).',
                        })
                    )
                }
                if (!isLiveState(record.state)) {
                    return yield* Effect.fail(revoked())
                }
                const renewedAt = new Date(
                    now.getTime() + DEV_SESSION_TOKEN_TTL_MS
                )
                const updated = yield* repository.update(record.id, {
                    tokenExpiresAt: renewedAt,
                    lastHeartbeatAt: now,
                    updatedAt: now,
                })
                yield* this.appendEvent(
                    record.id,
                    'heartbeat',
                    input.actor,
                    null,
                    now
                )
                const finalRecord = updated ?? record
                const session = yield* this.view(finalRecord)
                return {
                    session,
                    tokenExpiresAt: iso(finalRecord.tokenExpiresAt),
                } satisfies HeartbeatDevSessionResult
            })
        }

        stop(input: StopDevSessionInput) {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* DevSessionRepositoryPort
                const clock = yield* DevSessionClockPort

                let target: DevSessionRecord | null
                if (input.sessionId !== undefined) {
                    target = yield* repository.findById(input.sessionId)
                    if (target === null) {
                        return yield* Effect.fail(
                            new DevSessionRefused({
                                code: 'dev_session_not_found',
                                reason: `Dev session '${input.sessionId}' was not found.`,
                            })
                        )
                    }
                } else if (input.serviceId !== undefined) {
                    const live = yield* repository.findLiveByService(
                        input.serviceId
                    )
                    target =
                        live ??
                        (yield* repository.findLatestByService(input.serviceId))
                    if (target === null) {
                        return yield* Effect.fail(
                            new DevSessionRefused({
                                code: 'dev_session_not_found',
                                reason: `No dev session exists for service '${input.serviceId}'.`,
                            })
                        )
                    }
                } else {
                    return yield* Effect.fail(
                        new DevSessionInvalid({
                            reason: 'stop requires a serviceId or a sessionId.',
                        })
                    )
                }

                yield* this.assertAccess(target.serviceId, input.actor, 'write')

                // Idempotent: stopping an already-terminal session returns it
                // unchanged, with no teardown and no ledger churn.
                if (
                    target.state === 'stopped' ||
                    target.state === 'expired' ||
                    target.state === 'failed'
                ) {
                    return yield* this.view(target)
                }

                const now = yield* clock.now()
                const reason = input.reason ?? 'explicit'
                yield* repository.update(target.id, {
                    state: 'stopping',
                    updatedAt: now,
                })
                yield* this.appendEvent(
                    target.id,
                    'stopping',
                    input.actor,
                    reason,
                    now
                )
                yield* this.teardown(target, input.actor, now)
                const stopped = yield* repository.update(target.id, {
                    state: 'stopped',
                    stoppedAt: now,
                    tokenRevokedAt: target.tokenRevokedAt ?? now,
                    stopReason: reason,
                    updatedAt: now,
                })
                yield* this.appendEvent(
                    target.id,
                    'stopped',
                    input.actor,
                    reason,
                    now
                )
                yield* this.appendEvent(
                    target.id,
                    'token_revoked',
                    input.actor,
                    reason,
                    now
                )
                return yield* this.view(
                    stopped ?? { ...target, state: 'stopped' }
                )
            })
        }

        getHistory(input: {
            readonly serviceId: string
            readonly sessionId: string
            readonly actor: string
            readonly limit?: number
        }) {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertAccess(input.serviceId, input.actor, 'read')
                const repository = yield* DevSessionRepositoryPort
                const record = yield* repository.findById(input.sessionId)
                if (record === null || record.serviceId !== input.serviceId) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'dev_session_not_found',
                            reason: `Dev session '${input.sessionId}' was not found for service '${input.serviceId}'.`,
                        })
                    )
                }
                const limit = Math.max(1, Math.min(500, input.limit ?? 200))
                const stored = yield* repository.listEvents(record.id)
                const bounded = stored.slice(-limit)
                const redactValue = (value: unknown): unknown => {
                    if (typeof value === 'string') {
                        return boundTerminalHistoryData(value).text
                    }
                    if (Array.isArray(value)) return value.map(redactValue)
                    if (typeof value === 'object' && value !== null) {
                        return Object.fromEntries(
                            Object.entries(value).map(([key, entry]) => [
                                key,
                                redactValue(entry),
                            ])
                        )
                    }
                    return value
                }
                const events: DevSessionHistoryEventView[] = bounded.map(
                    (event) => {
                        const metadata =
                            event.metadata === undefined ||
                            event.metadata === null
                                ? null
                                : (redactValue(event.metadata) as Record<
                                      string,
                                      unknown
                                  >)
                        const reason =
                            event.reason === null
                                ? null
                                : boundTerminalHistoryData(event.reason).text
                        return {
                            id: event.id,
                            sessionId: event.sessionId,
                            eventType: event.eventType,
                            actor: event.actor,
                            reason,
                            at: event.at.toISOString(),
                            metadata,
                        }
                    }
                )
                const commands: DevSessionHistoryCommandView[] = []
                for (const event of events) {
                    const timestamp = event.at
                    const metadata = event.metadata ?? {}
                    if (event.eventType === 'command') {
                        commands.push({
                            id: event.id,
                            sessionId: event.sessionId,
                            command:
                                typeof metadata.command === 'string'
                                    ? metadata.command
                                    : null,
                            exitCode: null,
                            at: timestamp,
                        })
                    } else if (event.eventType === 'exit') {
                        const exitCode =
                            typeof metadata.exitCode === 'number'
                                ? metadata.exitCode
                                : null
                        const last = commands.at(-1)
                        if (last !== undefined && last.exitCode === null) {
                            commands[commands.length - 1] = {
                                ...last,
                                exitCode,
                            }
                        } else {
                            commands.push({
                                id: event.id,
                                sessionId: event.sessionId,
                                command: null,
                                exitCode,
                                at: timestamp,
                            })
                        }
                    }
                }
                const session = yield* this.view(record)
                return {
                    session,
                    events,
                    commands,
                } satisfies DevSessionHistoryResult
            })
        }

        recordCommand(input: {
            readonly sessionId: string
            readonly actor: string
            readonly command: string
            readonly exitCode?: number
        }) {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* DevSessionRepositoryPort
                const clock = yield* DevSessionClockPort
                const record = yield* repository.findById(input.sessionId)
                if (record === null) {
                    return yield* Effect.fail(
                        new DevSessionRefused({
                            code: 'dev_session_not_found',
                            reason: `Dev session '${input.sessionId}' was not found.`,
                        })
                    )
                }
                yield* this.assertAccess(record.serviceId, input.actor, 'write')
                const now = yield* clock.now()
                const bounded = boundTerminalHistoryData(input.command)
                yield* this.appendEvent(
                    record.id,
                    'command',
                    input.actor,
                    null,
                    now,
                    {
                        command: bounded.text,
                        redacted: bounded.redacted,
                        truncated: bounded.truncated,
                    }
                )
                if (input.exitCode !== undefined) {
                    yield* this.appendEvent(
                        record.id,
                        'exit',
                        input.actor,
                        null,
                        now,
                        { exitCode: input.exitCode }
                    )
                }
            })
        }

        getCurrent(serviceId: string, actor?: string) {
            return Effect.gen({ self: this }, function* () {
                if (actor !== undefined) {
                    yield* this.assertAccess(serviceId, actor, 'read')
                }
                const repository = yield* DevSessionRepositoryPort
                const clock = yield* DevSessionClockPort
                const now = yield* clock.now()
                const live = yield* repository.findLiveByService(serviceId)
                if (live === null || !isLiveDevSessionAt(live, now)) return null
                return yield* this.view(live)
            })
        }

        reapExpired(at?: Date) {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* DevSessionRepositoryPort
                const clock = yield* DevSessionClockPort
                const now = at ?? (yield* clock.now())
                const atMs = now.getTime()
                const candidates = yield* repository.listByStates(
                    DEV_SESSION_LIVE_STATES
                )
                const reaped: string[] = []
                for (const record of candidates) {
                    const ttlExpired = atMs > record.expiresAt.getTime()
                    const heartbeatMissed =
                        atMs - record.lastHeartbeatAt.getTime() >
                        DEV_SESSION_HEARTBEAT_TIMEOUT_MS
                    if (!ttlExpired && !heartbeatMissed) continue
                    const reason = ttlExpired
                        ? 'ttl_expired'
                        : 'heartbeat_missed'
                    yield* this.teardown(record, 'system:reap', now)
                    yield* repository.update(record.id, {
                        state: 'expired',
                        stoppedAt: now,
                        tokenRevokedAt: record.tokenRevokedAt ?? now,
                        stopReason: reason,
                        updatedAt: now,
                    })
                    yield* this.appendEvent(
                        record.id,
                        'expired',
                        'system:reap',
                        reason,
                        now
                    )
                    yield* this.appendEvent(
                        record.id,
                        'token_revoked',
                        'system:reap',
                        reason,
                        now
                    )
                    reaped.push(record.id)
                }
                return { reaped }
            })
        }
    }
}
