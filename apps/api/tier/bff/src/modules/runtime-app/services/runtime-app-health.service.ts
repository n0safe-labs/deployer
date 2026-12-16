import { Context, Effect } from 'effect'

import type {
    RuntimeAppHealthHistory,
    RuntimeAppHealthHistoryQuery,
} from '@deployer/bff-contracts/modules/runtime-app'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeAppHealthRepository } from '../repositories/runtime-app-health.repository'
import {
    filterHealthRowsForOrganization,
    toHealthHistoryPage,
} from '../runtime-app-health.model'
import {
    RuntimeAppHealthServiceNotFoundError,
    RuntimeAppHealthUnavailableError,
} from '../runtime-app.errors'

export type RuntimeAppHealthServiceOptions = {
    /** Injected so a spec is independent of the wall clock. */
    readonly now?: () => Date
}

export type RuntimeAppHealthServiceShape = {
    readonly history: (
        query: RuntimeAppHealthHistoryQuery
    ) => Effect.Effect<
        RuntimeAppHealthHistory,
        unknown,
        RuntimeAppHealthRepository | DatabasePort
    >
}

const unavailable = () => Effect.fail(new RuntimeAppHealthUnavailableError({}))

class RuntimeAppHealthServiceImpl implements RuntimeAppHealthServiceShape {
    constructor(
        private readonly options: RuntimeAppHealthServiceOptions = {}
    ) {}

    history(
        query: RuntimeAppHealthHistoryQuery
    ): ReturnType<RuntimeAppHealthServiceShape['history']> {
        const options = this.options
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const now = options.now?.() ?? new Date()
            const repository = yield* RuntimeAppHealthRepository

            const owned = yield* repository
                .serviceInOrganization(organizationId, query.serviceId)
                .pipe(Effect.catch(unavailable))
            if (!owned) {
                return yield* new RuntimeAppHealthServiceNotFoundError({
                    serviceId: query.serviceId,
                })
            }

            const rawRows = yield* repository
                .listReports({
                    organizationId,
                    serviceId: query.serviceId,
                    ...(query.deploymentId === undefined
                        ? {}
                        : { deploymentId: query.deploymentId }),
                    ...(query.environment === undefined
                        ? {}
                        : { environment: query.environment }),
                    limit: query.limit,
                })
                .pipe(Effect.catch(unavailable))
            const probe = yield* repository
                .latestProbe(query.serviceId)
                .pipe(Effect.catch(unavailable))

            const rows = filterHealthRowsForOrganization(
                rawRows,
                organizationId
            )
            const latest = rows[0]
            return toHealthHistoryPage({
                rows,
                probe,
                serviceId: query.serviceId,
                deploymentId: query.deploymentId ?? latest?.deploymentId ?? '',
                environment: query.environment ?? latest?.environment ?? '',
                limit: query.limit,
                now,
            })
        })
    }
}

export class RuntimeAppHealthService extends Context.Service<
    RuntimeAppHealthService,
    RuntimeAppHealthServiceShape
>()('bff/RuntimeAppHealthService') {
    static readonly live = RuntimeAppHealthServiceImpl
}
