import { randomUUID } from 'node:crypto'

import { eq, sql } from 'drizzle-orm'
import { Effect, Exit, Fiber } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { DEFAULT_ORGANIZATION_ID } from '@deployer/schema/global/identity/index'
import { projects, services } from '@deployer/schema/global/project/deployment'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { localEventOutbox } from '@deployer/schema/global/runtime/runtime'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    DatabasePort,
    databaseTransaction,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { createAuthenticatedSession } from '@deployer/shared/e2e-harness/authenticated-session'

import { getSharedApiRuntimeContext } from '@/e2e/runtime'
import { DeploymentRepository } from '@/modules/deployment/repositories/deployment.repository'

/**
 * Transactions against a REAL Postgres: commit, rollback, cancellation of a running statement, and the
 * deployment repository's change-plus-outbox writes that now run through them.
 *
 * A fake database proves the statement order (see `storage.spec.ts`); only a server can prove what this
 * layer exists for: that a rolled-back write is really gone, and that interrupting a fiber stops the
 * query on the server instead of leaving it running on an orphaned connection.
 */
describe('Effect database e2e: transactions and cancellation', () => {
    let database: DatabaseShape
    let repository: DeploymentRepository
    let serviceId: string
    const probe = `tx_probe_${randomUUID().replaceAll('-', '')}`

    const withDb = <A, E>(
        effect: Effect.Effect<A, E, DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(Effect.provideService(DatabasePort, database))
        )

    beforeAll(async () => {
        const context = await getSharedApiRuntimeContext()
        const global = context.serviceMapper.get(
            GlobalDatabaseService
        ) as unknown as GlobalDatabaseServiceShape
        database = { db: global.db }
        repository = context.serviceMapper.get(DeploymentRepository)

        const owner = await createAuthenticatedSession(context, {
            role: 'admin',
        })
        const [project] = await Effect.runPromise(
            database.db
                .insert(projects)
                .values({
                    organizationId: DEFAULT_ORGANIZATION_ID,
                    name: `e2e-tx-${randomUUID()}`,
                    description: 'transactions e2e',
                    baseDomain: 'e2e.example.test',
                    ownerId: owner.userId,
                })
                .returning()
        )
        if (project === undefined) throw new Error('failed to seed the project')
        const [service] = await Effect.runPromise(
            database.db
                .insert(services)
                .values({
                    organizationId: DEFAULT_ORGANIZATION_ID,
                    projectId: project.id,
                    name: 'tx-service',
                    description: 'transactions e2e',
                    type: 'application' as const,
                    providerId: 'artifact-bundle' as const,
                    builderId: 'manual' as const,
                    port: 3000,
                    healthCheckPath: '/health',
                })
                .returning()
        )
        if (service === undefined) throw new Error('failed to seed the service')
        serviceId = service.id

        await Effect.runPromise(
            database.db.execute(
                sql.raw(`create table ${probe} (id text primary key)`)
            )
        )
    }, 120_000)

    afterAll(async () => {
        await Effect.runPromise(
            database.db.execute(sql.raw(`drop table if exists ${probe}`))
        )
    })

    const countProbe = async () =>
        Number(
            (
                await Effect.runPromise(
                    database.db.execute<{ n: number }>(
                        sql.raw(`select count(*)::int as n from ${probe}`),
                        'objects'
                    )
                )
            )[0]?.n
        )

    it("commits a transaction's writes together", async () => {
        await withDb(
            Effect.gen(function* () {
                const db = yield* DatabasePort
                yield* databaseTransaction(db, (tx) =>
                    Effect.gen(function* () {
                        yield* tx.execute(
                            sql.raw(`insert into ${probe} values ('a')`)
                        )
                        yield* tx.execute(
                            sql.raw(`insert into ${probe} values ('b')`)
                        )
                    })
                )
            })
        )
        expect(await countProbe()).toBe(2)
    })

    it('rolls every write back when the body fails', async () => {
        const before = await countProbe()
        const exit = await withDb(
            Effect.gen(function* () {
                const db = yield* DatabasePort
                return yield* Effect.exit(
                    databaseTransaction(db, (tx) =>
                        Effect.gen(function* () {
                            yield* tx.execute(
                                sql.raw(`insert into ${probe} values ('c')`)
                            )
                            return yield* Effect.fail('abort')
                        })
                    )
                )
            })
        )
        expect(Exit.isFailure(exit)).toBe(true)
        expect(await countProbe()).toBe(before)
    })

    it('stops a 30 s statement on the server within a second of interrupting the fiber', async () => {
        const before = await countProbe()

        const elapsed = await withDb(
            Effect.gen(function* () {
                const db = yield* DatabasePort
                const fiber = yield* Effect.forkChild(
                    databaseTransaction(db, (tx) =>
                        Effect.gen(function* () {
                            yield* tx.execute(
                                sql.raw(`insert into ${probe} values ('d')`)
                            )
                            yield* tx.execute(sql`select pg_sleep(30)`)
                        })
                    )
                )
                yield* Effect.sleep('300 millis')
                const interruptedAt = Date.now()
                yield* Fiber.interrupt(fiber)
                return Date.now() - interruptedAt
            })
        )

        expect(elapsed).toBeLessThan(1000)

        // Nothing is still running that sleep, and the transaction's insert was rolled back.
        await new Promise((resolve) => setTimeout(resolve, 200))
        const running = await Effect.runPromise(
            database.db.execute<{ n: number }>(
                sql`select count(*)::int as n from pg_stat_activity where query like '%pg_sleep(30)%' and pid <> pg_backend_pid() and state = 'active'`,
                'objects'
            )
        )
        expect(Number(running[0]?.n)).toBe(0)
        expect(await countProbe()).toBe(before)
    }, 30_000)

    it('writes a deployment and its outbox event together, and removes both consistently', async () => {
        const created = await Effect.runPromise(
            repository.create({
                serviceId,
                triggeredBy: null,
                environment: 'production',
                sourceType: 'upload',
            } as never)
        )

        const outbox = async (topic: string) =>
            (
                await Effect.runPromise(
                    database.db
                        .select()
                        .from(localEventOutbox)
                        .where(eq(localEventOutbox.topic, topic))
                )
            ).filter((event) =>
                JSON.stringify(event.payload).includes(created.id)
            )
        expect(await outbox('deployment.created')).toHaveLength(1)

        const updated = await Effect.runPromise(
            repository.updateStatus(created.id, 'building')
        )
        expect(updated?.status).toBe('building')
        expect(await outbox('deployment.status.updated')).toHaveLength(1)

        await Effect.runPromise(repository.delete(created.id))
        expect(
            await Effect.runPromise(
                database.db
                    .select()
                    .from(deployments)
                    .where(eq(deployments.id, created.id))
            )
        ).toHaveLength(0)
        expect(await outbox('deployment.deleted')).toHaveLength(1)
    }, 30_000)
})
