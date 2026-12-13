import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * What the ingress can actually enforce for a network policy, persisted per
 * environment/scope/runtime so a publish or an operator can see the honest
 * answer later.
 *
 * This table is a REPORT, never an enforcement input: Traefik reads its
 * dynamic fragments, not this table. `workload_identity` records the strongest
 * identity leg actually in force; `edge-mtls` therefore means only the
 * client→Traefik leg and is NOT a mutual-TLS success, and `workload-mtls` may
 * still miss the edge leg — `enforcement_state` and `reason` carry that.
 * `reason` carries the fail-closed refusal whenever the requested policy is
 * not fully claimable.
 *
 * The group/service ids are semantic (mirroring the ingress tables): a row may
 * outlive a deleted scope, and a standalone report does not need a FK cascade.
 */
export const trafficPolicyReports = pgTable(
    'traffic_policy_reports',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        envKind: text('env_kind').notNull(),
        scopeKind: text('scope_kind').notNull(),
        groupId: uuid('group_id'),
        serviceId: uuid('service_id'),
        runtimeKind: text('runtime_kind').notNull(),
        stance: text('stance').notNull(),
        mutualTls: boolean('mutual_tls').notNull().default(false),
        ingressEnforced: boolean('ingress_enforced').notNull().default(false),
        workloadIdentity: text('workload_identity').notNull(),
        enforcementState: text('enforcement_state').notNull(),
        reason: text('reason'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [
        index('traffic_policy_reports_env_updated_idx').on(
            table.envKind,
            table.updatedAt
        ),
        index('traffic_policy_reports_group_idx').on(table.groupId),
        index('traffic_policy_reports_service_idx').on(table.serviceId),
        // Two partial unique indexes instead of NULLS NOT DISTINCT: the scoped
        // key column is non-null by check, and the ORM's uniqueIndex builder
        // does not model NULLS NOT DISTINCT. Group and service uuids can never
        // collide because only one scope-kind predicate matches a row.
        uniqueIndex('traffic_policy_reports_group_scope_uidx')
            .on(
                table.envKind,
                table.scopeKind,
                table.groupId,
                table.runtimeKind
            )
            .where(sql`${table.scopeKind} = 'group'`),
        uniqueIndex('traffic_policy_reports_service_scope_uidx')
            .on(
                table.envKind,
                table.scopeKind,
                table.serviceId,
                table.runtimeKind
            )
            .where(sql`${table.scopeKind} = 'service'`),
        check(
            'traffic_policy_reports_scope_kind_check',
            sql`${table.scopeKind} IN ('group', 'service')`
        ),
        check(
            'traffic_policy_reports_scope_target_check',
            sql`(${table.scopeKind} = 'group' AND ${table.groupId} IS NOT NULL AND ${table.serviceId} IS NULL) OR (${table.scopeKind} = 'service' AND ${table.serviceId} IS NOT NULL)`
        ),
        check(
            'traffic_policy_reports_runtime_kind_check',
            sql`${table.runtimeKind} IN ('docker', 'swarm', 'kubernetes', 'nomad', 'compose')`
        ),
        check(
            'traffic_policy_reports_stance_check',
            sql`${table.stance} IN ('allow-inside', 'deny-all')`
        ),
        check(
            'traffic_policy_reports_workload_identity_check',
            sql`${table.workloadIdentity} IN ('none', 'edge-mtls', 'workload-mtls', 'unsupported')`
        ),
        check(
            'traffic_policy_reports_enforcement_state_check',
            sql`${table.enforcementState} IN ('enforced', 'partial', 'unsupported')`
        ),
    ]
)

export type TrafficPolicyReportRow = typeof trafficPolicyReports.$inferSelect
export type TrafficPolicyReportInsert = typeof trafficPolicyReports.$inferInsert
