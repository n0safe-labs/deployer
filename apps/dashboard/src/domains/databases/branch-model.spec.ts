import { describe, expect, it } from 'vitest'

import {
    branchCloneDisabledReason,
    branchCreateDisabledReason,
    branchDeleteDisabledReason,
    branchExpiry,
    branchIsPreview,
    branchMode,
    branchModeLabel,
    branchSourceLabel,
    branchState,
    branchStatus,
    branchTtlSeconds,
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

describe('disabled reasons', () => {
    it('refuses a non-Postgres source', () => {
        expect(
            branchCreateDisabledReason({
                engine: 'mysql',
                sourceStatus: 'running',
                mode: 'live',
                backupCount: 1,
                pitrEnabled: false,
            })
        ).toContain('Postgres databases only')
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
