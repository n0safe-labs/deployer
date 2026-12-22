import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import type { RuntimeScope } from '@deployer/runtime-app-contracts'
import {
    domainAppCdnPurgeCreateContract,
    domainAppCdnPurgeGetContract,
    domainAppCdnPurgeListContract,
    runtimeCdnPurgeCreateInputSchema,
    runtimeCdnPurgeListQuerySchema,
} from '@deployer/runtime-app-contracts/modules/cdn/index'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    paramsOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    RuntimeAppG03InvalidArgumentError,
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeAppCdnPurgeService } from './runtime-app.cdn.service'

const CDN_READ_SCOPES = ['cdn.read'] as const satisfies readonly RuntimeScope[]
const CDN_WRITE_SCOPES = [
    'cdn.write',
] as const satisfies readonly RuntimeScope[]

function headerOf(context: unknown, name: string): string | null {
    if (context === null || typeof context !== 'object') return null
    const request: unknown = Reflect.get(context, 'request')
    if (request === null || typeof request !== 'object') return null
    const headers: unknown = Reflect.get(request, 'headers')
    if (headers === null || headers === undefined) return null
    if (typeof (headers as { get?: unknown }).get === 'function') {
        const value = (headers as { get(name: string): string | null }).get(
            name
        )
        return typeof value === 'string' && value.length > 0 ? value : null
    }
    if (typeof headers !== 'object') return null
    const record = headers as Record<string, unknown>
    let value: unknown = record[name]
    if (value === undefined) value = record[name.toLowerCase()]
    if (value === undefined) {
        const matchingKey = Object.keys(record).find(
            (key) => key.toLowerCase() === name.toLowerCase()
        )
        if (matchingKey !== undefined) value = record[matchingKey]
    }
    if (Array.isArray(value)) value = value[0]
    return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Runtime-domain H04 CDN purge self-service routes: create/list/get a
 * workload-scoped purge request ledger entry. Create returns dry-run plans or
 * persisted outcomes; no purge is reported unless the provider says purged.
 */
@Controller()
export class RuntimeAppCdnPurgeController {
    @Implement(domainAppCdnPurgeCreateContract)
    create() {
        return procedure(domainAppCdnPurgeCreateContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    CDN_WRITE_SCOPES
                )
                const builders = errors as unknown as G03ErrorBuilders
                const service = yield* RuntimeAppCdnPurgeService
                const parsed = runtimeCdnPurgeCreateInputSchema.safeParse(
                    bodyOf(input)
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_purge_targets',
                                'CDN purge request is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                return yield* service
                    .createPurge(
                        claims,
                        parsed.data,
                        headerOf(context, 'idempotency-key')
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppCdnPurgeListContract)
    list() {
        return procedure(domainAppCdnPurgeListContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    CDN_READ_SCOPES
                )
                const builders = errors as unknown as G03ErrorBuilders
                const service = yield* RuntimeAppCdnPurgeService
                const parsed = runtimeCdnPurgeListQuerySchema.safeParse(
                    queryOf(input ?? {}, {})
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_query',
                                'CDN purge list query is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                return yield* service
                    .listPurges(claims, parsed.data)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppCdnPurgeGetContract)
    get() {
        return procedure(domainAppCdnPurgeGetContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    CDN_READ_SCOPES
                )
                const builders = errors as unknown as G03ErrorBuilders
                const service = yield* RuntimeAppCdnPurgeService
                const params = paramsOf<{ readonly purgeId?: string }>(
                    input ?? {},
                    {}
                )
                return yield* service
                    .getPurge(claims, params.purgeId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
