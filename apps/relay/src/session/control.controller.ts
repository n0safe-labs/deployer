import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { procedure } from '@deployer/nest-effect'
import { configuratorControlContract } from '@deployer/setup-contracts/relay'

import { SessionService } from './session.service'

/** The CLI→relay control plane (`/setup/control/*`). */
@Controller()
export class ControlController {
    @Implement(configuratorControlContract.session.create)
    create() {
        return procedure(configuratorControlContract.session.create).effect(
            function* ({ input }) {
                const sessions = yield* SessionService
                return yield* sessions.create(input)
            }
        )
    }

    @Implement(configuratorControlContract.session.revoke)
    revoke() {
        return procedure(configuratorControlContract.session.revoke).effect(
            function* ({ input, context }) {
                const sessions = yield* SessionService
                return yield* sessions.revoke(input, context.request)
            }
        )
    }
}
