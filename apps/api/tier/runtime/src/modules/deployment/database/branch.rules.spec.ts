import { describe, expect, it } from 'vitest'

import {
    DATABASE_BRANCH_MAX_PER_SOURCE,
    DATABASE_BRANCH_TTL_MAX_SECONDS,
} from '@deployer/runtime-contracts/modules/database/branching'

import {
    assertBranchBackup,
    assertBranchEngine,
    assertBranchQuota,
    assertBranchTransition,
    assertCloneSource,
    branchBackupRestoreCommand,
    branchCreateCommand,
    branchDatabaseNameMatchesRow,
    branchDropCommand,
    branchLiveCopyCommand,
    branchSweepIntervalSeconds,
    branchVerifyCommand,
    canTransitionBranch,
    deriveBranchDatabaseName,
    deriveBranchName,
    isBranchUsable,
    isSafeArtifactKey,
    isSafeBranchDatabaseName,
    normalizeBranchSegment,
    parseBranchDatabaseSize,
    planBranchExpiry,
    planBranchSource,
    planDatabaseBranch,
    quoteBranchDatabaseName,
    safeBranchError,
    type BranchPitrWindow,
} from './branch.rules'

const NOW = new Date('2026-12-09T12:00:00.000Z')

function pitrWindow(
    overrides: Partial<BranchPitrWindow> = {}
): BranchPitrWindow {
    return {
        enabled: true,
        recoverableFrom: new Date('2026-12-08T00:00:00.000Z'),
        recoverableTo: new Date('2026-12-09T00:00:00.000Z'),
        ...overrides,
    }
}

function plan(overrides: Record<string, unknown> = {}) {
    return planDatabaseBranch({
        sourceDatabaseId: '11111111-1111-4111-8111-111111111111',
        sourceName: 'shop-db',
        sourceDatabaseName: 'deployer',
        engine: 'postgres',
        suffix: 'pr-42',
        mode: 'live',
        now: NOW,
        activeBranches: 0,
        ...overrides,
    })
}

describe('branch names', () => {
    it('lowercases and dashes the segment', () => {
        expect(normalizeBranchSegment(' PR 42 / fix ')).toBe('pr-42-fix')
    })

    it('derives <source>-<suffix> with the suffix preserved', () => {
        const derived = deriveBranchName('Shop DB', 'PR 42')
        expect(derived).toEqual({ ok: true, value: 'shop-db-pr-42' })
    })

    it('bounds a long source so the result is at most 63 characters', () => {
        const derived = deriveBranchName('a'.repeat(90), 'release')
        expect(derived.ok).toBe(true)
        if (derived.ok) {
            expect(derived.value.length).toBeLessThanOrEqual(63)
            expect(derived.value.endsWith('-release')).toBe(true)
        }
    })

    it('refuses an empty or punctuation-only suffix', () => {
        expect(deriveBranchName('shop-db', '   ')).toMatchObject({
            ok: false,
            issue: { code: 'name_invalid' },
        })
        expect(deriveBranchName('shop-db', '!!!')).toMatchObject({
            ok: false,
            issue: { code: 'name_invalid' },
        })
    })

    it('derives a safe Postgres database name', () => {
        expect(deriveBranchDatabaseName('shop-db-pr-42')).toEqual({
            ok: true,
            value: 'br_shop_db_pr_42',
        })
        expect(isSafeBranchDatabaseName('br_shop_db_pr_42')).toBe(true)
        expect(isSafeBranchDatabaseName('br-shop-db')).toBe(false)
        expect(isSafeBranchDatabaseName('br_shop;drop')).toBe(false)
        expect(() => quoteBranchDatabaseName('br_shop;drop')).toThrow()
        expect(quoteBranchDatabaseName('br_shop_db')).toBe('"br_shop_db"')
    })

    it('refuses a branch name that cannot fit the br_ prefix without truncation', () => {
        expect(deriveBranchDatabaseName('a'.repeat(61))).toMatchObject({
            ok: false,
            issue: { code: 'database_name_unsafe' },
        })
        expect(deriveBranchDatabaseName('a'.repeat(60))).toEqual({
            ok: true,
            value: `br_${'a'.repeat(60)}`,
        })
    })

    it('refuses to drop a database the row name did not derive', () => {
        expect(
            branchDatabaseNameMatchesRow({
                name: 'shop-db-pr-42',
                databaseName: 'br_shop_db_pr_42',
            })
        ).toBe(true)
        expect(
            branchDatabaseNameMatchesRow({
                name: 'shop-db-pr-42',
                databaseName: 'some_other_database',
            })
        ).toBe(false)
    })
})

describe('branch status transitions', () => {
    const legal: readonly [string, string][] = [
        ['creating', 'restoring'],
        ['creating', 'failed'],
        ['restoring', 'ready'],
        ['restoring', 'failed'],
        ['ready', 'expiring'],
        ['ready', 'deleting'],
        ['failed', 'deleting'],
        ['expiring', 'expired'],
        ['expiring', 'failed'],
        ['expiring', 'deleting'],
        ['expired', 'deleting'],
        ['deleting', 'deleted'],
        ['deleting', 'failed'],
    ]

    it.each(legal)('allows %s → %s', (from, to) => {
        expect(canTransitionBranch(from as never, to as never)).toBe(true)
        expect(assertBranchTransition(from as never, to as never)).toEqual({
            ok: true,
            value: null,
        })
    })

    const illegal: readonly [string, string][] = [
        ['creating', 'ready'],
        ['creating', 'deleted'],
        ['restoring', 'expiring'],
        ['ready', 'expired'],
        ['failed', 'ready'],
        ['expired', 'ready'],
        ['deleting', 'ready'],
        ['deleted', 'deleting'],
    ]

    it.each(illegal)('refuses %s → %s', (from, to) => {
        expect(canTransitionBranch(from as never, to as never)).toBe(false)
        expect(
            assertBranchTransition(from as never, to as never)
        ).toMatchObject({ ok: false, issue: { code: 'invalid_transition' } })
    })

    it('never reports an expired ready row as usable', () => {
        expect(isBranchUsable({ status: 'ready', expiresAt: null }, NOW)).toBe(
            true
        )
        expect(
            isBranchUsable(
                {
                    status: 'ready',
                    expiresAt: new Date('2026-12-09T13:00:00.000Z'),
                },
                NOW
            )
        ).toBe(true)
        expect(
            isBranchUsable(
                {
                    status: 'ready',
                    expiresAt: new Date('2026-12-09T11:00:00.000Z'),
                },
                NOW
            )
        ).toBe(false)
        expect(
            isBranchUsable({ status: 'expired', expiresAt: null }, NOW)
        ).toBe(false)
        expect(isBranchUsable({ status: 'failed', expiresAt: null }, NOW)).toBe(
            false
        )
    })
})

describe('TTL and quota', () => {
    it('defaults to no expiry', () => {
        expect(planBranchExpiry(undefined, NOW)).toEqual({
            ok: true,
            value: { expiresAt: null },
        })
    })

    it('computes an expiry inside the bounds', () => {
        const result = planBranchExpiry(3600, NOW)
        expect(result).toEqual({
            ok: true,
            value: { expiresAt: new Date('2026-12-09T13:00:00.000Z') },
        })
    })

    it('refuses a TTL below the minimum, above the cap, or non-integer', () => {
        for (const ttl of [59, DATABASE_BRANCH_TTL_MAX_SECONDS + 1, 1.5]) {
            expect(planBranchExpiry(ttl, NOW)).toMatchObject({
                ok: false,
                issue: { code: 'ttl_out_of_bounds' },
            })
        }
    })

    it('refuses a branch when the per-source quota is reached', () => {
        expect(assertBranchQuota(DATABASE_BRANCH_MAX_PER_SOURCE - 1)).toEqual({
            ok: true,
            value: null,
        })
        expect(assertBranchQuota(DATABASE_BRANCH_MAX_PER_SOURCE)).toMatchObject(
            { ok: false, issue: { code: 'branch_limit_reached' } }
        )
    })
})

describe('engine gate', () => {
    it.each(['postgres', 'mysql', 'mariadb', 'mongodb'] as const)(
        'accepts %s with a real dump/restore adapter',
        (engine) => {
            expect(assertBranchEngine(engine)).toEqual({
                ok: true,
                value: null,
            })
        }
    )

    it('refuses redis explicitly naming the engine and capability', () => {
        const result = assertBranchEngine('redis')
        expect(result).toMatchObject({
            ok: false,
            issue: { code: 'engine_unsupported' },
        })
        if (!result.ok) {
            expect(result.issue.detail).toContain('redis')
            expect(result.issue.detail).toContain('branch')
        }
    })
})

describe('source modes', () => {
    it('accepts a live copy with no backup or PITR input', () => {
        expect(planBranchSource({ mode: 'live', engine: 'postgres' })).toEqual({
            ok: true,
            value: { kind: 'live' },
        })
    })

    it('refuses a live copy combined with backup or PITR input', () => {
        expect(
            planBranchSource({
                mode: 'live',
                engine: 'postgres',
                backupExecutionId: '22222222-2222-4222-8222-222222222222',
            })
        ).toMatchObject({
            ok: false,
            issue: { code: 'source_input_conflict' },
        })
        expect(
            planBranchSource({
                mode: 'live',
                engine: 'postgres',
                pitrTargetAt: NOW,
            })
        ).toMatchObject({
            ok: false,
            issue: { code: 'source_input_conflict' },
        })
    })

    it('accepts a backup request and leaves the artifact choice to the plan', () => {
        expect(
            planBranchSource({ mode: 'backup', engine: 'postgres' })
        ).toEqual({
            ok: true,
            value: { kind: 'backup', executionId: null },
        })
    })

    it('refuses a backup request combined with a clone or PITR target', () => {
        expect(
            planBranchSource({
                mode: 'backup',
                engine: 'postgres',
                cloneOfBranchId: '33333333-3333-4333-8333-333333333333',
            })
        ).toMatchObject({
            ok: false,
            issue: { code: 'source_input_conflict' },
        })
    })

    it('refuses PITR without a target', () => {
        expect(
            planBranchSource({
                mode: 'pitr',
                engine: 'postgres',
                pitr: pitrWindow(),
            })
        ).toMatchObject({
            ok: false,
            issue: { code: 'pitr_target_missing' },
        })
    })

    it('refuses PITR when the feature is disabled or has no window', () => {
        expect(
            planBranchSource({
                mode: 'pitr',
                engine: 'postgres',
                pitrTargetAt: NOW,
                pitr: pitrWindow({ enabled: false }),
            })
        ).toMatchObject({
            ok: false,
            issue: { code: 'pitr_unavailable' },
        })
        expect(
            planBranchSource({
                mode: 'pitr',
                engine: 'postgres',
                pitrTargetAt: NOW,
                pitr: pitrWindow({ recoverableFrom: null }),
            })
        ).toMatchObject({
            ok: false,
            issue: { code: 'pitr_unavailable' },
        })
    })

    it('refuses a PITR target outside the shipped recoverable window', () => {
        expect(
            planBranchSource({
                mode: 'pitr',
                engine: 'postgres',
                pitrTargetAt: new Date('2026-12-07T00:00:00.000Z'),
                pitr: pitrWindow(),
            })
        ).toMatchObject({
            ok: false,
            issue: { code: 'pitr_target_out_of_window' },
        })
    })

    it('refuses an in-window PITR request honestly: no logical branch target', () => {
        expect(
            planBranchSource({
                mode: 'pitr',
                engine: 'postgres',
                pitrTargetAt: new Date('2026-12-08T12:00:00.000Z'),
                pitr: pitrWindow(),
            })
        ).toMatchObject({
            ok: false,
            issue: { code: 'branch_source_unsupported' },
        })
    })
})

describe('backup artifacts', () => {
    const artifact = {
        id: '44444444-4444-4444-8444-444444444444',
        databaseId: '11111111-1111-4111-8111-111111111111',
        status: 'succeeded' as const,
        storageKey: 'db/exec.dbk',
        checksum: 'a'.repeat(64),
    }

    it('accepts a succeeded artifact of the same source', () => {
        expect(assertBranchBackup(artifact, artifact.databaseId)).toEqual({
            ok: true,
            value: {
                executionId: artifact.id,
                storageKey: artifact.storageKey,
                checksum: artifact.checksum,
            },
        })
    })

    it('refuses a missing artifact', () => {
        expect(assertBranchBackup(null, artifact.databaseId)).toMatchObject({
            ok: false,
            issue: { code: 'backup_missing' },
        })
    })

    it('refuses an artifact from another database', () => {
        expect(
            assertBranchBackup(
                { ...artifact, databaseId: 'another' },
                artifact.databaseId
            )
        ).toMatchObject({ ok: false, issue: { code: 'backup_not_owned' } })
    })

    it('refuses a running or failed execution', () => {
        for (const status of ['running', 'failed'] as const) {
            expect(
                assertBranchBackup({ ...artifact, status }, artifact.databaseId)
            ).toMatchObject({
                ok: false,
                issue: { code: 'backup_not_restorable' },
            })
        }
    })

    it('refuses an artifact without a key or checksum', () => {
        expect(
            assertBranchBackup(
                { ...artifact, storageKey: null },
                artifact.databaseId
            )
        ).toMatchObject({ ok: false, issue: { code: 'backup_not_restorable' } })
        expect(
            assertBranchBackup(
                { ...artifact, checksum: null },
                artifact.databaseId
            )
        ).toMatchObject({ ok: false, issue: { code: 'backup_not_restorable' } })
    })

    it('refuses a storage key that escapes the backup root', () => {
        for (const key of ['/etc/passwd', '../secret', 'a/../b', 'a//b']) {
            expect(isSafeArtifactKey(key)).toBe(false)
            expect(
                assertBranchBackup(
                    { ...artifact, storageKey: key },
                    artifact.databaseId
                )
            ).toMatchObject({
                ok: false,
                issue: { code: 'artifact_key_unsafe' },
            })
        }
        expect(isSafeArtifactKey('db/exec.dbk')).toBe(true)
    })
})

describe('clone sources', () => {
    const branch = {
        branchId: '55555555-5555-4555-8555-555555555555',
        name: 'shop-db-pr-42',
        databaseName: 'br_shop_db_pr_42',
        status: 'ready' as const,
        expiresAt: null,
    }

    it('accepts a ready, usable branch that owns its database name', () => {
        expect(assertCloneSource(branch, NOW)).toEqual({
            ok: true,
            value: branch,
        })
    })

    it('refuses a missing, failed, expired or name-mismatched branch', () => {
        expect(assertCloneSource(null, NOW)).toMatchObject({
            ok: false,
            issue: { code: 'branch_not_ready' },
        })
        expect(
            assertCloneSource({ ...branch, status: 'failed' }, NOW)
        ).toMatchObject({ ok: false, issue: { code: 'branch_not_ready' } })
        expect(
            assertCloneSource(
                {
                    ...branch,
                    expiresAt: new Date('2026-12-09T11:00:00.000Z'),
                },
                NOW
            )
        ).toMatchObject({ ok: false, issue: { code: 'branch_expired' } })
        expect(
            assertCloneSource({ ...branch, databaseName: 'someone_else' }, NOW)
        ).toMatchObject({
            ok: false,
            issue: { code: 'database_name_unsafe' },
        })
    })
})

describe('the create plan', () => {
    it('plans a live copy that dumps the container default database', () => {
        expect(plan()).toEqual({
            ok: true,
            value: {
                name: 'shop-db-pr-42',
                databaseName: 'br_shop_db_pr_42',
                engine: 'postgres',
                sourceDatabaseName: 'deployer',
                mode: 'live',
                expiresAt: null,
                sourceKind: 'live',
                copyFrom: 'container-default',
                backupArtifact: null,
                pitrTargetAt: null,
                cloneOfBranchId: null,
            },
        })
    })

    it('plans live and backup branches for mysql, mariadb and mongodb', () => {
        for (const engine of ['mysql', 'mariadb', 'mongodb'] as const) {
            const live = plan({ engine })
            expect(live).toMatchObject({
                ok: true,
                value: { engine, sourceKind: 'live' },
            })
            const artifact = {
                id: '44444444-4444-4444-8444-444444444444',
                databaseId: '11111111-1111-4111-8111-111111111111',
                status: 'succeeded' as const,
                storageKey: 'db/exec.dbk',
                checksum: 'a'.repeat(64),
            }
            expect(
                plan({ engine, mode: 'backup', backup: artifact })
            ).toMatchObject({
                ok: true,
                value: { engine, sourceKind: 'backup' },
            })
        }
    })

    it('refuses a PITR branch for a non-Postgres engine with the engine and mode named', () => {
        const result = plan({
            engine: 'mysql',
            mode: 'pitr',
            pitrTargetAt: NOW,
        })
        expect(result).toMatchObject({
            ok: false,
            issue: { code: 'branch_source_unsupported' },
        })
        if (!result.ok) {
            expect(result.issue.detail).toContain('mysql')
            expect(result.issue.detail).toContain('pitr')
        }
    })

    it('refuses a Redis engine before deriving anything', () => {
        expect(plan({ engine: 'redis' })).toMatchObject({
            ok: false,
            issue: { code: 'engine_unsupported' },
        })
    })

    it('refuses when the quota is already reached', () => {
        expect(
            plan({ activeBranches: DATABASE_BRANCH_MAX_PER_SOURCE })
        ).toMatchObject({
            ok: false,
            issue: { code: 'branch_limit_reached' },
        })
    })

    it('refuses a TTL outside the bounds', () => {
        expect(plan({ ttlSeconds: 5 })).toMatchObject({
            ok: false,
            issue: { code: 'ttl_out_of_bounds' },
        })
    })

    it('plans a backup restore and carries the artifact', () => {
        const artifact = {
            id: '44444444-4444-4444-8444-444444444444',
            databaseId: '11111111-1111-4111-8111-111111111111',
            status: 'succeeded' as const,
            storageKey: 'db/exec.dbk',
            checksum: 'a'.repeat(64),
        }
        expect(plan({ mode: 'backup', backup: artifact })).toEqual({
            ok: true,
            value: {
                name: 'shop-db-pr-42',
                databaseName: 'br_shop_db_pr_42',
                engine: 'postgres',
                sourceDatabaseName: 'deployer',
                mode: 'backup',
                expiresAt: null,
                sourceKind: 'backup',
                copyFrom: null,
                backupArtifact: {
                    executionId: artifact.id,
                    storageKey: artifact.storageKey,
                    checksum: artifact.checksum,
                },
                pitrTargetAt: null,
                cloneOfBranchId: null,
            },
        })
    })

    it('refuses a backup branch without a restorable artifact', () => {
        expect(plan({ mode: 'backup', backup: null })).toMatchObject({
            ok: false,
            issue: { code: 'backup_missing' },
        })
    })

    it('plans a clone of another branch', () => {
        const cloneSource = {
            branchId: '55555555-5555-4555-8555-555555555555',
            name: 'shop-db-parent',
            databaseName: 'br_shop_db_parent',
            status: 'ready' as const,
            expiresAt: null,
        }
        expect(plan({ cloneSource })).toEqual({
            ok: true,
            value: {
                name: 'shop-db-pr-42',
                databaseName: 'br_shop_db_pr_42',
                engine: 'postgres',
                sourceDatabaseName: 'br_shop_db_parent',
                mode: 'live',
                expiresAt: null,
                sourceKind: 'clone',
                copyFrom: { databaseName: 'br_shop_db_parent' },
                backupArtifact: null,
                pitrTargetAt: null,
                cloneOfBranchId: cloneSource.branchId,
            },
        })
    })

    it('refuses a clone of an expired branch', () => {
        expect(
            plan({
                cloneSource: {
                    branchId: '55555555-5555-4555-8555-555555555555',
                    name: 'shop-db-parent',
                    databaseName: 'br_shop_db_parent',
                    status: 'ready' as const,
                    expiresAt: new Date('2026-12-09T11:00:00.000Z'),
                },
            })
        ).toMatchObject({ ok: false, issue: { code: 'branch_expired' } })
    })

    it('refuses a PITR branch through the shipped window rules', () => {
        expect(
            plan({
                mode: 'pitr',
                pitrTargetAt: new Date('2026-12-08T12:00:00.000Z'),
                pitr: pitrWindow(),
            })
        ).toMatchObject({
            ok: false,
            issue: { code: 'branch_source_unsupported' },
        })
    })
})

describe('commands', () => {
    it('creates and drops with a quoted, strict identifier', () => {
        expect(branchCreateCommand('br_shop_db_pr_42').input).toBe(
            'CREATE DATABASE "br_shop_db_pr_42" TEMPLATE template0;'
        )
        expect(branchDropCommand('br_shop_db_pr_42').input).toContain(
            'pg_terminate_backend'
        )
        expect(branchDropCommand('br_shop_db_pr_42').input).toContain(
            'DROP DATABASE IF EXISTS "br_shop_db_pr_42" WITH (FORCE);'
        )
        expect(() =>
            branchCreateCommand('br_shop_db"; DROP DATABASE x')
        ).toThrow()
    })

    it('dumps and restores a live copy inside the source container', () => {
        const command = branchLiveCopyCommand(
            'container-default',
            'br_shop_db_pr_42'
        )
        const script = command.at(-1) ?? ''
        expect(script).toContain('pg_dump')
        expect(script).toContain('pg_restore')
        expect(script).toContain('"$POSTGRES_DB"')
        expect(script).toContain('"br_shop_db_pr_42"')
        expect(script).toContain('--exit-on-error')
    })

    it('dumps a named branch database for a clone', () => {
        const script =
            branchLiveCopyCommand(
                { databaseName: 'br_shop_db_parent' },
                'br_shop_db_clone'
            ).at(-1) ?? ''
        expect(script).toContain('"br_shop_db_parent"')
        expect(script).not.toContain('"$POSTGRES_DB"')
    })

    it('restores a backup artifact with exit-on-error and verifies the target', () => {
        const restore = branchBackupRestoreCommand('br_shop_db_pr_42')
        expect(restore.at(-1)).toContain('base64 -d')
        expect(restore.at(-1)).toContain('--exit-on-error')
        expect(restore.at(-1)).toContain('"br_shop_db_pr_42"')

        const verify = branchVerifyCommand('br_shop_db_pr_42')
        expect(verify.at(-1)).toContain('pg_database')
        expect(verify.at(-1)).toContain('pg_database_size')
        expect(verify.at(-1)).toContain('"br_shop_db_pr_42"')
    })

    it('builds real engine adapters for mysql, mariadb and mongodb', () => {
        const mysqlCreate = branchCreateCommand('br_shop_db', 'mysql')
        expect(mysqlCreate.cmd.at(-1)).toContain(
            'CREATE DATABASE IF NOT EXISTS'
        )
        expect(mysqlCreate.cmd.at(-1)).toContain('MYSQL_ROOT_PASSWORD')
        const mariaDrop = branchDropCommand('br_shop_db', 'mariadb')
        expect(mariaDrop.cmd.at(-1)).toContain('DROP DATABASE IF EXISTS')
        expect(mariaDrop.cmd.at(-1)).toContain('mariadb')
        const mongoLive = branchLiveCopyCommand(
            'container-default',
            'br_shop_db',
            { engine: 'mongodb' }
        )
        const mongoScript = mongoLive.at(-1) ?? ''
        expect(mongoScript).toContain('mongodump')
        expect(mongoScript).toContain('mongorestore')
        expect(mongoScript).toContain('MONGO_INITDB_DATABASE')
        expect(mongoScript).toContain('--nsFrom="$src.*"')
        const mongoRestore = branchBackupRestoreCommand('br_shop_db', {
            engine: 'mongodb',
            sourceDatabaseName: 'shop',
        })
        expect(mongoRestore.at(-1)).toContain('mongorestore')
        expect(mongoRestore.at(-1)).toContain('--nsFrom="shop.*"')
        const mongoVerify = branchVerifyCommand('br_shop_db', 'mongodb')
        expect(mongoVerify.at(-1)).toContain('getSiblingDB("br_shop_db")')
        const mysqlVerify = branchVerifyCommand('br_shop_db', 'mysql')
        expect(mysqlVerify.at(-1)).toContain('information_schema')
    })

    it('parses the size line and never invents a number', () => {
        expect(parseBranchDatabaseSize('1\n4096\n')).toBe(4096)
        expect(parseBranchDatabaseSize('')).toBeNull()
        expect(parseBranchDatabaseSize('not-a-number')).toBeNull()
    })

    it('redacts a credential-looking failure and bounds it', () => {
        const sentence = safeBranchError(
            'failed postgresql://deployer:secret@db:5432/x password=hunter2'
        )
        expect(sentence).not.toContain('secret')
        expect(sentence).not.toContain('hunter2')
        expect(safeBranchError('x'.repeat(2000)).length).toBe(500)
    })

    it('clamps the sweeper interval', () => {
        expect(branchSweepIntervalSeconds(undefined)).toBe(60)
        expect(branchSweepIntervalSeconds('')).toBe(60)
        expect(branchSweepIntervalSeconds('abc')).toBe(60)
        expect(branchSweepIntervalSeconds('1')).toBe(60)
        expect(branchSweepIntervalSeconds('120')).toBe(120)
        expect(branchSweepIntervalSeconds('999999')).toBe(3600)
    })
})
