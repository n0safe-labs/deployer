import { describe, expect, it } from 'vitest'

import type { BackupsItem } from '@deployer/bff-contracts'

import {
    backupArchiveCounts,
    backupCopySpread,
    backupEncryptionStatus,
    backupNeedsCopy,
    backupReadSource,
    backupRemoteStatus,
    backupStatus,
    copySourceLabel,
    copySpreadSummary,
    drillDetail,
    drillStatus,
    encryptionKeyStatus,
    lastCompletedBackup,
    shortChecksum,
    sortBackupsNewestFirst,
    sourceDestinationLabel,
} from './model'

const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

const remoteState = (
    status: BackupsItem['remote']['status'] = 'not-configured',
    uploadedAt: string | null = null
): BackupsItem['remote'] => ({
    status,
    destination: status === 'not-configured' ? null : 's3://bucket/prefix',
    objectKey: null,
    uploadedAt,
    sizeBytes: null,
    etag: null,
    error: status === 'failed' ? 'boom' : null,
})

const backup = (
    id: string,
    createdAt: string,
    status: BackupsItem['status'] = 'completed',
    sizeBytes = 100,
    overrides: Partial<BackupsItem> = {}
): BackupsItem => ({
    id,
    createdAt,
    sizeBytes,
    database: 'deployer',
    format: 'custom',
    status,
    error: status === 'failed' ? 'boom' : null,
    sha256: status === 'completed' ? SHA : null,
    encryption: {
        status: 'unencrypted',
        algorithm: null,
        version: null,
        keyVersion: null,
        kdfVersion: null,
    },
    lastDrill: null,
    source: 'local',
    sourceDestination: null,
    remote: remoteState(),
    secondary: remoteState(),
    ...overrides,
})

describe('the backups screen model', () => {
    it('says completed, failed and creating in the table vocabulary', () => {
        expect(backupStatus('completed')).toEqual({
            tone: 'live',
            word: 'Completed',
        })
        expect(backupStatus('failed').tone).toBe('fault')
        expect(backupStatus('creating').tone).toBe('motion')
    })

    it('sorts newest first and finds the newest completed backup, not a failed one', () => {
        const rows = [
            backup('a', '2026-01-01T00:00:00.000Z'),
            backup('c', '2026-01-03T00:00:00.000Z', 'failed'),
            backup('b', '2026-01-02T00:00:00.000Z'),
        ]
        expect(sortBackupsNewestFirst(rows).map((row) => row.id)).toEqual([
            'c',
            'b',
            'a',
        ])
        expect(lastCompletedBackup(rows)?.id).toBe('b')
        expect(lastCompletedBackup([])).toBeNull()
    })

    it('counts only completed local archives on disk and names remote-only rows', () => {
        const rows = [
            backup('a', '', 'completed', 100),
            backup('b', '', 'completed', 23),
            backup('c', '', 'completed', 500, {
                source: 'remote',
                sourceDestination: 'primary',
            }),
            backup('d', '', 'failed', 900),
        ]
        expect(backupArchiveCounts(rows)).toEqual({
            completed: 3,
            local: 2,
            localBytes: 123,
            remoteOnly: 1,
            failed: 1,
        })
        expect(shortChecksum(SHA)).toBe(SHA.slice(0, 12))
        expect(shortChecksum(null)).toBe('—')
    })

    it('describes encryption state without pretending unencrypted is encrypted', () => {
        expect(
            backupEncryptionStatus({
                status: 'encrypted',
                algorithm: 'aes-256-gcm',
                version: 1,
                keyVersion: 1,
                kdfVersion: 1,
            })
        ).toEqual({ tone: 'live', word: 'Encrypted (KDF)' })
        expect(
            backupEncryptionStatus({
                status: 'unencrypted',
                algorithm: null,
                version: null,
                keyVersion: null,
                kdfVersion: null,
            }).word
        ).toBe('Unencrypted')
        expect(
            encryptionKeyStatus({
                configured: false,
                misconfigured: false,
                algorithm: null,
                reason: null,
            })
        ).toContain('unencrypted')
        expect(
            encryptionKeyStatus({
                configured: false,
                misconfigured: true,
                algorithm: null,
                reason: 'bad key',
            })
        ).toContain('bad key')
        expect(
            encryptionKeyStatus({
                configured: true,
                misconfigured: false,
                algorithm: 'aes-256-gcm',
                reason: null,
                activeKeyVersion: 2,
                keyVersions: [1, 2],
            })
        ).toBe('Enabled (aes-256-gcm, key v2; 2 versions available)')
    })

    it('calls an unset destination not configured, never local only', () => {
        expect(backupRemoteStatus('not-configured')).toEqual({
            tone: 'motion',
            word: 'Not configured',
        })
        expect(backupRemoteStatus('ok').word).toBe('Verified')
        expect(backupRemoteStatus('unverified').word).toBe('Unverified')
    })

    it('labels the copy source and the read source a row records', () => {
        expect(copySourceLabel('local')).toBe('Read from the local archive')
        expect(copySourceLabel('primary')).toBe(
            'Read from the primary destination'
        )
        expect(copySourceLabel('secondary')).toBe(
            'Read from the secondary destination'
        )
        expect(copySourceLabel(null)).toBe('Read source not recorded')
        expect(backupReadSource(backup('a', ''))).toBe('local')
        expect(
            backupReadSource(
                backup('b', '', 'completed', 100, {
                    source: 'remote',
                    sourceDestination: 'secondary',
                })
            )
        ).toBe('secondary')
        expect(
            backupReadSource(
                backup('c', '', 'completed', 100, { source: 'remote' })
            )
        ).toBeNull()
        expect(sourceDestinationLabel('primary')).toBe('Read from primary')
        expect(sourceDestinationLabel('secondary')).toBe('Read from secondary')
        expect(sourceDestinationLabel(null)).toBeNull()
    })

    it('computes the copy spread from completed rows only', () => {
        const rows = [
            backup('local-only', '', 'completed', 100, {
                remote: remoteState('failed'),
            }),
            backup('primary-only', '', 'completed', 100, {
                remote: remoteState('ok'),
            }),
            backup('secondary-only', '', 'completed', 100, {
                secondary: remoteState('ok'),
            }),
            backup('both', '', 'completed', 100, {
                remote: remoteState('ok'),
                secondary: remoteState('unverified'),
            }),
            backup('remote', '', 'completed', 100, {
                source: 'remote',
                sourceDestination: 'primary',
                remote: remoteState('ok'),
                secondary: remoteState('ok'),
            }),
            backup('failed', '', 'failed', 100),
            backup('creating', '', 'creating', 100),
        ]
        expect(backupCopySpread(rows)).toEqual({
            localOnly: 1,
            primaryOnly: 1,
            secondaryOnly: 1,
            bothDestinations: 1,
            remoteOnly: 1,
        })
        expect(copySpreadSummary(rows)).toBe(
            '1 local only · 1 primary only · 1 secondary only · 1 on both destinations · 1 remote only'
        )
    })

    it('offers a copy only for a local archive with a configured destination that failed or was never set', () => {
        const configured = { primary: true, secondary: false }
        expect(
            backupNeedsCopy(
                backup('failed', '', 'completed', 100, {
                    remote: remoteState('failed'),
                }),
                configured
            )
        ).toBe(true)
        expect(
            backupNeedsCopy(
                backup('unset', '', 'completed', 100, {
                    remote: remoteState('not-configured'),
                }),
                configured
            )
        ).toBe(true)
        expect(
            backupNeedsCopy(
                backup('unverified', '', 'completed', 100, {
                    remote: remoteState('unverified'),
                }),
                configured
            )
        ).toBe(false)
        expect(
            backupNeedsCopy(
                backup('ok', '', 'completed', 100, {
                    remote: remoteState('ok'),
                }),
                configured
            )
        ).toBe(false)
        expect(
            backupNeedsCopy(
                backup('remote', '', 'completed', 100, {
                    source: 'remote',
                    remote: remoteState('failed'),
                }),
                configured
            )
        ).toBe(false)
        expect(
            backupNeedsCopy(
                backup('no-destination', '', 'completed', 100, {
                    remote: remoteState('failed'),
                }),
                { primary: false, secondary: false }
            )
        ).toBe(false)
    })

    it('describes the last drill and its verified count', () => {
        expect(drillStatus(null).word).toBe('Never drilled')
        const drill = {
            status: 'passed' as const,
            kind: 'database' as const,
            startedAt: '2026-01-01T00:00:00.000Z',
            finishedAt: '2026-01-01T00:00:02.000Z',
            durationMs: 2000,
            scratchName: 'deployer_restore_drill_abc',
            tableCount: 12,
            fileCount: null,
            message: 'passed',
        }
        expect(drillStatus(drill)).toEqual({
            tone: 'live',
            word: 'Drill passed',
        })
        expect(drillDetail(drill)).toBe('12 public tables')
        expect(
            drillDetail({
                ...drill,
                kind: 'volume',
                tableCount: null,
                fileCount: 3,
            })
        ).toBe('3 files')
    })
})
