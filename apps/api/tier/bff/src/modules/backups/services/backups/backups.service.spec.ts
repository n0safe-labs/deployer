import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type { PlatformDbBackup } from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { BackupsClientsPort } from '../../backups.clients.port'
import { BackupRunRepository } from '../../repositories/backup-run.repository'

import { BackupScheduleService } from '../backup-schedule/backup-schedule.service'
import { BackupsService } from './backups.service'

const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const RUN_ID = '55555555-5555-4555-8555-555555555555'
const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

const backup = (
    overrides: Partial<PlatformDbBackup> = {}
): PlatformDbBackup => ({
    id: BACKUP_ID,
    createdAt: '2026-01-01T00:00:00.000Z',
    sizeBytes: 2048,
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
    ...overrides,
})

const makeService = (runtime: Record<string, unknown>) => {
    const bindEffect = vi.fn(() => runtime)
    const recordManualStart = vi.fn(() => Effect.succeed({ id: RUN_ID }))
    const recordManualCompletion = vi.fn(() => Effect.void)
    const recordManualFailure = vi.fn(() => Effect.void)
    const service = provideTo(new BackupsService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(BackupsClientsPort, {
                bindEffect,
            } as never),
            Effect.provideService(BackupScheduleService, {
                recordManualStart,
                recordManualCompletion,
                recordManualFailure,
            } as never),
            // The ledger methods carry the repository/database requirement in
            // their shape; the fakes above do no I/O, so the tags only need to
            // be satisfied for the type, not called.
            Effect.provideService(BackupRunRepository, {} as never),
            Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never)
        )
    )
    return {
        service,
        bindEffect,
        runtime,
        recordManualStart,
        recordManualCompletion,
        recordManualFailure,
    }
}

describe('the backups screen mapping', () => {
    it('adds the newest completed backup and the total size to the runtime list', async () => {
        const newerFailed = backup({
            id: '44444444-4444-4444-8444-444444444444',
            createdAt: '2026-01-02T00:00:00.000Z',
            status: 'failed',
            sha256: null,
            error: 'boom',
        })
        const { service, bindEffect } = makeService({
            list: vi.fn(() =>
                Effect.succeed({
                    backups: [newerFailed, backup()],
                    retentionKeep: 5,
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
                        total: 2,
                        local: 2,
                        primary: 0,
                        secondary: 0,
                        localOnly: 2,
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
        })

        const result = await Effect.runPromise(service.list())

        expect(bindEffect).toHaveBeenCalledWith('runtime', expect.anything())
        expect(result.retentionKeep).toBe(5)
        expect(result.backups).toHaveLength(2)
        expect(result.lastBackup?.id).toBe(BACKUP_ID)
        expect(result.totalSizeBytes).toBe(4096)
        expect(result.secondaryDestination.configured).toBe(false)
        expect(result.copyCounts).toMatchObject({ total: 2, local: 2 })
    })

    it('maps the create result to the screen item', async () => {
        const { service, recordManualStart, recordManualCompletion } =
            makeService({
                create: vi.fn(() => Effect.succeed(backup())),
            })
        const result = await Effect.runPromise(service.create())
        expect(result).toMatchObject({
            id: BACKUP_ID,
            database: 'deployer',
            format: 'custom',
            sha256: SHA,
        })
        expect(result.secondary.status).toBe('not-configured')
        expect(result.sourceDestination).toBeNull()
        expect(recordManualStart).toHaveBeenCalledTimes(1)
        expect(recordManualCompletion).toHaveBeenCalledWith(RUN_ID, {
            backupId: BACKUP_ID,
            sizeBytes: 2048,
            sha256: SHA,
        })
    })

    it('records a failed manual backup and rethrows the runtime refusal', async () => {
        const refusal = new Error('pg_dump failed')
        const { service, recordManualFailure, recordManualCompletion } =
            makeService({
                create: vi.fn(() => Effect.fail(refusal)),
            })

        const error = await Effect.runPromise(Effect.flip(service.create()))

        expect(error).toBe(refusal)
        expect(recordManualFailure).toHaveBeenCalledWith(
            RUN_ID,
            'pg_dump failed'
        )
        expect(recordManualCompletion).not.toHaveBeenCalled()
    })

    it('forwards a download and a restore confirmation unchanged', async () => {
        const download = {
            backupId: BACKUP_ID,
            filename: 'deployer-33333333.dump',
            contentType: 'application/octet-stream' as const,
            content: 'Zm9v',
            sizeBytes: 3,
        }
        const restore = {
            backupId: BACKUP_ID,
            database: 'deployer',
            restoredAt: '2026-01-01T00:00:00.000Z',
            message: 'Restored',
        }
        const runtime = {
            download: vi.fn(() => Effect.succeed(download)),
            restore: vi.fn(() => Effect.succeed(restore)),
        }
        const { service } = makeService(runtime)

        await expect(
            Effect.runPromise(service.download(BACKUP_ID))
        ).resolves.toEqual(download)
        await expect(
            Effect.runPromise(service.restore(BACKUP_ID, true))
        ).resolves.toEqual(restore)

        expect(runtime.download).toHaveBeenCalledWith({
            params: { backupId: BACKUP_ID },
        })
        expect(runtime.restore).toHaveBeenCalledWith({
            params: { backupId: BACKUP_ID },
            body: { confirm: true },
        })
    })

    it('forwards a copy and maps the returned backup', async () => {
        const runtime = {
            copy: vi.fn(() =>
                Effect.succeed({
                    backup: backup({
                        remote: {
                            status: 'ok',
                            destination: 's3://backups/deployer-backups',
                            objectKey:
                                'deployer-backups/platform-db/' +
                                BACKUP_ID +
                                '.dump',
                            uploadedAt: '2026-01-01T00:00:00.000Z',
                            sizeBytes: 2048,
                            etag: 'etag',
                            error: null,
                        },
                    }),
                    message: 'Copied',
                })
            ),
        }
        const { service } = makeService(runtime)
        const result = await Effect.runPromise(service.copy(BACKUP_ID))
        expect(result.message).toBe('Copied')
        expect(result.backup.remote.status).toBe('ok')
        expect(runtime.copy).toHaveBeenCalledWith({
            params: { backupId: BACKUP_ID },
        })
    })

    it('forwards a restore drill and maps its result', async () => {
        const drill = {
            status: 'passed' as const,
            kind: 'database' as const,
            startedAt: '2026-01-01T00:00:00.000Z',
            finishedAt: '2026-01-01T00:00:02.000Z',
            durationMs: 2000,
            scratchName: 'deployer_restore_drill_abc123',
            tableCount: 12,
            fileCount: null,
            message: 'passed',
        }
        const runtime = {
            drill: vi.fn(() =>
                Effect.succeed({
                    backup: backup({ lastDrill: drill }),
                    drill,
                    message: 'passed',
                })
            ),
        }
        const { service } = makeService(runtime)

        const result = await Effect.runPromise(service.drill(BACKUP_ID))

        expect(result.drill.status).toBe('passed')
        expect(result.backup.lastDrill?.tableCount).toBe(12)
        expect(runtime.drill).toHaveBeenCalledWith({
            params: { backupId: BACKUP_ID },
        })
    })

    it('forwards delete by id', async () => {
        const runtime = {
            delete: vi.fn(() =>
                Effect.succeed({ success: true, message: 'Deleted' })
            ),
        }
        const { service } = makeService(runtime)
        const result = await Effect.runPromise(service.delete(BACKUP_ID))
        expect(result.success).toBe(true)
        expect(runtime.delete).toHaveBeenCalledWith({
            params: { backupId: BACKUP_ID },
        })
    })
})
