import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { nodeAgentContract } from '@deployer/node-agent-contracts'

import { serveMeshPeer } from '../../../core/orpc/serve'
import { EgressExecutor } from '../../../network/egress/egress-executor.service'

const egress = nodeAgentContract.node.egress

/**
 * `node.egress.*` — the runtime asks its local agent to install and verify a workload's chain.
 *
 * The nested router is deliberate: the mesh resolver places ONE method's return at
 * `group.key`, and oRPC serves a nested router from there, so the paths are exactly
 * `node.egress.apply`, `node.egress.status` and `node.egress.remove`. The door is `node`
 * (the local service socket), never the peer router.
 */
@Controller()
export class EgressController extends MeshController {
    static readonly procedures = declareProcedures({
        egress: {
            door: 'node',
            group: 'node',
            key: 'egress',
            contract: egress,
        },
    })

    egress() {
        return {
            apply: procedure(egress.apply).effect(function* ({
                input,
                context,
            }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const executor = yield* EgressExecutor
                        return yield* executor.apply(input)
                    })
                )
            }),
            status: procedure(egress.status).effect(function* ({
                input,
                context,
            }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const executor = yield* EgressExecutor
                        return yield* executor.status(input)
                    })
                )
            }),
            remove: procedure(egress.remove).effect(function* ({
                input,
                context,
            }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const executor = yield* EgressExecutor
                        return yield* executor.remove(input.chain)
                    })
                )
            }),
        }
    }
}
