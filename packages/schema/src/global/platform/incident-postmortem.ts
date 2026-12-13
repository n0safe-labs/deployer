import { sql } from 'drizzle-orm'
import {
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

/**
 * Incident postmortems, their action items and the operator-requested reports.
 *
 * ── WHY THE BFF OWNS THESE ROWS ─────────────────────────────────────────────
 * A postmortem is the console's document about an incident: the RCA a person
 * writes, the action items they commit to and the approval that publishes it.
 * The incident rows themselves stay identity's `notification_incidents` ledger,
 * and an SLO report is a rendered read of the platform-metrics evidence. This
 * module is the editor and the renderer, so the BFF is the only writer — the
 * same precedent as `access_review_*` (migration 0138).
 *
 * ── WHY `incident_id` IS THE PUBLIC ID, NOT A FOREIGN KEY ───────────────────
 * `notification_incidents` has one row per channel per outage, so an incident is
 * a GENERATION folded from several rows and named
 * `<resourceKey>@<openedAt ms>` (`incidentIdOf`). There is no single row to point
 * at, and the fold is owned by the read model. The postmortem stores the public
 * id (unique: one document per incident) plus the resource key for indexing and
 * for a reader that wants to relate it to the ledger without parsing the id.
 *
 * ── WHY THE STATUS IS TEXT + CHECK ──────────────────────────────────────────
 * The same reason as `access_review_campaign.status`: adding a state is a normal
 * migration, not an enum swap that locks every reader, and an invented value
 * fails at the row where the writer that invented it can be found. The service
 * owns the transition rules; the database owns the vocabulary.
 *
 * ── WHY `row_version` ───────────────────────────────────────────────────────
 * A postmortem is edited by a person over minutes. Two tabs that both save would
 * otherwise let the later save silently overwrite the earlier one. Every update
 * carries the version it read and increments it; a stale write is refused.
 *
 * ── WHY CONTENT IS NULLABLE ─────────────────────────────────────────────────
 * A draft can exist before anyone has written the summary or the root cause.
 * Approval is what requires those fields (the service enforces it); the columns
 * stay nullable so an empty draft is a real row, not a placeholder document with
 * invented text.
 */

export const incidentPostmortems = pgTable(
    'incident_postmortems',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The public incident id (`<resourceKey>@<openedAt ms>`); one document each. */
        incidentId: text('incident_id').notNull(),
        /** The generation's resource key (`service:<id>`, `deployment:<id>`, `node:<id>`). */
        resourceKey: text('resource_key').notNull(),
        /** Optional tenant label; the incident ledger is platform-wide, so this is not an FK. */
        organizationId: text('organization_id'),
        /** draft → in_review → approved → published. The service enforces the order. */
        status: text('status')
            .$type<'draft' | 'in_review' | 'approved' | 'published'>()
            .notNull()
            .default('draft'),
        /** The document's title; null falls back to the incident's title on read. */
        title: text('title'),
        /** What happened, in the author's words. Required before approval. */
        summary: text('summary'),
        /** Why it happened. Required before approval. */
        rootCause: text('root_cause'),
        /** Who and what was affected. */
        impact: text('impact'),
        /** How the platform or a person noticed. */
        detection: text('detection'),
        /** Contributors beyond the root cause; a list, not a paragraph. */
        contributingFactors: jsonb('contributing_factors')
            .$type<string[]>()
            .notNull()
            .default([]),
        /** What changes so this does not repeat. */
        lessons: jsonb('lessons').$type<string[]>().notNull().default([]),
        /** Pinned timeline facts the author wants in the document; the live timeline stays on the incident. */
        timeline: jsonb('timeline')
            .$type<{ at: string; label: string }[]>()
            .notNull()
            .default([]),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        /** Set only by the explicit approve transition. */
        approvedBy: text('approved_by'),
        approvedAt: timestamp('approved_at', { withTimezone: true }),
        /** Set only by the explicit publish transition; publishing is the last write. */
        publishedAt: timestamp('published_at', { withTimezone: true }),
        /** Optimistic concurrency: a write names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // One document per incident, and the link from the detail read.
        uniqueIndex('incident_postmortems_incident_uidx').on(table.incidentId),
        index('incident_postmortems_resource_created_idx').on(
            table.resourceKey,
            table.createdAt
        ),
        index('incident_postmortems_status_idx').on(table.status),
        check(
            'incident_postmortems_status_check',
            sql`${table.status} in ('draft', 'in_review', 'approved', 'published')`
        ),
    ]
)

/**
 * One follow-up committed to by the postmortem.
 *
 * `owner_user_id` is a Better Auth id (text, like every identity reference in the
 * platform schema); `owner_label` is the display fallback for an owner who is not
 * an account (a team or an external contact). A completed item records WHEN it
 * completed, so the report can state the delay instead of only `done`.
 */
export const incidentPostmortemActions = pgTable(
    'incident_postmortem_actions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        postmortemId: uuid('postmortem_id')
            .notNull()
            .references(() => incidentPostmortems.id, { onDelete: 'cascade' }),
        /** Order inside the document; ties keep insertion order. */
        position: integer('position').notNull().default(0),
        title: text('title').notNull(),
        description: text('description'),
        /** The identity account that owns the follow-up, when it is one. */
        ownerUserId: text('owner_user_id'),
        /** The display owner when it is not an account. */
        ownerLabel: text('owner_label'),
        priority: text('priority')
            .$type<'low' | 'medium' | 'high' | 'urgent'>()
            .notNull()
            .default('medium'),
        status: text('status')
            .$type<'open' | 'in_progress' | 'done' | 'cancelled'>()
            .notNull()
            .default('open'),
        /** When the follow-up is due; null = no deadline. */
        dueAt: timestamp('due_at', { withTimezone: true }),
        /** Set when status becomes `done`; cleared when it is reopened. */
        completedAt: timestamp('completed_at', { withTimezone: true }),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('incident_postmortem_actions_postmortem_idx').on(
            table.postmortemId,
            table.position
        ),
        index('incident_postmortem_actions_status_owner_idx').on(
            table.status,
            table.ownerUserId
        ),
        check(
            'incident_postmortem_actions_priority_check',
            sql`${table.priority} in ('low', 'medium', 'high', 'urgent')`
        ),
        check(
            'incident_postmortem_actions_status_check',
            sql`${table.status} in ('open', 'in_progress', 'done', 'cancelled')`
        ),
    ]
)

/**
 * A generated SLO or incident report.
 *
 * ── WHY CONTENT IS STORED, NOT REBUILT ON READ ──────────────────────────────
 * A report is evidence of what the platform measured when it was asked. Rebuilding
 * it on download would answer with today's evidence under the old period, which is
 * a different claim. The generator writes the rendered body in one insert; each
 * generation is therefore a new row with its own content, never a reused snapshot.
 *
 * ── WHY `failed` IS A STORED STATUS ─────────────────────────────────────────
 * "The source did not answer" is a result an operator must see. A generation that
 * cannot read the SLO evidence stores a failed row with the reason (content null)
 * instead of pretending an empty report is a clean one.
 *
 * ── WHY THERE IS NO `kind`-SPECIFIC TABLE ───────────────────────────────────
 * Both kinds answer the same screen question ("a file for this period"), carry the
 * same columns and are listed/deleted/downloaded through one procedure. A second
 * table would duplicate the lifecycle and let the two disagree about status.
 */
export const operationalReports = pgTable(
    'operational_reports',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Which evidence the report read: the SLO summary or the incident ledger. */
        kind: text('kind').$type<'slo' | 'incident'>().notNull(),
        format: text('format').$type<'json' | 'csv'>().notNull(),
        /** `completed` has content; `failed` has `error` and no content. */
        status: text('status')
            .$type<'completed' | 'failed'>()
            .notNull()
            .default('completed'),
        title: text('title').notNull(),
        periodStart: timestamp('period_start', {
            withTimezone: true,
        }).notNull(),
        periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
        /** The rendered JSON/CSV body exactly as the download returns it. */
        content: text('content'),
        /** Byte length of `content`, recorded so the list does not need to read it. */
        sizeBytes: integer('size_bytes'),
        /** The operator who asked for it; null for a system-triggered generation. */
        generatedBy: text('generated_by'),
        /** The source failure, verbatim enough to diagnose; null on `completed`. */
        error: text('error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('operational_reports_kind_created_idx').on(
            table.kind,
            table.createdAt
        ),
        check(
            'operational_reports_kind_check',
            sql`${table.kind} in ('slo', 'incident')`
        ),
        check(
            'operational_reports_format_check',
            sql`${table.format} in ('json', 'csv')`
        ),
        check(
            'operational_reports_status_check',
            sql`${table.status} in ('completed', 'failed')`
        ),
    ]
)

export type IncidentPostmortemRow = typeof incidentPostmortems.$inferSelect
export type IncidentPostmortemActionRow =
    typeof incidentPostmortemActions.$inferSelect
export type OperationalReportRow = typeof operationalReports.$inferSelect
