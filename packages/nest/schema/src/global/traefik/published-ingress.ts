import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * The lane documents a publish actually serves.
 *
 * `ingress_config_snapshots` is the audit trail (one active snapshot per environment). This table
 * is the dataplane: one active document per `(environment, lane)`, which the Traefik dynamic
 * configuration reads and merges behind the static platform routes. Keeping them separate is what
 * lets a rollback keep its history while the live lane rows are replaced atomically.
 *
 * The partial unique index is the invariant: a lane can never serve two documents at once.
 */
export const ingressLanePublications = pgTable(
    'ingress_lane_publications',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        envKind: text('env_kind').notNull(),
        lane: text('lane').notNull(),
        /** Content hash of `document`, scoped to the environment and lane. */
        hash: text('hash').notNull(),
        document: jsonb('document')
            .$type<Record<string, unknown>>()
            .notNull(),
        reason: text('reason').notNull(),
        actor: text('actor'),
        active: boolean('active').notNull().default(true),
        publishedAt: timestamp('published_at', {
            withTimezone: true,
        })
            .notNull()
            .defaultNow(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('ingress_lane_publications_active_uq')
            .on(table.envKind, table.lane)
            .where(sql`${table.active}`),
        index('ingress_lane_publications_env_active_idx').on(
            table.envKind,
            table.active
        ),
        check(
            'ingress_lane_publications_lane_check',
            sql`${table.lane} IN ('local','private','public')`
        ),
    ]
)

export type IngressLanePublicationRow =
    typeof ingressLanePublications.$inferSelect
