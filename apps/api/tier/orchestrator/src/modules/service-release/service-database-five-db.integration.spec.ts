/**
 * Integration: mandatory-split fresh topology against a REAL Postgres 16 —
 * global ops DB + five service DBs (identity, project, runtime, fleet, health)
 * + platform DB. Skipped unless `DEPLOYER_TEST_DATABASE_URL` is set.
 *
 * ── HOW TO RUN IT ───────────────────────────────────────────────────────────
 * docker run -d --rm --name deployer-five-db-test \
 *   -e POSTGRES_USER=deployer -e POSTGRES_PASSWORD=deployer \
 *   -e POSTGRES_DB=deployer -p 5432:5432 postgres:16-alpine
 * DEPLOYER_TEST_DATABASE_URL=postgresql://deployer:deployer@127.0.0.1:5432/deployer \
 *   bun --bun vitest run src/modules/service-release/service-database-five-db.integration.spec.ts
 *
 * The spec creates seven scratch databases (one global ops and five split
 * service databases, plus `platform_db`), applies the real global migrations
 * to the global database, provisions and migrates all five services through
 * `ServiceDatabaseProvisioner.live`, and provisions and migrates the platform
 * database through `platformDatabase()`. It proves:
 * - fresh global has ONLY the three job_queue tables, no platform tables, no
 *   service tables and no `platform_plans` FKs;
 * - the platform database has all 15 platform tables and committed seeds, and
 *   is writable;
 * - every service database owns its own tables and holds no platform tables;
 * - no foreign servers or foreign tables exist in any scratch database.
 *
 * It proves the database/schema/provisioner layer only. It does NOT boot any
 * Nest process. It never logs a URL or password.
 */
import { Effect } from 'effect'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'

import { DB_SERVICES, type DbService } from '@deployer/env'
import { GLOBAL_MIGRATIONS_DIR } from '@deployer/schema'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import { applyGlobalMigrations } from '@deployer/shared/core/modules/database/migrations/global-migrations'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    quoteIdentifier,
    ServiceDatabaseProvisioner,
} from './service-database'
import { withEffectDatabase } from './testing/effect-database'
import {
    createScratchServiceDatabase,
    type ScratchServiceDatabase,
} from './testing/scratch-database'

const adminUrl = process.env.DEPLOYER_TEST_DATABASE_URL
const TEST_TIMEOUT_MS = 900_000
const DEFAULT_ORG_ID = '00000000-0000-0000-0000-000000000001'

const JOB_QUEUE_TABLES = [
    'job_queue_dead_letters',
    'job_queue_jobs',
    'job_queue_schedules',
] as const

const PLATFORM_TABLES = [
    'app_config',
    'platform_plans',
    'retention_policies',
    'retention_enforcement_runs',
    'audit_legal_holds',
    'compliance_evidence_bundles',
    'dsar_requests',
    'app_instances',
    'platform_audit_events',
    'platform_audit_checkpoints',
    'schema_version',
    'seed_version',
    'core_event_streams',
    'core_event_logs',
    'control_plane_leases',
] as const

const REMOVED_GLOBAL_TABLES = [
    'projects',
    'services',
    'environments',
    'health_checks',
    'health_check_jobs',
    'service_health_configs',
    'user',
    'organization',
] as const

const PLAN_FK_CONSTRAINTS = [
    'projects_plan_id_platform_plans_id_fk',
    'billing_plan_price_plan_id_platform_plans_id_fk',
    'billing_subscription_plan_id_platform_plans_id_fk',
    'billing_checkout_session_plan_id_platform_plans_id_fk',
] as const

const ENV_KEYS = [
    ...DB_SERVICES.map((service) => `SERVICE_DB_${service.toUpperCase()}_URL`),
    'PLATFORM_DB_URL',
    'PLATFORM_DB_PASSWORD',
] as readonly string[]

const allPublicTableNames = async (pool: Pool): Promise<readonly string[]> => {
    const result = await pool.query(
        `SELECT table_name
           FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE'
          ORDER BY table_name`
    )
    return (result.rows as readonly { readonly table_name?: unknown }[]).map(
        (row) => String(row.table_name)
    )
}

const publicTableNamesAmong = async (
    pool: Pool,
    names: readonly string[]
): Promise<readonly string[]> => {
    const result = await pool.query(
        `SELECT table_name
           FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name = ANY($1::text[])
          ORDER BY table_name`,
        [[...names]]
    )
    return (result.rows as readonly { readonly table_name?: unknown }[]).map(
        (row) => String(row.table_name)
    )
}

const foreignServerNames = async (pool: Pool): Promise<readonly string[]> => {
    const result = await pool.query(
        'SELECT srvname FROM pg_foreign_server ORDER BY srvname'
    )
    return (result.rows as readonly { readonly srvname?: unknown }[]).map(
        (row) => String(row.srvname)
    )
}

const foreignTableCount = async (pool: Pool): Promise<number> => {
    const result = await pool.query(
        'SELECT count(*)::int AS count FROM pg_foreign_table'
    )
    const row = result.rows[0] as { readonly count?: unknown } | undefined
    return Number(row?.count ?? -1)
}

const countRows = async (pool: Pool, table: string): Promise<number> => {
    const result = await pool.query(
        `SELECT count(*)::int AS count FROM public.${quoteIdentifier(table)}`
    )
    const row = result.rows[0] as { readonly count?: unknown } | undefined
    return Number(row?.count ?? -1)
}

const platformPlanFkCount = async (pool: Pool): Promise<number> => {
    const result = await pool.query(
        `SELECT count(*)::int AS count
           FROM pg_constraint con
           JOIN pg_class parent ON parent.oid = con.confrelid
           JOIN pg_namespace ns ON ns.oid = parent.relnamespace
          WHERE con.contype = 'f'
            AND ns.nspname = 'public'
            AND parent.relname = 'platform_plans'`
    )
    const row = result.rows[0] as { readonly count?: unknown } | undefined
    return Number(row?.count ?? -1)
}

const existingPlanFkConstraints = async (
    pool: Pool
): Promise<readonly string[]> => {
    const result = await pool.query(
        `SELECT conname
           FROM pg_constraint
          WHERE conname = ANY($1::text[])
          ORDER BY conname`,
        [[...PLAN_FK_CONSTRAINTS]]
    )
    return (result.rows as readonly { readonly conname?: unknown }[]).map(
        (row) => String(row.conname)
    )
}

const assertNoForeignObjects = async (
    pool: Pool,
    label: string
): Promise<void> => {
    expect(
        await foreignServerNames(pool),
        `${label} must have no foreign servers`
    ).toEqual([])
    expect(
        await foreignTableCount(pool),
        `${label} must have no foreign tables`
    ).toBe(0)
}

describe.skipIf(adminUrl === undefined)(
    'mandatory-split fresh topology (real Postgres)',
    () => {
        it('provisions five service DBs plus platform and global ops DB, migrates, and keeps the global DB job-queue-only with zero foreign tables', async () => {
            if (adminUrl === undefined) {
                throw new Error(
                    'DEPLOYER_TEST_DATABASE_URL disappeared mid-run'
                )
            }
            const databaseAdminUrl = adminUrl
            const savedEnv = new Map<string, string | undefined>()
            for (const key of ENV_KEYS) savedEnv.set(key, process.env[key])

            const scratchDbs: ScratchServiceDatabase[] = []
            const pools: Pool[] = []
            const openPool = (url: string): Pool => {
                const pool = new Pool({ connectionString: url })
                pools.push(pool)
                return pool
            }

            try {
                const globalScratch = await createScratchServiceDatabase(
                    databaseAdminUrl
                )
                scratchDbs.push(globalScratch)
                const platformDb = await createScratchServiceDatabase(
                    databaseAdminUrl
                )
                scratchDbs.push(platformDb)
                const serviceDbs = {} as Record<
                    DbService,
                    ScratchServiceDatabase
                >
                for (const service of DB_SERVICES) {
                    const scratch = await createScratchServiceDatabase(
                        databaseAdminUrl
                    )
                    scratchDbs.push(scratch)
                    serviceDbs[service] = scratch
                }

                const globalPool = openPool(globalScratch.databaseUrl)
                const globalOutcome = await Effect.runPromise(
                    withEffectDatabase(
                        'five-db-global-migrations',
                        globalScratch.databaseUrl,
                        (client) =>
                            applyGlobalMigrations(client.database, {
                                migrationsFolder: GLOBAL_MIGRATIONS_DIR,
                            })
                    )
                )
                expect(globalOutcome).toBe('applied')
                expect(await allPublicTableNames(globalPool)).toEqual([
                    ...JOB_QUEUE_TABLES,
                ])
                expect(
                    await publicTableNamesAmong(globalPool, [
                        ...PLATFORM_TABLES,
                        ...REMOVED_GLOBAL_TABLES,
                    ])
                ).toEqual([])
                expect(await existingPlanFkConstraints(globalPool)).toEqual([])
                expect(await platformPlanFkCount(globalPool)).toBe(0)
                await assertNoForeignObjects(globalPool, 'global')

                for (const service of DB_SERVICES) {
                    process.env[
                        `SERVICE_DB_${service.toUpperCase()}_URL`
                    ] = serviceDbs[service].serviceUrl
                }
                process.env.PLATFORM_DB_URL = platformDb.serviceUrl
                process.env.PLATFORM_DB_PASSWORD = platformDb.password

                const environment = {
                    get: () => undefined,
                } as unknown as EnvService
                const nodeConfig = {
                    find: () =>
                        Effect.succeed({
                            databaseProvisioning: 'external',
                            databaseUrl: globalScratch.databaseUrl,
                        }),
                } as unknown as LocalNodeConfig['Service']
                const provisioner = new ServiceDatabaseProvisioner.live(
                    environment,
                    nodeConfig
                )
                for (const service of DB_SERVICES) {
                    await Effect.runPromise(provisioner.ensure(service))
                    await Effect.runPromise(provisioner.migrate(service))
                }
                await Effect.runPromise(provisioner.platformDatabase())

                const platformPool = openPool(platformDb.serviceUrl)
                expect(PLATFORM_TABLES).toHaveLength(15)
                expect(
                    await publicTableNamesAmong(platformPool, PLATFORM_TABLES)
                ).toEqual([...PLATFORM_TABLES].sort())
                expect(await countRows(platformPool, 'platform_plans')).toBe(4)
                expect(
                    await countRows(platformPool, 'retention_policies')
                ).toBe(3)
                expect(await countRows(platformPool, 'app_config')).toBe(1)
                expect(
                    (
                        await platformPool.query(
                            `SELECT id, name FROM public.platform_plans WHERE id = 'free'`
                        )
                    ).rows
                ).toEqual([{ id: 'free', name: 'Free' }])
                expect(
                    (
                        await platformPool.query(
                            `SELECT scope
                               FROM public.retention_policies
                              ORDER BY scope`
                        )
                    ).rows
                ).toEqual([
                    { scope: 'auth_audit' },
                    { scope: 'platform_audit' },
                    { scope: 'runtime_logs' },
                ])
                expect(
                    (
                        await platformPool.query(
                            `SELECT key, value
                               FROM public.app_config
                              WHERE key = 'tenant.default_organization_id'`
                        )
                    ).rows
                ).toEqual([
                    {
                        key: 'tenant.default_organization_id',
                        value: `"${DEFAULT_ORG_ID}"`,
                    },
                ])
                const trigger = await platformPool.query(
                    `SELECT tgname
                       FROM pg_trigger
                      WHERE tgrelid = 'public.retention_enforcement_runs'::regclass
                        AND tgname = 'retention_enforcement_runs_fill_id'
                        AND NOT tgisinternal`
                )
                expect(trigger.rows).toEqual([
                    { tgname: 'retention_enforcement_runs_fill_id' },
                ])

                // Fresh platform_db is directly writable.
                await platformPool.query(
                    `INSERT INTO public.app_config (key, value)
                     VALUES ('five-db-platform-insert', 'platform-wrote')`
                )
                expect(
                    (
                        await platformPool.query(
                            `SELECT value FROM public.app_config WHERE key = 'five-db-platform-insert'`
                        )
                    ).rows
                ).toEqual([{ value: 'platform-wrote' }])
                await platformPool.query(
                    `INSERT INTO public.platform_plans
                        (id, name, seats, projects, services, concurrency, deploys_per_month, storage_bytes)
                     VALUES ('five-db-plan', 'Five DB Platform Plan', 1, 1, 1, 1, 1, 1)`
                )
                expect(
                    (
                        await platformPool.query(
                            `SELECT id, name FROM public.platform_plans WHERE id = 'five-db-plan'`
                        )
                    ).rows
                ).toEqual([
                    { id: 'five-db-plan', name: 'Five DB Platform Plan' },
                ])
                await assertNoForeignObjects(platformPool, 'platform')

                // Every service DB owns its own schema without platform tables
                // or foreign objects.
                for (const service of DB_SERVICES) {
                    const pool = openPool(serviceDbs[service].serviceUrl)
                    expect(
                        (await allPublicTableNames(pool)).length,
                        `${service} must have its own tables`
                    ).toBeGreaterThan(0)
                    expect(
                        await publicTableNamesAmong(pool, PLATFORM_TABLES),
                        `${service} service DB must not hold platform tables`
                    ).toEqual([])
                    await assertNoForeignObjects(pool, service)
                }

                expect(await allPublicTableNames(globalPool)).toEqual([
                    ...JOB_QUEUE_TABLES,
                ])
                expect(await platformPlanFkCount(globalPool)).toBe(0)
                await assertNoForeignObjects(globalPool, 'global')
            } finally {
                await Promise.allSettled(pools.map((pool) => pool.end()))
                for (const key of ENV_KEYS) {
                    const previous = savedEnv.get(key)
                    if (previous === undefined) {
                        Reflect.deleteProperty(process.env, key)
                    } else {
                        process.env[key] = previous
                    }
                }
                // Cross-database grants make role drops depend on other
                // scratch databases: drop the databases holding grants first,
                // then each role-owning scratch database, one at a time.
                for (const scratch of scratchDbs) {
                    await Promise.allSettled([scratch.drop()])
                }
            }
        }, TEST_TIMEOUT_MS)
    }
)
