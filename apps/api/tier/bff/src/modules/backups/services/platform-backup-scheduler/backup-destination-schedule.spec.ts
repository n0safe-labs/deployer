import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PlatformDbBackup } from '@deployer/runtime-contracts'
import type {
    PlatformBackupRunRow,
    PlatformBackupScheduleRow,
} from '@deployer/schema/global/platform/platform-backup'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { BackupDestinationRepository } from '../../backup-destinations.port'
import { BackupsClientsPort } from '../../backups.clients.port'
import { BackupRunRepository } from '../../repositories/backup-run.repository'
import { BackupScheduleRepository } from '../../repositories/backup-schedule.repository'

import { PlatformBackupScheduler } from './platform-backup-scheduler.service'

const NOW = new Date('2026-01-01T02:00:00.000Z')
const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const RUN_ID = '55555555-5555-4555-8555-555555555555'
const SHA = 'a'.repeat(64)
const DESTINATION_ID = '11111111-1111-4111-8111-111111111111'

const scheduleRow = (): PlatformBackupScheduleRow => ({
    id: 'default',
    enabled: true,
    intervalSeconds: 3_600,
    retentionKeep: 3,
    drillAfter: false,
    leaseOwner: null,
    leaseUntil: null,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastBackupId: null,
    lastError: null,
    updatedBy: null,
    createdAt: new Date('2025-12-01T00:00:00.000Z'),
    updatedAt: new Date('2025-12-01T00:00:00.000Z'),
})

const backup = (): PlatformDbBackup => ({
    id: BACKUP_ID,
    createdAt: '2026-01-01T01:59:00.000Z',
    sizeBytes: 13,
    database: 'deployer',
    format: 'custom',
    status: 'completed',
    error: null,
    sha256: SHA,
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

const runRow = (): PlatformBackupRunRow => ({
    id: RUN_ID,
    scheduleId: 'default',
    trigger: 'scheduled',
    status: 'running',
    backupId: null,
    sizeBytes: null,
    sha256: null,
    drillStatus: 'not-requested',
    drillMessage: null,
    pruned: 0,
    error: null,
    startedAt: NOW,
    finishedAt: null,
})

const binding = {
    scheduleId: 'default',
    organizationId: 'org-a',
    destinationId: DESTINATION_ID,
    updatedBy: 'user-1',
    createdAt: NOW,
    updatedAt: NOW,
}

const destination = {
    id: DESTINATION_ID,
    organizationId: 'org-a',
    name: 'Offsite S3',
    kind: 's3' as const,
    endpoint: 'https://s3.example.test',
    region: 'us-east-1',
    bucket: 'deployer-backups',
    prefix: 'platform',
    forcePathStyle: false,
    accessKeyId: 'AKIAEXAMPLE',
    mountPath: null,
    host: null,
    port: null,
    username: null,
    remotePath: null,
    options: {},
    hasCredential: true,
    status: 'ok' as const,
    lastTestedAt: NOW,
    lastTestResult: 'ok' as const,
    lastTestReason: null,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    rowVersion: 2,
    createdAt: NOW,
    updatedAt: NOW,
    credentials: { secretAccessKey: 'super-secret-access-key' },
}

type Harness = {
    readonly probe:
        | { status: 'ok'; latencyMs: number }
        | { status: 'failed'; reason: string }
        | {
              status: 'dependency_missing'
              dependency: string
              manualPath: string
              reason: string
          }
    readonly destination?: typeof destination | null
}

function harness(input: Harness) {
    const create = vi.fn(() => Effect.succeed(backup()))
    const download = vi.fn(() =>
        Effect.succeed({
            backupId: BACKUP_ID,
            filename: 'platform-dump.dump',
            contentType: 'application/octet-stream' as const,
            content: Buffer.from('archive-bytes').toString('base64'),
            sizeBytes: 13,
            source: 'local' as const,
        })
    )
    const test = vi.fn(() => Effect.succeed(input.probe))
    const upload = vi.fn(() =>
        Effect.succeed({
            status: 'ok' as const,
            objectKey: 'platform/platform-db/backup.dump',
            sizeBytes: 13,
        })
    )
    const runtime = {
        create,
        download,
        test,
        upload,
        drill: vi.fn(() =>
            Effect.succeed({
                backup: backup(),
                drill: {
                    status: 'passed',
                    kind: 'database',
                    startedAt: NOW.toISOString(),
                    finishedAt: NOW.toISOString(),
                    durationMs: 1,
                    scratchName: null,
                    tableCount: 1,
                    fileCount: null,
                    message: 'ok',
                },
                message: 'ok',
            })
        ),
        list: vi.fn(() =>
            Effect.succeed({
                backups: [backup()],
                retentionKeep: 3,
                destination: {
                    configured: false,
                    misconfigured: false,
                    healthy: null,
                    endpoint: null,
                    bucket: null,
                    prefix: null,
                    reason: null,
                },
                secondaryDestination: {
                    configured: false,
                    misconfigured: false,
                    healthy: null,
                    endpoint: null,
                    bucket: null,
                    prefix: null,
                    reason: null,
                },
                copyCounts: {
                    total: 1,
                    local: 1,
                    primary: 0,
                    secondary: 0,
                    localOnly: 1,
                    primaryOnly: 0,
                    secondaryOnly: 0,
                    bothRemote: 0,
                    remoteOnly: 0,
                },
                encryption: {
                    configured: false,
                    misconfigured: false,
                    algorithm: null,
                    reason: null,
                },
            })
        ),
        delete: vi.fn(() =>
            Effect.succeed({ success: true, message: 'deleted' })
        ),
    }
    const finishRun = vi.fn(
        (_input: {
            readonly status: 'completed' | 'failed'
            readonly backupId: string | null
            readonly error: string | null
        }) => Effect.succeed(runRow())
    )
    const markSuccess = vi.fn(() => Effect.void)
    const markError = vi.fn(() => Effect.void)
    const schedules = {
        read: vi.fn(() => Effect.succeed(scheduleRow())),
        ensure: () => Effect.succeed(scheduleRow()),
        update: () => Effect.succeed(scheduleRow()),
        claimLease: vi.fn(() => Effect.succeed(true)),
        releaseLease: () => Effect.void,
        markAttempt: () => Effect.void,
        markSuccess,
        markError,
    }
    const runs = {
        startRun: () => Effect.succeed(runRow()),
        finishRun,
        recordDrill: () => Effect.void,
        recordPruned: () => Effect.void,
        listRuns: () => Effect.succeed([]),
    }
    const repository = {
        readScheduleDestinationCredential: vi.fn(() =>
            Effect.succeed({
                binding,
                destination:
                    input.destination === null
                        ? null
                        : { ...destination, ...(input.destination ?? {}) },
            })
        ),
    }
    const service = new PlatformBackupScheduler.live({
        now: () => NOW,
        owner: 'spec',
        tickMs: 5_000,
        leaseTtlMs: 60_000,
        env: { OBSERVABILITY_BACKGROUND_API_KEY: 'background-key' },
    })
    const effect = service.tick().pipe(
        Effect.provideService(BackupScheduleRepository, schedules as never),
        Effect.provideService(BackupRunRepository, runs as never),
        Effect.provideService(BackupsClientsPort, {
            effectFor: () => runtime,
        } as never),
        Effect.provideService(BackupDestinationRepository, repository as never),
        Effect.provideService(DatabasePort, {} as never)
    )
    return {
        effect,
        create,
        download,
        test,
        upload,
        finishRun,
        markSuccess,
        markError,
    }
}

describe('PlatformBackupScheduler bound destination', () => {
    it('refuses a bound destination with dependency_missing before creating an archive', async () => {
        const world = harness({
            probe: {
                status: 'dependency_missing',
                dependency: 'ssh2 (SFTP transport)',
                manualPath: 'sftp -P 22 backup@backup.example.test',
                reason: 'missing',
            },
        })

        expect(await Effect.runPromise(world.effect)).toBe(true)

        expect(world.create).not.toHaveBeenCalled()
        expect(world.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'failed',
                backupId: null,
            })
        )
        const finishInput = world.finishRun.mock.calls.at(-1)?.[0]
        expect(finishInput?.error).toEqual(
            expect.stringContaining('backup_destination_dependency_missing')
        )
        expect(finishInput?.error).toEqual(
            expect.stringContaining('sftp -P 22')
        )
        expect(world.markError).toHaveBeenCalledWith(
            expect.stringContaining('ssh2')
        )
    })

    it('refuses a bound destination whose probe fails before creating an archive', async () => {
        const world = harness({
            probe: { status: 'failed', reason: 'connection refused' },
        })

        expect(await Effect.runPromise(world.effect)).toBe(true)

        expect(world.create).not.toHaveBeenCalled()
        expect(world.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'failed',
            })
        )
        expect(world.finishRun.mock.calls.at(-1)?.[0].error).toEqual(
            expect.stringContaining('backup_destination_test_failed')
        )
    })

    it('uploads the archive through the destination adapter and completes the run', async () => {
        const world = harness({
            probe: { status: 'ok', latencyMs: 2 },
        })

        expect(await Effect.runPromise(world.effect)).toBe(true)

        expect(world.test).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 's3',
                credentials: { secretAccessKey: 'super-secret-access-key' },
            })
        )
        expect(world.create).toHaveBeenCalledTimes(1)
        expect(world.download).toHaveBeenCalledWith({
            params: { backupId: BACKUP_ID },
        })
        expect(world.upload).toHaveBeenCalledWith(
            expect.objectContaining({
                objectKey: `platform-db/${BACKUP_ID}.dump`,
                sha256: SHA,
            })
        )
        expect(world.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'completed',
                backupId: BACKUP_ID,
            })
        )
        expect(world.markSuccess).toHaveBeenCalledWith({
            at: NOW,
            backupId: BACKUP_ID,
        })
    })

    it('records a failed run with the archive id when the bound upload fails', async () => {
        const world = harness({
            probe: { status: 'ok', latencyMs: 2 },
        })
        world.upload.mockReturnValueOnce(
            Effect.succeed({
                status: 'failed' as const,
                reason: 'bucket denied',
            }) as never
        )

        expect(await Effect.runPromise(world.effect)).toBe(true)

        expect(world.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'failed',
                backupId: BACKUP_ID,
            })
        )
        expect(world.finishRun.mock.calls.at(-1)?.[0].error).toEqual(
            expect.stringContaining('bucket denied')
        )
        expect(world.markSuccess).not.toHaveBeenCalled()
    })

    it('refuses a binding whose destination row is gone', async () => {
        const world = harness({
            probe: { status: 'ok', latencyMs: 2 },
            destination: null,
        })

        expect(await Effect.runPromise(world.effect)).toBe(true)

        expect(world.create).not.toHaveBeenCalled()
        expect(world.finishRun).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'failed',
            })
        )
        expect(world.finishRun.mock.calls.at(-1)?.[0].error).toEqual(
            expect.stringContaining('backup_destination_dependency_missing')
        )
    })
})
