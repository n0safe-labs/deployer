import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { BackupDestination } from '../../../../core/backup/backup-destination/backup-destination.service'
import { BackupEncryption } from '../../../../core/backup/backup-encryption/backup-encryption.service'
import { PlatformDbBackupConfigPort } from '../../platform-db-backup/platform-db-backup.ports'
import { PlatformDbBackupService } from '../platform-db-backup/platform-db-backup.service'

import { PlatformDbBackupScheduler } from './platform-db-backup-scheduler.service'

function harness(options: { drillAfter: boolean; drillFails?: boolean }) {
    const createScheduledBackup = vi.fn(() =>
        Effect.succeed({ id: 'backup-1', sizeBytes: 42 })
    )
    const drillBackup = vi.fn(() =>
        options.drillFails === true
            ? Effect.fail(new Error('scratch unavailable'))
            : Effect.succeed({ message: 'drill passed' })
    )
    const backups = new Proxy(
        { createScheduledBackup, drillBackup },
        {
            get: (target, property) =>
                property in target
                    ? target[property as keyof typeof target]
                    : () => Effect.void,
        }
    )
    const config = {
        connection: () => Effect.die(new Error('not used')),
        retentionKeep: () => 7,
        intervalSeconds: () => 0,
        drillAfterBackup: () => options.drillAfter,
    }
    const scheduler = new PlatformDbBackupScheduler.live()
    const run = () =>
        Effect.runPromise(
            scheduler
                .runOnce()
                .pipe(
                    Effect.provideService(
                        PlatformDbBackupService,
                        backups as never
                    ),
                    Effect.provideService(PlatformDbBackupConfigPort, config),
                    Effect.provideService(DockerEngine, {} as never),
                    Effect.provideService(BackupDestination, {} as never),
                    Effect.provideService(BackupEncryption, {} as never)
                )
        )
    return { run, createScheduledBackup, drillBackup }
}

describe('the platform database backup scheduler', () => {
    it('creates the scheduled backup and does not drill by default', async () => {
        const { run, createScheduledBackup, drillBackup } = harness({
            drillAfter: false,
        })
        await run()
        expect(createScheduledBackup).toHaveBeenCalledTimes(1)
        expect(drillBackup).not.toHaveBeenCalled()
    })

    it('drills the completed scheduled backup when opted in', async () => {
        const { run, drillBackup } = harness({ drillAfter: true })
        await run()
        expect(drillBackup).toHaveBeenCalledWith({
            requesterPlatformRole: 'operator',
            backupId: 'backup-1',
        })
    })

    it('keeps the backup when the drill fails', async () => {
        const { run, createScheduledBackup } = harness({
            drillAfter: true,
            drillFails: true,
        })
        await expect(run()).resolves.toBeUndefined()
        expect(createScheduledBackup).toHaveBeenCalledTimes(1)
    })
})
