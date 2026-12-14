import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { EmailSettings } from '../email.access'
import { EmailSettingsService } from '../services/email-settings.service'

const ADMIN_ROLES = ['superAdmin', 'admin'] as const

/**
 * Email delivery settings.
 *
 * The SMTP password is deployer-provided environment, never a field on this
 * screen. The screen edits the non-secret recipient list and the channel's
 * enabled flag, and proves the transport with a real send.
 */
@Controller()
export class EmailController {
    @Implement(bffContract.email.status)
    status() {
        return procedure(bffContract.email.status)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(EmailSettings.can('read')))
            .effect(function* () {
                const email = yield* EmailSettingsService
                return yield* email.status()
            })
    }

    @Implement(bffContract.email.update)
    update() {
        return procedure(bffContract.email.update)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(EmailSettings.can('manage')))
            .effect(function* ({ input }) {
                const email = yield* EmailSettingsService
                return yield* email.update(input)
            })
    }

    @Implement(bffContract.email.test)
    test() {
        return procedure(bffContract.email.test)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(EmailSettings.can('manage')))
            .effect(function* ({ input }) {
                const email = yield* EmailSettingsService
                return yield* email.test(input)
            })
    }
}
