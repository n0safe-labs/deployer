import {
    index,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * The trigger ledger: one append-only row per trigger decision.
 *
 * The existing deployment-rule `trigger_state` is a summary: it names the last
 * deployment, not what happened to each delivery, and it cannot represent a
 * skipped delivery at all. This table is the honest record — a webhook that
 * matched no source, a source that produced no input, a policy refusal, a
 * deployment that was queued, or a dispatch that failed.
 *
 * No foreign keys by design: the ledger must survive a service or deployment
 * being deleted, exactly like an audit trail. It stores no payload and no
 * secret — only the provider, event name, delivery/source ids, the git ref the
 * event named, the decision/reason and the deployment that resulted.
 */
export const deploymentTriggerEvents = pgTable(
    'deployment_trigger_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The provider that delivered the event: `github`, `gitlab`, `gitea`, `bitbucket`, … */
        provider: text('provider').notNull(),
        /** The provider's event name: `push`, `release`, `pull_request`, … */
        eventName: text('event_name').notNull(),
        /** The provider's delivery id, when the relay had one. */
        deliveryId: text('delivery_id'),
        /** The trigger source that owned the event, e.g. `github-push`; null when none did. */
        sourceId: text('source_id'),
        /** The service the decision applied to; null for an event-level outcome. */
        serviceId: uuid('service_id'),
        /** The git ref the event named (`refs/heads/main`, `refs/tags/v1`), when cheaply available. */
        ref: text('ref'),
        /** `deployed` | `skipped` | `failed`. */
        decision: text('decision').notNull(),
        /** Why a delivery was skipped or a dispatch failed. */
        reason: text('reason'),
        /** The deployment a `deployed` row created. */
        deploymentId: uuid('deployment_id'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('deployment_trigger_events_created_idx').on(table.createdAt),
        index('deployment_trigger_events_service_idx').on(table.serviceId),
        index('deployment_trigger_events_delivery_idx').on(table.deliveryId),
    ]
)

export type DeploymentTriggerEventRow =
    typeof deploymentTriggerEvents.$inferSelect
export type NewDeploymentTriggerEventRow =
    typeof deploymentTriggerEvents.$inferInsert
