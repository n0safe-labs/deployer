import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { projects } from '@deployer/nest-schema/global/project/deployment'

/**
 * CDN configuration and purge history for published ingress hosts.
 *
 * ── WHY THE HOST IS AN EXISTING INGRESS HOST ───────────────────────────────
 * The platform has ONE ingress: `ingress_lane_publications` is the dataplane the
 * edge cache sits in front of. A CDN row names a host that ingress already
 * publishes; it never creates a route, a record or a second ingress. The
 * service resolves the published host set read-only and reports a host that is
 * not published as such instead of pretending the configuration is live.
 *
 * ── WHY `provider = 'none'` IS A FIRST-CLASS VALUE ─────────────────────────
 * Most installations have no CDN credentials. A configuration may still be
 * saved (cache rules and TTL are reviewable), but `none` means "declarative
 * only": a purge refuses with `not_configured` and the screen must say so. It is
 * never rendered as active.
 *
 * ── WHY EVERY PURGE IS A ROW ───────────────────────────────────────────────
 * A purge is an irreversible side effect at a third party. The ledger records
 * `purged`, `refused` and `failed` alike; only a provider 2xx is `purged`, and
 * the UI derives its wording from that column rather than from a toast.
 */

export const CDN_PROVIDERS = ['none', 'http'] as const
export type CdnProvider = (typeof CDN_PROVIDERS)[number]

export const CDN_PURGE_KINDS = ['all', 'path', 'tag'] as const
export type CdnPurgeKind = (typeof CDN_PURGE_KINDS)[number]

export const CDN_PURGE_OUTCOMES = ['purged', 'refused', 'failed'] as const
export type CdnPurgeOutcome = (typeof CDN_PURGE_OUTCOMES)[number]

/** `not_configured` is a missing provider; `invalid_target` is a malformed purge. */
export const CDN_PURGE_REASON_CODES = [
    'not_configured',
    'provider_unreachable',
    'provider_rejected',
    'invalid_response',
    'invalid_target',
] as const
export type CdnPurgeReasonCode = (typeof CDN_PURGE_REASON_CODES)[number]

export type CdnCacheRule = {
    /** Path pattern; always starts with `/`. */
    pattern: string
    ttlSeconds: number
    cacheable: boolean
    /** Request header NAMES the cache varies on. */
    varyHeaders?: string[]
}

export const cdnConfigurations = pgTable(
    'cdn_configurations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        /** Null for an organization-wide configuration. */
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        /** An EXISTING published ingress host. This table never creates ingress. */
        host: text('host').notNull(),
        provider: text('provider').notNull().default('none'),
        /** Applied when no rule matches. 0 means "do not cache by default". */
        defaultTtlSeconds: integer('default_ttl_seconds')
            .notNull()
            .default(3600),
        cacheRules: jsonb('cache_rules')
            .$type<CdnCacheRule[]>()
            .notNull()
            .default([]),
        enabled: boolean('enabled').notNull().default(true),
        rowVersion: integer('row_version').notNull().default(1),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        // One configuration per host per tenant; a second would silently shadow the first.
        uniqueIndex('cdn_configurations_org_host_uq').on(
            table.organizationId,
            table.host
        ),
        index('cdn_configurations_org_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        index('cdn_configurations_project_idx').on(table.projectId),
        check(
            'cdn_configurations_provider_check',
            sql`${table.provider} in ('none', 'http')`
        ),
        check(
            'cdn_configurations_default_ttl_check',
            sql`${table.defaultTtlSeconds} >= 0 and ${table.defaultTtlSeconds} <= 31536000`
        ),
        check(
            'cdn_configurations_cache_rules_array_check',
            sql`jsonb_typeof(${table.cacheRules}) = 'array'`
        ),
        check(
            'cdn_configurations_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
        check(
            'cdn_configurations_host_lowercase_check',
            sql`${table.host} = lower(${table.host})`
        ),
    ]
)

export const cdnPurges = pgTable(
    'cdn_purges',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        configId: uuid('config_id')
            .notNull()
            .references(() => cdnConfigurations.id, { onDelete: 'cascade' }),
        kind: text('kind').notNull(),
        /** Paths (`/assets/*`) or tags (`release-42`); empty for `all`. */
        targets: jsonb('targets').$type<string[]>().notNull().default([]),
        outcome: text('outcome').notNull(),
        reasonCode: text('reason_code'),
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        actor: text('actor'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('cdn_purges_config_created_idx').on(
            table.configId,
            table.createdAt
        ),
        check(
            'cdn_purges_kind_check',
            sql`${table.kind} in ('all', 'path', 'tag')`
        ),
        check(
            'cdn_purges_outcome_check',
            sql`${table.outcome} in ('purged', 'refused', 'failed')`
        ),
        check(
            'cdn_purges_reason_code_check',
            sql`${table.reasonCode} is null or ${table.reasonCode} in ('not_configured', 'provider_unreachable', 'provider_rejected', 'invalid_response', 'invalid_target')`
        ),
        check(
            'cdn_purges_targets_array_check',
            sql`jsonb_typeof(${table.targets}) = 'array'`
        ),
    ]
)

export type CdnConfigurationRow = typeof cdnConfigurations.$inferSelect
export type NewCdnConfigurationRow = typeof cdnConfigurations.$inferInsert
export type CdnPurgeRow = typeof cdnPurges.$inferSelect
export type NewCdnPurgeRow = typeof cdnPurges.$inferInsert
