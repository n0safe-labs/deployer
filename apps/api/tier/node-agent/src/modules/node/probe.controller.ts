import { Controller, UseInterceptors } from '@nestjs/common'
import { ImplementInterceptor } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/mesh-router'
import { nodeAgentContract } from '@deployer/node-agent-contracts'

import { serveMeshPeer } from '../../core/orpc/serve'

import { NodeProbe } from './services/node-probe/node-probe.service'

const probe = nodeAgentContract.probe

/**
 * The in-container probe, on the peer door and (because the local router
 * includes the peer one) on this node's service socket.
 *
 * A service sends the platform service id; this agent selects the container on
 * its own engine or forwards the same call to the node named in `node`. The
 * caller never mounts another node's engine and never receives command output.
 */
const SERVICE_DOOR_REASON =
    'peer websocket validates the swarm credential at upgrade before this handler; service-door calls rely on unix socket permissions (mode 0660) and the service-door allowlist (SERVICE_DOOR_PROCEDURES); mesh peer guard serves it'

@Controller()
export class ProbeController extends MeshController {
    static readonly procedures = declareProcedures({
        exec: {
            door: 'peer',
            group: 'probe',
            key: 'exec',
            contract: probe.exec,
        },
    })

    @UseInterceptors(ImplementInterceptor)
    exec() {
        return procedure(probe.exec)
            .use(accessDelegated(SERVICE_DOOR_REASON))
            .effect(function* ({ input, context }) {
                return yield* serveMeshPeer(context)(
                    Effect.gen(function* () {
                        const service = yield* NodeProbe
                        return yield* service.exec(input)
                    })
                )
            })
    }
}
