import { describe, expect, it } from 'vitest'

import {
    backupRemoteStatus,
    backupStatus,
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
    source: 'local',
    remote: {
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
})
