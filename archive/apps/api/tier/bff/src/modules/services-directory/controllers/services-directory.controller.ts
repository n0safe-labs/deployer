import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffServiceDirectoryContract } from '@deployer/bff-contracts'
import { procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { ServicesDirectoryService } from '../services/services-directory.service'

/** The services screen: bind the contract, require a caller, delegate the read. */
@Controller('bff')
export class ServicesDirectoryController {
    @Implement(bffServiceDirectoryContract)
    list() {
        return procedure(bffServiceDirectoryContract)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const directory = yield* ServicesDirectoryService
                return yield* directory.list(input.query)
            })
    }
}
