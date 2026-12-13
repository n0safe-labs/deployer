import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    deploymentRollbacks,
    deployments,
    environmentPromotions,
} from '@deployer/nest-schema/global/runtime/deployment'
import { deploymentQueueJobs } from '@deployer/nest-schema/global/runtime/deployment-queue'
import { localEventOutbox } from '@deployer/nest-schema/global/runtime/runtime'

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
    deploymentClaimedBy,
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
        tx.value = fake.db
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
        tx.value = fake.db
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

describe('DeploymentRepository — queue claim ownership (DEPLOY-019)', () => {
    beforeEach(() => {
        tx.value = undefined
    })

    it('turns a lock token into a metadata CAS on the owning attempt', () => {
        const query = whereSql(deploymentClaimedBy('lock-attempt-1'))

        expect(query.sql).toMatch(/queueClaim/)
        expect(query.sql).toMatch(/lockToken/)
        expect(query.params).toContain('lock-attempt-1')
    })

    it('CASes a failure write on the claim: the late attempt matches 0 rows, so the retry keeps building', async () => {
        // The row is owned by attempt 2 (`queueClaim.lockToken = 'lock-attempt-2'`), so attempt 1's guarded
        // UPDATE matches nothing and the repository reports a refused write.
        const fake = makeFakeDb([])
        tx.value = fake.db
        const repository = new DeploymentRepository({
            db: fake.db,
        } as never)

        const updated = await repository.updateStatus(
            '11111111-1111-4111-8111-111111111111',
            'failed',
            { stage: 'failed' },
            deploymentClaimedBy('lock-attempt-1')
        )

        expect(updated).toBeNull()
        expect(fake.where).toHaveLength(1)
        const query = whereSql(fake.where[0])
        expect(query.sql).toMatch(/not in/i)
        expect(query.sql).toMatch(/queueClaim/)
        expect(query.params).toContain('lock-attempt-1')
    })

    it('CASes the retrying metadata write on the same claim', async () => {
        const fake = makeFakeDb([])
        const repository = new DeploymentRepository({
            db: fake.db,
        } as never)

        await repository.updateMetadata(
            '11111111-1111-4111-8111-111111111111',
            { stage: 'building' },
            deploymentClaimedBy('lock-attempt-1')
        )

        const query = whereSql(fake.where[0])
        expect(query.sql).toMatch(/queueClaim/)
        expect(query.params).toContain('lock-attempt-1')
    })
})

describe('DeploymentRepository — release artifact digest (DEPLOY-005)', () => {
    it('writes the digest to image_digest as well as the release manifest', async () => {
        let assigned: Record<string, unknown> | undefined
        type FakeChain = {
            select: (fields: unknown) => FakeChain
            from: (table: unknown) => FakeChain
            where: (fragment: unknown) => FakeChain
            limit: (count: number) => Promise<{ releaseManifest: unknown }[]>
            update: (table: unknown) => FakeChain
            set: (values: Record<string, unknown>) => FakeChain
        }
        const chain = {} as FakeChain
        Object.assign(chain, {
            select: () => chain,
            from: () => chain,
            where: () => chain,
            limit: () =>
                Promise.resolve([{ releaseManifest: { planHash: 'h' } }]),
            update: () => chain,
            set: (values: Record<string, unknown>) => {
                assigned = values
                return chain
            },
        })
        tx.value = chain
        const repository = new DeploymentRepository({ db: chain } as never)

        await repository.recordReleaseArtifact(
            '11111111-1111-4111-8111-111111111111',
            {
                image: `ghcr.io/acme/app@sha256:${'a'.repeat(64)}`,
                digest: `sha256:${'a'.repeat(64)}`,
                recordedAt: '2026-11-18T00:00:00.000Z',
            }
        )

        expect(assigned).toEqual({
            releaseManifest: {
                planHash: 'h',
                artifact: {
                    image: `ghcr.io/acme/app@sha256:${'a'.repeat(64)}`,
                    digest: `sha256:${'a'.repeat(64)}`,
                    recordedAt: '2026-11-18T00:00:00.000Z',
                },
            },
            imageDigest: `sha256:${'a'.repeat(64)}`,
            updatedAt: expect.any(Date),
        })
    })
})

describe('DeploymentRepository — environment promotion ledger', () => {
    it('inserts one row with the promotion outcome and both deployment ids', async () => {
        let insertedTable: unknown
        let insertedValues: Record<string, unknown> | undefined
        type FakeChain = {
            insert: (table: unknown) => FakeChain
            values: (values: Record<string, unknown>) => Promise<void>
        }
        const chain = {} as FakeChain
        Object.assign(chain, {
            insert: (table: unknown) => {
                insertedTable = table
                return chain
            },
            values: (values: Record<string, unknown>) => {
                insertedValues = values
                return Promise.resolve()
            },
        })
        const repository = new DeploymentRepository({ db: chain } as never)

        await repository.recordEnvironmentPromotion({
            sourceEnvironmentId: '11111111-1111-4111-8111-111111111111',
            targetEnvironmentId: '22222222-2222-4222-8222-222222222222',
            serviceId: '33333333-3333-4333-8333-333333333333',
            status: 'pending',
            promotedBy: 'user-1',
            sourceDeploymentId: '44444444-4444-4444-8444-444444444444',
            targetDeploymentId: '55555555-5555-4555-8555-555555555555',
            metadata: { reason: 'rehearsal', approvalRequired: true },
        })

        expect(insertedTable).toBe(environmentPromotions)
        expect(insertedValues).toEqual({
            sourceEnvironmentId: '11111111-1111-4111-8111-111111111111',
            targetEnvironmentId: '22222222-2222-4222-8222-222222222222',
            serviceId: '33333333-3333-4333-8333-333333333333',
            status: 'pending',
            promotedBy: 'user-1',
            sourceDeploymentId: '44444444-4444-4444-8444-444444444444',
            targetDeploymentId: '55555555-5555-4555-8555-555555555555',
            metadata: { reason: 'rehearsal', approvalRequired: true },
        })
    })
})

describe('DeploymentRepository — rollback history', () => {
    it('lists ledger rows that involve the deployment in either direction, newest first', async () => {
        const where: unknown[] = []
        const orderBy: unknown[] = []
        type FakeSelect = {
            select: () => FakeSelect
            from: () => FakeSelect
            where: (fragment: unknown) => FakeSelect
            orderBy: (fragment: unknown) => Promise<unknown[]>
        }
        const chain = {} as FakeSelect
        Object.assign(chain, {
            select: () => chain,
            from: () => chain,
            where: (fragment: unknown) => {
                where.push(fragment)
                return chain
            },
            orderBy: (fragment: unknown) => {
                orderBy.push(fragment)
                return Promise.resolve([])
            },
        })
        const repository = new DeploymentRepository({ db: chain } as never)
        const deploymentId = '11111111-1111-4111-8111-111111111111'

        await repository.findRollbacks(deploymentId)

        // The dashboard copy says the ledger "involves" the deployment: both the attempt it
        // rolled back FROM and the attempt it rolled back TO match.
        const filter = dialect.sqlToQuery(where[0] as never)
        expect(filter.sql).toMatch(/from_deployment_id/i)
        expect(filter.sql).toMatch(/to_deployment_id/i)
        expect(filter.sql).toMatch(/\bor\b/i)
        expect(filter.params).toEqual([deploymentId, deploymentId])

        const order = dialect.sqlToQuery(orderBy[0] as never)
        expect(order.sql).toMatch(/created_at"?\s+desc/i)
    })
})

describe('DeploymentRepository — atomic rollback attempt', () => {
    it('inserts the deployment, outbox, ledger and queue job in one transaction', async () => {
        const deploymentId = '11111111-1111-4111-8111-111111111111'
        const rollbackId = '22222222-2222-4222-8222-222222222222'
        const fromDeploymentId = '33333333-3333-4333-8333-333333333333'
        const createdAt = new Date('2026-12-08T10:00:00.000Z')
        const deploymentRow = {
            id: deploymentId,
            serviceId: '44444444-4444-4444-8444-444444444444',
            triggeredBy: 'user-1',
            status: 'queued',
            environment: 'production',
            environmentId: null,
            sourceType: 'github',
            sourceConfig: null,
            releaseManifest: { planHash: 'h' },
            metadata: { rollbackFrom: fromDeploymentId },
            createdAt,
            updatedAt: createdAt,
        }
        const rollbackRow = {
            id: rollbackId,
            fromDeploymentId,
            toDeploymentId: deploymentId,
            triggeredBy: 'user-1',
            status: 'pending',
            reason: 'operator asked',
            startedAt: null,
            completedAt: null,
            failedAt: null,
            errorMessage: null,
            metadata: { targetDeploymentId: deploymentId },
            createdAt,
            updatedAt: createdAt,
        }
        const jobPayload = {
            deploymentId,
            serviceId: '44444444-4444-4444-8444-444444444444',
            projectId: '55555555-5555-4555-8555-555555555555',
            environment: 'production' as const,
            context: {
                rollbackId,
                fromDeploymentId,
                targetDeploymentId: deploymentId,
            },
        }
        const jobRow = {
            id: '66666666-6666-4666-8666-666666666666',
            type: 'rollback',
            status: 'queued',
            idempotencyKey: `rollback:${rollbackId}`,
            workerId: null,
            lockToken: null,
            payload: jobPayload,
            attempts: 0,
            maxAttempts: 5,
            availableAt: createdAt,
            lastHeartbeatAt: null,
            leaseExpiresAt: null,
            connectivityStatus: null,
            startedAt: null,
            completedAt: null,
            lastError: null,
            metadata: {
                reason: 'deployment_rollback',
                source: 'deployment.rollback',
            },
            createdAt,
            updatedAt: createdAt,
        }

        const inserted: { table: unknown; values: Record<string, unknown> }[] =
            []
        let currentTable: unknown
        type FakeTx = {
            select: (fields: unknown) => FakeTx
            from: (table: unknown) => FakeTx
            where: (fragment: unknown) => FakeTx
            limit: (count: number) => Promise<{ id: string }[]>
            insert: (table: unknown) => FakeTx
            values: (values: Record<string, unknown>) => FakeTx
            returning: () => Promise<unknown[]>
        }
        const chain = {} as FakeTx
        Object.assign(chain, {
            select: () => chain,
            from: () => chain,
            where: () => chain,
            limit: () => Promise.resolve([{ id: deploymentRow.serviceId }]),
            insert: (table: unknown) => {
                currentTable = table
                return chain
            },
            values: (values: Record<string, unknown>) => {
                inserted.push({ table: currentTable, values })
                return chain
            },
            returning: () => {
                if (currentTable === deployments)
                    return Promise.resolve([deploymentRow])
                if (currentTable === deploymentRollbacks)
                    return Promise.resolve([rollbackRow])
                if (currentTable === deploymentQueueJobs)
                    return Promise.resolve([jobRow])
                return Promise.resolve([])
            },
        })
        tx.value = chain
        const repository = new DeploymentRepository({ db: chain } as never)

        const result = await repository.createRollbackAttempt({
            deployment: {
                id: deploymentId,
                serviceId: deploymentRow.serviceId,
                triggeredBy: 'user-1',
                environment: 'production',
                sourceType: 'github',
                metadata: { rollbackFrom: fromDeploymentId },
            },
            rollback: {
                id: rollbackId,
                fromDeploymentId,
                toDeploymentId: deploymentId,
                triggeredBy: 'user-1',
                reason: 'operator asked',
                metadata: { targetDeploymentId: deploymentId },
            },
            job: {
                idempotencyKey: `rollback:${rollbackId}`,
                payload: jobPayload,
                maxAttempts: 5,
                metadata: {
                    reason: 'deployment_rollback',
                    source: 'deployment.rollback',
                },
            },
        })

        expect(inserted.map((entry) => entry.table)).toEqual([
            deployments,
            localEventOutbox,
            deploymentRollbacks,
            deploymentQueueJobs,
        ])
        const outbox = inserted[1]
        const ledger = inserted[2]
        const queueJob = inserted[3]
        expect(outbox?.values.topic).toBe('deployment.created')
        expect(ledger?.values).toEqual(
            expect.objectContaining({
                id: rollbackId,
                fromDeploymentId,
                toDeploymentId: deploymentId,
                status: 'pending',
                reason: 'operator asked',
                metadata: { targetDeploymentId: deploymentId },
            })
        )
        expect(queueJob?.values).toEqual(
            expect.objectContaining({
                type: 'rollback',
                idempotencyKey: `rollback:${rollbackId}`,
                payload: jobPayload,
                deploymentId,
                projectId: jobPayload.projectId,
                maxAttempts: 5,
                metadata: {
                    reason: 'deployment_rollback',
                    source: 'deployment.rollback',
                },
            })
        )
        expect(result.deployment.id).toBe(deploymentId)
        expect(result.rollback.id).toBe(rollbackId)
        expect(result.job).toEqual(
            expect.objectContaining({
                id: jobRow.id,
                type: 'rollback',
                idempotencyKey: `rollback:${rollbackId}`,
                payload: jobPayload,
            })
        )
    })
})
