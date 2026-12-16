import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ServiceObservabilityService } from '../services/service-observability.service'

const DELEGATED =
    'the project service decides what this caller may see and the runtime service decides what it may read on the containers; the BFF forwards the credentials'

/**
 * The service log and metric tabs.
 *
 * Every procedure delegates access: the project read behind the service and the runtime reads
 * on each container apply the caller's own tenancy rules. The BFF composes the two and
 * re-implements none of them.
 */
@Controller()
export class ServiceObservabilityController {
    @Implement(bffContract.serviceObservability.logs)
    logs() {
        return procedure(bffContract.serviceObservability.logs)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const observability = yield* ServiceObservabilityService
                return yield* observability.logs({
                    serviceId: input.params.serviceId,
                    deploymentId: input.query.deploymentId,
                    containers: input.query.containers,
                    nodeId: input.query.nodeId,
                    since: input.query.since,
                    limit: input.query.limit,
                })
            })
    }

    @Implement(bffContract.serviceObservability.logsHistory)
    logsHistory() {
        return procedure(bffContract.serviceObservability.logsHistory)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const observability = yield* ServiceObservabilityService
                return yield* observability.logsHistory({
                    serviceId: input.params.serviceId,
                    deploymentId: input.query.deploymentId,
                    environment: input.query.environment,
                    nodeId: input.query.nodeId,
                    containers: input.query.containers,
                    levels: input.query.levels,
                    search: input.query.search,
                    since: input.query.since,
                    until: input.query.until,
                    before: input.query.before,
                    limit: input.query.limit,
                })
            })
    }

    @Implement(bffContract.serviceObservability.logsStream)
    logsStream() {
        return procedure(bffContract.serviceObservability.logsStream)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const observability = yield* ServiceObservabilityService
                return yield* observability.logsStream({
                    serviceId: input.params.serviceId,
                    deploymentId: input.query?.deploymentId,
                    containers: input.query?.containers,
                    nodeId: input.query?.nodeId,
                })
            })
    }

    @Implement(bffContract.serviceObservability.metrics)
    metrics() {
        return procedure(bffContract.serviceObservability.metrics)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const observability = yield* ServiceObservabilityService
                return yield* observability.metrics({
                    serviceId: input.params.serviceId,
                    deploymentId: input.query?.deploymentId,
                    containers: input.query?.containers,
                })
            })
    }

    @Implement(bffContract.serviceObservability.metricsHistory)
    metricsHistory() {
        return procedure(bffContract.serviceObservability.metricsHistory)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const observability = yield* ServiceObservabilityService
                return yield* observability.metricsHistory({
                    serviceId: input.params.serviceId,
                    from: input.query.from,
                    to: input.query.to,
                    metric: input.query.metric,
                    environment: input.query.environment,
                    stepSeconds: input.query.stepSeconds,
                })
            })
    }

    @Implement(bffContract.serviceObservability.traceQuery)
    traceQuery() {
        return procedure(bffContract.serviceObservability.traceQuery)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const observability = yield* ServiceObservabilityService
                return yield* observability.traceQuery({
                    serviceId: input.params.serviceId,
                    service: input.query.service,
                    operation: input.query.operation,
                    minDurationMs: input.query.minDurationMs,
                    from: input.query.from,
                    to: input.query.to,
                    limit: input.query.limit,
                })
            })
    }

    @Implement(bffContract.serviceObservability.metricsStream)
    metricsStream() {
        return procedure(bffContract.serviceObservability.metricsStream)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const observability = yield* ServiceObservabilityService
                return yield* observability.metricsStream({
                    serviceId: input.params.serviceId,
                    deploymentId: input.query?.deploymentId,
                    containers: input.query?.containers,
                })
            })
    }
}
