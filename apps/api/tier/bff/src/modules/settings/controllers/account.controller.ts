import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AccountService } from '../services/account.service'

const DELEGATED_REASON =
    "every procedure here is the caller's own record: identity scopes it by the session, takes no id from the request and enforces it"

/**
 * The caller's account: profile, step-up state, data export and deletion.
 *
 * Access is delegated to identity: the services behind read the session's own user, so there is nothing to
 * point at someone else. Deletion is still refused by identity without a recent passkey proof.
 */
@Controller()
export class SettingsAccountController {
    @Implement(bffContract.settings.accountGet)
    accountGet() {
        return procedure(bffContract.settings.accountGet)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const account = yield* AccountService
                return yield* account.overview()
            })
    }

    @Implement(bffContract.settings.stepUpGet)
    stepUpGet() {
        return procedure(bffContract.settings.stepUpGet)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const account = yield* AccountService
                return yield* account.stepUp()
            })
    }

    @Implement(bffContract.settings.accountExport)
    accountExport() {
        return procedure(bffContract.settings.accountExport)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const account = yield* AccountService
                return yield* account.exportSelf()
            })
    }

    @Implement(bffContract.settings.accountDelete)
    accountDelete() {
        return procedure(bffContract.settings.accountDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const account = yield* AccountService
                return yield* account.deleteSelf(input)
            })
    }
}
