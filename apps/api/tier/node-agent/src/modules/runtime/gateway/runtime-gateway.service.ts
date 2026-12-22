import { createHash, randomUUID } from 'node:crypto'

import { Clock, Context, Effect, Option } from 'effect'

import { UnixAuthError, unixAuditTargetHash } from '@deployer/effect-unix'
import type {
    UnixAuditEntry,
    UnixAuditDecision,
    UnixAuthInput,
    WorkloadPrincipal,
} from '@deployer/effect-unix'
import type {
    RuntimeGatewayRevoke,
    RuntimeGatewayRevokeInput,
    RuntimeGatewaySession,
    RuntimeGatewayTokenExchange,
    RuntimeGatewayTokenExchangeInput,
    RuntimeScope,
} from '@deployer/runtime-app-contracts'

import { AgentStore } from '../../../local/agent-store/agent-store'
import {
    RuntimeGatewayStore,
    type RuntimeGatewaySessionRecord,
    type RuntimeGatewayStoreShape,
} from '../../../local/runtime-audit-store/runtime-gateway-store'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'
import { RuntimeAuditService } from '../services/runtime-audit.service'
import { WorkloadTokenVerifier } from '../services/workload-token-verifier.service'

import {
    RuntimeGatewayAppInstanceVerifier,
    type RuntimeGatewayAppInstanceVerifierShape,
} from './runtime-gateway.app-instance-verifier'
import {
    RuntimeGatewayError,
    gatewayAuthFailed,
    gatewaySessionExpired,
    gatewaySessionInvalid,
    gatewaySessionNotFound,
    gatewaySessionRevoked,
    gatewayStoreUnavailable,
    gatewayWorkloadPrincipalRequired,
} from './runtime-gateway.errors'
import {
    hashGatewaySessionToken,
    isWorkloadTokenFormat,
    mintGatewaySessionToken,
    resolveRuntimeGatewayConfig,
    validateExchangeRequest,
    type RuntimeGatewayConfig,
    type GatewayExchangePrincipal,
} from './runtime-gateway.rules'

export type RuntimeGatewayWorkloadTokenVerifierPort = {
    readonly verify: (
        input: UnixAuthInput
    ) => Effect.Effect<
        WorkloadPrincipal,
        UnixAuthError,
        AgentStore | NodeState | NodeIdentity
    >
}

export type RuntimeGatewayServiceOptions = {
    readonly config?: RuntimeGatewayConfig
    readonly workloadVerifier?: RuntimeGatewayWorkloadTokenVerifierPort
    readonly now?: () => number
    readonly nodeId?: string
}

export type RuntimeGatewayExchangeCall = {
    readonly token: string
    readonly input: RuntimeGatewayTokenExchangeInput
    readonly requestId: string
    readonly traceparent?: string | null
    readonly clientIp?: string
    readonly signal?: AbortSignal
}

export type RuntimeGatewaySessionPrincipal = {
    readonly kind: 'workload' | 'app_instance'
    readonly workloadId: string | null
    readonly serviceId: string | null
    readonly deploymentId: string | null
    readonly projectId: string | null
    readonly environment: string | null
    readonly appInstanceId: string | null
    readonly appInstanceLabel: string | null
    readonly organizationId: string | null
    readonly scopes: readonly string[]
}

export type RuntimeGatewaySessionContext = {
    readonly session: RuntimeGatewaySessionRecord
    readonly principal: RuntimeGatewaySessionPrincipal
}

export type RuntimeGatewayVerifiedWorkloadSession = {
    readonly session: RuntimeGatewaySessionRecord
    readonly principal: WorkloadPrincipal
}

export type RuntimeGatewayAuditPrincipal = {
    readonly kind?: 'workload' | 'app_instance'
    readonly workloadId: string | null
    readonly serviceId: string | null
    readonly deploymentId: string | null
    readonly projectId: string | null
    readonly environment: string | null
    readonly nodeId: string | null
}

export type RuntimeGatewayAuditEntryInput = {
    readonly occurredAt: number
    readonly principal?: RuntimeGatewayAuditPrincipal | null
    readonly nodeId?: string | null
    readonly action: string
    readonly procedure: string
    readonly method: string
    readonly pathname: string
    readonly scope: string | null
    readonly decision: UnixAuditDecision
    readonly status: number | null
    readonly errorCode: string | null
    readonly requestId: string
}

const PLACEHOLDER_PRINCIPAL: RuntimeGatewayAuditPrincipal = {
    kind: undefined,
    workloadId: 'gateway',
    serviceId: 'gateway',
    deploymentId: 'unknown',
    projectId: 'unknown',
    environment: 'unknown',
    nodeId: null,
}

/** Build a safe `UnixAuditEntry` from gateway metadata (never a token or body). */
export function buildGatewayAuditEntry(
    input: RuntimeGatewayAuditEntryInput
): UnixAuditEntry {
    const principal = input.principal ?? PLACEHOLDER_PRINCIPAL
    const isWorkload =
        principal.kind === 'workload' &&
        principal.workloadId !== null &&
        principal.serviceId !== null &&
        principal.deploymentId !== null &&
        principal.projectId !== null &&
        principal.environment !== null
    const workloadId = isWorkload ? principal.workloadId : 'gateway'
    const serviceId = isWorkload ? principal.serviceId : 'gateway'
    const deploymentId = isWorkload ? principal.deploymentId : 'unknown'
    const projectId = isWorkload ? principal.projectId : 'unknown'
    const environment = isWorkload ? principal.environment : 'unknown'
    const nodeId = input.nodeId ?? principal.nodeId ?? 'unknown'
    return {
        workloadId,
        serviceId,
        deploymentId,
        projectId,
        environment,
        nodeId: nodeId.length > 0 ? nodeId : 'unknown',
        action: input.action,
        procedure: input.procedure,
        method: input.method.toUpperCase(),
        pathname: input.pathname,
        scope: input.scope,
        decision: input.decision,
        status: input.status,
        errorCode: input.errorCode,
        targetHash: unixAuditTargetHash(input.method, input.pathname),
        requestId: input.requestId,
        occurredAt: input.occurredAt,
    }
}

const auditBestEffort = (entry: UnixAuditEntry): Effect.Effect<void> =>
    Effect.serviceOption(RuntimeAuditService).pipe(
        Effect.flatMap((option) =>
            Option.isSome(option)
                ? option.value
                      .record(entry)
                      .pipe(
                          Effect.catch(() =>
                              Effect.logWarning(
                                  'Runtime gateway audit sink is unavailable.'
                              )
                          )
                      )
                : Effect.void
        )
    )

/** Record a pre-auth or auth-failure audit entry without leaking any credential. */
export function auditAuthFailure(entry: UnixAuditEntry): Effect.Effect<void> {
    return auditBestEffort(entry)
}

const iso = (millis: number): string => new Date(millis).toISOString()

function principalFromSession(
    session: RuntimeGatewaySessionRecord
): RuntimeGatewaySessionPrincipal {
    return {
        kind: session.principalKind,
        workloadId: session.workloadId,
        serviceId: session.serviceId,
        deploymentId: session.deploymentId,
        projectId: session.projectId,
        environment: session.environment,
        appInstanceId: session.appInstanceId,
        appInstanceLabel: session.appInstanceLabel,
        organizationId: session.organizationId,
        scopes: session.scopes,
    }
}

function auditPrincipalOfSession(
    session: RuntimeGatewaySessionRecord
): RuntimeGatewayAuditPrincipal {
    return {
        kind: session.principalKind,
        workloadId: session.workloadId,
        serviceId: session.serviceId,
        deploymentId: session.deploymentId,
        projectId: session.projectId,
        environment: session.environment,
        nodeId: session.nodeId,
    }
}

function toSessionView(
    session: RuntimeGatewaySessionRecord
): RuntimeGatewaySession {
    return {
        sessionId: session.sessionId,
        jti: session.jti,
        principalKind: session.principalKind,
        workloadId: session.workloadId,
        serviceId: session.serviceId,
        deploymentId: session.deploymentId,
        appInstanceId: session.appInstanceId,
        appInstanceLabel: session.appInstanceLabel,
        organizationId: session.organizationId,
        nodeId: session.nodeId,
        audience: session.audience,
        scopes: session.scopes as RuntimeScope[],
        issuedAt: iso(session.issuedAt),
        expiresAt: iso(session.expiresAt),
        revokedAt: session.revokedAt === null ? null : iso(session.revokedAt),
    }
}

function toExchangeView(
    session: RuntimeGatewaySessionRecord,
    token: string
): RuntimeGatewayTokenExchange {
    return {
        sessionId: session.sessionId,
        token,
        tokenType: 'Bearer',
        jti: session.jti,
        principalKind: session.principalKind,
        workloadId: session.workloadId,
        serviceId: session.serviceId,
        deploymentId: session.deploymentId,
        appInstanceId: session.appInstanceId,
        appInstanceLabel: session.appInstanceLabel,
        organizationId: session.organizationId,
        nodeId: session.nodeId,
        audience: session.audience,
        scopes: session.scopes as RuntimeScope[],
        issuedAt: iso(session.issuedAt),
        expiresAt: iso(session.expiresAt),
    }
}

function principalIdOf(session: RuntimeGatewaySessionRecord): string | null {
    return session.principalKind === 'workload'
        ? session.workloadId
        : session.appInstanceId
}

function samePrincipalOwner(
    session: RuntimeGatewaySessionRecord,
    current: RuntimeGatewaySessionRecord
): boolean {
    if (session.principalKind !== current.principalKind) return false
    if (session.principalKind === 'workload') {
        return (
            session.workloadId !== null &&
            session.workloadId === current.workloadId
        )
    }
    return (
        session.appInstanceId !== null &&
        session.appInstanceId === current.appInstanceId
    )
}

export function runtimeGatewayPrincipalKey(
    principal: Pick<
        RuntimeGatewaySessionPrincipal,
        'kind' | 'workloadId' | 'deploymentId' | 'appInstanceId'
    >
): string {
    if (principal.kind === 'app_instance') {
        return `app_instance:${principal.appInstanceId ?? 'unknown'}`
    }
    return `workload:${principal.workloadId ?? 'unknown'}:${principal.deploymentId ?? 'unknown'}`
}

export type RuntimeGatewayServiceShape = {
    readonly exchange: (
        call: RuntimeGatewayExchangeCall
    ) => Effect.Effect<
        RuntimeGatewayTokenExchange,
        RuntimeGatewayError,
        | RuntimeGatewayStore
        | RuntimeGatewayAppInstanceVerifier
        | AgentStore
        | NodeState
        | NodeIdentity
    >
    readonly sessionFromToken: (
        token: string
    ) => Effect.Effect<
        RuntimeGatewaySessionContext,
        RuntimeGatewayError,
        RuntimeGatewayStore
    >
    readonly verifySessionForAuth: (
        token: string
    ) => Effect.Effect<
        RuntimeGatewayVerifiedWorkloadSession,
        RuntimeGatewayError,
        RuntimeGatewayStore
    >
    readonly currentSession: (
        sessionId: string
    ) => Effect.Effect<
        RuntimeGatewaySession,
        RuntimeGatewayError,
        RuntimeGatewayStore
    >
    readonly revoke: (
        input: RuntimeGatewayRevokeInput,
        current: RuntimeGatewaySessionContext,
        requestId?: string
    ) => Effect.Effect<
        RuntimeGatewayRevoke,
        RuntimeGatewayError,
        RuntimeGatewayStore
    >
}

const EXCHANGE_PATH = '/api/v1/gateway/token'
const REVOKE_PATH = '/api/v1/gateway/revoke'
const EXCHANGE_SCOPE = 'gateway.exchange'
const REVOKE_SCOPE = 'gateway.revoke'

/**
 * Node-local runtime gateway auth service: exchanges workload or app-instance
 * tokens for short-lived scoped gateway session tokens, verifies session
 * tokens for the auth provider/server, and revokes owned sessions.
 */
export class RuntimeGatewayServiceImpl implements RuntimeGatewayServiceShape {
    private readonly config: RuntimeGatewayConfig
    private readonly workloadVerifier?: RuntimeGatewayWorkloadTokenVerifierPort
    private readonly nowFn?: () => number
    private readonly fixedNodeId?: string

    constructor(options: RuntimeGatewayServiceOptions = {}) {
        this.config = options.config ?? resolveRuntimeGatewayConfig(process.env)
        this.workloadVerifier = options.workloadVerifier
        this.nowFn = options.now
        this.fixedNodeId = options.nodeId
    }

    private now(): Effect.Effect<number> {
        return this.nowFn === undefined
            ? Clock.currentTimeMillis
            : Effect.sync(() => this.nowFn?.() ?? Date.now())
    }

    private resolveNodeId(): Effect.Effect<
        string,
        never,
        AgentStore | NodeIdentity
    > {
        return Effect.gen({ self: this }, function* () {
            if (this.fixedNodeId !== undefined && this.fixedNodeId.length > 0) {
                return this.fixedNodeId
            }
            const identity = yield* Effect.serviceOption(NodeIdentity)
            if (
                Option.isSome(identity) &&
                typeof identity.value.nodeId === 'string' &&
                identity.value.nodeId.length > 0
            ) {
                return identity.value.nodeId
            }
            const nodeState = yield* Effect.serviceOption(NodeState)
            if (Option.isSome(nodeState)) {
                const state = yield* nodeState.value
                    .state()
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                const configured = state?.config?.nodeId
                if (typeof configured === 'string' && configured.length > 0) {
                    return configured
                }
            }
            return 'unknown'
        }).pipe(Effect.catch(() => Effect.succeed('unknown')))
    }

    private audit(entry: UnixAuditEntry): Effect.Effect<void> {
        return auditBestEffort(entry)
    }

    exchange(
        call: RuntimeGatewayExchangeCall
    ): ReturnType<RuntimeGatewayServiceShape['exchange']> {
        return Effect.gen({ self: this }, function* () {
            let auditPrincipal: RuntimeGatewayAuditPrincipal | null = null
            let nodeIdForAudit: string | null = null
            const now = yield* this.now()

            const setPrincipal = (
                principal: RuntimeGatewayAuditPrincipal,
                nodeId: string
            ) => {
                auditPrincipal = principal
                nodeIdForAudit = nodeId
            }

            const config = this.config
            const workloadVerifier = this.workloadVerifier
            const resolveNodeId = () => this.resolveNodeId()
            const program = Effect.gen(function* () {
                const token = call.token
                if (typeof token !== 'string' || token.length === 0) {
                    return yield* Effect.fail(
                        gatewayAuthFailed(
                            'token_missing',
                            'A bearer token is required.'
                        )
                    )
                }
                if (token.startsWith('dgs_')) {
                    return yield* Effect.fail(
                        gatewayAuthFailed(
                            'gateway_session_token_not_exchangeable',
                            'A gateway session token cannot be exchanged.'
                        )
                    )
                }

                const store = yield* RuntimeGatewayStore
                const localNodeId = yield* resolveNodeId()
                nodeIdForAudit = localNodeId

                let principal: {
                    readonly kind: 'workload' | 'app_instance'
                    readonly workloadId: string | null
                    readonly serviceId: string | null
                    readonly deploymentId: string | null
                    readonly projectId: string | null
                    readonly environment: string | null
                    readonly appInstanceId: string | null
                    readonly appInstanceLabel: string | null
                    readonly organizationId: string | null
                    readonly scopes: readonly string[]
                }

                const verifyInput: UnixAuthInput = {
                    token,
                    headers: {},
                    signal: call.signal ?? new AbortController().signal,
                }

                const workloadToken = isWorkloadTokenFormat(token)
                if (workloadToken) {
                    const verifier =
                        workloadVerifier ?? new WorkloadTokenVerifier()
                    const verified = yield* verifier
                        .verify(verifyInput)
                        .pipe(
                            Effect.mapError((error) =>
                                gatewayAuthFailed(
                                    error instanceof UnixAuthError
                                        ? error.code
                                        : 'workload_verification_failed'
                                )
                            )
                        )
                    principal = {
                        kind: 'workload',
                        workloadId: verified.workloadId,
                        serviceId: verified.serviceId,
                        deploymentId: verified.deploymentId,
                        projectId: verified.projectId,
                        environment: verified.environment,
                        appInstanceId: null,
                        appInstanceLabel: null,
                        organizationId: verified.organizationId ?? null,
                        scopes: verified.scopes,
                    }
                } else {
                    const verifier = yield* RuntimeGatewayAppInstanceVerifier
                    const verified = yield* verifier
                        .verify({
                            token,
                            requestId: call.requestId,
                            ...(call.signal === undefined
                                ? {}
                                : { signal: call.signal }),
                        })
                        .pipe(
                            Effect.mapError((error) =>
                                error instanceof RuntimeGatewayError
                                    ? error
                                    : new RuntimeGatewayError({
                                          status: 503,
                                          code: 'UNAVAILABLE',
                                          reason: 'gateway_app_instance_verifier_unavailable',
                                          message:
                                              'The runtime domain app-instance token verifier is unavailable.',
                                          dependency: 'runtime-domain',
                                      })
                            )
                        )
                    if (!verified.ok) {
                        return yield* Effect.fail(
                            gatewayAuthFailed(
                                verified.reason,
                                'App-instance token verification failed.'
                            )
                        )
                    }
                    principal = {
                        kind: 'app_instance',
                        workloadId: null,
                        serviceId: null,
                        deploymentId: null,
                        projectId: null,
                        environment: null,
                        appInstanceId: verified.instance.appInstanceId,
                        appInstanceLabel: verified.instance.label,
                        organizationId: null,
                        scopes: verified.instance.scopes,
                    }
                }

                setPrincipal(
                    {
                        kind: principal.kind,
                        workloadId: principal.workloadId,
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        projectId: principal.projectId,
                        environment: principal.environment,
                        nodeId: localNodeId,
                    },
                    localNodeId
                )

                const principalKey = runtimeGatewayPrincipalKey(principal)
                const rate = yield* store
                    .acquireExchangeRate({
                        principalKey,
                        windowMs: 60_000,
                        max: config.exchangeRateLimitPerMinute,
                        now,
                    })
                    .pipe(
                        Effect.mapError(() =>
                            gatewayStoreUnavailable('acquireExchangeRate')
                        )
                    )
                if (!rate.allowed) {
                    return yield* Effect.fail(
                        new RuntimeGatewayError({
                            status: 429,
                            code: 'RESOURCE_EXHAUSTED',
                            reason: 'rate_limit_exceeded',
                            message:
                                'The gateway token exchange rate limit was exceeded.',
                            retryAfterMs: rate.retryAfterMs,
                        })
                    )
                }

                const exchangePrincipal: GatewayExchangePrincipal = {
                    kind: principal.kind,
                    scopes: principal.scopes,
                }
                const validation = validateExchangeRequest(
                    call.input,
                    exchangePrincipal,
                    config,
                    now
                )
                if (!validation.ok) {
                    return yield* Effect.fail(
                        new RuntimeGatewayError({
                            status: validation.status,
                            code: validation.code,
                            reason: validation.reason,
                            message: validation.message,
                        })
                    )
                }

                if (validation.nonce !== null) {
                    const nonceHash = createHash('sha256')
                        .update(validation.nonce, 'utf8')
                        .digest('hex')
                    const recorded = yield* store
                        .recordNonce({
                            principalKey,
                            nonceHash,
                            expiresAt: validation.expiresAt,
                            now,
                        })
                        .pipe(
                            Effect.mapError(() =>
                                gatewayStoreUnavailable('recordNonce')
                            )
                        )
                    if (recorded === 'replayed') {
                        return yield* Effect.fail(
                            new RuntimeGatewayError({
                                status: 409,
                                code: 'CONFLICT',
                                reason: 'gateway_nonce_replayed',
                                message:
                                    'The gateway token exchange nonce was already used.',
                            })
                        )
                    }
                }

                const sessionToken = mintGatewaySessionToken()
                const tokenHash = hashGatewaySessionToken(sessionToken)
                const session = yield* store
                    .createSession({
                        sessionId: randomUUID(),
                        jti: randomUUID(),
                        tokenHash,
                        principalKind: principal.kind,
                        workloadId: principal.workloadId,
                        serviceId: principal.serviceId,
                        deploymentId: principal.deploymentId,
                        projectId: principal.projectId,
                        environment: principal.environment,
                        appInstanceId: principal.appInstanceId,
                        appInstanceLabel: principal.appInstanceLabel,
                        organizationId: principal.organizationId,
                        nodeId: localNodeId,
                        audience: validation.audience,
                        scopes: validation.scopes,
                        issuedAt: now,
                        expiresAt: validation.expiresAt,
                        createdAt: now,
                    })
                    .pipe(
                        Effect.mapError(() =>
                            gatewayStoreUnavailable('createSession')
                        )
                    )

                return { session, token: sessionToken }
            })

            const outcome = yield* Effect.match(program, {
                onFailure: (error) => ({ ok: false as const, error }),
                onSuccess: (value) => ({ ok: true as const, value }),
            })
            if (!outcome.ok) {
                const error = outcome.error
                yield* this.audit(
                    buildGatewayAuditEntry({
                        occurredAt: now,
                        principal: auditPrincipal,
                        nodeId: nodeIdForAudit,
                        action: 'gateway.tokenExchange',
                        procedure: '/v1/gateway/token',
                        method: 'POST',
                        pathname: EXCHANGE_PATH,
                        scope: EXCHANGE_SCOPE,
                        decision: error.status >= 500 ? 'error' : 'denied',
                        status: error.status,
                        errorCode: error.reason,
                        requestId: call.requestId,
                    })
                )
                return yield* Effect.fail(error)
            }

            const { session, token } = outcome.value
            yield* this.audit(
                buildGatewayAuditEntry({
                    occurredAt: now,
                    principal: auditPrincipalOfSession(session),
                    nodeId: session.nodeId,
                    action: 'gateway.tokenExchange',
                    procedure: '/v1/gateway/token',
                    method: 'POST',
                    pathname: EXCHANGE_PATH,
                    scope: EXCHANGE_SCOPE,
                    decision: 'allowed',
                    status: 200,
                    errorCode: null,
                    requestId: call.requestId,
                })
            )
            return toExchangeView(session, token)
        })
    }

    sessionFromToken(
        token: string
    ): ReturnType<RuntimeGatewayServiceShape['sessionFromToken']> {
        return Effect.gen({ self: this }, function* () {
            const store = yield* RuntimeGatewayStore
            if (typeof token !== 'string' || !token.startsWith('dgs_')) {
                return yield* Effect.fail(gatewaySessionInvalid())
            }
            const now = yield* this.now()
            const session = yield* store
                .findSessionByTokenHash(hashGatewaySessionToken(token))
                .pipe(
                    Effect.mapError(() =>
                        gatewayStoreUnavailable('findSessionByTokenHash')
                    )
                )
            if (session === null) {
                return yield* Effect.fail(gatewaySessionInvalid())
            }
            if (session.revokedAt !== null) {
                return yield* Effect.fail(gatewaySessionRevoked())
            }
            if (session.expiresAt <= now) {
                return yield* Effect.fail(gatewaySessionExpired())
            }
            if (session.audience !== this.config.audience) {
                return yield* Effect.fail(
                    new RuntimeGatewayError({
                        status: 412,
                        code: 'FAILED_PRECONDITION',
                        reason: 'gateway_audience_mismatch',
                        message:
                            'The gateway session audience does not match this gateway.',
                    })
                )
            }
            return {
                session,
                principal: principalFromSession(session),
            }
        })
    }

    verifySessionForAuth(
        token: string
    ): ReturnType<RuntimeGatewayServiceShape['verifySessionForAuth']> {
        return this.sessionFromToken(token).pipe(
            Effect.flatMap((context) => {
                const session = context.session
                if (
                    session.principalKind !== 'workload' ||
                    session.workloadId === null ||
                    session.serviceId === null ||
                    session.deploymentId === null ||
                    session.projectId === null ||
                    session.environment === null
                ) {
                    return Effect.fail(gatewayWorkloadPrincipalRequired())
                }
                const principal: WorkloadPrincipal = {
                    workloadId: session.workloadId,
                    serviceId: session.serviceId,
                    deploymentId: session.deploymentId,
                    projectId: session.projectId,
                    environment: session.environment,
                    ...(session.organizationId === null
                        ? {}
                        : { organizationId: session.organizationId }),
                    node: session.nodeId,
                    scopes: [...session.scopes],
                    expiresAt: session.expiresAt,
                }
                return Effect.succeed({ session, principal })
            })
        )
    }

    currentSession(
        sessionId: string
    ): ReturnType<RuntimeGatewayServiceShape['currentSession']> {
        return Effect.gen({ self: this }, function* () {
            if (typeof sessionId !== 'string' || sessionId.length === 0) {
                return yield* Effect.fail(gatewaySessionNotFound())
            }
            const store = yield* RuntimeGatewayStore
            const now = yield* this.now()
            const session = yield* store
                .findSessionById(sessionId)
                .pipe(
                    Effect.mapError(() =>
                        gatewayStoreUnavailable('findSessionById')
                    )
                )
            if (session === null) {
                return yield* Effect.fail(gatewaySessionNotFound())
            }
            if (session.revokedAt !== null) {
                return yield* Effect.fail(gatewaySessionRevoked())
            }
            if (session.expiresAt <= now) {
                return yield* Effect.fail(gatewaySessionExpired())
            }
            if (session.audience !== this.config.audience) {
                return yield* Effect.fail(
                    new RuntimeGatewayError({
                        status: 412,
                        code: 'FAILED_PRECONDITION',
                        reason: 'gateway_audience_mismatch',
                        message:
                            'The gateway session audience does not match this gateway.',
                    })
                )
            }
            return toSessionView(session)
        })
    }

    revoke(
        input: RuntimeGatewayRevokeInput,
        current: RuntimeGatewaySessionContext,
        requestId?: string
    ): ReturnType<RuntimeGatewayServiceShape['revoke']> {
        const auditRequestId = requestId ?? current.session.jti
        return Effect.gen({ self: this }, function* () {
            const now = yield* this.now()
            const store = yield* RuntimeGatewayStore
            const cur = current.session
            const auditPrincipal = auditPrincipalOfSession(cur)

            const program = Effect.gen(function* () {
                if (cur.revokedAt !== null) {
                    return { revoked: 0, sessionIds: [] as string[] }
                }
                if (input.all === true) {
                    const own = yield* store
                        .listSessionsForPrincipal({
                            principalKind: cur.principalKind,
                            principalId: principalIdOf(cur) ?? '',
                        })
                        .pipe(
                            Effect.mapError(() =>
                                gatewayStoreUnavailable(
                                    'listSessionsForPrincipal'
                                )
                            )
                        )
                    const active = own.filter(
                        (session) => session.revokedAt === null
                    )
                    const revoked = yield* store
                        .revokeSessionsForPrincipal({
                            principalKind: cur.principalKind,
                            principalId: principalIdOf(cur) ?? '',
                            now,
                        })
                        .pipe(
                            Effect.mapError(() =>
                                gatewayStoreUnavailable(
                                    'revokeSessionsForPrincipal'
                                )
                            )
                        )
                    return {
                        revoked,
                        sessionIds: active.map((session) => session.sessionId),
                    }
                }

                let target: RuntimeGatewaySessionRecord | null
                if (
                    typeof input.sessionId === 'string' &&
                    input.sessionId.length > 0
                ) {
                    target = yield* store
                        .findSessionById(input.sessionId)
                        .pipe(
                            Effect.mapError(() =>
                                gatewayStoreUnavailable('findSessionById')
                            )
                        )
                } else if (
                    typeof input.jti === 'string' &&
                    input.jti.length > 0
                ) {
                    const own = yield* store
                        .listSessionsForPrincipal({
                            principalKind: cur.principalKind,
                            principalId: principalIdOf(cur) ?? '',
                        })
                        .pipe(
                            Effect.mapError(() =>
                                gatewayStoreUnavailable(
                                    'listSessionsForPrincipal'
                                )
                            )
                        )
                    target =
                        own.find((session) => session.jti === input.jti) ?? null
                } else {
                    return yield* Effect.fail(
                        new RuntimeGatewayError({
                            status: 400,
                            code: 'INVALID_ARGUMENT',
                            reason: 'invalid_argument',
                            message:
                                'Provide sessionId, jti, or all to revoke gateway sessions.',
                        })
                    )
                }

                if (target === null || !samePrincipalOwner(target, cur)) {
                    return yield* Effect.fail(gatewaySessionNotFound())
                }
                if (input.jti !== undefined && target.jti !== input.jti) {
                    return yield* Effect.fail(gatewaySessionNotFound())
                }
                const changed = yield* store
                    .revokeSession(target.sessionId, now)
                    .pipe(
                        Effect.mapError(() =>
                            gatewayStoreUnavailable('revokeSession')
                        )
                    )
                return {
                    revoked: changed ? 1 : 0,
                    sessionIds: changed ? [target.sessionId] : [],
                }
            })

            const outcome = yield* Effect.match(program, {
                onFailure: (error) => ({ ok: false as const, error }),
                onSuccess: (value) => ({ ok: true as const, value }),
            })
            if (!outcome.ok) {
                const error = outcome.error
                yield* this.audit(
                    buildGatewayAuditEntry({
                        occurredAt: now,
                        principal: auditPrincipal,
                        nodeId: cur.nodeId,
                        action: 'gateway.revoke',
                        procedure: '/v1/gateway/revoke',
                        method: 'POST',
                        pathname: REVOKE_PATH,
                        scope: REVOKE_SCOPE,
                        decision: error.status >= 500 ? 'error' : 'denied',
                        status: error.status,
                        errorCode: error.reason,
                        requestId: auditRequestId,
                    })
                )
                return yield* Effect.fail(error)
            }

            yield* this.audit(
                buildGatewayAuditEntry({
                    occurredAt: now,
                    principal: auditPrincipal,
                    nodeId: cur.nodeId,
                    action: 'gateway.revoke',
                    procedure: '/v1/gateway/revoke',
                    method: 'POST',
                    pathname: REVOKE_PATH,
                    scope: REVOKE_SCOPE,
                    decision: 'allowed',
                    status: 200,
                    errorCode: null,
                    requestId: auditRequestId,
                })
            )
            return {
                revoked: outcome.value.revoked,
                revokedAt: iso(now),
                sessionIds: outcome.value.sessionIds,
            }
        })
    }
}

/** The node's runtime gateway auth service tag. */
export class RuntimeGatewayService extends Context.Service<
    RuntimeGatewayService,
    RuntimeGatewayServiceShape
>()('node-agent/RuntimeGatewayService') {
    static readonly live = RuntimeGatewayServiceImpl
}

export type { RuntimeGatewayAppInstanceVerifierShape, RuntimeGatewayStoreShape }
