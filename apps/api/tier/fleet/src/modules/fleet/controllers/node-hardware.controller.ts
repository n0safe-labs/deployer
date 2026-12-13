import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { nodesContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { Node } from '../../../core/access/fleet.resources'
import { NodeHardwareService } from '../services/node-hardware/node-hardware.service'

/**
 * Node hardware inventory — implements `nodes.nodeInventory`, reporting only
 * facts the swarm node record or this node's own engine/host measured.
 */
@Controller()
export class NodeHardwareController {
    @Implement(nodesContract.nodeInventory)
    nodeInventory() {
        return procedure(nodesContract.nodeInventory)
            .use(requireAuth())
            .use(accessRequired(Node.can('read')))
            .effect(function* ({ input }) {
                const hardware = yield* NodeHardwareService
                return yield* hardware.read(input.nodeId)
            })
    }
}
