import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect, Result } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ReleaseGateRepository } from './release-gate.repository'

function either<A, E, R>(effect: Effect.Effect<A, E, R>) {
    return Effect.map(effect.pipe(Effect.result), (result) =>
        Result.isFailure(result)
            ? { _tag: 'Left' as const, left: result.failure }
            : { _tag: 'Right' as const, right: result.success }
    )
}

const DEPLOYMENT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'

const dialect = new PgDialect()

function makeFakeDb(result: unknown, reject?: Error) {
    const calls = {
        select: [] as unknown[],
        from: [] as unknown[],
        innerJoin: [] as unknown[],
        where: [] as unknown[],
        orderBy: [] as unknown[],
        limit: [] as unknown[],
        insert: [] as unknown[],
        values: [] as unknown[],
        update: [] as unknown[],
        set: [] as unknown[],
        returning: [] as unknown[],
    }
    const chain: Record<string, unknown> = {}
    const recorder = (name: keyof typeof calls, terminal: boolean) =>
        vi.fn((...args: unknown[]) => {
            calls[name].push(...args)
            if (terminal && reject !== undefined) {
                return Promise.reject(reject)
            }
            return terminal ? Promise.resolve(result) : chain
        })
    for (const name of [
        'select',
        'from',
        'innerJoin',
        'where',
        'orderBy',
        'limit',
        'insert',
        'values',
        'update',
        'set',
        'returning',
    ] as const) {
        const terminal = name === 'limit' || name === 'returning'
        chain[name] = recorder(name, terminal)
    }
    const db = {
        select: chain.select,
        insert: chain.insert,
        update: chain.update,
    }
    return { db, calls }
}

function row(overrides: Record<string, unknown> = {}) {
    const now = new Date('2026-01-02T03:04:05.000Z')
    return {
        id: '44444444-4444-4444-8444-444444444444',
        organizationId: 'org-1',
        projectId: PROJECT_ID,
        deploymentId: DEPLOYMENT_ID,
        serviceId: SERVICE_ID,
        environment: 'production',
        status: 'passed',
        candidate: { host: 'candidate.internal', port: 8080 },
        checks: [
            {
                name: 'health',
                kind: 'http',
                status: 'passed',
                attempts: 1,
                durationMs: 2,
                startedAt: now.toISOString(),
                finishedAt: now.toISOString(),
                message: null,
                refusalCode: null,
                detail: { status: 200, timedOut: false, error: null },
            },
        ],
        refusalCode: null,
        error: null,
        startedAt: now,
        finishedAt: now,
        durationMs: 2,
        actorId: 'user-1',
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

describe('ReleaseGateRepository', () => {
    it('resolves deployment scope from deployments joined to services', async () => {
        const { db, calls } = makeFakeDb([
            {
                organizationId: 'org-1',
                projectId: PROJECT_ID,
                deploymentId: DEPLOYMENT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
                servicePort: 8080,
            },
        ])
        const repository = new ReleaseGateRepository.live({
            db,
        } as never)
        const scope = await Effect.runPromise(
            repository.findDeploymentScope(DEPLOYMENT_ID)
        )
        expect(scope).toEqual({
            organizationId: 'org-1',
            projectId: PROJECT_ID,
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            servicePort: 8080,
        })
        expect(calls.innerJoin).toHaveLength(2)
        expect(calls.limit).toEqual([1])
    })

    it('inserts a run and maps timestamps/checks for persistence', async () => {
        const stored = row({
            status: 'running',
            finishedAt: null,
            durationMs: null,
        })
        const { db, calls } = makeFakeDb([stored])
        const repository = new ReleaseGateRepository.live({
            db,
        } as never)
        const startedAt = new Date('2026-01-02T03:04:00.000Z')
        const run = await Effect.runPromise(
            repository.insertRun({
                id: stored.id,
                organizationId: 'org-1',
                projectId: PROJECT_ID,
                deploymentId: DEPLOYMENT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
                status: 'running',
                candidate: { host: 'candidate.internal', port: 8080 },
                checks: [],
                refusalCode: null,
                error: null,
                startedAt,
                finishedAt: null,
                durationMs: null,
                actorId: 'user-1',
            })
        )
        expect(calls.values[0]).toMatchObject({
            id: stored.id,
            organizationId: 'org-1',
            projectId: PROJECT_ID,
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            status: 'running',
            checks: [],
            startedAt,
            actorId: 'user-1',
        })
        expect(run).toMatchObject({
            id: stored.id,
            status: 'running',
            startedAt: '2026-01-02T03:04:05.000Z',
            finishedAt: null,
            checks: [{ name: 'health', status: 'passed' }],
        })
    })

    it('finishes a run scoped by id and organization, returning the mapped row', async () => {
        const finished = row({
            status: 'failed',
            refusalCode: 'smoke_checks_failed',
            error: 'boom',
        })
        const { db, calls } = makeFakeDb([finished])
        const repository = new ReleaseGateRepository.live({
            db,
        } as never)
        const finishedAt = new Date('2026-01-02T03:04:10.000Z')
        const run = await Effect.runPromise(
            repository.finishRun({
                id: finished.id,
                organizationId: 'org-1',
                status: 'failed',
                checks: finished.checks as never,
                refusalCode: 'smoke_checks_failed',
                error: 'boom',
                finishedAt,
                durationMs: 10,
            })
        )
        expect(calls.set[0]).toMatchObject({
            status: 'failed',
            refusalCode: 'smoke_checks_failed',
            error: 'boom',
            finishedAt,
            durationMs: 10,
        })
        expect(run).toMatchObject({
            id: finished.id,
            status: 'failed',
            finishedAt: '2026-01-02T03:04:05.000Z',
            refusalCode: 'smoke_checks_failed',
        })
    })

    it('scopes latest and list reads by organization and deployment', async () => {
        const stored = row()
        const { db, calls } = makeFakeDb([stored])
        const repository = new ReleaseGateRepository.live({
            db,
        } as never)
        const latest = await Effect.runPromise(
            repository.findLatestRun('org-1', DEPLOYMENT_ID)
        )
        expect(latest?.id).toBe(stored.id)
        const whereQuery = dialect.sqlToQuery(calls.where[0] as never)
        expect(whereQuery.sql).toContain('organization_id')
        expect(whereQuery.sql).toContain('deployment_id')
        expect(whereQuery.params).toEqual(['org-1', DEPLOYMENT_ID])

        const listed = await Effect.runPromise(
            repository.listRuns('org-1', DEPLOYMENT_ID, 7)
        )
        expect(listed).toHaveLength(1)
        expect(calls.limit).toContain(7)
    })

    it('maps database failures to typed ReleaseGateStorageFailed errors', async () => {
        const { db } = makeFakeDb([], new Error('database down'))
        const repository = new ReleaseGateRepository.live({
            db,
        } as never)
        const outcome = await Effect.runPromise(
            either(repository.findLatestRun('org-1', DEPLOYMENT_ID))
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'ReleaseGateStorageFailed',
            })
            expect(outcome.left.reason).toContain('database down')
        }
    })
})
