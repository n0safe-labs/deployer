import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffUserDirectoryContract } from '@deployer/bff-contracts'
import { procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { UsersDirectoryService } from '../services/users-directory.service'

@Controller('bff')
export class UsersDirectoryController {
    @Implement(bffUserDirectoryContract)
    list() {
        return procedure(bffUserDirectoryContract)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const directory = yield* UsersDirectoryService
                return yield* directory.list(input.query)
            })
    }
}
