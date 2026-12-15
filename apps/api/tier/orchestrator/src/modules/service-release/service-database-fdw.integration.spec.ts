/**
 * Integration: cross-service READ access over `postgres_fdw` against a REAL
 * Postgres. Skipped unless `DEPLOYER_TEST_DATABASE_URL` is set.
 *
 * ── HOW TO RUN IT ───────────────────────────────────────────────────────────
 * DEPLOYER_TEST_DATABASE_URL=postgresql://postgres:probe@127.0.0.1:55432/probe \
 *   bun --bun vitest run src/modules/service-release/service-database-fdw.integration.spec.ts
 *
 * The admin URL must be a superuser: creating a `postgres_fdw` server and
 * importing a foreign schema need it. The spec creates scratch databases through
 * the real `createScratchServiceDatabase`, applies the committed health baseline
 * to the reader, and proves SELECT works, INSERT does not, a second converge is
 * a no-op, and a real local table is refused. It never logs a URL or password.
 */
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'

import type { SharedTable } from '@deployer/schema'
import { applyServiceMigrations } from '@deployer/shared/core/modules/database/migrations/service-migrations'

import {
    planServiceDatabaseSetup,
    ServiceReleaseError,
} from './service-database'
import {
    convergeForeignTables,
    globalDatabaseOf,
    planForeignTables,
    type ForeignTablePlan,
} from './service-database-fdw'
import {
    createScratchServiceDatabase,
    type ScratchServiceDatabase,
} from './testing/scratch-database'

const adminUrl = process.env.DEPLOYER_TEST_DATABASE_URL

/** The three tables health reads and does not write. */
const HEALTH_READS: readonly SharedTable[] = [
    {
        table: 'services',
        writer: 'project',
        readers: ['health'],
        reason: 'integration fixture',
    },
    {
        table: 'environments',
        writer: 'project',
        readers: ['health'],
        reason: 'integration fixture',
    },
    {
        table: 'deployments',
        writer: 'runtime',
        readers: ['health'],
        reason: 'integration fixture',
    },
]

/**
 * Plan for health as if project and runtime were split, then point the plans at
 * the scratch owner database: the scratch helper generates random names, and the
 * planner's `<owner>_db` naming is covered by the pure spec.
 */
const plansFor = (
    owner: ScratchServiceDatabase
): readonly ForeignTablePlan[] => {
    if (adminUrl === undefined) throw new Error('missing admin URL')
    const planned = planForeignTables(
        'health',
        HEALTH_READS,
        new Set(['health', 'project', 'runtime']),
        { globalDatabase: globalDatabaseOf(adminUrl) }
    )
    if (!planned.ok) throw new Error(planned.reason)
    return planned.imports.map((plan) => ({
        ...plan,
        database: owner.database,
    }))
}

const converge = (
    reader: ScratchServiceDatabase,
    owner: ScratchServiceDatabase
): Promise<void> => {
    if (adminUrl === undefined) throw new Error('missing admin URL')
    return convergeForeignTables({
        adminUrl,
        service: 'health',
        reader: planServiceDatabaseSetup('health', reader.serviceUrl),
        readerDatabase: reader.database,
        plans: plansFor(owner),
    })
}

const seedOwnerTables = async (
    owner: ScratchServiceDatabase
): Promise<void> => {
    const pool = new Pool({ connectionString: owner.databaseUrl })
    try {
        for (const table of ['services', 'environments', 'deployments']) {
            await pool.query(
                `CREATE TABLE public.${table} (id integer PRIMARY KEY, name text NOT NULL)`
            )
            await pool.query(
                `INSERT INTO public.${table} (id, name) VALUES (1, 'row-${table}')`
            )
        }
    } finally {
        await pool.end()
    }
}

const applyHealthBaseline = async (
    reader: ScratchServiceDatabase
): Promise<void> => {
    const pool = new Pool({ connectionString: reader.databaseUrl })
    try {
        await applyServiceMigrations({
            service: 'health',
            db: drizzle({ client: pool }),
            pool,
        })
    } finally {
        await pool.end()
    }
}

describe.skipIf(adminUrl === undefined)(
    'service database foreign tables (real Postgres)',
    () => {
        it('imports read-only foreign tables and re-runs as a no-op', async () => {
            if (adminUrl === undefined) {
                throw new Error(
                    'DEPLOYER_TEST_DATABASE_URL disappeared mid-run'
                )
            }
            const owner = await createScratchServiceDatabase(adminUrl)
            const reader = await createScratchServiceDatabase(adminUrl)
            let readerPool: Pool | null = null
            try {
                await seedOwnerTables(owner)
                await applyHealthBaseline(reader)

                await converge(reader, owner)

                readerPool = new Pool({ connectionString: reader.serviceUrl })
                const services = await readerPool.query(
                    'SELECT id, name FROM public.services ORDER BY id'
                )
                expect(services.rows).toEqual([{ id: 1, name: 'row-services' }])
                const environments = await readerPool.query(
                    'SELECT count(*)::int AS count FROM public.environments'
                )
                expect(environments.rows[0]).toMatchObject({ count: 1 })
                const deployments = await readerPool.query(
                    'SELECT count(*)::int AS count FROM public.deployments'
                )
                expect(deployments.rows[0]).toMatchObject({ count: 1 })

                // The mapping is read-only: the foreign table rejects a write.
                const failure = await readerPool
                    .query(
                        "INSERT INTO public.services (id, name) VALUES (2, 'nope')"
                    )
                    .then(
                        () => null,
                        (error: unknown) => error as { readonly code?: string }
                    )
                expect(['42501', '0A000']).toContain(failure?.code)

                // The relkind pre-check turns the second run into a no-op.
                await expect(converge(reader, owner)).resolves.toBeUndefined()
                const again = await readerPool.query(
                    'SELECT count(*)::int AS count FROM public.services'
                )
                expect(again.rows[0]).toMatchObject({ count: 1 })
            } finally {
                if (readerPool !== null) await readerPool.end()
                await Promise.allSettled([owner.drop(), reader.drop()])
            }
        })

        it('refuses to import over a real local table', async () => {
            if (adminUrl === undefined) {
                throw new Error(
                    'DEPLOYER_TEST_DATABASE_URL disappeared mid-run'
                )
            }
            const owner = await createScratchServiceDatabase(adminUrl)
            const reader = await createScratchServiceDatabase(adminUrl)
            const adminPool = new Pool({ connectionString: reader.databaseUrl })
            try {
                await seedOwnerTables(owner)
                await adminPool.query(
                    'CREATE TABLE public.services (id integer PRIMARY KEY)'
                )

                const failure = await converge(reader, owner).then(
                    () => null,
                    (error: unknown) => error
                )
                expect(failure).toBeInstanceOf(ServiceReleaseError)
                expect((failure as ServiceReleaseError).code).toBe(
                    'FOREIGN_TABLE_LOCAL_CONFLICT'
                )
                expect((failure as ServiceReleaseError).message).toContain(
                    'services'
                )
            } finally {
                await adminPool.end()
                await Promise.allSettled([owner.drop(), reader.drop()])
            }
        })
    }
)
