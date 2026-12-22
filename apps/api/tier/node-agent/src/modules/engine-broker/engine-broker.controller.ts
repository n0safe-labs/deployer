import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { procedure } from '@deployer/nest-effect'
import { nodeEngineBrokerExecuteContract } from '@deployer/node-agent-contracts/node/engine-broker'

import { requireNodeDoor } from '../../core/orpc/node-door.guard'
import { serveMeshPeer } from '../../core/orpc/serve'
import { MeshLocalOnly } from '../mesh/mesh.errors'

import { toEngineBrokerRefusal } from './engine-broker.errors'
import { EngineBroker } from './engine-broker.service'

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

/**
 * The admin socket has no user; use a trusted caller marker stamped by the
 * transport when present, otherwise the node admin door identity. Identity is
 * never read from the request body (the contract rejects unknown fields).
 */
function callerIdOf(context: unknown): string {
    const stamped = (context as { readonly callerId?: unknown }).callerId
    if (typeof stamped === 'string' && stamped.trim().length > 0) {
        return stamped.trim().slice(0, 128)
    }
    return 'node-door-admin'
}

/**
 * Admin-door engine capability broker.
 *
 * `door: 'node'` serves it locally; intentionally absent from
 * `SERVICE_DOOR_PROCEDURES` and the public node-agent contract, so only the
 * local admin socket carries it. The service maps its typed failures into the
 * contract's refusal result so callers receive the broker code/dependency/
 * manual path without a raw engine or store error crossing the wire.
 */
@Controller()
export class EngineBrokerController extends MeshController {
    static readonly procedures = declareProcedures({
        execute: {
            door: 'node',
            group: 'engineBroker',
            key: 'execute',
            contract: nodeEngineBrokerExecuteContract,
        },
    })

    execute() {
        return procedure(nodeEngineBrokerExecuteContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const broker = yield* EngineBroker
                    const outcome = yield* Effect.result(
                        broker.execute(callerIdOf(context), input)
                    )
                    if (outcome._tag === 'Success') return outcome.success
                    return toEngineBrokerRefusal(outcome.failure)
                })
            )
        })
    }
}
