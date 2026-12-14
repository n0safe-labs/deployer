import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { nodesContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { Node } from '../../../core/access/fleet.resources'
import { NodeLabelsService } from '../services/node-labels/node-labels.service'

const FLEET_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

@Controller()
export class NodeLabelsController {
    @Implement(nodesContract.setNodeLabels)
    setNodeLabels() {
        return procedure(nodesContract.setNodeLabels)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(FLEET_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const labels = yield* NodeLabelsService
                const result = yield* labels.setNodeLabels(input)
                return { status: 201 as const, headers: {}, body: result }
            })
    }
}
