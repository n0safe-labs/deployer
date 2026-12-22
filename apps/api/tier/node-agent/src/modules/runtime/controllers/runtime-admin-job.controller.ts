import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeAdminJobExecContract,
    runtimeAdminJobHeartbeatContract,
} from '@deployer/node-agent-contracts/node/runtime-job'

import { requireNodeDoor } from '../../../core/orpc/node-door.guard'
import { serveMeshPeer } from '../../../core/orpc/serve'
import { MeshLocalOnly } from '../../mesh/mesh.errors'
import { RuntimeAdminJobService } from '../services/runtime-admin-job.service'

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
 * Admin-door runtime-app job execution and lease heartbeats.
 *
 * `door: 'node'` serves it locally; because it is intentionally absent from
 * `SERVICE_DOOR_PROCEDURES` and `nodeAgentContract`, only the admin socket
 * carries it. `requireAdminDoor` refuses peer and service-door callers.
 */
@Controller()
export class RuntimeAdminJobController extends MeshController {
    static readonly procedures = declareProcedures({
        exec: {
            door: 'node',
            group: 'runtimeAdminJob',
            key: 'exec',
            contract: runtimeAdminJobExecContract,
        },
        heartbeat: {
            door: 'node',
            group: 'runtimeAdminJob',
            key: 'heartbeat',
            contract: runtimeAdminJobHeartbeatContract,
        },
    })

    exec() {
        return procedure(runtimeAdminJobExecContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const service = yield* RuntimeAdminJobService
                    return yield* service.exec(input)
                })
            )
        })
    }

    heartbeat() {
        return procedure(runtimeAdminJobHeartbeatContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireAdminDoor(context)
                    const service = yield* RuntimeAdminJobService
                    return yield* service.heartbeat(input)
                })
            )
        })
    }
}
