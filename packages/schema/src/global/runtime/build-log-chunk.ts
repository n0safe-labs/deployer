import {
    index,
    integer,
    jsonb,
    pgTable,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { buildAttempts } from './build-attempt'

/** One captured output line, already secret-redacted by the writer. */
export type BuildLogChunkLine = {
    /** Monotonic sequence within the attempt; the line-level resume cursor. */
    readonly seq: number
    /** ISO timestamp of capture. */
    readonly at: string
    /** stdout | stderr | stage (the platform's own progress markers). */
    readonly stream: string
    readonly text: string
    /** How many secret-shaped values were replaced in this line. */
    readonly redactions: number
}

/**
 * C05: a bounded batch of captured build output, addressed by a monotonic
 * sequence per attempt.
 *
 * One row per batch instead of one per line keeps a chatty build from becoming
 * one INSERT per layer line, while `seq` stays the resume cursor the live SSE
 * feed and the history read share. A chunk's `seq` is its first line's
 * sequence, so `(attempt_id, seq)` names exactly one batch.
 */
export const buildLogChunks = pgTable(
    'build_log_chunks',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        attemptId: uuid('attempt_id')
            .notNull()
            .references(() => buildAttempts.id, { onDelete: 'cascade' }),
        /** The first line's sequence in this chunk. */
        seq: integer('seq').notNull(),
        lines: jsonb('lines').$type<readonly BuildLogChunkLine[]>().notNull(),
        /** UTF-8 bytes of the joined text, so retention can bound a build. */
        bytes: integer('bytes').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('build_log_chunks_attempt_seq_uidx').on(
            table.attemptId,
            table.seq
        ),
        index('build_log_chunks_attempt_seq_idx').on(
            table.attemptId,
            table.seq
        ),
    ]
)

export type BuildLogChunkRow = typeof buildLogChunks.$inferSelect

/** Kept for the text column's domain; the schema package does not import contracts. */
export const BUILD_LOG_CHUNK_STREAMS = ['stdout', 'stderr', 'stage'] as const
export type BuildLogChunkStream = (typeof BUILD_LOG_CHUNK_STREAMS)[number]
