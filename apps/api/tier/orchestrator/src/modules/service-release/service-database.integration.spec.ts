/**
 * Integration: the split-service database path against a REAL Postgres 16.
 * Split topology is mandatory: there is no shared-database mode fallback.
 *
 * ── HOW TO RUN IT ───────────────────────────────────────────────────────────
 * docker run -d --rm --name deployer-svc-db-test -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:16-alpine
 * DEPLOYER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/postgres bun --bun run test:service-db:integration
 *
 * Without `DEPLOYER_TEST_DATABASE_URL` the suite is skipped: role/database DDL,
 * the advisory lock and drizzle's migrator all need a real server. A normal
 * `bun test` run reports it skipped and stays green.
 *
 * The spec provisions a scratch role + database through the real
 * `ensureServiceDatabase`, applies the committed health baseline, and proves the
 * scratch role owns the schema. It never logs a connection URL.
 */
import { readFileSync } from 'node:fs'

import { Effect } from 'effect'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'

import { listServiceMigrations } from '@deployer/schema'
import {
    DynamicDatabaseClient,
    POOL_SIZING,
} from '@deployer/shared/core/modules/database/global/global-database-clients'
import {
    appliedServiceMigrations,
    applyServiceMigrations,
} from '@deployer/shared/core/modules/database/migrations/service-migrations'

import { createScratchServiceDatabase } from './testing/scratch-database'

const adminUrl = process.env.DEPLOYER_TEST_DATABASE_URL

/** Shared event infrastructure the health baseline is being extended with. */
const EVENT_INFRASTRUCTURE_TABLES = [
    'event_consumer_cursors',
    'event_consumer_dead_letters',
    'event_consumer_deliveries',
    'local_event_outbox',
] as const

describe.skipIf(adminUrl === undefined)(
    'service database (mandatory split, real Postgres)',
    () => {
        it('provisions a role + database, migrates it, and the role owns it', async () => {
            // `skipIf` already removed the suite when the env var is absent; throwing
            // here keeps the "configured" run from silently passing if it vanishes.
            if (adminUrl === undefined) {
                throw new Error(
                    'DEPLOYER_TEST_DATABASE_URL disappeared mid-run'
                )
            }

            const scratch = await createScratchServiceDatabase(adminUrl)
            const adminPool = new Pool({
                connectionString: scratch.databaseUrl,
            })
            const servicePool = new Pool({
                connectionString: scratch.serviceUrl,
            })
            const serviceClient = new DynamicDatabaseClient({
                label: 'service-database-integration',
                sizing: POOL_SIZING,
                resolveUrl: () => scratch.serviceUrl,
            })
            try {
                // ── 1. The DDL `ensureServiceDatabase` ran is real ─────────────
                const role = await adminPool.query(
                    'SELECT 1 FROM pg_roles WHERE rolname = $1',
                    [scratch.role]
                )
                expect(role.rows).toHaveLength(1)

                const database = await adminPool.query(
                    'SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1',
                    [scratch.database]
                )
                expect(database.rows).toHaveLength(1)
                expect(database.rows[0]).toMatchObject({ owner: scratch.role })

                // ── 2. Apply the service's own migrations AS THE ROLE ─────────
                // The role OWNS the database, so it (not admin) must run the DDL:
                // otherwise every table is owned by admin and the service role
                // cannot read its own schema. Mirrors `migrateServiceDatabase`.
                const first = await Effect.runPromise(
                    applyServiceMigrations({
                        service: 'health',
                        db: serviceClient.database,
                    })
                )
                expect(first).toBe('applied')

                const expectedMigrations =
                    listServiceMigrations('health').length
                expect(expectedMigrations).toBeGreaterThan(0)
                const journalAfterFirst = await Effect.runPromise(
                    appliedServiceMigrations(serviceClient.database)
                )
                expect(journalAfterFirst).toBe(expectedMigrations)

                const table = await adminPool.query(
                    "SELECT to_regclass('public.health_checks') AS name"
                )
                expect(table.rows[0]).toEqual({ name: 'health_checks' })

                // ── 3. Shared event infrastructure, gated on the baseline ─────
                // The health baseline is being extended with these tables by
                // concurrent work. Assert them once the baseline declares them;
                // until then assert the scratch database mirrors the baseline
                // (i.e. they are absent) rather than dropping the check.
                const baselineSql = listServiceMigrations('health')
                    .map((migration) => readFileSync(migration.sqlPath, 'utf8'))
                    .join('\n')
                const baselineHasEventInfrastructure =
                    baselineSql.includes('local_event_outbox')
                const infrastructure = await adminPool.query(
                    `SELECT table_name
                       FROM information_schema.tables
                      WHERE table_schema = 'public'
                        AND table_name = ANY($1::text[])
                      ORDER BY table_name`,
                    [[...EVENT_INFRASTRUCTURE_TABLES]]
                )
                const infrastructureTables = infrastructure.rows.map((row) =>
                    String(row.table_name)
                )
                if (baselineHasEventInfrastructure) {
                    expect(infrastructureTables).toEqual([
                        ...EVENT_INFRASTRUCTURE_TABLES,
                    ])
                } else {
                    expect(infrastructureTables).toEqual([])
                }

                // ── 4. Re-running is idempotent ───────────────────────────────
                // The journal records every applied migration, so a pristine
                // re-run applies nothing and does not grow the journal.
                const second = await Effect.runPromise(
                    applyServiceMigrations({
                        service: 'health',
                        db: serviceClient.database,
                    })
                )
                expect(second).toBe('applied')
                expect(
                    await Effect.runPromise(
                        appliedServiceMigrations(serviceClient.database)
                    )
                ).toBe(journalAfterFirst)

                // Exercise the duplicate-object path `already-applied` exists
                // for: the DDL is in place but the journal forgot the migration.
                // Renaming the recorded migration keeps the journal row count
                // identical while making it pending again.
                await servicePool.query(
                    `UPDATE drizzle.__drizzle_migrations
                        SET name = name || '-journal-lost'`
                )
                await expect(
                    Effect.runPromise(
                        applyServiceMigrations({
                            service: 'health',
                            db: serviceClient.database,
                        })
                    )
                ).resolves.toBe('already-applied')
                expect(
                    await Effect.runPromise(
                        appliedServiceMigrations(serviceClient.database)
                    )
                ).toBe(journalAfterFirst)

                // ── 5. The service role reaches its own database ──────────────
                const own = await servicePool.query(
                    'SELECT count(*)::int AS count FROM health_checks'
                )
                expect(own.rows[0]).toMatchObject({ count: 0 })

                // ...and cannot create a table in a database it does not own.
                const other = new URL(adminUrl)
                other.username = scratch.role
                other.password = scratch.password
                const otherPool = new Pool({
                    connectionString: other.toString(),
                })
                try {
                    await expect(
                        otherPool.query(
                            'CREATE TABLE public.deployer_scratch_escape (id integer)'
                        )
                    ).rejects.toMatchObject({ code: '42501' })
                } finally {
                    await otherPool.end()
                }
            } finally {
                // Close every pool before dropping; cleanup runs even after a
                // failed assertion so the server is left as it was found.
                await Effect.runPromise(serviceClient.closeAll())
                await Promise.allSettled([adminPool.end(), servicePool.end()])
                await scratch.drop()
            }
        })
    }
)
