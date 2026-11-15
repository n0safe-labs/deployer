import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const tx = vi.hoisted((): { value: unknown } => ({ value: undefined }))

// The repository wraps `updateStatus` in a transaction; the guard itself is a WHERE fragment, so the
// transaction machinery is replaced by a pass-through that runs the body against a fake handle.
vi.mock('../../../core/database/runtime-db', () => ({
    runtimeDbOver: () => ({
        use: (fn: (value: never) => Promise<unknown>) =>
            Effect.promise(() => fn(tx.value as never)),
        transaction: (effect: Effect.Effect<unknown, unknown, unknown>) =>
            effect,
    }),
}))

import {
    DeploymentRepository,
    TERMINAL_DEPLOYMENT_STATUSES,
    deploymentNotTerminal,
} from './deployment.repository'

const dialect = new PgDialect()

/**
 * A stand-in for the Drizzle handle: it records every `.where(...)` fragment and returns whatever rows
 * the test decides, so a guarded UPDATE can be asserted without a database.
 */
function makeFakeDb(rows: unknown[]) {
    const where: unknown[] = []
    const chain = {
        update: () => chain,
        set: () => chain,
        where: (fragment: unknown) => {
            where.push(fragment)
            return chain
        },
        returning: () => Promise.resolve(rows),
        insert: () => chain,
        values: () => Promise.resolve(undefined),
    }
    return { db: chain, where }
}

const whereSql = (fragment: unknown) => dialect.sqlToQuery(fragment as never)

describe('DeploymentRepository — terminal state guards (DEPLOY-018)', () => {
    beforeEach(() => {
        tx.value = undefined
    })

    it('guards every status write with the non-terminal predicate only', () => {
        const query = whereSql(deploymentNotTerminal())

        expect(query.sql).toMatch(/not in/i)
        expect(query.params).toEqual([...TERMINAL_DEPLOYMENT_STATUSES])
        expect(TERMINAL_DEPLOYMENT_STATUSES).toEqual([
            'success',
            'failed',
            'cancelled',
        ])
    })

    it('refuses a status update for a row already in a terminal state', async () => {
        const fake = makeFakeDb([]) // 0 rows: the guard refused the transition
        tx.value = fake.db
        const repository = new DeploymentRepository({
            db: fake.db,
        } as never)

        const updated = await repository.updateStatus(
            '11111111-1111-4111-8111-111111111111',
            'success'
        )

        expect(updated).toBeNull()
        expect(fake.where).toHaveLength(1)
        const query = whereSql(fake.where[0])
        expect(query.sql).toMatch(/not in/i)
        expect(query.params).toContain('cancelled')
    })

    it('guards persistBuildArtifacts when it carries a status', async () => {
        const fake = makeFakeDb([])
        const repository = new DeploymentRepository({
            db: fake.db,
        } as never)

        const updated = await repository.persistBuildArtifacts(
            '11111111-1111-4111-8111-111111111111',
            { status: 'building', phase: 'building' }
        )

        expect(updated).toBeNull()
        expect(whereSql(fake.where[0]).sql).toMatch(/not in/i)
    })

    it('leaves metadata-only writes unguarded so a post-success probe can still record its result', async () => {
        const fake = makeFakeDb([])
        const repository = new DeploymentRepository({
            db: fake.db,
        } as never)

        await repository.persistBuildArtifacts(
            '11111111-1111-4111-8111-111111111111',
            { metadata: { stage: 'active' } }
        )

        expect(whereSql(fake.where[0]).sql).not.toMatch(/not in/i)
    })
})
