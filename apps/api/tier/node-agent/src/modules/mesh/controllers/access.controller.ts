import { Controller, UseInterceptors } from '@nestjs/common'
import { ImplementInterceptor } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { nodeAgentContract } from '@deployer/node-agent-contracts'

import { serveMeshPeer } from '../../../core/orpc/serve'
import { AccessChecks } from '../services/access-checks/access-checks.service'

const access = nodeAgentContract.access

/** What a service asks its agent about a peer that connects to it: the service never holds the swarm's credential. */
const SERVICE_DOOR_REASON =
    'peer websocket validates the swarm credential at upgrade before this handler; service-door calls rely on unix socket permissions (mode 0660) and the service-door allowlist (SERVICE_DOOR_PROCEDURES); mesh peer guard serves it'

@Controller()
export class AccessController extends MeshController {
    static readonly procedures = declareProcedures({
        verify: { door: 'peer', group: 'access', contract: access.verify },
    })

    @UseInterceptors(ImplementInterceptor)
    verify() {
        return procedure(access.verify)
            .use(accessDelegated(SERVICE_DOOR_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const checks = yield* AccessChecks
                        return {
                            ok: yield* checks.verify(
                                input.presented,
                                input.replicaId
                            ),
                        }
                    })
                )
            })
    }
}
