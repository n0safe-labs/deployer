/**
 * Migration Journal Service
 *
 * Lists the GLOBAL migrations the current code carries, for registration guard
 * checks — no hand-maintained manifest needed.
 *
 * ── WHY THIS NO LONGER READS `meta/_journal.json` ───────────────────────────
 * `drizzle-orm` 1.0 reads `<out>/<timestamp>_<tag>/migration.sql` per migration
 * and REJECTS a `meta/_journal.json` outright ("old drizzle-kit migration
 * folders"). A journal therefore describes a layout the runtime can no longer
 * apply, and reporting its entries as "the migrations that exist" would answer a
 * question nobody asks. The directory names are the migration names the migrator
 * records in `drizzle.__drizzle_migrations`, in sorted order.
 */

import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { domainError } from '@n0safe-labs/effect-core'
import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '@deployer/nest-schema'

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * One migration, as the folder presents it. The schema IS the validator: the
 * names come from disk, so every field is checked once at load instead of
 * per-entry `typeof` checks that can drift from the type.
 */
export const journalEntrySchema = z.object({
    idx: z.number(),
    version: z.string(),
    when: z.number(),
    tag: z.string(),
    breakpoints: z.boolean(),
})

export const migrationJournalSchema = z.object({
    version: z.string(),
    dialect: z.string(),
    entries: z.array(journalEntrySchema),
})

export type JournalEntry = z.infer<typeof journalEntrySchema>
export type MigrationJournal = z.infer<typeof migrationJournalSchema>

// ─── Service ──────────────────────────────────────────────────────────────────

/** The migrations cannot be listed: an install problem, not a caller's. */
export class MigrationJournalUnavailable extends domainError(
    'MigrationJournalUnavailable',
    'dependency_missing'
)<{
    readonly path: string
    readonly reason: string
}>() {
    override publicMessage() {
        return 'The migration folder is missing or unreadable.'
    }
}

export type MigrationJournalServiceShape = {
    /** Load the migrations from disk. Cached after the first successful read. */
    readonly load: () => Effect.Effect<
        MigrationJournal,
        MigrationJournalUnavailable
    >
    /** Every migration name ("20250804120051_0000_brave_steve_rogers", …). */
    readonly getMigrationTags: () => Effect.Effect<
        string[],
        MigrationJournalUnavailable
    >
    /** The name of the last migration by apply order, or null for an empty folder. */
    readonly getLatestMigrationTag: () => Effect.Effect<
        string | null,
        MigrationJournalUnavailable
    >
    /** The highest idx, or -1 for an empty folder. */
    readonly getLatestMigrationIdx: () => Effect.Effect<
        number,
        MigrationJournalUnavailable
    >
    readonly hasMigration: (
        tag: string
    ) => Effect.Effect<boolean, MigrationJournalUnavailable>
    readonly getMigrationCount: () => Effect.Effect<
        number,
        MigrationJournalUnavailable
    >
}

/**
 * The migrations folder. Derived from the package that owns the migrations, which
 * is the only place that knows where they live: a path built from
 * `import.meta.url` here used to describe a tree that no longer existed, and the
 * failure surfaced as `Can't find meta/_journal.json file`.
 */
export class MigrationJournalService extends Context.Service<
    MigrationJournalService,
    MigrationJournalServiceShape
>()('shared/MigrationJournalService') {
    static readonly live = class MigrationJournalServiceImpl
        implements MigrationJournalServiceShape
    {
        private cached: MigrationJournal | null = null

        constructor(private readonly folder = GLOBAL_MIGRATIONS_DIR) {}

        load(): ReturnType<MigrationJournalServiceShape['load']> {
            return Effect.suspend(() => {
                if (this.cached) return Effect.succeed(this.cached)
                return Effect.try({
                    try: () =>
                        migrationJournalSchema.parse({
                            version: '1',
                            dialect: 'postgresql',
                            entries: listGlobalMigrations(this.folder).map(
                                (migration, idx) => ({
                                    idx,
                                    version: '1',
                                    when: migration.millis,
                                    tag: migration.name,
                                    breakpoints: true,
                                })
                            ),
                        }),
                    catch: (error) =>
                        new MigrationJournalUnavailable({
                            path: this.folder,
                            reason:
                                error instanceof Error
                                    ? error.message
                                    : String(error),
                            cause: error,
                        }),
                }).pipe(
                    Effect.tap((loaded) =>
                        Effect.logInfo(
                            `📖 Loaded migrations: ${String(loaded.entries.length)} migration(s)`
                        ).pipe(
                            Effect.andThen(
                                Effect.sync(() => {
                                    this.cached = loaded
                                })
                            )
                        )
                    ),
                    Effect.tapError((failure) =>
                        Effect.logError(
                            `❌ Failed to list migrations at ${failure.path}: ${failure.reason}`
                        )
                    )
                )
            })
        }

        getMigrationTags(): ReturnType<
            MigrationJournalServiceShape['getMigrationTags']
        > {
            return Effect.map(this.load(), (loaded) =>
                loaded.entries.map((e) => e.tag)
            )
        }

        getLatestMigrationTag(): ReturnType<
            MigrationJournalServiceShape['getLatestMigrationTag']
        > {
            return Effect.map(
                this.load(),
                (loaded) =>
                    [...loaded.entries].sort((a, b) => b.idx - a.idx)[0]?.tag ??
                    null
            )
        }

        getLatestMigrationIdx(): ReturnType<
            MigrationJournalServiceShape['getLatestMigrationIdx']
        > {
            return Effect.map(this.load(), (loaded) =>
                loaded.entries.length === 0
                    ? -1
                    : Math.max(...loaded.entries.map((e) => e.idx))
            )
        }

        hasMigration(
            tag: string
        ): ReturnType<MigrationJournalServiceShape['hasMigration']> {
            return Effect.map(this.load(), (loaded) =>
                loaded.entries.some((e) => e.tag === tag)
            )
        }

        getMigrationCount(): ReturnType<
            MigrationJournalServiceShape['getMigrationCount']
        > {
            return Effect.map(this.load(), (loaded) => loaded.entries.length)
        }
    }
}
