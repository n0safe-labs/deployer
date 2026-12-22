import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import type { RuntimeScope } from '@deployer/runtime-app-contracts'
import {
    domainAppMetricsCollectorsListContract,
    domainAppMetricsCollectorsRunContract,
    runtimeMetricCollectorParamsSchema,
    runtimeMetricCollectorRunInputSchema,
} from '@deployer/runtime-app-contracts/modules/collectors/index'

import {
    authorizeG03Request,
    bodyOf,
    paramsOf,
} from './runtime-app.g03.controller-helpers'
import {
    RuntimeAppG03InvalidArgumentError,
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { H05_COLLECTOR_DELEGATED_REASON } from './runtime-app.h05-collectors.rules'
import { RuntimeAppH05CollectorsService } from './runtime-app.h05-collectors.service'

const COLLECTOR_READ_SCOPES = [
    'metrics.read',
] as const satisfies readonly RuntimeScope[]
// `metrics.write` is the new H05 scope declared in the collectors registry
// additions; it enters the shared RuntimeScope catalogue on integration.
const COLLECTOR_WRITE_SCOPES = [
    'metrics.write',
] as unknown as readonly RuntimeScope[]

/**
 * Runtime-domain H05 collector routes: list platform-wide collector state and
 * trigger one bounded collector tick. Collector state carries no tenant rows;
 * the audit row is always scoped to the verified workload claims.
 */
@Controller()
export class RuntimeAppH05CollectorsController {
    @Implement(domainAppMetricsCollectorsListContract)
    list() {
        return procedure(domainAppMetricsCollectorsListContract)
            .use(accessDelegated(H05_COLLECTOR_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    COLLECTOR_READ_SCOPES
                )
                const builders = errors as unknown as G03ErrorBuilders
                const service = yield* RuntimeAppH05CollectorsService
                return yield* service
                    .list()
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppMetricsCollectorsRunContract)
    run() {
        return procedure(domainAppMetricsCollectorsRunContract)
            .use(accessDelegated(H05_COLLECTOR_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    COLLECTOR_WRITE_SCOPES
                )
                const builders = errors as unknown as G03ErrorBuilders
                const params = runtimeMetricCollectorParamsSchema.safeParse(
                    paramsOf(input ?? {}, {})
                )
                const body = runtimeMetricCollectorRunInputSchema.safeParse(
                    bodyOf(input ?? {}) ?? {}
                )
                if (!params.success || !body.success) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_collector_run',
                                'Collector run request is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                const service = yield* RuntimeAppH05CollectorsService
                return yield* service
                    .run(claims, params.data.collectorId, body.data)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
