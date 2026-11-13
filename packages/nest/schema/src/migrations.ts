import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Absolute path to the LOCAL (SQLite) migration files.
 *
 * WHY THIS LIVES IN THE SCHEMA PACKAGE
 * The migrations create the tables this package DEFINES (`node_config`,
 * `node_mesh_config`, `cluster_node`, …). A migration file and the table
 * definition it corresponds to are two halves of one fact, so keeping them
 * together is what makes drift visible: a column added to `local/node-config`
 * without a migration is a gap you can see in one directory listing.
 *
 * They used to live in `apps/api/src/config/drizzle/local/migrations`, which
 * meant any second app needing the same tables had to keep a duplicate copy —
 * and `apps/setup` does need them (it reads `node_config` for the swarm
 * participation decision). One set, in one place, both apps read it.
 *
 * Resolved relative to THIS module, so it stays correct regardless of the
 * process working directory — the failure mode of a cwd-relative path is a
 * silently skipped migration and an app that boots against a stale schema.
 */
export const LOCAL_MIGRATIONS_DIR = resolveLocalMigrationsDir()

/**
 * Walk up from this module until a `migrations/local` directory is found.
 *
 * A fixed relative path is wrong for the BUNDLED build: the bundler hoists this
 * code into `dist/esm/chunks/*.mjs`, so `../migrations/local` pointed at
 * `dist/esm/migrations/local` (absent) and the runner skipped every migration -
 * the app then failed with "no such table: node_config". Searching upward finds
 * `<pkg>/migrations/local` from source and `<pkg>/dist/migrations/local` from
 * any bundle depth.
 */
function resolveLocalMigrationsDir(): string {
    let dir = dirname(fileURLToPath(import.meta.url))
    for (;;) {
        const candidate = join(dir, 'migrations', 'local')
        if (existsSync(candidate)) {
            return candidate
        }
        const parent = dirname(dir)
        if (parent === dir) {
            throw new Error(
                `Local migrations directory not found above ${fileURLToPath(import.meta.url)}`
            )
        }
        dir = parent
    }
}

/**
 * Absolute path to the GLOBAL (Postgres) migration files.
 *
 * ── WHY THIS MOVED HERE FROM THE APP ────────────────────────────────────────
 * It used to be `apps/api/src/config/drizzle/global/migrations`, computed
 * independently by three callers as a `../..` count from their own file. When
 * `src/config` was relocated under `shared/`, all three kept pointing at the old
 * location and the migrator began reporting `Can't find meta/_journal.json file`
 * while APPLYING NOTHING — a failure that looks like success.
 *
 * Hosting it beside the tables those migrations create is what makes the pairing
 * checkable: a column added to `src/global/*` without a corresponding migration is
 * a gap visible in one directory listing. It also gives the repository ONE global
 * journal and ONE destination, so "what is the current schema" has a single answer
 * instead of one per app.
 *
 * The marker is a COMMITTED MIGRATION, not the directory: an empty leftover
 * directory does not pass for migrations, and `drizzle-orm` ≥ 1.0 reads
 * `<out>/<timestamp>_<tag>/migration.sql` per migration (a `meta/_journal.json`
 * is rejected outright: "old drizzle-kit migration folders"), so a journal is
 * not evidence of anything the runtime can apply.
 */
export const GLOBAL_MIGRATIONS_DIR = resolveGlobalMigrationsDir()

function resolveGlobalMigrationsDir(): string {
    let dir = dirname(fileURLToPath(import.meta.url))
    for (;;) {
        const candidate = join(dir, 'migrations', 'global')
        if (hasCommittedMigration(candidate)) {
            return candidate
        }
        const parent = dirname(dir)
        if (parent === dir) {
            throw new Error(
                `Global migrations directory not found above ${fileURLToPath(import.meta.url)}`
            )
        }
        dir = parent
    }
}

/** True when `dir` holds at least one `<timestamp>_<tag>/migration.sql`. */
function hasCommittedMigration(dir: string): boolean {
    if (!existsSync(dir)) return false
    return readdirSync(dir, { withFileTypes: true }).some(
        (entry) =>
            entry.isDirectory() &&
            existsSync(join(dir, entry.name, 'migration.sql'))
    )
}

/** One migration of the layout `drizzle-orm` ≥ 1.0 applies. */
export type GlobalMigration = {
    /** The directory name, which is also the `name` recorded in the migrations table. */
    readonly name: string
    /** Epoch millis parsed from the name's `YYYYMMDDHHMMSS` prefix (UTC). */
    readonly millis: number
    readonly sqlPath: string
}

/**
 * Every migration in `dir`, in the order the migrator applies them.
 *
 * `drizzle-orm` 1.0 reads `<dir>/<timestamp>_<tag>/migration.sql` and sorts the
 * directory names; the timestamp prefix becomes the row's `created_at`. This
 * mirrors that read so callers report the real pending set instead of scanning
 * for loose `.sql` files, which the layout no longer has.
 */
export function listGlobalMigrations(
    dir: string = GLOBAL_MIGRATIONS_DIR
): GlobalMigration[] {
    return readdirSync(dir, { withFileTypes: true })
        .filter(
            (entry) =>
                entry.isDirectory() &&
                existsSync(join(dir, entry.name, 'migration.sql'))
        )
        .map((entry) => ({
            name: entry.name,
            millis: millisFromName(entry.name),
            sqlPath: join(dir, entry.name, 'migration.sql'),
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
}

/** `YYYYMMDDHHMMSS_anything` → epoch millis, exactly as drizzle-orm parses it. */
function millisFromName(name: string): number {
    const s = name.slice(0, 14)
    return Date.UTC(
        Number(s.slice(0, 4)),
        Number(s.slice(4, 6)) - 1,
        Number(s.slice(6, 8)),
        Number(s.slice(8, 10)),
        Number(s.slice(10, 12)),
        Number(s.slice(12, 14))
    )
}
