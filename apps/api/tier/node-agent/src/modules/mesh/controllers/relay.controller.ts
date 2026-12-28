import { Controller, UseInterceptors } from '@nestjs/common'
import { ImplementInterceptor } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { nodeAgentContract } from '@deployer/node-agent-contracts'

import { serveMeshPeer } from '../../../core/orpc/serve'
import { parseTraceparent } from '../../../observability/trace'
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
const SERVICE_DOOR_REASON =
    'peer websocket validates the swarm credential at upgrade before this handler; service-door calls rely on unix socket permissions (mode 0660) and the service-door allowlist (SERVICE_DOOR_PROCEDURES); mesh peer guard serves it'

@Controller()
export class RelayController extends MeshController {
    static readonly procedures = declareProcedures({
        call: { door: 'peer', group: 'relay', contract: relay.call },
    })

    @UseInterceptors(ImplementInterceptor)
    call() {
        return procedure(relay.call)
            .use(accessDelegated(SERVICE_DOOR_REASON))
            .effect(function* ({ input, context }) {
                const outcome = yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        // The service door is for this node's own services: it must not relay a call into the
                        // node-local `roster`/`node` procedures. `door` is read defensively so a context without
                        // it (existing harnesses) is not refused; peer and admin doors are unchanged.
                        //
                        // Production service-link calls prefix the path with the
                        // target contract's id (8 hex chars, see
                        // `@deployer/mesh-client` `contractId`), so the group is
                        // the segment after that optional prefix — checking only
                        // `path[0]` would let a prefixed `roster` call through.
                        const segments = Array.isArray(input.path)
                            ? input.path
                            : []
                        const group = /^[0-9a-f]{8}$/.test(segments[0] ?? '')
                            ? segments[1]
                            : segments[0]
                        if (
                            (context as { door?: unknown }).door ===
                                'service' &&
                            (group === 'roster' || group === 'node')
                        ) {
                            return yield* Effect.fail(
                                new MeshNotAuthorized({
                                    action: 'relay',
                                    subject: group,
                                    reason: 'node-local procedures cannot be relayed from the service door',
                                })
                            )
                        }
                        const meshRelay = yield* MeshRelay
                        // A forwarded call carries its trace in the CALL context; the relay's input carries the headers to
                        // forward on. Joining the two is what makes hop N a child of hop N-1. Only `traceparent` is taken:
                        // the upgrade's credential must never be forwarded to a replica.
                        const traceparent = headerOf(
                            context.request,
                            'traceparent'
                        )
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
