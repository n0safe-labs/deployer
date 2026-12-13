import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { nodesContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { Node } from '../../../core/access/fleet.resources'
import { NodeCapacityService } from '../services/node-capacity/node-capacity.service'

/**
 * Static node capacity forecast — implements `nodes.nodeCapacity`: the
 * stored ceiling minus reservations, with the largest eligible reserving
 * service; a forecast is refused (not 404) when its facts are missing.
 */
@Controller()
export class NodeCapacityController {
    @Implement(nodesContract.nodeCapacity)
    nodeCapacity() {
        return procedure(nodesContract.nodeCapacity)
            .use(requireAuth())
            .use(accessRequired(Node.can('read')))
            .effect(function* ({ input }) {
                const capacity = yield* NodeCapacityService
                return yield* capacity.forecast(input.nodeId)
            })
    }
}
