import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { procedure } from '@deployer/nest-effect'
import {
    execKillSwitchDisengageContract,
    execKillSwitchEngageContract,
    execKillSwitchStatusContract,
    execSessionGetContract,
    execSessionKillContract,
    execSessionListContract,
    execSessionReplayContract,
    execSessionRecordContract,
    execSessionStartContract,
    execSessionVerifyContract,
} from '@deployer/node-agent-contracts/node/exec-sessions'

import { requireNodeDoor } from '../../../core/orpc/node-door.guard'
import { serveMeshPeer } from '../../../core/orpc/serve'
import { MeshLocalOnly } from '../../mesh/mesh.errors'
import {
    ExecSessionService,
    type ExecActor,
} from '../services/exec-session.service'

import type {
    ExecSessionEventKind,
    ExecSessionState,
} from '../rules/exec-session'

/** The local admin socket carries no user; the door is the authority and this names the audit actor. */
const ADMIN_ACTOR: ExecActor = { id: 'node-door-admin', role: 'admin' }

function requireAdminDoor(
    context: unknown
): Effect.Effect<void, MeshLocalOnly> {
    return Effect.gen(function* () {
        yield* requireNodeDoor(context)
        if ((context as { readonly door?: string }).door === 'service') {
            return yield* Effect.fail(new MeshLocalOnly({}))
        }
    })
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function bodyOf(input: unknown): Record<string, unknown> {
    if (isRecord(input) && 'body' in input) {
        return isRecord(input.body) ? input.body : {}
    }
    return isRecord(input) ? input : {}
}

function paramsOf(input: unknown): Record<string, unknown> {
    if (isRecord(input) && isRecord(input.params)) return input.params
    return isRecord(input) ? input : {}
}

function queryOrInputOf(input: unknown): Record<string, unknown> {
    if (isRecord(input) && isRecord(input.query)) return input.query
    return isRecord(input) ? input : {}
}

function sessionIdOf(input: unknown): string {
    const id = paramsOf(input).id
    return typeof id === 'string' ? id : ''
}

/**
 * Admin-door exec session recording/replay/redaction/kill switch.
 *
 * `door: 'node'` serves it locally; because it is intentionally absent from
 * `SERVICE_DOOR_PROCEDURES`, only the admin socket carries it.
 * `requireAdminDoor` refuses peer, network and service-door callers. Session
 * creation needs the JIT elevation grant's `container:exec` permission; the
 * admin door itself is the authority for replay, kill, list and kill switch.
 */
@Controller()
export class ExecSessionController extends MeshController {
    static readonly procedures = declareProcedures({
        start: {
            door: 'node',
            group: 'execSessions',
            key: 'start',
            contract: execSessionStartContract,
        },
        list: {
            door: 'node',
            group: 'execSessions',
            key: 'list',
            contract: execSessionListContract,
        },
        get: {
            door: 'node',
            group: 'execSessions',
            key: 'get',
            contract: execSessionGetContract,
        },
        record: {
            door: 'node',
            group: 'execSessions',
            key: 'record',
            contract: execSessionRecordContract,
        },
        replay: {
            door: 'node',
            group: 'execSessions',
            key: 'replay',
            contract: execSessionReplayContract,
        },
        verify: {
            door: 'node',
            group: 'execSessions',
            key: 'verify',
            contract: execSessionVerifyContract,
        },
        kill: {
            door: 'node',
            group: 'execSessions',
            key: 'kill',
            contract: execSessionKillContract,
        },
        killSwitchStatus: {
            door: 'node',
            group: 'execSessions',
            key: 'killSwitchStatus',
            contract: execKillSwitchStatusContract,
        },
        engageKillSwitch: {
            door: 'node',
            group: 'execSessions',
            key: 'engageKillSwitch',
            contract: execKillSwitchEngageContract,
        },
        disengageKillSwitch: {
            door: 'node',
            group: 'execSessions',
            key: 'disengageKillSwitch',
            contract: execKillSwitchDisengageContract,
        },
    })

    start() {
        return procedure(execSessionStartContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const body = bodyOf(input)
                    const commandRaw = body.command
                    const command = Array.isArray(commandRaw)
                        ? commandRaw.filter(
                              (entry): entry is string =>
                                  typeof entry === 'string'
                          )
                        : []
                    const service = yield* ExecSessionService
                    return yield* service.start({
                        elevationToken:
                            typeof body.elevationToken === 'string'
                                ? body.elevationToken
                                : '',
                        processId:
                            typeof body.processId === 'string'
                                ? body.processId
                                : null,
                        command,
                    })
                })
            )
        })
    }

    list() {
        return procedure(execSessionListContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const query = queryOrInputOf(input)
                    const service = yield* ExecSessionService
                    const limitRaw = query.limit
                    const limit =
                        typeof limitRaw === 'number'
                            ? limitRaw
                            : typeof limitRaw === 'string' &&
                                limitRaw.trim().length > 0
                              ? Number(limitRaw)
                              : undefined
                    return yield* service.list({
                        actor: ADMIN_ACTOR,
                        ...(typeof query.state === 'string'
                            ? { state: query.state as ExecSessionState }
                            : {}),
                        ...(typeof query.nodeId === 'string'
                            ? { nodeId: query.nodeId }
                            : {}),
                        ...(typeof query.actorId === 'string'
                            ? { actorId: query.actorId }
                            : {}),
                        ...(typeof query.organizationId === 'string'
                            ? { organizationId: query.organizationId }
                            : {}),
                        ...(limit === undefined ? {} : { limit }),
                    })
                })
            )
        })
    }

    get() {
        return procedure(execSessionGetContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const service = yield* ExecSessionService
                    return yield* service.get({
                        sessionId: sessionIdOf(input),
                        actor: ADMIN_ACTOR,
                    })
                })
            )
        })
    }

    record() {
        return procedure(execSessionRecordContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const body = bodyOf(input)
                    const service = yield* ExecSessionService
                    return yield* service.recordEvent({
                        sessionId: sessionIdOf(input),
                        kind: body.kind as ExecSessionEventKind,
                        payload: body.payload,
                        actor: ADMIN_ACTOR,
                    })
                })
            )
        })
    }

    replay() {
        return procedure(execSessionReplayContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const service = yield* ExecSessionService
                    return yield* service.replay({
                        sessionId: sessionIdOf(input),
                        actor: ADMIN_ACTOR,
                    })
                })
            )
        })
    }

    verify() {
        return procedure(execSessionVerifyContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const service = yield* ExecSessionService
                    return yield* service.verify({
                        sessionId: sessionIdOf(input),
                        actor: ADMIN_ACTOR,
                    })
                })
            )
        })
    }

    kill() {
        return procedure(execSessionKillContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const body = bodyOf(input)
                    const service = yield* ExecSessionService
                    return yield* service.killSession({
                        sessionId: sessionIdOf(input),
                        reason:
                            typeof body.reason === 'string'
                                ? body.reason
                                : null,
                        actor: ADMIN_ACTOR,
                    })
                })
            )
        })
    }

    killSwitchStatus() {
        return procedure(execKillSwitchStatusContract).effect(function* ({
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const service = yield* ExecSessionService
                    return yield* service.killSwitchStatus({
                        actor: ADMIN_ACTOR,
                    })
                })
            )
        })
    }

    engageKillSwitch() {
        return procedure(execKillSwitchEngageContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const body = bodyOf(input)
                    const service = yield* ExecSessionService
                    return yield* service.engageKillSwitch({
                        reason:
                            typeof body.reason === 'string'
                                ? body.reason
                                : null,
                        actor: ADMIN_ACTOR,
                    })
                })
            )
        })
    }

    disengageKillSwitch() {
        return procedure(execKillSwitchDisengageContract).effect(function* ({
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const service = yield* ExecSessionService
                    return yield* service.disengageKillSwitch({
                        actor: ADMIN_ACTOR,
                    })
                })
            )
        })
    }
}
