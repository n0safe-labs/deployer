/** Effect Drizzle handle (`EffectPgDatabase`) over `GLOBAL_DATABASE_POOL`. */
export const GLOBAL_DATABASE_CONNECTION = 'GLOBAL_DATABASE_CONNECTION'

/**
 * The request-serving Effect `PgClient` (pooled client proxy), resolved lazily from the current database URL.
 *
 * It exposes the Effect SQL client surface (`unsafe`, `withTransaction`, `poolStats`, …); it is NOT a raw
 * `pg.Pool`. The dynamic proxy rebuilds its scoped client when the resolved URL changes.
 */
export const GLOBAL_DATABASE_POOL = 'GLOBAL_DATABASE_POOL'

/**
 * The SMALL Effect `PgClient` background work uses (outbox dispatcher, role-catalogue refresh).
 *
 * Keeping it separate from `GLOBAL_DATABASE_POOL` is what stops a slow outbox retry or a catalogue refresh from
 * occupying one of the ten request-serving connections and queueing user traffic behind it.
 */
export const GLOBAL_DATABASE_BACKGROUND_POOL = 'GLOBAL_DATABASE_BACKGROUND_POOL'

/** Effect Drizzle handle over `GLOBAL_DATABASE_BACKGROUND_POOL` (background readers must never use the request pool). */
export const GLOBAL_DATABASE_BACKGROUND_CONNECTION =
    'GLOBAL_DATABASE_BACKGROUND_CONNECTION'

/**
 * The service that owns the background drizzle handle. It is a separate `GlobalDatabaseService` instance (same shape,
 * different pool) so background code can be bound to it without ever seeing the request pool.
 */
export const GLOBAL_DATABASE_BACKGROUND_SERVICE =
    'GLOBAL_DATABASE_BACKGROUND_SERVICE'

/** Typed Drizzle handle on the local SQLite database (what consumers query). */
export const LOCAL_DATABASE_CONNECTION = 'LOCAL_DATABASE_CONNECTION'

/**
 * The RAW `bun:sqlite` handle underneath `LOCAL_DATABASE_CONNECTION`.
 *
 * Exposed as its own token so the connection can be CLOSED on shutdown without
 * reaching into Drizzle internals (the driver exposes no typed accessor for it).
 * Both tokens resolve to the same underlying handle, opened once per Nest
 * context by `LocalDatabaseModule`.
 */
export const LOCAL_DATABASE_CLIENT = 'LOCAL_DATABASE_CLIENT'
