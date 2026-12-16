import { Context, Effect } from 'effect'

import type {
    RuntimeAppUsageQuery,
    RuntimeAppUsageScreen,
} from '@deployer/bff-contracts/modules/runtime-app'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeAppUsageRepository } from '../repositories/runtime-app-usage.repository'
import {
    aggregateAppUsage,
    filterUsageRowsForOrganization,
    usageRangeStart,
} from '../runtime-app-usage.model'
import { RuntimeAppUsageUnavailableError } from '../runtime-app.errors'

export type RuntimeAppUsageServiceOptions = {
    /** Injected so a spec is independent of the wall clock. */
    readonly now?: () => Date
}

export type RuntimeAppUsageServiceShape = {
    readonly get: (
        query: RuntimeAppUsageQuery
    ) => Effect.Effect<
        RuntimeAppUsageScreen,
        unknown,
        RuntimeAppUsageRepository | DatabasePort
    >
}

class RuntimeAppUsageServiceImpl implements RuntimeAppUsageServiceShape {
    constructor(private readonly options: RuntimeAppUsageServiceOptions = {}) {}

    get(
        query: RuntimeAppUsageQuery
    ): ReturnType<RuntimeAppUsageServiceShape['get']> {
        const options = this.options
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const now = options.now?.() ?? new Date()
            const repository = yield* RuntimeAppUsageRepository
            const rows = yield* repository
                .listSamples({
                    organizationId,
                    from: usageRangeStart(query.range, now),
                    ...(query.projectId === undefined
                        ? {}
                        : { projectId: query.projectId }),
                    ...(query.serviceId === undefined
                        ? {}
                        : { serviceId: query.serviceId }),
                })
                .pipe(
                    Effect.catch(() =>
                        Effect.fail(new RuntimeAppUsageUnavailableError({}))
                    )
                )
            const owned = filterUsageRowsForOrganization(rows, organizationId)
            return aggregateAppUsage({ rows: owned, range: query.range, now })
        })
    }
}

export class RuntimeAppUsageService extends Context.Service<
    RuntimeAppUsageService,
    RuntimeAppUsageServiceShape
>()('bff/RuntimeAppUsageService') {
    static readonly live = RuntimeAppUsageServiceImpl
}
