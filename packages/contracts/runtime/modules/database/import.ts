import z from 'zod/v4'

import { managedDatabaseEngineSchema } from '@deployer/contracts-entities'

/**
 * Dump import for a platform-managed database (FEAT-007, phase 1).
 *
 * The body carries the dump as base64 TEXT, never a multipart upload: the
 * dashboard already talks to the API over oRPC's JSON link and the runtime
 * decodes the bytes before it touches Docker. `content` is bounded by
 * `DATABASE_IMPORT_MAX_BYTES` after decoding, so a caller cannot turn a small
 * JSON body into an unbounded exec payload.
 *
 * `replace` is the explicit drop-first option. It is only honoured together
 * with `confirm: true`; an unconfirmed replacement is refused before a
 * container is created.
 */
/**
 * The decoded byte ceiling.
 *
 * A dump arrives base64 in the JSON body, and the platform's gateway rejects a
 * JSON body over 10 MiB (SEC-026). 7 MiB of decoded bytes is 9.34 MiB of
 * base64, which fits under that ceiling with room for the JSON envelope. A
 * larger dump needs a multipart route; until then this is the honest limit the
 * dashboard and the runtime both enforce.
 */
export const DATABASE_IMPORT_MAX_BYTES = 7 * 1024 * 1024

export const databaseImportInputSchema = z.object({
    /** The plain file name the operator chose. It is sanitised again by the runtime. */
    filename: z.string().min(1).max(255),
    /** Base64 of the dump text (SQL) or the mongodump archive. */
    content: z.string().min(1),
    /** Drop the existing objects first. Refused unless `confirm` is true. */
    replace: z.boolean().default(false),
    /** Explicit acknowledgement of the data loss `replace` causes. */
    confirm: z.boolean().default(false),
    /**
     * Client-chosen retry key. A second request with the same key (and database)
     * returns the first ledger row instead of starting a second Docker load.
     */
    idempotencyKey: z.string().min(8).max(128).optional(),
})
export type DatabaseImportInput = z.output<typeof databaseImportInputSchema>

export const databaseImportModeSchema = z.enum(['append', 'replace'])
export type DatabaseImportMode = z.output<typeof databaseImportModeSchema>

export const databaseImportStatusSchema = z.enum([
    'running',
    'succeeded',
    'failed',
])
export type DatabaseImportStatus = z.output<typeof databaseImportStatusSchema>

/**
 * What the runtime recorded. It never contains the dump, a statement from it,
 * or a credential: only the byte count, the safe file name, the timestamps and
 * a bounded failure sentence.
 */
export const databaseImportExecutionSchema = z.object({
    id: z.uuid(),
    databaseId: z.uuid(),
    engine: managedDatabaseEngineSchema,
    filename: z.string().min(1),
    sizeBytes: z.number().int().nonnegative(),
    mode: databaseImportModeSchema,
    status: databaseImportStatusSchema,
    startedAt: z.date(),
    finishedAt: z.date().nullable(),
    error: z.string().nullable(),
    /** The retry key the request supplied, or null for a one-off import. */
    idempotencyKey: z.string().nullable(),
})
export type DatabaseImportExecution = z.output<
    typeof databaseImportExecutionSchema
>

export const databaseImportExecutionListSchema = z.object({
    data: z.array(databaseImportExecutionSchema),
})
export type DatabaseImportExecutionList = z.output<
    typeof databaseImportExecutionListSchema
>
