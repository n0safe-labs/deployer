import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    getDevSessionContract,
    getDevSessionHistoryContract,
    getServiceEnvironmentCapabilityContract,
    heartbeatDevSessionContract,
    probeDevSessionCapabilityContract,
    reapDevSessionsContract,
    setServiceEnvironmentCapabilityContract,
    startDevSessionContract,
    stopDevSessionContract,
    type DevSession as WireDevSession,
} from '@deployer/runtime-contracts/modules/dev-sessions/index'
import {
    requireAuth,
    requireSystemActor,
} from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { DevSessionRunnerProbePort } from '../dev-sessions.ports'
import { DevSessionsService } from '../dev-sessions.service'

import type {
    DevSessionPublicView,
    ServiceEnvironmentCapabilityView,
} from '../dev-sessions.types'

/**
 * Dev sessions (D04): start/stop/heartbeat/current/reap, the capability rows
 * and the node probe, against `@deployer/runtime-contracts` dev-sessions.
 *
 * Every procedure declares exactly one access middleware. The actor always
 * comes from the forwarded authenticated context (`context.auth`), never
 * from a body — the contract bodies carry no actor field at all. The token
 * is returned by `start` exactly once and is never logged in this tier.
 *
 * The wire view (`devSessionSchema`) deliberately has no `tokenRevokedAt`:
 * revocation is visible as state `stopped`/`expired` + `stopReason`, so the
 * controller drops that internal field when shaping the answer.
 */
const SCOPE_REASON =
    'svc-runtime resolves the service, asserts the caller\u2019s project role through DevSessionAccessPort, and decides capability/probe/lifecycle; the BFF forwards the caller\u2019s credentials'

const PEER_REASON =
    'the peer signs the system-actor claim that authenticates the reap call; the handler reaps expired sessions by the injected clock'

const WIRE_CAPABILITY_KINDS = [
    'production',
    'preview',
    'development',
    'custom',
] as const

type WireCapabilityKind = (typeof WIRE_CAPABILITY_KINDS)[number]

function toWireCapability(
    view: ServiceEnvironmentCapabilityView
): ServiceEnvironmentCapabilityView & { readonly kind: WireCapabilityKind } {
    return {
        ...view,
        kind: (WIRE_CAPABILITY_KINDS as readonly string[]).includes(view.kind)
            ? (view.kind as WireCapabilityKind)
            : 'custom',
    }
}

function toWireSession(view: DevSessionPublicView): WireDevSession {
    return {
        id: view.id,
        serviceId: view.serviceId,
        projectId: view.projectId,
        environment: view.environment,
        environmentSuffix: view.environmentSuffix,
        imageTag: view.imageTag,
        workloadRef: view.workloadRef,
        state: view.state,
        subjectUserId: view.subjectUserId,
        tokenId: view.tokenId,
        tokenExpiresAt: view.tokenExpiresAt,
        startedAt: view.startedAt,
        lastHeartbeatAt: view.lastHeartbeatAt,
        expiresAt: view.expiresAt,
        stoppedAt: view.stoppedAt,
        stopReason: view.stopReason,
        createdAt: view.createdAt,
        updatedAt: view.updatedAt,
        logTail: [...view.logTail],
    }
}

@Controller()
export class DevSessionsController {
    @Implement(startDevSessionContract)
    start() {
        return procedure(startDevSessionContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const sessions = yield* DevSessionsService
                // Body-only contract: the input IS the body (schedules pattern).
                const body = input
                const started = yield* sessions.start({
                    serviceId: body.serviceId,
                    actor: callerId(context),
                    ...(body.projectId === undefined
                        ? {}
                        : { projectId: body.projectId }),
                    ...(body.imageTag === undefined
                        ? {}
                        : { baseImageTag: body.imageTag }),
                })
                return {
                    session: toWireSession(started.session),
                    token: started.token,
                    tokenExpiresAt: started.tokenExpiresAt,
                    alreadyRunning: started.alreadyRunning,
                }
            })
    }

    @Implement(stopDevSessionContract)
    stop() {
        return procedure(stopDevSessionContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const sessions = yield* DevSessionsService
                const body = input
                const stopped = yield* sessions.stop({
                    serviceId: body.serviceId,
                    ...(body.sessionId === undefined
                        ? {}
                        : { sessionId: body.sessionId }),
                    actor: callerId(context),
                })
                return { session: toWireSession(stopped) }
            })
    }

    @Implement(heartbeatDevSessionContract)
    heartbeat() {
        return procedure(heartbeatDevSessionContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const sessions = yield* DevSessionsService
                const body = input
                const answer = yield* sessions.heartbeat({
                    sessionId: body.sessionId,
                    // The presented token: forwarded for hash comparison,
                    // never stored in plaintext, never logged.
                    token: body.token,
                    actor: callerId(context),
                })
                return { session: toWireSession(answer.session) }
            })
    }

    @Implement(getDevSessionContract)
    current() {
        return procedure(getDevSessionContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const sessions = yield* DevSessionsService
                const current = yield* sessions.getCurrent(
                    input.query.serviceId,
                    callerId(context)
                )
                return {
                    session: current === null ? null : toWireSession(current),
                }
            })
    }

    @Implement(getDevSessionHistoryContract)
    history() {
        return procedure(getDevSessionHistoryContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const sessions = yield* DevSessionsService
                const history = yield* sessions.getHistory({
                    serviceId: input.query.serviceId,
                    sessionId: input.query.sessionId,
                    actor: callerId(context),
                    ...(input.query.limit === undefined
                        ? {}
                        : { limit: input.query.limit }),
                })
                return {
                    session: toWireSession(history.session),
                    events: [...history.events],
                    commands: [...history.commands],
                }
            })
    }

    @Implement(getServiceEnvironmentCapabilityContract)
    getCapability() {
        return procedure(getServiceEnvironmentCapabilityContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input }) {
                const sessions = yield* DevSessionsService
                const capability =
                    yield* sessions.getServiceEnvironmentCapability(
                        input.query.serviceId,
                        input.query.environment
                    )
                return {
                    capability:
                        capability === null
                            ? null
                            : toWireCapability(capability),
                }
            })
    }

    @Implement(setServiceEnvironmentCapabilityContract)
    setCapability() {
        return procedure(setServiceEnvironmentCapabilityContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const sessions = yield* DevSessionsService
                const body = input
                const capability =
                    yield* sessions.setServiceEnvironmentCapability({
                        capability: {
                            serviceId: body.serviceId,
                            environment: body.environment,
                            kind: body.kind,
                            enabled: body.enabled,
                            allowDeployment: body.allowDeployment,
                            allowPreview: body.allowPreview,
                            allowDevSession: body.allowDevSession,
                        },
                        // The actor is the authenticated caller, never a body field.
                        actor: callerId(context),
                    })
                return { capability: toWireCapability(capability) }
            })
    }

    @Implement(probeDevSessionCapabilityContract)
    probe() {
        return procedure(probeDevSessionCapabilityContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* () {
                const probePort = yield* DevSessionRunnerProbePort
                return yield* probePort.probe()
            })
    }

    @Implement(reapDevSessionsContract)
    reap() {
        return procedure(reapDevSessionsContract)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input }) {
                const sessions = yield* DevSessionsService
                const now =
                    input.now === undefined ? undefined : new Date(input.now)
                const result = yield* sessions.reapExpired(now)
                return {
                    reapedSessionIds: [...result.reaped],
                    checkedAt: (now ?? new Date()).toISOString(),
                }
            })
    }
}

function callerId(context: {
    readonly auth: { readonly user: { readonly id: string } | null }
}): string {
    if (context.auth.user === null) {
        throw new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
    }
    return context.auth.user.id
}
