import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { nodeAgentContract } from '@deployer/node-agent-contracts'

import { serveMeshPeer } from '../../../core/orpc/serve'
import { NodeLogs } from '../services/node-logs/node-logs.service'

const logs = nodeAgentContract.logs

/**
 * The container-log stream, on the peer door and (because the local router includes the peer one) on this node's service
 * socket. A service sends the node it wants; this agent serves its own engine or forwards the same call to that node.
 */
@Controller()
export class LogsController extends MeshController {
    static readonly procedures = declareProcedures({
        stream: {
            door: 'peer',
            group: 'logs',
            contract: logs.stream,
        },
    })

    stream() {
        return procedure(logs.stream).effect(function* ({ input, context }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    const service = yield* NodeLogs
                    return yield* service.stream(input)
                })
            )
        })
    }
}
