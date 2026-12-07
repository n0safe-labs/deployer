import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { Database } from 'bun:sqlite'

import { LOCAL_MIGRATIONS_DIR } from '@deployer/nest-schema/migrations'
import type { SharedRuntimePlugin } from '@deployer/shared/e2e-harness/shared-api-runtime/types'

/** `--> statement-breakpoint`, minus comment-only lines: the same split the app's local runner uses. */
function statementsOf(sql: string): string[] {
    return sql
        .split('--> statement-breakpoint')
        .map((statement) =>
            statement
                .split('\n')
                .filter((line) => !line.trim().startsWith('--'))
                .join('\n')
                .trim()
        )
        .filter((statement) => statement.length > 0)
}

/**
 * Brings the throwaway SQLite file to the app's schema, once. Running every migration means the app's
 * own `migrateLocalDatabase` finds the complete schema with no state and backfills it as applied (the
 * legacy path it already supports), so nothing runs twice. A second call (a retry, or two runtimes on
 * one path) sees `node_config` and skips the DDL.
 */
function migrate(database: Database): void {
    const present = database
        .prepare(
            "select name from sqlite_master where type = 'table' and name = 'node_config'"
        )
        .get()
    if (present !== null) return

    const files = readdirSync(LOCAL_MIGRATIONS_DIR)
        .filter((file) => file.endsWith('.sql'))
        .sort()
    for (const file of files) {
        const sql = readFileSync(join(LOCAL_MIGRATIONS_DIR, file), 'utf8')
        for (const statement of statementsOf(sql)) {
            database.run(statement)
        }
    }
}

/**
 * Gives the harness's throwaway node a `node_config` row carrying a platform secret.
 *
 * ── WHY THIS IS REQUIRED ────────────────────────────────────────────────────
 * `AuthModule` builds Better Auth from `node_config.platformSecret`; a node with no row cannot start
 * sessions and boots into `Cannot start Better Auth: this node has no platform secret`. In a real
 * install `apps/setup` writes that row (and the schema) before the tier starts. The harness boots the
 * tier directly against an empty SQLite file, so nothing ever creates the row and every runtime e2e
 * dies at compile — before the spec under test runs.
 *
 * Runs at `onEnvironmentPrepared`: after the harness has applied its per-runtime
 * `NODE_LOCAL_DB_PATH`, before Nest resolves providers.
 */
export const seedNodeConfigPlugin: SharedRuntimePlugin = {
    name: 'seed-node-config',
    onEnvironmentPrepared({ env }) {
        const databasePath = env.NODE_LOCAL_DB_PATH
        if (databasePath === undefined) {
            throw new Error(
                'e2e node_config seed: the runtime env has no NODE_LOCAL_DB_PATH'
            )
        }

        const database = new Database(databasePath)
        try {
            database.run('PRAGMA journal_mode = WAL;')
            database.run('PRAGMA busy_timeout = 15000;')
            migrate(database)

            // Generated here rather than by `ensurePlatformSecret` so this stays a write before the
            // app starts: the repository only generates when a row already exists.
            const secret = randomBytes(32).toString('hex')
            const now = new Date().toISOString()

            database
                .prepare(
                    `insert into node_config
                        (id, node_id, strategy, updated_at, platform_secret, platform_secret_updated_at, platform_secret_generation)
                     values (1, ?, 'local', ?, ?, ?, 1)
                     on conflict(id) do update set
                        platform_secret = excluded.platform_secret,
                        platform_secret_updated_at = excluded.platform_secret_updated_at,
                        updated_at = excluded.updated_at`
                )
                .run(randomUUID(), now, secret, now)
        } finally {
            database.close()
        }
    },
}
