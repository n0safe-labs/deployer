import { describe, expect, it } from 'vitest'

import {
    branchCloneDisabledReason,
    branchConnectionRows,
    branchCreateDisabledReason,
    branchDeleteDisabledReason,
    branchExpiry,
    branchIsPreview,
    branchMetadataRows,
    branchMode,
    branchModeLabel,
    branchSourceDetail,
    branchSourceLabel,
    branchState,
    branchStatus,
    branchTtlSeconds,
    branchUsableMark,
    branchUsableSentence,
    defaultBranchSuffix,
    formatBranchTtl,
} from './branch-model'

const NOW = new Date('2026-12-09T12:00:00.000Z')

describe('branch statuses', () => {
    it('maps every status to an honest word and tone', () => {
        expect(branchStatus('creating')).toEqual({
            tone: 'motion',
            word: 'Creating',
        })
        expect(branchStatus('restoring')).toEqual({
            tone: 'motion',
            word: 'Restoring',
        })
        expect(branchStatus('ready')).toEqual({ tone: 'live', word: 'Ready' })
        expect(branchStatus('failed')).toEqual({
            tone: 'fault',
            word: 'Failed',
        })
        expect(branchStatus('expiring')).toEqual({
            tone: 'motion',
            word: 'Expiring',
        })
        expect(branchStatus('expired')).toEqual({
            tone: 'idle',
            word: 'Expired',
        })
        expect(branchStatus('deleting')).toEqual({
            tone: 'motion',
            word: 'Deleting',
        })
        expect(branchStatus('deleted')).toEqual({
            tone: 'idle',
            word: 'Deleted',
        })
    })

    it('never calls a ready row with a passed TTL ready', () => {
        expect(
            branchState(
                {
                    status: 'ready',
                    expiresAt: new Date('2026-12-09T11:00:00.000Z'),
                    usable: false,
                },
                NOW
            )
        ).toEqual({ tone: 'fault', word: 'Expiry passed' })
    })

    it('adds the countdown to a ready row that has a TTL', () => {
        expect(
            branchState(
                {
                    status: 'ready',
                    expiresAt: new Date('2026-12-09T14:00:00.000Z'),
                    usable: true,
                },
                NOW
            )
        ).toEqual({ tone: 'live', word: 'Ready · Expires in 2 h' })
    })
})

describe('expiry wording', () => {
    it('says no expiry when there is none', () => {
        expect(
            branchExpiry(
                { expiresAt: null, status: 'ready', usable: true },
                NOW
            )
        ).toEqual({ tone: 'idle', word: 'No expiry', detail: null })
    })

    it('counts down in a human unit', () => {
        expect(
            branchExpiry(
                {
                    expiresAt: new Date('2026-12-09T12:30:00.000Z'),
                    status: 'ready',
                    usable: true,
                },
                NOW
            )
        ).toMatchObject({ tone: 'idle', word: 'Expires in 30 min' })
        expect(formatBranchTtl(45)).toBe('45 s')
        expect(formatBranchTtl(3600)).toBe('1 h')
        expect(formatBranchTtl(7 * 24 * 60 * 60)).toBe('7 d')
    })

    it('reports a passed TTL as a fault, not as ready', () => {
        expect(
            branchExpiry(
                {
                    expiresAt: new Date('2026-12-09T11:00:00.000Z'),
                    status: 'ready',
                    usable: false,
                },
                NOW
            )
        ).toMatchObject({ tone: 'fault', word: 'Expiry passed' })
    })

    it('calls a swept row expired', () => {
        expect(
            branchExpiry(
                {
                    expiresAt: new Date('2026-12-09T11:00:00.000Z'),
                    status: 'expired',
                    usable: false,
                },
                NOW
            )
        ).toEqual({ tone: 'idle', word: 'Expired', detail: null })
    })
})

describe('mode wording', () => {
    it('names a live copy as a full data copy', () => {
        const live = branchMode('live')
        expect(live.label).toBe('Live copy')
        expect(live.phrase).toBe('Branch from live')
        expect(live.description).toContain('not a template or copy-on-write')
    })

    it('names a backup branch as an artifact restore', () => {
        expect(branchModeLabel('backup')).toBe('Backup restore')
        expect(branchMode('backup').description).toContain(
            'decrypts one completed backup artifact'
        )
    })

    it('explains the honest PITR refusal', () => {
        expect(branchMode('pitr').label).toBe('Point in time')
        expect(branchMode('pitr').description).toContain(
            'branch_source_unsupported'
        )
    })

    it('labels a clone as a clone, not as a plain live copy', () => {
        expect(branchSourceLabel({ mode: 'live', metadata: null })).toBe(
            'Live copy'
        )
        expect(
            branchSourceLabel({
                mode: 'live',
                metadata: { cloneOfBranchId: 'parent-id' },
            })
        ).toBe('Clone of a branch')
    })

    it('recognises a preview-owned branch from either signal', () => {
        expect(branchIsPreview({ createdBy: 'preview', metadata: null })).toBe(
            true
        )
        expect(
            branchIsPreview({ createdBy: 'user', metadata: { preview: true } })
        ).toBe(true)
        expect(
            branchIsPreview({ createdBy: null, metadata: { owner: 'preview' } })
        ).toBe(true)
        expect(
            branchIsPreview({ createdBy: 'user', metadata: { owner: 'user' } })
        ).toBe(false)
        expect(branchIsPreview({ createdBy: null, metadata: null })).toBe(false)
    })
})

describe('detail wording', () => {
    it('reports usable from the contract flag and never upgrades a passed TTL', () => {
        expect(branchUsableMark({ usable: true, status: 'ready' })).toEqual({
            tone: 'live',
            word: 'Usable',
        })
        expect(branchUsableMark({ usable: false, status: 'ready' })).toEqual({
            tone: 'fault',
            word: 'Not usable · expiry passed',
        })
        expect(branchUsableMark({ usable: false, status: 'failed' })).toEqual({
            tone: 'idle',
            word: 'Not usable',
        })
        expect(
            branchUsableSentence({ usable: true, status: 'ready' })
        ).toContain('Applications can connect')
        expect(
            branchUsableSentence({ usable: false, status: 'ready' })
        ).toContain('expiry has passed')
        expect(branchUsableSentence({ usable: false, status: 'failed' })).toBe(
            'Not usable: the branch status is failed.'
        )
    })

    it('describes where the branch came from', () => {
        expect(
            branchSourceDetail({
                mode: 'live',
                metadata: { cloneOfBranchId: 'parent-id' },
                sourceBackupExecutionId: null,
                pitrTargetAt: null,
            })
        ).toBe('Cloned from branch parent-id')
        expect(
            branchSourceDetail({
                mode: 'backup',
                metadata: null,
                sourceBackupExecutionId: 'exec-id',
                pitrTargetAt: null,
            })
        ).toBe('Restored from backup execution exec-id')
        expect(
            branchSourceDetail({
                mode: 'backup',
                metadata: null,
                sourceBackupExecutionId: null,
                pitrTargetAt: null,
            })
        ).toContain('decrypts one completed backup artifact')
        expect(
            branchSourceDetail({
                mode: 'pitr',
                metadata: null,
                sourceBackupExecutionId: null,
                pitrTargetAt: NOW,
            })
        ).toContain('Point-in-time target 2026-12-09T12:00:00.000Z')
        expect(
            branchSourceDetail({
                mode: 'live',
                metadata: null,
                sourceBackupExecutionId: null,
                pitrTargetAt: null,
            })
        ).toContain('not a template or copy-on-write')
    })

    it('lists a connection ref without any password field', () => {
        expect(branchConnectionRows(null)).toEqual([])
        const rows = branchConnectionRows({
            engine: 'postgres',
            host: 'db.internal',
            port: 5432,
            database: 'app_branch',
            username: 'app',
        })
        expect(rows).toEqual([
            { label: 'Engine', value: 'PostgreSQL' },
            { label: 'Host', value: 'db.internal', mono: true },
            { label: 'Port', value: '5432' },
            { label: 'Database', value: 'app_branch', mono: true },
            { label: 'Username', value: 'app', mono: true },
        ])
        expect(rows.some((row) => /pass/i.test(row.label))).toBe(false)
    })

    it('summarises metadata rows safely and in a stable order', () => {
        expect(branchMetadataRows(null)).toEqual([])
        expect(
            branchMetadataRows({
                owner: 'preview',
                preview: true,
                cloneOfBranchId: '11111111-1111-4111-8111-111111111111',
                attempts: 2,
                empty: null,
                password: 'hunter2',
                note: 'ok',
            })
        ).toEqual([
            { label: 'attempts', value: '2', mono: false },
            {
                label: 'Clone of branch',
                value: '11111111-1111-4111-8111-111111111111',
                mono: true,
            },
            { label: 'empty', value: '—', mono: false },
            { label: 'note', value: 'ok', mono: false },
            { label: 'Owner', value: 'preview', mono: false },
            { label: 'password', value: '[redacted]', mono: false },
            { label: 'Preview', value: 'Yes', mono: false },
        ])
        expect(
            branchMetadataRows({ password: 'hunter2' }).some((row) =>
                JSON.stringify(row).includes('hunter2')
            )
        ).toBe(false)
    })
})

describe('disabled reasons', () => {
    it('supports mysql/mariadb/mongodb live and backup branches', () => {
        for (const engine of ['mysql', 'mariadb', 'mongodb'] as const) {
            expect(
                branchCreateDisabledReason({
                    engine,
                    sourceStatus: 'running',
                    mode: 'live',
                    backupCount: 1,
                    pitrEnabled: false,
                })
            ).toBeNull()
            expect(
                branchCreateDisabledReason({
                    engine,
                    sourceStatus: 'running',
                    mode: 'backup',
                    backupCount: 1,
                    pitrEnabled: false,
                })
            ).toBeNull()
        }
    })

    it('refuses a Redis source with the typed engine refusal', () => {
        const reason = branchCreateDisabledReason({
            engine: 'redis',
            sourceStatus: 'running',
            mode: 'live',
            backupCount: 1,
            pitrEnabled: false,
        })
        expect(reason).toContain('engine_unsupported')
        expect(reason).toContain('redis')
    })

    it('refuses PITR branching with branch_source_unsupported naming engine/mode', () => {
        const reason = branchCreateDisabledReason({
            engine: 'mysql',
            sourceStatus: 'running',
            mode: 'pitr',
            backupCount: 0,
            pitrEnabled: false,
        })
        expect(reason).toContain('branch_source_unsupported')
        expect(reason).toContain('mysql')
        expect(reason).toContain('pitr')
    })

    it('refuses a stopped source', () => {
        expect(
            branchCreateDisabledReason({
                engine: 'postgres',
                sourceStatus: 'stopped',
                mode: 'live',
                backupCount: 0,
                pitrEnabled: false,
            })
        ).toContain('must be running')
    })

    it('refuses a backup branch with no artifact', () => {
        expect(
            branchCreateDisabledReason({
                engine: 'postgres',
                sourceStatus: 'running',
                mode: 'backup',
                backupCount: 0,
                pitrEnabled: false,
            })
        ).toContain('no completed backup artifact')
    })

    it('refuses PITR and says why, even when PITR is enabled', () => {
        expect(
            branchCreateDisabledReason({
                engine: 'postgres',
                sourceStatus: 'running',
                mode: 'pitr',
                backupCount: 0,
                pitrEnabled: false,
            })
        ).toContain('not enabled')
        expect(
            branchCreateDisabledReason({
                engine: 'postgres',
                sourceStatus: 'running',
                mode: 'pitr',
                backupCount: 0,
                pitrEnabled: true,
            })
        ).toContain('whole-instance volume')
    })

    it('allows a live or backup create when the source is ready', () => {
        expect(
            branchCreateDisabledReason({
                engine: 'postgres',
                sourceStatus: 'running',
                mode: 'live',
                backupCount: 0,
                pitrEnabled: false,
            })
        ).toBeNull()
        expect(
            branchCreateDisabledReason({
                engine: 'postgres',
                sourceStatus: 'running',
                mode: 'backup',
                backupCount: 1,
                pitrEnabled: false,
            })
        ).toBeNull()
    })
})

describe('action gates', () => {
    it('keeps delete closed while a restore is in flight', () => {
        expect(branchDeleteDisabledReason({ status: 'restoring' })).toContain(
            'Wait for the restore'
        )
        expect(branchDeleteDisabledReason({ status: 'deleted' })).toContain(
            'already deleted'
        )
        expect(branchDeleteDisabledReason({ status: 'failed' })).toBeNull()
        expect(branchDeleteDisabledReason({ status: 'ready' })).toBeNull()
    })

    it('keeps clone closed unless the branch is ready and usable', () => {
        expect(
            branchCloneDisabledReason({
                status: 'failed',
                usable: false,
                expiresAt: null,
            })
        ).toContain('Only a ready branch')
        expect(
            branchCloneDisabledReason({
                status: 'ready',
                usable: false,
                expiresAt: new Date('2026-12-09T11:00:00.000Z'),
            })
        ).toContain('passed its expiry')
        expect(
            branchCloneDisabledReason(
                {
                    status: 'ready',
                    usable: true,
                    expiresAt: null,
                },
                NOW
            )
        ).toBeNull()
    })
})

describe('dialog helpers', () => {
    it('maps a TTL choice to the contract value', () => {
        expect(branchTtlSeconds('none')).toBeUndefined()
        expect(branchTtlSeconds('3600')).toBe(3600)
        expect(branchTtlSeconds('604800')).toBe(604800)
    })

    it('produces a safe, bounded default suffix', () => {
        const suffix = defaultBranchSuffix(NOW)
        expect(suffix).toMatch(/^copy-[a-z0-9]+$/)
        expect(suffix.length).toBeLessThanOrEqual(40)
    })
})
