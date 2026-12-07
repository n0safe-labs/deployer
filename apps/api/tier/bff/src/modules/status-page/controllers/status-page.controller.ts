import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessPublic, procedure } from '@deployer/nest-effect'

import { publicAccess } from '@/core/modules/auth/orpc/middlewares'

import { StatusPageService } from '../services/status-page.service'

const contract = bffContract.statusPage

const PUBLIC_REASON =
    'a status page exists to be read by people who are not signed in; the payload carries no ids, hosts, variables or user data'

/**
 * The published status page.
 *
 * The only anonymous read of a project tree in the BFF. The service resolves the root
 * settings itself and answers 404 for a disabled page or a slug that matches no published
 * root; the controller never forwards the visitor's credentials because there may be none.
 */
@Controller()
export class StatusPageController {
    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(publicAccess())
            .use(accessPublic(PUBLIC_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.get(input.params.slug)
            })
    }
}
