import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    deploymentTriggerEvents,
    type DeploymentTriggerEventRow,
} from '@deployer/schema/global/runtime/deployment-trigger-event'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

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
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /** The latest outcomes for a service, for diagnostics/tests. */
    readonly recentForService: (
        serviceId: string,
        limit?: number
    ) => Effect.Effect<
        readonly DeploymentTriggerEventRow[],
        StorageFailure,
        DatabasePort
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
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db.insert(deploymentTriggerEvents).values(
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
                )
            })
        }

        recentForService(
            serviceId: string,
            limit = 20
        ): ReturnType<DeploymentTriggerEventStoreShape['recentForService']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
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
