import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { nodeAgentContract } from '@deployer/node-agent-contracts'

import { serveMeshPeer } from '../../../core/orpc/serve'
import { parseTraceparent } from '../../../observability/trace'
import {
    isAdminRelayDoor,
    relayPathControlPlaneViolation,
} from '../../../transport/control-plane.guard'
import { MeshNotAuthorized } from '../mesh.errors'
import { MeshRelay, relayEvents } from '../services/relay/relay.service'

/**
 * One header off the CALL's request, whichever transport handed it over.
 *
 * oRPC's `context.request` is a web `Request` in some hosts and Node's own request
 * (`IncomingHttpHeaders` — a plain object) in others. `headers.get` therefore does
 * not always exist, and calling it anyway threw on EVERY relayed call:
 *
 *   TypeError: context.request?.headers?.get is not a function
 *   (In 'context.request?.headers?.get("traceparent")')
 *
 * — a 500 from the agent, which is what every service-to-service read went through,
 * so the whole dashboard showed "couldn't read" panels while every service was
 * healthy. Both shapes are read here; a header that is absent either way stays
 * `undefined`, which the relay already handles.
 */
export function headerOf(request: unknown, name: string): string | undefined {
    if (request === null || typeof request !== 'object') return undefined
    const headers: unknown = Reflect.get(request, 'headers')
    if (headers === null || headers === undefined) return undefined
    if (typeof (headers as { get?: unknown }).get === 'function') {
        return (headers as Headers).get(name) ?? undefined
    }
    const value: unknown =
        Reflect.get(headers, name) ?? Reflect.get(headers, name.toLowerCase())
    if (typeof value === 'string') return value
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
    return undefined
}

const relay = nodeAgentContract.relay

/**
 * Every call between services, as one procedure.
 *
 * Thin by design: the handler asks `MeshRelay` what the call came to and returns it as the contract's event sequence.
 * Failures are the target's own `ORPCError`s, `MESH_DIRECT` grants, or the agent's domain errors mapped by kind.
 */
@Controller()
export class RelayController extends MeshController {
    static readonly procedures = declareProcedures({
        call: { door: 'peer', group: 'relay', contract: relay.call },
    })

    call() {
        return procedure(relay.call).effect(function* ({ input, context }) {
            const outcome = yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    // P0-2: control-plane groups may only be relayed from the
                    // operator admin socket. Service and peer doors — and a
                    // door-less legacy context — are refused, including a
                    // contract-id-prefixed path or a nested control-plane
                    // segment (`['relay','call']`), so a forwarded call cannot
                    // recurse or use the agent's swarm credential against the
                    // agent's own peer door.
                    const segments = Array.isArray(input.path) ? input.path : []
                    const forbiddenGroup =
                        relayPathControlPlaneViolation(segments)
                    if (forbiddenGroup !== null && !isAdminRelayDoor(context)) {
                        return yield* Effect.fail(
                            new MeshNotAuthorized({
                                action: 'relay',
                                subject: forbiddenGroup,
                                reason: 'control-plane procedures cannot be relayed from a non-admin door',
                            })
                        )
                    }
                    const meshRelay = yield* MeshRelay
                    // A forwarded call carries its trace in the CALL context; the relay's input carries the headers to
                    // forward on. Joining the two is what makes hop N a child of hop N-1. Only `traceparent` is taken:
                    // the upgrade's credential must never be forwarded to a replica.
                    const traceparent = headerOf(context.request, 'traceparent')
                    const headers =
                        typeof traceparent === 'string' &&
                        parseTraceparent(traceparent) !== null
                            ? { ...input.headers, traceparent }
                            : input.headers
                    return yield* meshRelay.relay({ ...input, headers })
                })
            )
            return relayEvents(outcome)
        })
    }
}
