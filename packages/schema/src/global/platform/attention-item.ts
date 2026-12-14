import { sql } from 'drizzle-orm'
import {
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

/**
 * The kinds an attention row can carry.
 *
 * ── WHY A TEXT UNION AND NOT A POSTGRES ENUM ────────────────────────────────
 * The inbox gains a source family every wave (`incident`, `access_review`,
 * `delivery_failure` arrived after the first six). A PostgreSQL enum would make each
 * addition a migration that rewrites the type and locks every reader; this column is
 * `text`, the BFF's contract is the validator, and a new kind is a contract release.
 * A value the writer invented still fails at the screen, where it can be found.
 */
export const attentionItemKinds = [
    'approval',
    'admission',
    'deployment',
    'node',
    'edge',
    'mesh',
    'incident',
    'access_review',
    'delivery_failure',
    'service',
    'watch',
] as const

export type AttentionItemKind = (typeof attentionItemKinds)[number]

/**
 * Which source family produced the row.
 *
 * ── WHY THIS IS NOT THE SAME AS `kind` ──────────────────────────────────────
 * `kind` is what the row IS to the operator (an edge or a mesh problem); this is
 * which read the row came from. The edge and mesh faults both arrive through the
 * `ingress` read, and the consumer adds a `service` row outside the read fan-out.
 * Resolution queries need the family (`resolve every open deployment row for this
 * service`), not the presentation kind.
 */
export const attentionItemSourceTypes = [
    'approval',
    'admission',
    'deployment',
    'node',
    'edge',
    'mesh',
    'incident',
    'access_review',
    'delivery_failure',
    'service',
    'watch',
] as const

export type AttentionItemSourceType = (typeof attentionItemSourceTypes)[number]

/**
 * The persisted operations inbox.
 *
 * ── WHY A TABLE AND NOT A DERIVED LIST ─────────────────────────────────────
 * The inbox used to derive every row on each read and keep the user's seen /
 * snooze / dismiss state in one `app_config` JSON blob. That made "this row is
 * new" a comparison against a single watermark, lost the age of a condition on
 * restart, and could not answer the bell without running the whole fan-out.
 * A row per condition gives age (`first_seen_at` / `last_seen_at`), a durable
 * per-user override, and one bounded query for the bell.
 *
 * ── WHY TWO PARTIAL UNIQUE INDEXES ─────────────────────────────────────────
 * A condition is shared: one row with `user_id IS NULL` describes it for every
 * operator. A person's snooze/dismiss/seen is their own: one row with their
 * `user_id` and the same fingerprint overrides the shared row for them alone.
 * `(fingerprint)` cannot be globally unique (two people must be able to dismiss
 * the same row), and `(user_id, fingerprint)` cannot hold the shared row because
 * `user_id` is NULL there. The two partial indexes express exactly that split.
 *
 * ── WHY THE GENERATION IS PART OF THE FINGERPRINT ──────────────────────────
 * `fingerprint` names the EVIDENCE, not only the condition: a deployment id, the
 * approval count, a node's last heartbeat, the latest failed delivery. Dismissing
 * a row stores that fingerprint, so when the evidence moves the stored entry stops
 * matching and the row reopens by itself — no cleanup job, and a new outage cannot
 * hide behind an old dismissal. `condition_id` stays stable across those
 * generations, so a client can keep one row's identity while its evidence changes.
 *
 * ── WHY `href` IS STORED, NOT DERIVED ──────────────────────────────────────
 * The link is written when the condition is observed. A source that later closes
 * (an incident resolved, a deployment pruned, a channel deleted) has no row left
 * to derive a target from, but the dismissed/quieted entry must still open the
 * screen that explains what happened. The stored link is that stable target.
 *
 * ── WHY PER-USER ROWS COPY THE DISPLAY COLUMNS ─────────────────────────────
 * A dismissed row outlives its source: the shared condition is resolved, and the
 * person may still open it from their dismissed list. Copying the title, detail,
 * link and source identity at write time is what lets that row render without a
 * second read of a source that no longer has it. The shared row stays the live
 * snapshot; the user row is the acknowledged one.
 *
 * ── WHY `seen_at` IS PER ROW, NOT A SINGLE WATERMARK ───────────────────────
 * A watermark answers "is anything newer than this instant"; a per-row stamp
 * answers "which rows has this person looked at". The bell needs the latter to
 * count, and a re-observed condition (`last_seen_at` moves) is honestly unseen
 * again even though its old generation was read. `mark all as seen` writes the
 * stamp on every currently open row in one upsert.
 */
export const attentionItems = pgTable(
    'attention_items',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /**
         * The person this row overrides for; NULL is the shared condition.
         * A per-user row exists only when that person snoozed, dismissed or saw it.
         */
        userId: text('user_id').references(() => user.id, {
            onDelete: 'cascade',
        }),
        /** Stable across evidence generations; a client keeps the row identity. */
        conditionId: text('condition_id').notNull(),
        /** The evidence that proves the condition; generation is part of it. */
        fingerprint: text('fingerprint').notNull(),
        kind: text('kind').$type<AttentionItemKind>().notNull(),
        sourceType: text('source_type')
            .$type<AttentionItemSourceType>()
            .notNull(),
        /** The source's own id (approval id, deployment id, node id, resource key). */
        sourceId: text('source_id').notNull(),
        /** Opaque source ids, not foreign keys: a resolved row outlives its source. */
        projectId: text('project_id'),
        serviceId: text('service_id'),
        severity: text('severity').$type<'blocking' | 'action'>().notNull(),
        title: text('title').notNull(),
        detail: text('detail').notNull(),
        /** Where the operator acts on it; stored so a closed source still has a target. */
        href: text('href').notNull(),
        /** The capability that can close it; there is no per-person assignment. */
        ownerCapability: text('owner_capability').notNull(),
        /** First time any reader observed this generation. Never rewritten. */
        firstSeenAt: timestamp('first_seen_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        /** Last time a reader or consumer still saw the condition. */
        lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        /** Per-user: when this person last marked the row seen. */
        seenAt: timestamp('seen_at', { withTimezone: true }),
        /** Per-user: quiet until this instant (capped at a day by the service). */
        snoozedUntil: timestamp('snoozed_until', { withTimezone: true }),
        /**
         * The operator this row is assigned to. On the SHARED row it is visible
         * to everyone; on a personal row it is that row's own assignment.
         */
        ownerUserId: text('owner_user_id').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** Who snoozed it; only set together with `snoozedUntil` (check below). */
        snoozedByUserId: text('snoozed_by_user_id').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** Why it was snoozed, verbatim; only set together with `snoozedUntil`. */
        snoozeReason: text('snooze_reason'),
        /** Per-user: dismissed until the evidence generation changes. */
        dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
        /** Set by the sync when the source no longer reports the condition. */
        resolvedAt: timestamp('resolved_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // The shared condition: one row per evidence generation across all users.
        uniqueIndex('attention_items_shared_fingerprint_uidx')
            .on(table.fingerprint)
            .where(sql`${table.userId} is null`),
        // One override per person per evidence generation.
        uniqueIndex('attention_items_user_fingerprint_uidx')
            .on(table.userId, table.fingerprint)
            .where(sql`${table.userId} is not null`),
        // The list and bell read open shared rows worst-first.
        index('attention_items_open_idx')
            .on(table.severity, table.lastSeenAt)
            .where(
                sql`${table.userId} is null and ${table.resolvedAt} is null`
            ),
        // The dismissed/snoozed views and the seen stamp read one person's rows.
        index('attention_items_user_state_idx')
            .on(table.userId, table.snoozedUntil, table.dismissedAt)
            .where(sql`${table.userId} is not null`),
        // Recovery events resolve every open row of one source identity.
        index('attention_items_source_idx')
            .on(table.sourceType, table.sourceId)
            .where(
                sql`${table.userId} is null and ${table.resolvedAt} is null`
            ),
        // Two severities rendered differently; anything else is a writer's defect.
        check(
            'attention_items_severity_check',
            sql`${table.severity} in ('blocking', 'action')`
        ),
        // Assignment lookups ("mine" / "unassigned") read one owner's rows.
        index('attention_items_owner_idx')
            .on(table.ownerUserId)
            .where(sql`${table.ownerUserId} is not null`),
        // Quiet state belongs to a person; a shared row carries none of it.
        // A shared row MAY carry an owner (assignment is visible to everyone),
        // but still no seen/snooze/dismiss — and no snooze actor, via the
        // snooze-actor check below.
        check(
            'attention_items_shared_state_check',
            sql`${table.userId} is not null or (${table.seenAt} is null and ${table.snoozedUntil} is null and ${table.dismissedAt} is null and ${table.snoozedByUserId} is null and ${table.snoozeReason} is null)`
        ),
        // Who/why may only be set while a snooze is in force.
        check(
            'attention_items_snooze_actor_check',
            sql`(${table.snoozedByUserId} is null and ${table.snoozeReason} is null) or ${table.snoozedUntil} is not null`
        ),
    ]
)

export type AttentionItemRow = typeof attentionItems.$inferSelect
export type NewAttentionItemRow = typeof attentionItems.$inferInsert
