/**
 * Integration: fresh platform_db provisioning against a REAL Postgres 16.
 * Skipped unless `DEPLOYER_TEST_DATABASE_URL` is set.
 *
 * ── HOW TO RUN IT ───────────────────────────────────────────────────────────
 * docker run -d --rm --name deployer-platform-pg \
 *   -e POSTGRES_PASSWORD=probe -e POSTGRES_DB=probe -p 55436:5432 postgres:16-alpine
 * DEPLOYER_TEST_DATABASE_URL=postgresql://postgres:probe@127.0.0.1:55436/probe \
 *   bun --bun vitest run src/modules/service-release/service-database-platform.integration.spec.ts
 *
 * Fresh-topology proof: the spec creates a scratch global ops database and a
 * scratch platform database, applies the real global migrations to the global
 * database, then provisions and migrates `platform_db` through the live
 * `ServiceDatabaseProvisioner.live.platformDatabase()`. It proves:
 * - the global ops DB holds only the three job_queue tables, with no platform
 *   tables and zero `plan_id` FKs referencing `platform_plans`;
 * - all 15 platform tables live only in platform_db, with the committed
 *   baseline seeds (4 plans / 3 retention policies / 1 app_config), the
 *   retention trigger and a directly writable schema.
 *
 * It never logs a URL or password.
 */
import { Effect } from 'effect'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR } from '@deployer/schema'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import { applyGlobalMigrations } from '@deployer/shared/core/modules/database/migrations/global-migrations'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import { quoteIdentifier, ServiceDatabaseProvisioner } from './service-database'
import { withEffectDatabase } from './testing/effect-database'
import {
    createScratchServiceDatabase,
    type ScratchServiceDatabase,
} from './testing/scratch-database'

const adminUrl = process.env.DEPLOYER_TEST_DATABASE_URL
const TEST_TIMEOUT_MS = 1_200_000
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

const PLAN_FK_CONSTRAINTS = [
    'projects_plan_id_platform_plans_id_fk',
    'billing_plan_price_plan_id_platform_plans_id_fk',
    'billing_subscription_plan_id_platform_plans_id_fk',
    'billing_checkout_session_plan_id_platform_plans_id_fk',
] as const

const ENV_KEYS = ['PLATFORM_DB_URL', 'PLATFORM_DB_PASSWORD'] as const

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

describe.skipIf(adminUrl === undefined)(
    'fresh platform service database provisioning (real Postgres)',
    () => {
        it(
            'provisions platform_db with all 15 platform tables, seeds and trigger, and keeps platform out of global',
            async () => {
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
                    const globalDb = await createScratchServiceDatabase(
                        databaseAdminUrl
                    )
                    scratchDbs.push(globalDb)
                    const platformDb = await createScratchServiceDatabase(
                        databaseAdminUrl
                    )
                    scratchDbs.push(platformDb)

                    const globalPool = openPool(globalDb.databaseUrl)
                    const globalOutcome = await Effect.runPromise(
                        withEffectDatabase(
                            'platform-integration-global-migrations',
                            globalDb.databaseUrl,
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
                        await publicTableNamesAmong(globalPool, PLATFORM_TABLES)
                    ).toEqual([])
                    expect(
                        await existingPlanFkConstraints(globalPool)
                    ).toEqual([])
                    expect(await platformPlanFkCount(globalPool)).toBe(0)

                    process.env.PLATFORM_DB_URL = platformDb.serviceUrl
                    process.env.PLATFORM_DB_PASSWORD = platformDb.password
                    const environment = {
                        get: () => undefined,
                    } as unknown as EnvService
                    const nodeConfig = {
                        find: () =>
                            Effect.succeed({
                                databaseProvisioning: 'external',
                                databaseUrl: globalDb.databaseUrl,
                            }),
                    } as unknown as LocalNodeConfig['Service']
                    const provisioner = new ServiceDatabaseProvisioner.live(
                        environment,
                        nodeConfig
                    )
                    await Effect.runPromise(provisioner.platformDatabase())

                    const platformPool = openPool(platformDb.serviceUrl)
                    expect(PLATFORM_TABLES).toHaveLength(15)
                    expect(
                        await publicTableNamesAmong(
                            platformPool,
                            PLATFORM_TABLES
                        )
                    ).toEqual([...PLATFORM_TABLES].sort())
                    expect(
                        await publicTableNamesAmong(globalPool, PLATFORM_TABLES)
                    ).toEqual([])
                    expect(
                        await existingPlanFkConstraints(globalPool)
                    ).toEqual([])
                    expect(await platformPlanFkCount(globalPool)).toBe(0)
                    expect(await allPublicTableNames(globalPool)).toEqual([
                        ...JOB_QUEUE_TABLES,
                    ])

                    expect(
                        await countRows(platformPool, 'platform_plans')
                    ).toBe(4)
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

                    await platformPool.query(
                        `INSERT INTO public.app_config (key, value)
                         VALUES ('platform-integration-insert', 'wrote')`
                    )
                    expect(
                        (
                            await platformPool.query(
                                `SELECT value FROM public.app_config WHERE key = 'platform-integration-insert'`
                            )
                        ).rows
                    ).toEqual([{ value: 'wrote' }])
                    await platformPool.query(
                        `INSERT INTO public.platform_plans
                            (id, name, seats, projects, services, concurrency, deploys_per_month, storage_bytes)
                         VALUES ('platform-integration-plan', 'Platform Integration Plan', 1, 1, 1, 1, 1, 1)`
                    )
                    expect(
                        (
                            await platformPool.query(
                                `SELECT id, name FROM public.platform_plans WHERE id = 'platform-integration-plan'`
                            )
                        ).rows
                    ).toEqual([
                        {
                            id: 'platform-integration-plan',
                            name: 'Platform Integration Plan',
                        },
                    ])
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
                    for (const scratch of scratchDbs) {
                        await Promise.allSettled([scratch.drop()])
                    }
                }
            },
            TEST_TIMEOUT_MS
        )
    }
)
