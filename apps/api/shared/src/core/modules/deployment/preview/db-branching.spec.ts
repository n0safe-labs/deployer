import { describe, expect, it } from 'vitest'

import {
    DATABASE_BRANCH_QUOTA_UNITS,
    planDatabaseBranch,
    previewDatabaseName,
    type DatabaseBranchBackup,
    type DatabaseBranchInput,
} from './db-branching'

const inputOf = (
    over: Partial<DatabaseBranchInput> = {}
): DatabaseBranchInput => ({
    runId: 'run-1',
    dependencyId: 'api-db',
    dependencyName: 'api-db',
    engine: 'postgres',
    strategy: 'create-empty',
    environment: 'preview',
    ...over,
})

const success = (
    id: string,
    finishedAt: string,
    storageKey: string | null = `s3://backups/${id}`
): DatabaseBranchBackup => ({
    id,
    status: 'succeeded',
    storageKey,
    startedAt: new Date('2026-01-01T00:00:00Z'),
    finishedAt: new Date(finishedAt),
})

const planOf = (over: Partial<DatabaseBranchInput>) => {
    const result = planDatabaseBranch(inputOf(over))
    if (!result.ok) {
        throw new Error(
            `expected a plan, got: ${result.issues.map((i) => `${i.code}: ${i.detail}`).join(' | ')}`
        )
    }
    return result.plan
}

const issuesOf = (over: Partial<DatabaseBranchInput>) => {
    const result = planDatabaseBranch(inputOf(over))
    if (result.ok) throw new Error('expected the branch to be refused')
    return result.issues
}

describe('planDatabaseBranch — reuse staging', () => {
    it('owns nothing, seeds nothing and links a DATABASE_URL ref', () => {
        const plan = planOf({
            strategy: 'reuse-staging',
            environment: 'staging',
        })

        expect(plan).toMatchObject({
            action: 'reuse',
            seed: 'none',
            databaseName: null,
            ownership: { owner: null, teardown: 'never' },
            source: { kind: 'staging' },
            quotaUnits: 0,
        })
        expect(plan.link).toEqual({
            envVar: 'DATABASE_URL',
            from: 'api-db',
            field: 'url',
        })
    })
})

describe('planDatabaseBranch — create', () => {
    it('creates an empty database owned by the run, with a stable name', () => {
        const plan = planOf({ strategy: 'create-empty' })

        expect(plan).toMatchObject({
            action: 'create',
            seed: 'none',
            ownership: { owner: 'run-1', teardown: 'on-run-destroy' },
            source: { kind: 'empty' },
            quotaUnits: DATABASE_BRANCH_QUOTA_UNITS['create-empty'],
        })
        expect(plan.databaseName).toBe(previewDatabaseName('run-1', 'api-db'))
        expect(plan.databaseName).toMatch(/^pv_apidb_[0-9a-f]{8}$/)
        // Same run + dependency → same database, so a redeploy reattaches.
        expect(planOf({ strategy: 'create-empty' }).databaseName).toBe(
            plan.databaseName
        )
        expect(
            planOf({ strategy: 'create-empty', runId: 'run-2' }).databaseName
        ).not.toBe(plan.databaseName)
    })

    it('leaves redis without a database name', () => {
        const plan = planOf({ strategy: 'create-empty', engine: 'redis' })
        expect(plan.databaseName).toBeNull()
    })

    it('seeds from a schema ref', () => {
        const plan = planOf({
            strategy: 'create-seeded',
            schema: { ref: 'schema://api' },
        })

        expect(plan).toMatchObject({
            action: 'create',
            seed: 'schema',
            source: { kind: 'schema', ref: 'schema://api' },
            quotaUnits: 2,
        })
    })

    it('refuses a seeded database with no schema ref', () => {
        expect(
            issuesOf({ strategy: 'create-seeded' }).map((i) => i.code)
        ).toEqual(['no_schema'])
    })
})

describe('planDatabaseBranch — restore latest backup', () => {
    it('picks the newest completed backup', () => {
        const plan = planOf({
            strategy: 'restore-latest-backup',
            backups: [
                success('old', '2026-01-02T00:00:00Z'),
                success('new', '2026-01-03T00:00:00Z'),
                {
                    id: 'failed',
                    status: 'failed',
                    storageKey: 's3://backups/failed',
                    startedAt: new Date('2026-01-04T00:00:00Z'),
                    finishedAt: new Date('2026-01-04T00:01:00Z'),
                },
            ],
        })

        expect(plan).toMatchObject({
            action: 'create',
            seed: 'latest-backup',
            source: {
                kind: 'backup',
                backupId: 'new',
                storageKey: 's3://backups/new',
            },
            quotaUnits: 3,
        })
    })

    it('skips a completed backup with no stored artifact and takes the next one', () => {
        const plan = planOf({
            strategy: 'restore-latest-backup',
            backups: [
                success('older', '2026-01-01T00:00:00Z'),
                success('empty', '2026-01-02T00:00:00Z', null),
            ],
        })

        expect(plan.source).toMatchObject({ kind: 'backup', backupId: 'older' })
    })

    it('refuses with no backup at all', () => {
        expect(
            issuesOf({ strategy: 'restore-latest-backup', backups: [] }).map(
                (i) => i.code
            )
        ).toEqual(['no_backup'])
    })

    it('refuses when every completed backup has no artifact', () => {
        expect(
            issuesOf({
                strategy: 'restore-latest-backup',
                backups: [success('empty', '2026-01-02T00:00:00Z', null)],
            }).map((i) => i.code)
        ).toEqual(['backup_not_restorable'])
    })
})

describe('planDatabaseBranch — refusals', () => {
    it('refuses production and environments outside the allow-list', () => {
        expect(
            issuesOf({
                strategy: 'create-empty',
                environment: 'production',
            }).map((i) => i.code)
        ).toEqual(['unsafe_environment'])

        expect(
            issuesOf({
                strategy: 'reuse-staging',
                environment: 'staging',
                allowedEnvironments: ['preview'],
            }).map((i) => i.code)
        ).toEqual(['unsafe_environment'])
    })

    it('refuses a branch over the quota budget', () => {
        expect(
            issuesOf({
                strategy: 'restore-latest-backup',
                backups: [success('b', '2026-01-02T00:00:00Z')],
                limits: { alreadyUsed: 2, maxQuotaUnits: 3 },
            }).map((i) => i.code)
        ).toEqual(['quota_exceeded'])

        expect(
            planOf({
                strategy: 'reuse-staging',
                environment: 'staging',
                limits: { alreadyUsed: 2, maxQuotaUnits: 2 },
            }).quotaUnits
        ).toBe(0)
    })
})
