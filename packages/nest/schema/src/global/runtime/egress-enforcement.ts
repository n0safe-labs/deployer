import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

/**
 * C10/B03: what the host executor actually installed for one workload's egress boundary.
 *
 * A policy belongs to one workload, not the whole project, and the node agent enforces it in
 * that node's kernel. One row per (chain, node) is the current state of that enforcement; a
 * redeploy or a reconcile tick updates it. `state = enforced` is only written after the agent
 * read the kernel rules back, so a row is evidence, not an intention.
 *
 * The table has no foreign keys on purpose: it outlives the deployment row it describes (the
 * enforcement is the audit evidence of what a release could reach), and rows are pruned by the
 * retention job rather than by a cascading delete.
 */
export const workloadEgressEnforcements = pgTable(
    'workload_egress_enforcements',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The deployment that requested the enforcement; null for an adopted workload. */
        deploymentId: uuid('deployment_id'),
        serviceId: uuid('service_id'),
        projectId: uuid('project_id'),
        /** The agent's own node id (`standalone` when the engine is not a swarm member). */
        nodeId: text('node_id').notNull(),
        /** The dedicated iptables chain, `DEPLOYER-EG-<8 hex>`. */
        chain: text('chain').notNull(),
        /** The boundary mode that produced the chain. */
        mode: text('mode').notNull(),
        /** `pending` is progressing, `enforced` was re-checked, the other two are refusals. */
        state: text('state').notNull(),
        /** How the DOCKER-USER jump is scoped: per resolved task IP, by boundary subnet, or none. */
        scope: text('scope').notNull(),
        /** The resolved jump selectors and any extra facts the agent reported. */
        selector: jsonb('selector').$type<Record<string, unknown>>(),
        /** One actionable line; always present when the state is not `enforced`. */
        detail: text('detail'),
        /** When the agent last confirmed the rules in the kernel. Null for a non-enforced row. */
        appliedAt: timestamp('applied_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [
        uniqueIndex('workload_egress_enforcements_chain_node_uidx').on(
            table.chain,
            table.nodeId
        ),
        index('workload_egress_enforcements_deployment_idx').on(
            table.deploymentId
        ),
        index('workload_egress_enforcements_service_idx').on(table.serviceId),
        index('workload_egress_enforcements_project_idx').on(table.projectId),
        index('workload_egress_enforcements_state_idx').on(table.state),
        index('workload_egress_enforcements_applied_idx').on(table.appliedAt),
        check(
            'workload_egress_enforcements_mode_check',
            sql`${sql.identifier('mode')} IN ('platform', 'static', 'none')`
        ),
        check(
            'workload_egress_enforcements_state_check',
            sql`${sql.identifier('state')} IN ('pending', 'enforced', 'failed', 'unavailable')`
        ),
        check(
            'workload_egress_enforcements_scope_check',
            sql`${sql.identifier('scope')} IN ('tasks', 'boundary', 'none')`
        ),
        check(
            'workload_egress_enforcements_chain_check',
            sql`${sql.identifier('chain')} ~ '^DEPLOYER-EG-[0-9a-f]{8}$'`
        ),
    ]
)
