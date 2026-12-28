import { Controller, UseInterceptors } from '@nestjs/common'
import { ImplementInterceptor } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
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
const NODE_SERVICE_REASON =
    'node/admin unix sockets only (mode 0600/0660): unix socket permissions and the service-door allowlist (SERVICE_DOOR_PROCEDURES includes node.egress) gate it; never reachable over HTTP or mesh'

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

    @UseInterceptors(ImplementInterceptor)
    egress() {
        return {
            apply: procedure(egress.apply)
                .use(accessDelegated(NODE_SERVICE_REASON))
                .effect(function* ({ input, context }) {
                    return yield* serveMeshPeer(context)(
                        Effect.gen(function* () {
                            const executor = yield* EgressExecutor
                            return yield* executor.apply(input)
                        })
                    )
                }),
            status: procedure(egress.status)
                .use(accessDelegated(NODE_SERVICE_REASON))
                .effect(function* ({ input, context }) {
                    return yield* serveMeshPeer(context)(
                        Effect.gen(function* () {
                            const executor = yield* EgressExecutor
                            return yield* executor.status(input)
                        })
                    )
                }),
            remove: procedure(egress.remove)
                .use(accessDelegated(NODE_SERVICE_REASON))
                .effect(function* ({ input, context }) {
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
