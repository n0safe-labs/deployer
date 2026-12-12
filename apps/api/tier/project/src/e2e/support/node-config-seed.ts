import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { Database } from 'bun:sqlite'

import { LOCAL_MIGRATIONS_DIR } from '@deployer/nest-schema/migrations'
import type { SharedRuntimePlugin } from '@deployer/shared/e2e-harness/shared-api-runtime/types'

/**
 * Test-only: give the harness's throwaway node a `node_config` row with a
 * platform secret, because `AuthModule` refuses to build Better Auth without
 * one. In a real install `apps/setup` writes the row before the tier starts;
 * the e2e harness boots the tier directly against an empty local SQLite file.
 *
 * This mirrors `apps/api/tier/runtime/src/e2e/support/node-config-seed.ts`.
 * Project's e2e wrapper does not add that plugin, so a spec that boots the full
 * root module (every e2e spec does) must pass this one explicitly.
 */

/** `--> statement-breakpoint`, minus comment-only lines: the app's local runner split. */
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

function migrate(database: Database): void {
    const present = database
        .prepare(
            "select name from sqlite_master where type = 'table' and name = 'node_config'"
        )
        .get()
    if (present !== null) return

    // The app's own runner treats a complete schema with no state as a legacy
    // database and backfills every migration as applied. Record the state here
    // instead, so the runner sees them as applied and runs none of them again.
    database.run(`
        CREATE TABLE IF NOT EXISTS local_migrations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            hash TEXT NOT NULL,
            applied_at TEXT NOT NULL
        )
    `)

    const files = readdirSync(LOCAL_MIGRATIONS_DIR)
        .filter((file) => file.endsWith('.sql'))
        .sort()
    for (const file of files) {
        const sql = readFileSync(join(LOCAL_MIGRATIONS_DIR, file), 'utf8')
        const hash = createHash('sha256').update(sql).digest('hex')
        for (const statement of statementsOf(sql)) {
            database.run(statement)
        }
        database
            .prepare(
                'INSERT OR IGNORE INTO local_migrations (name, hash, applied_at) VALUES (?, ?, ?)'
            )
            .run(file, hash, new Date().toISOString())
    }
}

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
