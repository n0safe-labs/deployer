import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { logSearchContract } from '@deployer/runtime-contracts/modules/observability/log-search'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { authorizeLogSearchRequest } from './log-search.authz'
import { LogSearchService } from './log-search.service'

const READ_SCOPE_REASON =
    'the log-search handler checks the request organization and asserts the caller project role before reading logs'

function callerId(context: {
    readonly auth: { readonly user: { readonly id: string } | null }
}): string {
    if (context.auth.user === null) {
        throw new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
    }
    return context.auth.user.id
}

/**
 * Parameterized log search over the migration 0312 FTS/trigram index.
 *
 * Wiring snippet: add this controller to `ObservabilityModule` `controllers`,
 * provide `{ provide: LogSearchService, useFactory: (database: GlobalDatabaseServiceShape) =>
 *   new LogSearchService.live(new LogSearchRepository(database)), inject: [GlobalDatabaseService] }`
 * and mount `logSearchContract` in the runtime contract router.
 */
@Controller()
export class LogSearchController {
    @Implement(logSearchContract)
    search() {
        return procedure(logSearchContract)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* authorizeLogSearchRequest({
                    requesterId: callerId(context),
                    organizationId: input.query.organizationId,
                    serviceId: input.query.serviceId,
                    projectId: input.query.projectId,
                })
                const search = yield* LogSearchService
                return yield* search.search(input.query)
            })
    }
}
