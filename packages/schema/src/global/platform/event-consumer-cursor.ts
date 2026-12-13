import {
    bigint,
    index,
    integer,
    pgTable,
    primaryKey,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Durable per-consumer positions in the event outbox, and the events a consumer gave up on.
 *
 * ── WHY A CURSOR EXISTS AT ALL ───────────────────────────────────────────────
 * A named consumer used to live only in the dispatcher's process: it saw the rows THIS process
 * dispatched, and a restart forgot where it was. The cursor is the consumer's durable "I have
 * handled everything up to here", so a process that was down (or that never existed) catches up
 * from the outbox itself instead of from memory.
 *
 * ── WHY THE KEY IS (consumer, stream) ───────────────────────────────────────
 * A position is only meaningful for one subscription. `*` is the all-topics stream the named
 * registry consumes today; a future topic-scoped subscriber (`deployments`) must be able to sit at
 * a different point without moving the all-topics cursor. A single-column key would make the two
 * subscriptions overwrite each other's position and silently skip events.
 *
 * ── WHY last_outbox_id IS NOT A FOREIGN KEY ─────────────────────────────────
 * The cursor is a POSITION in an append-only log, not a reference to a live row. `local_event_outbox`
 * is pruned by retention, and a pruned row must not erase the consumer's place (deleting the cursor
 * would replay the whole retained backlog). The same id is the compare-and-set token: several
 * replicas may run one consumer, and only the process naming the current position may advance it.
 *
 * `failure_count` is the attempt budget spent on the event AT the cursor (reset by every advance),
 * not a lifetime error count; `last_error`/`last_failure_at` are what an operator reads to see why
 * the cursor stopped moving.
 */
export const eventConsumerCursors = pgTable(
    'event_consumer_cursors',
    {
        /** The registered consumer name, e.g. `event.log` or `notifications`. */
        consumer: text('consumer').notNull(),
        /** The subscription this position belongs to; `*` is the all-topics stream. */
        stream: text('stream').notNull().default('*'),
        /** The last outbox row this consumer handled; the compare-and-set token and the keyset start. */
        lastOutboxId: uuid('last_outbox_id'),
        /** `created_at` of that row. Stored next to the id so reads need no join back to the outbox. */
        lastCreatedAt: timestamp('last_created_at', { withTimezone: true }),
        /** The envelope id of that row, so a lag read can name the exact event. */
        lastEventId: uuid('last_event_id'),
        /** How many events this consumer has moved past because it handled them. */
        deliveredCount: bigint('delivered_count', { mode: 'number' })
            .notNull()
            .default(0),
        /** Consecutive failures on the event at the cursor; reset by every advance. */
        failureCount: bigint('failure_count', { mode: 'number' })
            .notNull()
            .default(0),
        /** The last failure's message, kept for diagnosis after the cursor moves on. */
        lastError: text('last_error'),
        lastFailureAt: timestamp('last_failure_at', { withTimezone: true }),
        /** Lifetime count of events this consumer dead-lettered. */
        deadLetterCount: bigint('dead_letter_count', { mode: 'number' })
            .notNull()
            .default(0),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [primaryKey({ columns: [table.consumer, table.stream] })]
)

/**
 * Events one consumer could not handle within its attempt budget.
 *
 * ── WHY THE OUTBOX ID IS KEPT ────────────────────────────────────────────────
 * A dead letter is the evidence an operator replays from, and it has to outlive both the outbox row
 * (retention) and the consumer's memory. `outbox_id` is the position to replay from, `event_id` is
 * the envelope's own id (how the consumer and the audit log refer to the event), and `topic` says
 * which stream it came from. The unique key on (consumer, outbox_id) makes a retried dead-lettering
 * idempotent instead of a second row for the same poison event.
 */
export const eventConsumerDeadLetters = pgTable(
    'event_consumer_dead_letters',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The consumer that gave up. */
        consumer: text('consumer').notNull(),
        /** The stream the event was read from; `*` for the all-topics consumer. */
        stream: text('stream').notNull().default('*'),
        /** The outbox row the consumer failed on; the replay position. */
        outboxId: uuid('outbox_id').notNull(),
        /** The envelope's event id, or null when the payload never parsed as an envelope. */
        eventId: uuid('event_id'),
        /** The outbox topic, kept so a replay can be filtered without reading the row. */
        topic: text('topic').notNull(),
        /** The failure that spent the last attempt; `invalid_envelope_schema` for an unparseable row. */
        error: text('error').notNull(),
        /** Attempts spent on this event, including the one that dead-lettered it. */
        attempts: integer('attempts').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('event_consumer_dead_letters_key').on(
            table.consumer,
            table.outboxId
        ),
        // Drives "the last N dead letters for this consumer", the operator/CLI read.
        index('event_consumer_dead_letters_consumer_created_idx').on(
            table.consumer,
            table.createdAt
        ),
    ]
)

export type EventConsumerCursorRow = typeof eventConsumerCursors.$inferSelect
export type EventConsumerCursorInsert = typeof eventConsumerCursors.$inferInsert
export type EventConsumerDeadLetterRow =
    typeof eventConsumerDeadLetters.$inferSelect
export type EventConsumerDeadLetterInsert =
    typeof eventConsumerDeadLetters.$inferInsert
