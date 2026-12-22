import { describe, expect, it } from 'vitest'

import {
    bffRetentionContract,
    bffRetentionPoliciesListContract,
    bffRetentionStatusContract,
    retentionPolicyInputSchema,
    retentionRunSchema,
} from './retention'

type ValidateFn = (
    input: unknown
) =>
    | Promise<{ issues?: unknown; value?: unknown }>
    | { issues?: unknown; value?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

function inputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        StandardSchemaLike | undefined
    if (schema === undefined)
        throw new Error('the contract declares no input schema')
    return schema
}

describe('bff retention contract', () => {
    it('mounts the policy, status, runs and enforcement procedures', () => {
        expect(Object.keys(bffRetentionContract)).toEqual(
            expect.arrayContaining([
                'policies',
                'status',
                'runs',
                'enforce',
                'dryRun',
            ])
        )
        expect(Object.keys(bffRetentionContract.policies)).toEqual(
            expect.arrayContaining(['list', 'get', 'upsert', 'delete'])
        )
        expect(Object.keys(bffRetentionContract.runs)).toEqual(['list'])
    })

    it('accepts the empty query on zero-input GET contracts', async () => {
        for (const contract of [
            bffRetentionPoliciesListContract,
            bffRetentionStatusContract,
        ]) {
            const result = await inputSchema(contract)['~standard'].validate({})
            expect(result).not.toHaveProperty('issues')
        }
    })

    it('validates policy limits and requires at least one limit', () => {
        expect(
            retentionPolicyInputSchema.parse({
                retentionDays: 30,
            })
        ).toEqual({ retentionDays: 30 })

        expect(
            retentionPolicyInputSchema.safeParse({ enabled: true }).success
        ).toBe(false)
        expect(
            retentionPolicyInputSchema.safeParse({ retentionDays: 0 }).success
        ).toBe(false)
        expect(
            retentionPolicyInputSchema.safeParse({ retentionDays: 3651 })
                .success
        ).toBe(false)
        expect(
            retentionPolicyInputSchema.safeParse({ maxBytes: 0 }).success
        ).toBe(false)
        expect(
            retentionPolicyInputSchema.safeParse({
                maxEntries: Number.MAX_SAFE_INTEGER + 1,
            }).success
        ).toBe(false)
        expect(
            retentionPolicyInputSchema.safeParse({
                maxBytes: Number.MAX_SAFE_INTEGER,
                maxEntries: 10,
            }).success
        ).toBe(true)
    })

    it('rejects mixing policyId with scope selection', () => {
        const enforce = bffRetentionContract.enforce['~orpc']
        const schema = enforce.inputSchemas?.[0] as StandardSchemaLike
        expect(
            schema['~standard'].validate({
                policyId: '11111111-1111-4111-8111-111111111111',
                projectId: '22222222-2222-4222-8222-222222222222',
            })
        ).toHaveProperty('issues')
        expect(
            schema['~standard'].validate({
                policyId: '11111111-1111-4111-8111-111111111111',
                batchSize: 100,
            })
        ).not.toHaveProperty('issues')
    })

    it('parses a refused dry-run ledger row with dependency evidence', () => {
        const run = retentionRunSchema.parse({
            id: '33333333-3333-4333-8333-333333333333',
            policyId: '11111111-1111-4111-8111-111111111111',
            organizationId: 'org-a',
            projectId: null,
            serviceId: null,
            scopeKey: 'org-a||',
            trigger: 'dry_run',
            status: 'refused',
            dryRun: true,
            cutoff: null,
            eligible: 0,
            eligibleBytes: 0,
            deleted: 0,
            archived: 0,
            batches: 0,
            checkpoint: null,
            error: 'retention_archive_unavailable: runtime-log-archive-sink',
            refusalCode: 'retention_archive_unavailable',
            dependency: 'runtime-log-archive-sink',
            notChecked: [],
            actorId: 'admin-1',
            startedAt: '2026-12-16T00:00:00.000Z',
            finishedAt: '2026-12-16T00:00:01.000Z',
        })
        expect(run.status).toBe('refused')
        expect(run.dependency).toBe('runtime-log-archive-sink')
    })
})
