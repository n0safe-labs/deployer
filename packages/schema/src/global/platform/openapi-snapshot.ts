import {
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * A persisted, versioned snapshot of the BFF's served OpenAPI document.
 *
 * ── WHY PERSIST A GENERATED DOCUMENT ─────────────────────────────────────────
 * The document is generated from the composed contract at process start, so
 * any single process can always rebuild it — but "what did the API promise
 * at version `v1`, and has it changed since?" is a question only a stored,
 * hashed copy can answer after the fact: diffing two deployments, auditing
 * a client generated against an older surface, or proving a route existed
 * when a consumer pinned it. One row per distinct document content, keyed
 * by `(version, content_hash)`: regenerating the same contract inserts
 * nothing new.
 *
 * ── WHO WRITES ROWS ──────────────────────────────────────────────────────────
 * The writer path is the generator's snapshot builder
 * (`apps/api/tier/bff/src/orpc/openapi/snapshot.ts`, `toSnapshotRow`) — the
 * same builder the offline `scripts/generate-openapi.ts` uses for the
 * checked-in artifact, so the artifact hash and the database hash are the
 * same canonical hash of the same document. `id` is derived from
 * version + hash, not random: re-persisting identical content is a no-op
 * by primary key, before the unique index even applies.
 *
 * ── COLUMN NOTES ─────────────────────────────────────────────────────────────
 * `document` is the full OpenAPI 3.1 document as `jsonb` (the canonical
 * hash is computed over the document object before storage, so jsonb key
 * normalization cannot change a row's identity). `generator_version`
 * records exactly which generator built it — a document whose hash matches
 * but whose generator differs is a different snapshot story, and the column
 * keeps that auditable.
 */
export const openapiSnapshots = pgTable(
    'openapi_snapshots',
    {
        /** `<snapshot-version>:<content-hash>` (e.g. `v1:sha256:…`); writer-derived, never random. */
        id: text('id').primaryKey(),
        /** Publication version of the document (`v1`); see `GET /openapi/v1.json`. */
        version: text('version').notNull(),
        /** Canonical `sha256:…` of `document` (see the generator's snapshot module). */
        contentHash: text('content_hash').notNull(),
        /** The full OpenAPI document. */
        document: jsonb('document').notNull().$type<Record<string, unknown>>(),
        /** Generator identity that produced the document. */
        generatorVersion: text('generator_version').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('openapi_snapshots_version_content_hash_idx').on(
            table.version,
            table.contentHash
        ),
    ]
)

export type OpenApiSnapshotRow = typeof openapiSnapshots.$inferSelect
export type NewOpenApiSnapshotRow = typeof openapiSnapshots.$inferInsert
