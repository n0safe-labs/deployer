import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffDeploymentDirectoryContract } from '@deployer/bff-contracts'
import { procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { DeploymentsDirectoryService } from '../services/deployments-directory.service'

@Controller('bff')
export class DeploymentsDirectoryController {
    @Implement(bffDeploymentDirectoryContract)
    list() {
        return procedure(bffDeploymentDirectoryContract)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const directory = yield* DeploymentsDirectoryService
                return yield* directory.list(input.query)
            })
    }
}
