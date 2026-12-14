import {
    and,
    count,
    desc,
    eq,
    gte,
    inArray,
    lte,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Effect } from 'effect'

import type {
    DeploymentWindowEvent,
    DeploymentWindowGroupBy,
} from '@deployer/runtime-contracts/modules/deployment/window'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import { attempt } from '@deployer/shared/core/utils/effects'
import {
    deploymentRollbacks,
    deployments,
} from '@deployer/schema/global/runtime/deployment'

import {
    keyCounts,
    mergeBreakdown,
    newestEvents,
    type WindowBreakdown,
} from '../services/deployment-window/deployment-window.plan'

/** The one window every read below shares; `serviceIds` absent means every service. */
type Window = {
    readonly from: Date
    readonly to: Date
    readonly serviceIds?: readonly string[] | undefined
}

/**
 * E09 — the two aggregates and two ordered reads behind the release chart.
 *
 * ── WHY THIS IS NOT TWO PAGES OF `deployment.list` ──────────────────────────
 * A page caps the count at its own size and cannot stop at a range boundary
 * without walking pages until it passes `from`. These are `GROUP BY` and
 * `ORDER BY … LIMIT` in SQL, so "how many in this environment" and "the newest
 * markers" are exact for the whole window, not just for the rows that fitted.
 *
 * ── ATTRIBUTION ─────────────────────────────────────────────────────────────
 * A deployment is grouped by its own column and its own creation day. A
 * rollback has no environment of its own, so `service`/`environment`/`status`
 * come from the deployment it reverted (the join on `from_deployment_id`) while
 * `day` stays the rollback's own: a rollback is an event on the day it
 * happened, even when the deployment it reverts is older.
 *
 * `from_deployment_id` is NOT NULL with a cascading foreign key, so the inner
 * join cannot drop a rollback that still exists.
 */
export class DeploymentWindowRepository {
    constructor(private readonly database: { readonly db: GlobalDatabase }) {}

    /** Both per-key aggregates, merged into one row per key. */
    breakdown(
        input: Window & {
            readonly groupBy: DeploymentWindowGroupBy
        }
    ): Effect.Effect<WindowBreakdown[], unknown> {
        return attempt(() => this.readBreakdown(input))
    }

    /** The newest `markerLimit` markers of both kinds, newest first. */
    events(
        input: Window & {
            readonly markerLimit: number
        }
    ): Effect.Effect<
        { events: DeploymentWindowEvent[]; truncated: boolean },
        unknown
    > {
        return attempt(() => this.readEvents(input))
    }

    private async readBreakdown(
        input: Window & { readonly groupBy: DeploymentWindowGroupBy }
    ): Promise<WindowBreakdown[]> {
        const [deploymentRows, rollbackRows] = await Promise.all([
            this.database.db
                .select({
                    key: deploymentKey(input.groupBy),
                    count: count(),
                })
                .from(deployments)
                .where(and(...deploymentWindow(input, deployments.createdAt)))
                .groupBy(deploymentKey(input.groupBy)),
            this.database.db
                .select({
                    key: rollbackKey(input.groupBy),
                    count: count(),
                })
                .from(deploymentRollbacks)
                .innerJoin(
                    deployments,
                    eq(deploymentRollbacks.fromDeploymentId, deployments.id)
                )
                .where(
                    and(
                        gte(deploymentRollbacks.createdAt, input.from),
                        lte(deploymentRollbacks.createdAt, input.to),
                        ...serviceScope(input.serviceIds)
                    )
                )
                .groupBy(rollbackKey(input.groupBy)),
        ])

        return mergeBreakdown(
            keyCounts(deploymentRows),
            keyCounts(rollbackRows)
        )
    }

    private async readEvents(
        input: Window & { readonly markerLimit: number }
    ): Promise<{ events: DeploymentWindowEvent[]; truncated: boolean }> {
        const [deploymentRows, rollbackRows] = await Promise.all([
            this.database.db
                .select({
                    id: deployments.id,
                    serviceId: deployments.serviceId,
                    environment: deployments.environment,
                    outcome: deployments.status,
                    at: deployments.createdAt,
                })
                .from(deployments)
                .where(and(...deploymentWindow(input, deployments.createdAt)))
                .orderBy(desc(deployments.createdAt))
                .limit(input.markerLimit),
            this.database.db
                .select({
                    id: deploymentRollbacks.id,
                    deploymentId: deploymentRollbacks.fromDeploymentId,
                    serviceId: deployments.serviceId,
                    environment: deployments.environment,
                    outcome: deploymentRollbacks.status,
                    at: deploymentRollbacks.createdAt,
                })
                .from(deploymentRollbacks)
                .innerJoin(
                    deployments,
                    eq(deploymentRollbacks.fromDeploymentId, deployments.id)
                )
                .where(
                    and(
                        gte(deploymentRollbacks.createdAt, input.from),
                        lte(deploymentRollbacks.createdAt, input.to),
                        ...serviceScope(input.serviceIds)
                    )
                )
                .orderBy(desc(deploymentRollbacks.createdAt))
                .limit(input.markerLimit),
        ])

        const deploymentEvents: DeploymentWindowEvent[] = deploymentRows.map(
            (row) => ({
                id: row.id,
                kind: 'deploy',
                at: row.at,
                outcome: row.outcome,
                deploymentId: row.id,
                serviceId: row.serviceId,
                environment: row.environment,
            })
        )
        const rollbackEvents: DeploymentWindowEvent[] = rollbackRows.map(
            (row) => ({
                id: row.id,
                kind: 'rollback',
                at: row.at,
                outcome: row.outcome,
                deploymentId: row.deploymentId,
                serviceId: row.serviceId,
                environment: row.environment,
            })
        )

        return newestEvents(deploymentEvents, rollbackEvents, input.markerLimit)
    }
}

/** The deployment side of the window: its own creation time, optionally scoped. */
function deploymentWindow(
    input: Window,
    createdAt: typeof deployments.createdAt
): SQL[] {
    return [
        gte(createdAt, input.from),
        lte(createdAt, input.to),
        ...serviceScope(input.serviceIds),
    ]
}

/**
 * The service filter, when the caller actually scoped.
 *
 * An empty array means "every service", not "no service": `inArray` would
 * render `IN ()`, which matches nothing and would quietly report zero activity
 * for a request that named no service list.
 */
function serviceScope(serviceIds: readonly string[] | undefined): SQL[] {
    return serviceIds !== undefined && serviceIds.length > 0
        ? [inArray(deployments.serviceId, [...serviceIds])]
        : []
}

/** The dimension a deployment is counted by: its own column, or its own UTC day. */
function deploymentKey(groupBy: DeploymentWindowGroupBy): SQL<string> {
    switch (groupBy) {
        case 'service':
            return sql<string>`${deployments.serviceId}`
        case 'environment':
            return sql<string>`${deployments.environment}`
        case 'status':
            return sql<string>`${deployments.status}`
        case 'day':
            return sql<string>`to_char(${deployments.createdAt}, 'YYYY-MM-DD')`
    }
}

/** The same dimensions, read through the deployment a rollback reverted. */
function rollbackKey(groupBy: DeploymentWindowGroupBy): SQL<string> {
    switch (groupBy) {
        case 'service':
            return sql<string>`${deployments.serviceId}`
        case 'environment':
            return sql<string>`${deployments.environment}`
        case 'status':
            return sql<string>`${deployments.status}`
        case 'day':
            // The rollback's OWN day: it is the event's axis position, not the
            // reverted deployment's.
            return sql<string>`to_char(${deploymentRollbacks.createdAt}, 'YYYY-MM-DD')`
    }
}
