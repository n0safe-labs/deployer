import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import type { AgentStore } from '../../../local/agent-store/agent-store'
import { RuntimeGovernanceStore } from '../../../local/runtime-audit-store/runtime-audit-store'
import {
    ExecSessionStore,
    type ExecSessionEvent,
    type ExecSessionRecord,
    type ExecSessionStoreError,
} from '../../../local/exec-session-store/exec-session-store'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    EXEC_SESSION_EVENT_KINDS,
    EXEC_SESSION_DEFAULT_MAX_MS,
    EXEC_SESSION_MAX_REASON_LENGTH,
    EXEC_SESSION_STATES,
    ExecCommandInvalid,
    ExecElevationExpired,
    ExecElevationInvalid,
    ExecElevationWrongNode,
    ExecElevationWrongPermission,
    ExecKillSwitchEngaged,
    ExecPermissionDenied,
    ExecSessionAlreadyClosed,
    ExecSessionEventInvalid,
    ExecSessionExpired,
    ExecSessionInputInvalid,
    ExecSessionNotFound,
    ExecSessionTampered,
    ExecSessionUnavailable,
    execCommandDigest,
    execSessionExpiresAt,
    execSessionPayloadDigest,
    isExecSessionExpired,
    redactExecCommand,
    redactExecPayload,
    validateExecCommand,
    verifyElevationGrantDetailed,
    type ExecElevationFailureReason,
    type ExecElevationGrant,
    type ExecSessionEventKind,
    type ExecSessionState,
    type ExecSessionVerification,
} from '../rules/exec-session'

export type ExecActor = {
    readonly id: string
    readonly role?: string
}

export type ExecSessionView = ExecSessionRecord

export type ExecSessionEventView = {
    readonly sessionId: string
    readonly seq: number
    readonly at: number
    readonly kind: ExecSessionEventKind
    readonly payload: unknown
    readonly payloadHash: string
    readonly prevHash: string
    readonly hash: string
}

export type ExecSessionVerificationView = {
    readonly ok: boolean
    readonly checked: number
    readonly headHash: string
    readonly firstBroken: {
        readonly seq: number
        readonly reason: NonNullable<
            ExecSessionVerification['firstBroken']
        >['reason']
    } | null
}

export type ExecSessionKillSwitchView = {
    readonly engaged: boolean
    readonly reason: string | null
    readonly actorId: string | null
    readonly updatedAt: number
}

export type ExecSessionStartInput = {
    readonly elevationToken: string
    readonly processId?: string | null
    readonly command: readonly string[]
}

export type ExecSessionStartResult = {
    readonly session: ExecSessionView
    readonly elevation: ExecElevationGrant
}

export type ExecSessionRecordEventInput = {
    readonly sessionId: string
    readonly kind: ExecSessionEventKind
    readonly payload: unknown
    readonly actor?: ExecActor
}

export type ExecSessionRecordResult = {
    readonly session: ExecSessionView
    readonly event: ExecSessionEventView
}

export type ExecSessionReplayResult = {
    readonly session: ExecSessionView
    readonly verification: ExecSessionVerificationView
    readonly events: readonly ExecSessionEventView[]
}

export type ExecSessionVerifyResult = {
    readonly session: ExecSessionView
    readonly verification: ExecSessionVerificationView
}

export type ExecSessionListInput = {
    readonly actor?: ExecActor
    readonly state?: ExecSessionState
    readonly nodeId?: string
    readonly actorId?: string
    readonly organizationId?: string
    readonly limit?: number
}

export type ExecSessionServiceError =
    | ExecSessionStoreError
    | ExecKillSwitchEngaged
    | ExecElevationInvalid
    | ExecElevationExpired
    | ExecElevationWrongPermission
    | ExecElevationWrongNode
    | ExecSessionNotFound
    | ExecSessionTampered
    | ExecSessionExpired
    | ExecSessionAlreadyClosed
    | ExecPermissionDenied
    | ExecSessionInputInvalid
    | ExecCommandInvalid
    | ExecSessionEventInvalid
    | ExecSessionUnavailable

export type ExecSessionServiceOptions = {
    readonly now?: () => number
    readonly maxSessionMs?: number
    readonly requiredPermission?: string
    readonly clockSkewMs?: number
}

export type ExecSessionServiceShape = {
    readonly start: (
        input: ExecSessionStartInput
    ) => Effect.Effect<
        ExecSessionStartResult,
        ExecSessionServiceError,
        ExecSessionStore | NodeState | NodeIdentity | AgentStore
    >
    readonly recordEvent: (
        input: ExecSessionRecordEventInput
    ) => Effect.Effect<
        ExecSessionRecordResult,
        ExecSessionServiceError,
        ExecSessionStore
    >
    readonly recordOutput: (input: {
        readonly sessionId: string
        readonly output: unknown
        readonly actor?: ExecActor
    }) => Effect.Effect<
        ExecSessionRecordResult,
        ExecSessionServiceError,
        ExecSessionStore
    >
    readonly replay: (input: {
        readonly sessionId: string
        readonly actor?: ExecActor
    }) => Effect.Effect<
        ExecSessionReplayResult,
        ExecSessionServiceError,
        ExecSessionStore
    >
    readonly verify: (input: {
        readonly sessionId: string
        readonly actor?: ExecActor
    }) => Effect.Effect<
        ExecSessionVerifyResult,
        ExecSessionServiceError,
        ExecSessionStore
    >
    readonly killSession: (input: {
        readonly sessionId: string
        readonly reason?: string | null
        readonly actor?: ExecActor
    }) => Effect.Effect<
        { readonly session: ExecSessionView },
        ExecSessionServiceError,
        ExecSessionStore
    >
    readonly engageKillSwitch: (input?: {
        readonly reason?: string | null
        readonly actor?: ExecActor
    }) => Effect.Effect<
        {
            readonly killSwitch: ExecSessionKillSwitchView
            readonly killed: number
        },
        ExecSessionServiceError,
        ExecSessionStore
    >
    readonly disengageKillSwitch: (input?: {
        readonly actor?: ExecActor
    }) => Effect.Effect<
        { readonly killSwitch: ExecSessionKillSwitchView },
        ExecSessionServiceError,
        ExecSessionStore
    >
    readonly killSwitchStatus: (input?: {
        readonly actor?: ExecActor
    }) => Effect.Effect<
        { readonly killSwitch: ExecSessionKillSwitchView },
        ExecSessionServiceError,
        ExecSessionStore
    >
    readonly list: (
        input?: ExecSessionListInput
    ) => Effect.Effect<
        { readonly sessions: readonly ExecSessionView[] },
        ExecSessionServiceError,
        ExecSessionStore
    >
    readonly get: (input: {
        readonly sessionId: string
        readonly actor?: ExecActor
    }) => Effect.Effect<
        { readonly session: ExecSessionView },
        ExecSessionServiceError,
        ExecSessionStore
    >
}

type ResolvedNode = {
    readonly nodeId: string
    readonly platformSecrets: readonly string[]
}

type AuditInput = {
    readonly at: number
    readonly action: string
    readonly decision: 'allowed' | 'denied' | 'error'
    readonly targetHash: string
    readonly sessionId?: string | null
    readonly nodeId: string
    readonly grantId?: string | null
    readonly organizationId?: string | null
    readonly procedure: string
    readonly method: string
    readonly pathname: string
    readonly requestId?: string | null
}

function normalizeReason(value: unknown, fallback: string): string {
    if (typeof value !== 'string') return fallback
    const trimmed = value.trim()
    if (trimmed.length === 0) return fallback
    return trimmed.slice(0, EXEC_SESSION_MAX_REASON_LENGTH)
}

function toVerificationView(
    verification: ExecSessionVerification
): ExecSessionVerificationView {
    return {
        ok: verification.ok,
        checked: verification.checked,
        headHash: verification.headHash,
        firstBroken: verification.firstBroken ?? null,
    }
}

function parseStoredPayload(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}

function toEventView(event: ExecSessionEvent): ExecSessionEventView {
    return {
        sessionId: event.sessionId,
        seq: event.seq,
        at: event.at,
        kind: event.kind,
        payload: redactExecPayload(parseStoredPayload(event.payload)),
        payloadHash: event.payloadHash,
        prevHash: event.prevHash,
        hash: event.hash,
    }
}

export class ExecSessionServiceImpl implements ExecSessionServiceShape {
    private readonly now: () => number
    private readonly maxSessionMs: number
    private readonly requiredPermission: string
    private readonly clockSkewMs: number | undefined

    constructor(options: ExecSessionServiceOptions = {}) {
        this.now = options.now ?? (() => Date.now())
        const maxSessionMs = options.maxSessionMs ?? EXEC_SESSION_DEFAULT_MAX_MS
        if (!Number.isFinite(maxSessionMs) || maxSessionMs <= 0) {
            throw new RangeError(
                'ExecSessionService: maxSessionMs must be positive'
            )
        }
        this.maxSessionMs = maxSessionMs
        this.requiredPermission = options.requiredPermission ?? 'container:exec'
        this.clockSkewMs = options.clockSkewMs
    }

    private requireActor(
        actor: ExecActor | undefined,
        action: string
    ): Effect.Effect<ExecActor, ExecPermissionDenied> {
        if (
            actor !== undefined &&
            typeof actor.id === 'string' &&
            actor.id.trim().length > 0
        ) {
            return Effect.succeed(actor)
        }
        return Effect.fail(
            new ExecPermissionDenied({
                action,
                actorId: typeof actor?.id === 'string' ? actor.id : null,
            })
        )
    }

    private resolveNode(): Effect.Effect<
        ResolvedNode,
        ExecSessionUnavailable,
        NodeState | NodeIdentity | AgentStore
    > {
        return Effect.gen(function* () {
            const nodeState = yield* NodeState
            const identity = yield* NodeIdentity
            const state = yield* nodeState.state().pipe(
                Effect.mapError(
                    () =>
                        new ExecSessionUnavailable({
                            reason: 'node_state_unavailable',
                        })
                )
            )
            const configured = state.config?.nodeId
            const nodeId =
                typeof configured === 'string' && configured.length > 0
                    ? configured
                    : identity.nodeId
            const secrets = [
                state.config?.platformSecret,
                ...(state.config?.platformSecretPrevious ?? []).map(
                    (entry) => entry.value
                ),
            ].filter(
                (value): value is string =>
                    typeof value === 'string' && value.length > 0
            )
            return { nodeId, platformSecrets: [...new Set(secrets)] }
        })
    }

    private elevationFailure(
        reason: ExecElevationFailureReason,
        expectedNodeId: string
    ): Effect.Effect<
        never,
        | ExecElevationInvalid
        | ExecElevationExpired
        | ExecElevationWrongPermission
        | ExecElevationWrongNode
    > {
        switch (reason) {
            case 'expired':
                return Effect.fail(
                    new ExecElevationExpired({ expiresAt: null })
                )
            case 'wrong_permission':
                return Effect.fail(
                    new ExecElevationWrongPermission({
                        requiredPermission: this.requiredPermission,
                    })
                )
            case 'wrong_node':
                return Effect.fail(
                    new ExecElevationWrongNode({
                        nodeId: null,
                        expectedNodeId,
                    })
                )
            default:
                return Effect.fail(new ExecElevationInvalid({ reason }))
        }
    }

    private verifyGrant(input: {
        readonly token: unknown
        readonly secrets: readonly string[]
        readonly now: number
        readonly nodeId: string
    }): Effect.Effect<
        ExecElevationGrant,
        | ExecElevationInvalid
        | ExecElevationExpired
        | ExecElevationWrongPermission
        | ExecElevationWrongNode
    > {
        return Effect.gen({ self: this }, function* () {
            let concrete: ExecElevationFailureReason | null = null
            let fallback: ExecElevationFailureReason | null = null
            for (const secret of input.secrets) {
                const result = verifyElevationGrantDetailed(
                    input.token,
                    secret,
                    {
                        now: input.now,
                        nodeId: input.nodeId,
                        requiredPermission: this.requiredPermission,
                        ...(this.clockSkewMs === undefined
                            ? {}
                            : { clockSkewMs: this.clockSkewMs }),
                    }
                )
                if (result.ok) return result.payload
                fallback ??= result.reason
                if (
                    result.reason !== 'bad_signature' &&
                    result.reason !== 'malformed' &&
                    concrete === null
                ) {
                    concrete = result.reason
                }
            }
            return yield* this.elevationFailure(
                concrete ?? fallback ?? 'bad_signature',
                input.nodeId
            )
        })
    }

    private expireStale(
        now: number
    ): Effect.Effect<void, ExecSessionStoreError, ExecSessionStore> {
        return Effect.gen(function* () {
            const store = yield* ExecSessionStore
            const active = yield* store.listSessions({
                state: 'active',
                limit: 500,
            })
            for (const session of active) {
                if (isExecSessionExpired(session, now)) {
                    yield* store.expireSession(session.sessionId, now)
                }
            }
        })
    }

    private getSessionOrFail(
        sessionId: string
    ): Effect.Effect<
        ExecSessionRecord,
        ExecSessionStoreError | ExecSessionNotFound,
        ExecSessionStore
    > {
        return Effect.gen(function* () {
            const store = yield* ExecSessionStore
            const session = yield* store.session(sessionId)
            if (session === null) {
                return yield* new ExecSessionNotFound({ sessionId })
            }
            return session
        })
    }

    private audit(input: AuditInput): Effect.Effect<void> {
        return Effect.gen(function* () {
            const storeOption = yield* Effect.serviceOption(
                RuntimeGovernanceStore
            )
            if (Option.isNone(storeOption)) return
            yield* storeOption.value
                .appendAuditEvent({
                    occurredAt: input.at,
                    workloadId: input.sessionId ?? input.targetHash,
                    serviceId: 'node-agent',
                    deploymentId: input.sessionId ?? 'exec-sessions',
                    projectId: input.organizationId ?? 'node',
                    environment: 'node',
                    nodeId: input.nodeId,
                    action: input.action,
                    procedure: input.procedure,
                    method: input.method,
                    pathname: input.pathname,
                    scope: null,
                    decision: input.decision,
                    status: null,
                    errorCode: null,
                    targetHash: input.targetHash,
                    requestId:
                        input.requestId ?? input.sessionId ?? input.action,
                })
                .pipe(Effect.catch(() => Effect.void))
        }).pipe(Effect.catch(() => Effect.void))
    }

    start(
        input: ExecSessionStartInput
    ): ReturnType<ExecSessionServiceShape['start']> {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ExecSessionStore
            const now = this.now()
            const invalidCommand = validateExecCommand(input.command)
            if (invalidCommand !== null) {
                return yield* new ExecCommandInvalid({ reason: invalidCommand })
            }
            if (
                input.processId !== undefined &&
                input.processId !== null &&
                (typeof input.processId !== 'string' ||
                    input.processId.trim().length === 0 ||
                    input.processId.length > 256)
            ) {
                return yield* new ExecSessionInputInvalid({
                    reason: 'processId must be a non-empty string of at most 256 characters',
                })
            }
            const node = yield* this.resolveNode()
            if (node.platformSecrets.length === 0) {
                return yield* new ExecElevationInvalid({
                    reason: 'platform_secret_missing',
                })
            }
            const grant = yield* this.verifyGrant({
                token: input.elevationToken,
                secrets: node.platformSecrets,
                now,
                nodeId: node.nodeId,
            })
            yield* this.expireStale(now)
            const killSwitch = yield* store.killSwitch()
            if (killSwitch.engaged) {
                return yield* new ExecKillSwitchEngaged({
                    reason: killSwitch.reason,
                })
            }
            const expiresAt = execSessionExpiresAt({
                now,
                elevationExpiresAt: grant.expiresAt,
                maxSessionMs: this.maxSessionMs,
            })
            if (expiresAt <= now) {
                return yield* new ExecElevationExpired({
                    expiresAt: grant.expiresAt,
                })
            }
            const commandDigest = execCommandDigest(input.command)
            const redactedCommand = redactExecCommand(input.command)
            const sessionId = `exec-${randomUUID()}`
            const processId = input.processId?.trim() ?? null
            yield* store.createSession({
                sessionId,
                nodeId: node.nodeId,
                actorId: grant.actorId,
                organizationId: grant.organizationId,
                elevationId: grant.elevationId,
                grantId: grant.grantId,
                processId,
                commandDigest,
                permissions: grant.permissions,
                startedAt: now,
                expiresAt,
                createdAt: now,
                state: 'active',
            })
            yield* store.appendEvent({
                sessionId,
                at: now,
                kind: 'command',
                payload: {
                    command: redactedCommand,
                    commandDigest,
                    processId,
                },
            })
            const session = yield* this.getSessionOrFail(sessionId)
            yield* this.audit({
                at: now,
                action: 'exec.session.start',
                decision: 'allowed',
                targetHash: commandDigest,
                sessionId,
                nodeId: node.nodeId,
                grantId: grant.grantId,
                organizationId: grant.organizationId,
                procedure: 'execSessions.start',
                method: 'POST',
                pathname: '/exec-sessions',
            })
            return { session, elevation: grant }
        })
    }

    recordEvent(
        input: ExecSessionRecordEventInput
    ): ReturnType<ExecSessionServiceShape['recordEvent']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requireActor(input.actor, 'exec.session.record')
            const store = yield* ExecSessionStore
            const now = this.now()
            yield* this.expireStale(now)
            const existing = yield* this.getSessionOrFail(input.sessionId)
            if (existing.state === 'expired') {
                return yield* new ExecSessionExpired({
                    sessionId: existing.sessionId,
                    expiresAt: existing.expiresAt,
                })
            }
            if (existing.state !== 'active') {
                return yield* new ExecSessionAlreadyClosed({
                    sessionId: existing.sessionId,
                    state: existing.state,
                })
            }
            if (now >= existing.expiresAt) {
                yield* store.expireSession(existing.sessionId, now)
                return yield* new ExecSessionExpired({
                    sessionId: existing.sessionId,
                    expiresAt: existing.expiresAt,
                })
            }
            if (
                !(EXEC_SESSION_EVENT_KINDS as readonly string[]).includes(
                    input.kind
                )
            ) {
                return yield* new ExecSessionEventInvalid({
                    reason: `unknown event kind '${String(input.kind)}'`,
                })
            }
            const event = yield* store.appendEvent({
                sessionId: existing.sessionId,
                at: now,
                kind: input.kind,
                payload: redactExecPayload(input.payload),
            })
            const session =
                input.kind === 'exit'
                    ? yield* store.endSession(existing.sessionId, now)
                    : yield* this.getSessionOrFail(existing.sessionId)
            return { session, event: toEventView(event) }
        })
    }

    recordOutput(input: {
        readonly sessionId: string
        readonly output: unknown
        readonly actor?: ExecActor
    }): ReturnType<ExecSessionServiceShape['recordOutput']> {
        return this.recordEvent({
            sessionId: input.sessionId,
            kind: 'output',
            payload: input.output,
            ...(input.actor === undefined ? {} : { actor: input.actor }),
        })
    }

    replay(input: {
        readonly sessionId: string
        readonly actor?: ExecActor
    }): ReturnType<ExecSessionServiceShape['replay']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requireActor(input.actor, 'exec.session.replay')
            const store = yield* ExecSessionStore
            const now = this.now()
            yield* this.expireStale(now)
            const session = yield* this.getSessionOrFail(input.sessionId)
            const verification = yield* store.verifySession(session.sessionId)
            if (!verification.ok) {
                return yield* new ExecSessionTampered({
                    sessionId: session.sessionId,
                    seq: verification.firstBroken?.seq ?? null,
                    reason: verification.firstBroken?.reason ?? 'unknown',
                })
            }
            const storedEvents = yield* store.events(session.sessionId)
            const events: ExecSessionEventView[] = []
            for (const event of storedEvents) {
                let parsed: unknown
                try {
                    parsed = JSON.parse(event.payload)
                } catch {
                    return yield* new ExecSessionTampered({
                        sessionId: session.sessionId,
                        seq: event.seq,
                        reason: 'payload-malformed',
                    })
                }
                events.push({
                    sessionId: event.sessionId,
                    seq: event.seq,
                    at: event.at,
                    kind: event.kind,
                    payload: redactExecPayload(parsed),
                    payloadHash: event.payloadHash,
                    prevHash: event.prevHash,
                    hash: event.hash,
                })
            }
            return {
                session,
                verification: toVerificationView(verification),
                events,
            }
        })
    }

    verify(input: {
        readonly sessionId: string
        readonly actor?: ExecActor
    }): ReturnType<ExecSessionServiceShape['verify']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requireActor(input.actor, 'exec.session.verify')
            const store = yield* ExecSessionStore
            const now = this.now()
            yield* this.expireStale(now)
            const session = yield* this.getSessionOrFail(input.sessionId)
            const verification = yield* store.verifySession(session.sessionId)
            return {
                session,
                verification: toVerificationView(verification),
            }
        })
    }

    killSession(input: {
        readonly sessionId: string
        readonly reason?: string | null
        readonly actor?: ExecActor
    }): ReturnType<ExecSessionServiceShape['killSession']> {
        return Effect.gen({ self: this }, function* () {
            const actor = yield* this.requireActor(
                input.actor,
                'exec.session.kill'
            )
            const store = yield* ExecSessionStore
            const now = this.now()
            yield* this.expireStale(now)
            const existing = yield* this.getSessionOrFail(input.sessionId)
            if (existing.state === 'expired') {
                return yield* new ExecSessionExpired({
                    sessionId: existing.sessionId,
                    expiresAt: existing.expiresAt,
                })
            }
            if (existing.state !== 'active') {
                return yield* new ExecSessionAlreadyClosed({
                    sessionId: existing.sessionId,
                    state: existing.state,
                })
            }
            if (now >= existing.expiresAt) {
                yield* store.expireSession(existing.sessionId, now)
                return yield* new ExecSessionExpired({
                    sessionId: existing.sessionId,
                    expiresAt: existing.expiresAt,
                })
            }
            const reason = normalizeReason(input.reason, 'killed by operator')
            yield* store.appendEvent({
                sessionId: existing.sessionId,
                at: now,
                kind: 'kill',
                payload: {
                    reason,
                    actorId: actor.id,
                    scope: 'session',
                },
            })
            const session = yield* store.killSession(
                existing.sessionId,
                now,
                reason
            )
            yield* this.audit({
                at: now,
                action: 'exec.session.kill',
                decision: 'allowed',
                targetHash: session.headHash,
                sessionId: session.sessionId,
                nodeId: session.nodeId,
                grantId: session.grantId,
                organizationId: session.organizationId,
                procedure: 'execSessions.kill',
                method: 'POST',
                pathname: `/exec-sessions/${session.sessionId}/kill`,
            })
            return { session }
        })
    }

    engageKillSwitch(input?: {
        readonly reason?: string | null
        readonly actor?: ExecActor
    }): ReturnType<ExecSessionServiceShape['engageKillSwitch']> {
        return Effect.gen({ self: this }, function* () {
            const actor = yield* this.requireActor(
                input?.actor,
                'exec.kill_switch.engage'
            )
            const store = yield* ExecSessionStore
            const now = this.now()
            const reason = normalizeReason(input?.reason, 'kill switch engaged')
            const killSwitch = yield* store.engageKillSwitch({
                reason,
                actorId: actor.id,
                at: now,
            })
            const killed = yield* store.killAllActive({
                reason,
                actorId: actor.id,
                at: now,
            })
            yield* this.audit({
                at: now,
                action: 'exec.kill_switch.engage',
                decision: 'allowed',
                targetHash: execSessionPayloadDigest(reason),
                sessionId: 'kill-switch',
                nodeId: 'local',
                procedure: 'execSessions.engageKillSwitch',
                method: 'POST',
                pathname: '/exec-sessions/kill-switch/engage',
            })
            return { killSwitch, killed }
        })
    }

    disengageKillSwitch(input?: {
        readonly actor?: ExecActor
    }): ReturnType<ExecSessionServiceShape['disengageKillSwitch']> {
        return Effect.gen({ self: this }, function* () {
            const actor = yield* this.requireActor(
                input?.actor,
                'exec.kill_switch.disengage'
            )
            const store = yield* ExecSessionStore
            const now = this.now()
            const killSwitch = yield* store.disengageKillSwitch({
                actorId: actor.id,
                at: now,
            })
            yield* this.audit({
                at: now,
                action: 'exec.kill_switch.disengage',
                decision: 'allowed',
                targetHash: execSessionPayloadDigest(
                    `disengage:${actor.id}:${String(now)}`
                ),
                sessionId: 'kill-switch',
                nodeId: 'local',
                procedure: 'execSessions.disengageKillSwitch',
                method: 'POST',
                pathname: '/exec-sessions/kill-switch/disengage',
            })
            return { killSwitch }
        })
    }

    killSwitchStatus(input?: {
        readonly actor?: ExecActor
    }): ReturnType<ExecSessionServiceShape['killSwitchStatus']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requireActor(input?.actor, 'exec.kill_switch.status')
            const store = yield* ExecSessionStore
            const now = this.now()
            yield* this.expireStale(now)
            const killSwitch = yield* store.killSwitch()
            return { killSwitch }
        })
    }

    list(
        input: ExecSessionListInput = {}
    ): ReturnType<ExecSessionServiceShape['list']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requireActor(input.actor, 'exec.session.list')
            if (
                input.state !== undefined &&
                !(EXEC_SESSION_STATES as readonly string[]).includes(
                    input.state
                )
            ) {
                return yield* new ExecSessionInputInvalid({
                    reason: `unknown session state '${String(input.state)}'`,
                })
            }
            const store = yield* ExecSessionStore
            const now = this.now()
            yield* this.expireStale(now)
            const sessions = yield* store.listSessions({
                ...(input.state === undefined ? {} : { state: input.state }),
                ...(input.nodeId === undefined ? {} : { nodeId: input.nodeId }),
                ...(input.actorId === undefined
                    ? {}
                    : { actorId: input.actorId }),
                ...(input.organizationId === undefined
                    ? {}
                    : { organizationId: input.organizationId }),
                ...(input.limit === undefined ? {} : { limit: input.limit }),
            })
            return { sessions }
        })
    }

    get(input: {
        readonly sessionId: string
        readonly actor?: ExecActor
    }): ReturnType<ExecSessionServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requireActor(input.actor, 'exec.session.get')
            const now = this.now()
            yield* this.expireStale(now)
            const session = yield* this.getSessionOrFail(input.sessionId)
            return { session }
        })
    }
}

/** Node-side exec session recording, replay, redaction and kill switch. */
export class ExecSessionService extends Context.Service<
    ExecSessionService,
    ExecSessionServiceShape
>()('node-agent/ExecSessionService') {
    static readonly live = ExecSessionServiceImpl
}
