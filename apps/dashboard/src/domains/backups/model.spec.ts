import { describe, expect, it } from 'vitest'

import {
    backupEncryptionStatus,
    backupRemoteStatus,
    backupStatus,
    copyCountsSummary,
    copySourceLabel,
    drillDetail,
    drillStatus,
    encryptionKeyStatus,
    lastCompletedBackup,
    shortChecksum,
    sortBackupsNewestFirst,
    totalBackupBytes,
} from './model'

import type { BackupsItem } from '@deployer/bff-contracts'

const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

const backup = (
    id: string,
    createdAt: string,
    status: BackupsItem['status'] = 'completed',
    sizeBytes = 100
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
    remote: {
        status: 'not-configured',
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: null,
    },
    secondary: {
        status: 'not-configured',
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: null,
    },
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

    it('sums every listed archive size and shortens a checksum', () => {
        expect(
            totalBackupBytes([
                backup('a', '', 'completed', 100),
                backup('b', '', 'completed', 23),
            ])
        ).toBe(123)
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

    it('labels the copy source and the cross-copy spread', () => {
        expect(copySourceLabel('local')).toBe('Local archive')
        expect(copySourceLabel('primary')).toBe('Primary destination')
        expect(copySourceLabel('secondary')).toBe('Secondary destination')
        expect(
            copyCountsSummary({
                total: 4,
                local: 2,
                primary: 3,
                secondary: 2,
                localOnly: 1,
                primaryOnly: 1,
                secondaryOnly: 0,
                bothRemote: 1,
                remoteOnly: 2,
            })
        ).toBe(
            '1 local only · 1 primary only · 0 secondary only · 1 on both destinations'
        )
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
