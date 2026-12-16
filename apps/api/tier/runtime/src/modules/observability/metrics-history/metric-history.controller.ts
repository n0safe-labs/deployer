import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { serviceMetricHistoryContract } from '@deployer/runtime-contracts/modules/observability/metrics-history'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { authorizeMetricHistoryRequest } from './metric-history.authz'
import { MetricHistoryService } from './metric-history.service'

const READ_SCOPE_REASON =
    'the metric-history handler resolves the service project, asserts the caller project role and checks the request organization before reading history'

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
 * Persisted per-service metric history HTTP surface.
 *
 * Wiring snippet (not edited here because module registration is owned):
 * add this controller to `ObservabilityModule` `controllers`, add a provider
 * `{ provide: MetricHistoryService, useFactory: (database: GlobalDatabaseServiceShape) =>
 *   new MetricHistoryService.live(new MetricHistoryRepository(database)),
 *   inject: [GlobalDatabaseService] }` and mount
 * `serviceMetricHistoryContract` in the runtime contract router.
 */
@Controller()
export class MetricHistoryController {
    @Implement(serviceMetricHistoryContract)
    history() {
        return procedure(serviceMetricHistoryContract)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const scope = yield* authorizeMetricHistoryRequest({
                    requesterId: callerId(context),
                    organizationId: input.query.organizationId,
                    serviceId: input.query.serviceId,
                })
                const history = yield* MetricHistoryService
                return yield* history.query({
                    ...input.query,
                    projectId: input.query.projectId ?? scope.projectId,
                })
            })
    }
}
