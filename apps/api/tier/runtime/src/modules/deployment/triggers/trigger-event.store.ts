import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import {
    deploymentTriggerEvents,
    type DeploymentTriggerEventRow,
} from '@deployer/nest-schema/global/runtime/deployment-trigger-event'

import { RuntimeDatabasePort, RuntimeDb } from '../../../core/database/runtime-db'

/**
 * The store's DB requirement union, exported so every service that records a
 * trigger outcome names it in its own requirement channel. The store yields
 * `RuntimeDb`; either tag satisfies the requirement.
 */
export type DeploymentTriggerEventStoreRequirements =
    | RuntimeDb
    | RuntimeDatabasePort

type DbRequirements = DeploymentTriggerEventStoreRequirements

/** What a dispatch decided. The ledger has exactly these three outcomes. */
export type TriggerEventDecision = 'deployed' | 'skipped' | 'failed'

/** One honest trigger outcome, as the event-trigger service knows it. */
export type DeploymentTriggerEventInput = {
    readonly provider: string
    readonly eventName: string
    readonly deliveryId?: string | null
    readonly sourceId?: string | null
    readonly serviceId?: string | null
    readonly ref?: string | null
    readonly decision: TriggerEventDecision
    readonly reason?: string | null
    readonly deploymentId?: string | null
}

export type DeploymentTriggerEventStoreShape = {
    /**
     * Append the outcomes of one delivery. One call is one INSERT, so a monorepo
     * event records every service it queued without a round trip per row.
     */
    readonly record: (
        events: readonly DeploymentTriggerEventInput[]
    ) => Effect.Effect<void, DbError, DbRequirements>
    /** The latest outcomes for a service, for diagnostics/tests. */
    readonly recentForService: (
        serviceId: string,
        limit?: number
    ) => Effect.Effect<
        readonly DeploymentTriggerEventRow[],
        DbError,
        DbRequirements
    >
}

/**
 * Append-only trigger ledger over `deployment_trigger_events`.
 *
 * It never stores a raw payload or a secret: only the event identity, the ref
 * it named, the decision/reason and the deployment id. A write failure is the
 * caller's to handle (the event-trigger service logs it and keeps the dispatch
 * outcome, because a ledger retry must never queue a deployment twice).
 */
export class DeploymentTriggerEventStore extends Context.Service<
    DeploymentTriggerEventStore,
    DeploymentTriggerEventStoreShape
>()('runtime/DeploymentTriggerEventStore') {
    static readonly live = class DeploymentTriggerEventStoreImpl implements DeploymentTriggerEventStoreShape {
        record(
            events: readonly DeploymentTriggerEventInput[]
        ): ReturnType<DeploymentTriggerEventStoreShape['record']> {
            return Effect.gen(function* () {
                if (events.length === 0) return
                const database = yield* RuntimeDb
                yield* database.use(async (db) => {
                    await db.insert(deploymentTriggerEvents).values(
                        events.map((event) => ({
                            provider: event.provider,
                            eventName: event.eventName,
                            deliveryId: event.deliveryId ?? null,
                            sourceId: event.sourceId ?? null,
                            serviceId: event.serviceId ?? null,
                            ref: event.ref ?? null,
                            decision: event.decision,
                            reason: event.reason ?? null,
                            deploymentId: event.deploymentId ?? null,
                        }))
                    )
                })
            })
        }

        recentForService(
            serviceId: string,
            limit = 20
        ): ReturnType<
            DeploymentTriggerEventStoreShape['recentForService']
        > {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) =>
                    db
                        .select()
                        .from(deploymentTriggerEvents)
                        .where(eq(deploymentTriggerEvents.serviceId, serviceId))
                        .orderBy(desc(deploymentTriggerEvents.createdAt))
                        .limit(limit)
                )
            })
        }
    }
}
