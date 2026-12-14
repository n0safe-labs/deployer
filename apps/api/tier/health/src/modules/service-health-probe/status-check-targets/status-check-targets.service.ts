import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import { PlatformRoutesSource } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'

import {
    resolveStatusCheckTargets,
    ROUTES_UNAVAILABLE_REASON,
    type StatusCheckTarget,
} from './status-check-targets.model'

/** What the target resolver can answer, including the honest "could not read" case. */
export type StatusCheckTargetResolution = {
    readonly targets: Map<string, StatusCheckTarget>
    readonly unavailable: boolean
    readonly reason: string | null
}

export type StatusCheckTargetsShape = {
    /**
     * Resolve published targets for the given services (all when omitted).
     *
     * Never fails: an unreadable route source is `unavailable` with a reason, which the
     * screen renders as "not checked" instead of an empty healthy list.
     */
    readonly resolve: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        StatusCheckTargetResolution,
        never,
        PlatformRoutesSource | DatabasePort
    >
}

const EMPTY: StatusCheckTargetResolution = {
    targets: new Map(),
    unavailable: false,
    reason: null,
}

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/**
 * The published routes → the services they reach.
 *
 * ── WHY THE ROUTE SOURCE IS CONSUMED, NOT THE DOMAIN TABLES ────────────────
 * `PlatformRoutesSource` is the platform's own statement of which host is routed to
 * which live container, with verified-domain and precedence rules already applied. The
 * checker reads that same answer instead of re-implementing it from project tables it
 * does not own. The only extra read is the deployment row that binds a container name to
 * a service id — a read this service is declared to make.
 */
export class StatusCheckTargets extends Context.Service<
    StatusCheckTargets,
    StatusCheckTargetsShape
>()('health/StatusCheckTargets') {
    static readonly live = class StatusCheckTargetsImpl implements StatusCheckTargetsShape {
        resolve(
            serviceIds?: readonly string[]
        ): ReturnType<StatusCheckTargetsShape['resolve']> {
            return Effect.gen(function* () {
                const routesSource = yield* PlatformRoutesSource
                const database = yield* DatabasePort
                const routes = yield* routesSource.listSupervisedRoutes()
                const containerNames = new Set<string>()
                for (const route of routes) {
                    if (route.source !== 'custom-domain') continue
                    if (route.visibility !== 'public') continue
                    if (route.target.kind === 'container') {
                        containerNames.add(route.target.name)
                    } else if (route.target.kind === 'weighted') {
                        for (const server of route.target.servers) {
                            containerNames.add(server.name)
                        }
                    }
                }

                if (containerNames.size === 0) {
                    return EMPTY
                }

                const rows = yield* storage(database, (db) =>
                    db
                        .selectDistinctOn([deployments.containerName], {
                            containerName: deployments.containerName,
                            serviceId: deployments.serviceId,
                        })
                        .from(deployments)
                        .where(
                            and(
                                eq(deployments.status, 'success'),
                                isNotNull(deployments.containerName)
                            )
                        )
                        .orderBy(
                            deployments.containerName,
                            desc(deployments.createdAt)
                        )
                )

                const targets = resolveStatusCheckTargets(
                    routes,
                    rows.flatMap((row) =>
                        row.containerName === null
                            ? []
                            : [
                                  {
                                      containerName: row.containerName,
                                      serviceId: row.serviceId,
                                  },
                              ]
                    )
                )
                if (serviceIds === undefined) {
                    return { targets, unavailable: false, reason: null }
                }
                const wanted = new Set(serviceIds)
                const filtered = new Map<string, StatusCheckTarget>()
                for (const [serviceId, target] of targets) {
                    if (wanted.has(serviceId)) filtered.set(serviceId, target)
                }
                return { targets: filtered, unavailable: false, reason: null }
            }).pipe(
                Effect.catch((error) =>
                    Effect.gen(function* () {
                        yield* Effect.logWarning(
                            `Status check targets could not be resolved: ${describe(error)}`
                        )
                        return {
                            targets: new Map<string, StatusCheckTarget>(),
                            unavailable: true,
                            reason: ROUTES_UNAVAILABLE_REASON,
                        }
                    })
                )
            )
        }
    }
}
