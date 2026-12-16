import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { searchContract } from '@deployer/bff-contracts/modules/search'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { SearchService } from '../services/search.service'

/**
 * `GET /search` — permission-aware global search across projects, services,
 * releases, databases, domains, incidents, schedules, previews, runbooks and
 * templates.
 *
 * The BFF service narrows every kind to what this caller may already read (the
 * active tenant, project membership, the platform-role audiences for incidents
 * and runbooks, the global template catalogue); no downstream service decides
 * visibility for this read, and the person is taken from the session, never
 * from the request. Optional kind/project filters and pagination narrow the
 * visible rows only; an unreadable project answers zero, never an oracle.
 */
const DELEGATED =
    'the BFF reads the project, service, deployment, database, domain, incident, schedule, preview, runbook and template stores itself and narrows every kind to the rows this caller may read; the tenant and the person come from the request context'

@Controller()
export class SearchController {
    @Implement(searchContract.get)
    get() {
        return procedure(searchContract.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const search = yield* SearchService
                const user = context.auth.requireAuth().user
                return yield* search.search(
                    user.id,
                    user.role ?? null,
                    input.query
                )
            })
    }
}
