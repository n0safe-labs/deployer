import { describe, expect, it } from 'vitest'

import type { DatabaseBackupExecutionDetail } from '@deployer/bff-contracts'

import {
    backupDestinationLabel,
    backupDestinationOverallMark,
    backupDestinationStatusMark,
    backupRemoteError,
    backupRemoteLocation,
    backupRemoteMark,
    backupSchedulePausedBy,
    backupScheduleState,
    localBackupDestinationDetail,
    localBackupDestinationMark,
} from './backup-model'

const REMOTE: DatabaseBackupExecutionDetail['remote'] = {
    status: 'not-configured',
    destination: null,
    objectKey: null,
    uploadedAt: null,
    sizeBytes: null,
    etag: null,
    error: null,
}

describe('the backup destination model', () => {
    it('labels the two schedule destinations without inventing one', () => {
        expect(backupDestinationLabel('local')).toBe('Local storage')
        expect(backupDestinationLabel('s3')).toBe('S3 offsite')
    })

    it('marks a paused schedule as paused even when enabled is still true', () => {
        expect(
            backupScheduleState({
                enabled: true,
                pausedAt: new Date('2026-12-14T00:00:00.000Z'),
            })
        ).toEqual({ tone: 'idle', word: 'Paused' })
        expect(backupScheduleState({ enabled: true, pausedAt: null })).toEqual({
            tone: 'live',
            word: 'Enabled',
        })
        expect(backupScheduleState({ enabled: false, pausedAt: null })).toEqual(
            { tone: 'idle', word: 'Disabled' }
        )
    })

    it('names who paused a schedule, and only then', () => {
        expect(
            backupSchedulePausedBy({
                pausedAt: new Date('2026-12-14T00:00:00.000Z'),
                pausedBy: 'user-1',
            })
        ).toBe('user-1')
        expect(
            backupSchedulePausedBy({ pausedAt: null, pausedBy: null })
        ).toBeNull()
    })

    it('keeps local-only and healthy offsite states apart', () => {
        expect(
            backupDestinationOverallMark({
                configured: false,
                misconfigured: false,
            })
        ).toEqual({ tone: 'idle', word: 'Local only' })
        expect(
            backupDestinationOverallMark({
                configured: true,
                misconfigured: false,
            })
        ).toEqual({ tone: 'live', word: 'Offsite configured' })
        expect(
            backupDestinationOverallMark({
                configured: false,
                misconfigured: true,
            })
        ).toEqual({ tone: 'fault', word: 'Offsite misconfigured' })
    })

    it('maps every per-side destination state to an honest word', () => {
        expect(
            backupDestinationStatusMark({
                configured: false,
                misconfigured: false,
                healthy: null,
            })
        ).toEqual({ tone: 'idle', word: 'Not configured' })
        expect(
            backupDestinationStatusMark({
                configured: false,
                misconfigured: true,
                healthy: null,
            })
        ).toEqual({ tone: 'fault', word: 'Misconfigured' })
        expect(
            backupDestinationStatusMark({
                configured: true,
                misconfigured: false,
                healthy: true,
            })
        ).toEqual({ tone: 'live', word: 'Healthy' })
        expect(
            backupDestinationStatusMark({
                configured: true,
                misconfigured: false,
                healthy: false,
            })
        ).toEqual({ tone: 'fault', word: 'Unhealthy' })
        expect(
            backupDestinationStatusMark({
                configured: true,
                misconfigured: false,
                healthy: null,
            })
        ).toEqual({ tone: 'motion', word: 'Not checked' })
    })

    it('marks every offsite copy state truthfully', () => {
        expect(backupRemoteMark(REMOTE)).toEqual({
            tone: 'idle',
            word: 'Not configured',
        })
        expect(
            backupRemoteMark({
                ...REMOTE,
                status: 'ok',
                destination: 's3://backups/db',
                objectKey: 'db/one.bak',
            })
        ).toEqual({ tone: 'live', word: 'Verified' })
        expect(backupRemoteMark({ ...REMOTE, status: 'unverified' })).toEqual({
            tone: 'motion',
            word: 'Unverified',
        })
        expect(
            backupRemoteMark({
                ...REMOTE,
                status: 'failed',
                error: 'PUT returned 403',
            })
        ).toEqual({ tone: 'fault', word: 'Failed' })
    })

    it('reports the local DATABASE_BACKUP_DIR state without a fallback claim', () => {
        expect(
            localBackupDestinationMark({
                configured: true,
                reason: null,
            })
        ).toEqual({ tone: 'live', word: 'DATABASE_BACKUP_DIR set' })
        const unset = localBackupDestinationMark({
            configured: false,
            reason: 'backup_destination_not_configured: DATABASE_BACKUP_DIR is not set',
        })
        expect(unset.tone).toBe('fault')
        expect(unset.word).toContain('not set')
        expect(
            localBackupDestinationDetail({
                configured: true,
                path: '/mnt/backups',
                reason: null,
            })
        ).toBe('/mnt/backups')
        expect(
            localBackupDestinationDetail({
                configured: false,
                path: null,
                reason: 'backup_destination_not_configured: DATABASE_BACKUP_DIR is not set',
            })
        ).toContain('DATABASE_BACKUP_DIR')
    })

    it('shows the recorded object location and only a failed error', () => {
        expect(backupRemoteLocation(REMOTE)).toBeNull()
        expect(
            backupRemoteLocation({
                ...REMOTE,
                status: 'ok',
                destination: 's3://backups/db/',
                objectKey: 'one.bak',
            })
        ).toBe('s3://backups/db/one.bak')
        expect(
            backupRemoteLocation({
                ...REMOTE,
                status: 'unverified',
                destination: 's3://backups/db',
            })
        ).toBe('s3://backups/db')
        expect(
            backupRemoteError({
                ...REMOTE,
                status: 'failed',
                error: 'PUT returned 403',
            })
        ).toBe('PUT returned 403')
        expect(
            backupRemoteError({
                ...REMOTE,
                status: 'unverified',
                error: 'ignored for an uploaded copy',
            })
        ).toBeNull()
    })
})
