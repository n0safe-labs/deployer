import {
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
 * Transactional auth email: the outbox and its delivery ledger (`AUTH-015`).
 *
 * ── WHY AN OUTBOX, NOT A SEND IN THE REQUEST ────────────────────────────────
 * Inviting somebody must succeed even when SMTP is briefly down, and the inviter must get the copy-link fallback instead
 * of a failed request. The row is written in the same transaction as the invitation; a dispatcher delivers it with
 * bounded retries. The rendered body is stored, so a retry sends the exact message that was composed (and an operator can
 * see it), not a re-render against a token that has since expired.
 *
 * ── WHY A LEDGER ────────────────────────────────────────────────────────────
 * "Sent" is a claim; the ledger is the evidence. Each attempt is one row with the SMTP phase/status (never the body,
 * never a credential), so a delivery that keeps failing is diagnosable.
 *
 * The transport is the platform's existing SMTP client (`sendSmtpMail` behind `resolveSmtpConfig`). This is a second
 * QUEUE, not a second SMTP implementation.
 */
export const authEmailOutbox = pgTable(
    'auth_email_outbox',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** `invite`, `password-reset`, `email-verify`, … — matches the mailbox's `MailKind`. */
        kind: text('kind').notNull(),
        template: text('template').notNull(),
        recipient: text('recipient').notNull(),
        subject: text('subject').notNull(),
        bodyText: text('body_text').notNull(),
        bodyHtml: text('body_html').notNull(),
        /** Template inputs, for an operator inspecting what was sent. Never a token. */
        payload: jsonb('payload').$type<Readonly<Record<string, unknown>>>(),
        status: text('status')
            .$type<'pending' | 'sending' | 'sent' | 'failed'>()
            .notNull()
            .default('pending'),
        attempts: integer('attempts').notNull().default(0),
        nextAttemptAt: timestamp('next_attempt_at').notNull().defaultNow(),
        lastError: text('last_error'),
        sentAt: timestamp('sent_at'),
        /** Makes an enqueue idempotent: the invitation + recipient pair is one message. */
        dedupeKey: text('dedupe_key'),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('auth_email_outbox_dedupe_idx').on(table.dedupeKey),
        index('auth_email_outbox_pending_idx').on(
            table.status,
            table.nextAttemptAt
        ),
    ]
)

export const authEmailDeliveries = pgTable(
    'auth_email_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        outboxId: uuid('outbox_id')
            .notNull()
            .references(() => authEmailOutbox.id, { onDelete: 'cascade' }),
        status: text('status').$type<'sent' | 'failed'>().notNull(),
        /** The SMTP phase and status code, or `smtp_not_configured: …`. Never a credential or a message body. */
        error: text('error'),
        attemptedAt: timestamp('attempted_at').notNull().defaultNow(),
    },
    (table) => [
        index('auth_email_deliveries_outbox_idx').on(
            table.outboxId,
            table.attemptedAt
        ),
    ]
)

export type AuthEmailOutboxRow = typeof authEmailOutbox.$inferSelect
export type AuthEmailDeliveryRow = typeof authEmailDeliveries.$inferSelect
