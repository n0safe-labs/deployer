import { createHash } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DockerEngine,
    DockerNotFound,
    type CreateContainerOptions,
} from '@deployer/docker'

import {
    BackupDestination,
    BackupDestinationError,
} from '../../../core/backup/backup-destination.service'
import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import { provideTo } from '../../runners/testing'
import { PlatformDbBackupConfigPort } from '../platform-db-backup.ports'
import {
    type PlatformDbBackupMetadata,
    type PlatformDbConnection,
} from '../platform-db-backup.rules'

import { PlatformDbBackupService } from './platform-db-backup.service'

const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const OTHER_ID = '44444444-4444-4444-8444-444444444444'
const PASSWORD = 's3cr3t-p@ss word'
const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

const CONNECTION: PlatformDbConnection = {
    host: 'global-db',
    port: 5432,
    user: 'deployer',
    database: 'deployer',
    password: PASSWORD,
    hasPassword: true,
    network: 'deployer-platform',
}

type FakeDockerInput = {
    readonly exitCodes?: readonly number[]
    readonly outputs?: readonly string[]
    readonly missingVolume?: boolean
}

function fakeDocker(input: FakeDockerInput = {}) {
    const created: CreateContainerOptions[] = []
    const exitCodes = [...(input.exitCodes ?? [])]
    const outputs = [...(input.outputs ?? [])]

    const engine = {
        volumes: {
            ensure: vi.fn(() => Effect.void),
            inspect: vi.fn(() =>
                input.missingVolume === true
                    ? Effect.fail(
                          new DockerNotFound({
                              resource: 'deployer-db-backups',
                          })
                      )
                    : Effect.succeed({ Name: 'deployer-db-backups' })
            ),
        },
        containers: {
            create: vi.fn((options: CreateContainerOptions) => {
                created.push(options)
                return Effect.succeed({
                    id: `container-${String(created.length)}`,
                })
            }),
            start: vi.fn(() => Effect.void),
            wait: vi.fn(() => Effect.succeed(exitCodes.shift() ?? 0)),
            remove: vi.fn(() => Effect.void),
        },
        logs: {
            read: vi.fn(() => Effect.succeed(outputs.shift() ?? '')),
        },
    }

    return { engine, created, exitCodes, outputs }
}

const metadata = (
    overrides: Partial<PlatformDbBackupMetadata> = {}
): PlatformDbBackupMetadata => ({
    id: BACKUP_ID,
    createdAt: '2026-01-01T00:00:00.000Z',
    sizeBytes: 2048,
    database: 'deployer',
    format: 'custom',
    status: 'completed',
    error: null,
    sha256: SHA,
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
    ...overrides,
})

export const DISABLED_DESTINATION = {
    configured: false,
    misconfigured: false,
    healthy: null,
    endpoint: null,
    bucket: null,
    prefix: null,
    reason: null,
} as const

export function fakeDestination() {
    return {
        status: vi.fn(() => Effect.succeed(DISABLED_DESTINATION)),
        upload: vi.fn(() =>
            Effect.fail(new BackupDestinationError('not configured'))
        ),
        download: vi.fn(() => Effect.succeed(null)),
        head: vi.fn(() => Effect.succeed(null)),
        delete: vi.fn(() => Effect.succeed(false)),
        list: vi.fn(() => Effect.succeed([])),
    }
}

function makeService(
    input: FakeDockerInput = {},
    destination: Record<string, ReturnType<typeof vi.fn>> = fakeDestination()
) {
    const fake = fakeDocker(input)
    const config = {
        connection: vi.fn(() => Effect.succeed(CONNECTION)),
        retentionKeep: vi.fn(() => 7),
        intervalSeconds: vi.fn(() => 0),
    }
    const service = provideTo(new PlatformDbBackupService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(DockerEngine, fake.engine as never),
            Effect.provideService(PlatformDbBackupConfigPort, config as never),
            Effect.provideService(BackupDestination, destination as never)
        )
    )
    return { service, config, destination, ...fake }
}

const access = { requesterPlatformRole: 'admin' as const }

describe('platform database backup access', () => {
    it('refuses every operation without a platform operator role', async () => {
        for (const role of [null, 'member' as never]) {
            const { service, created } = makeService()
            const error = await Effect.runPromise(
                Effect.flip(
                    service.createBackup({ requesterPlatformRole: role })
                )
            )
            expect(error).toBeInstanceOf(RuntimeForbidden)
            expect(created).toEqual([])
        }
    })

    it('accepts the three documented platform roles', async () => {
        for (const role of ['superAdmin', 'admin', 'operator'] as const) {
            const { service, created } = makeService({
                exitCodes: [0, 0, 0, 0, 0],
                outputs: ['', '10', SHA, '', ''],
            })
            const result = await Effect.runPromise(
                service.createBackup({ requesterPlatformRole: role })
            )
            expect(result.status).toBe('completed')
            expect(created.length).toBeGreaterThan(0)
        }
    })
})

describe('create backup', () => {
    it('dumps with the password only in the environment and records size + checksum', async () => {
        const { service, created, config } = makeService({
            exitCodes: [0, 0, 0, 0, 0],
            outputs: ['', '4096', SHA, '', ''],
        })

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result).toMatchObject({
            database: 'deployer',
            sizeBytes: 4096,
            format: 'custom',
            status: 'completed',
            sha256: SHA,
        })
        expect(created).toHaveLength(5)
        const dump = created[0]
        expect(dump?.Cmd?.[0]).toBe('pg_dump')
        expect(JSON.stringify(dump?.Cmd)).not.toContain(PASSWORD)
        expect(dump?.Env).toContain(`PGPASSWORD=${PASSWORD}`)
        expect(dump?.HostConfig?.NetworkMode).toBe('deployer-platform')
        expect(created[1]?.Cmd?.slice(0, 3)).toEqual(['stat', '-c', '%s'])
        expect(created[2]?.Cmd?.[0]).toBe('sha256sum')
        expect(created[3]?.Env?.[0]).toContain('"sha256"')
        expect(config.retentionKeep).toHaveBeenCalled()
    })

    it('does not fail the backup when retention cannot list the volume', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0, 0, 0, 1],
            outputs: ['', '10', SHA, '', 'find failed'],
        })
        const result = await Effect.runPromise(service.createBackup(access))
        expect(result.status).toBe('completed')
        // Four operation containers plus the failed retention list.
        expect(created).toHaveLength(5)
    })

    it('refuses when no database connection can be resolved', async () => {
        const { service, created, config } = makeService()
        config.connection.mockReturnValue(
            Effect.fail(
                new RuntimeInvalid({
                    reason: 'The platform database connection is not configured; refusing to guess',
                })
            ) as never
        )

        const error = await Effect.runPromise(
            Effect.flip(service.createBackup(access))
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain('not configured')
        expect(created).toEqual([])
    })

    it('returns a safe error and a failed sidecar when pg_dump fails', async () => {
        const { service, created } = makeService({
            exitCodes: [1, 0, 0],
            outputs: [
                `pg_dump: error: connection to postgresql://deployer:${PASSWORD}@global-db failed; PGPASSWORD=${PASSWORD}`,
                '',
                '',
            ],
        })

        const error = await Effect.runPromise(
            Effect.flip(service.createBackup(access))
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as RuntimeConflict).reason).not.toContain(PASSWORD)
        expect((error as RuntimeConflict).reason).toContain('[redacted]')
        // dump, cleanup, failed sidecar
        expect(created).toHaveLength(3)
        const sidecar = created[2]?.Env?.[0] ?? ''
        expect(sidecar).toContain('"status":"failed"')
        expect(sidecar).not.toContain(PASSWORD)
    })

    it('removes the partial archive when the size cannot be read', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0, 0, 0],
            outputs: ['', 'not-a-size', '', ''],
        })
        const error = await Effect.runPromise(
            Effect.flip(service.createBackup(access))
        )
        expect(error).toBeInstanceOf(RuntimeConflict)
        // dump, stat, cleanup, failed sidecar
        expect(created).toHaveLength(4)
        expect(created[2]?.Cmd?.[0]).toBe('rm')
    })
})

describe('list backups', () => {
    it('returns newest first and reports the configured retention count', async () => {
        const older = metadata({
            id: OTHER_ID,
            createdAt: '2025-12-01T00:00:00.000Z',
        })
        const { service, created } = makeService({
            exitCodes: [0],
            outputs: [
                JSON.stringify(older) + '\n' + JSON.stringify(metadata()),
            ],
        })

        const result = await Effect.runPromise(service.listBackups(access))

        expect(result.retentionKeep).toBe(7)
        expect(result.backups.map((backup) => backup.id)).toEqual([
            BACKUP_ID,
            OTHER_ID,
        ])
        expect(created[0]?.Cmd?.[0]).toBe('find')
    })

    it('returns an empty list without creating the volume', async () => {
        const { service, created } = makeService({ missingVolume: true })
        const result = await Effect.runPromise(service.listBackups(access))
        expect(result).toMatchObject({ backups: [], retentionKeep: 7 })
        expect(result.destination.configured).toBe(false)
        expect(created).toEqual([])
    })
})

describe('download backup', () => {
    it('returns bounded base64 content', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0, 0],
            outputs: [JSON.stringify(metadata()), '2048', 'Zm9v\n'],
        })
        const result = await Effect.runPromise(
            service.downloadBackup({ ...access, backupId: BACKUP_ID })
        )
        expect(result).toMatchObject({
            backupId: BACKUP_ID,
            contentType: 'application/octet-stream',
            content: 'Zm9v',
            sizeBytes: 2048,
        })
        expect(created[2]?.Cmd?.[0]).toBe('base64')
    })

    it('refuses an archive over the download cap before reading it', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0],
            outputs: [JSON.stringify(metadata()), String(65 * 1024 * 1024)],
        })
        const error = await Effect.runPromise(
            Effect.flip(
                service.downloadBackup({ ...access, backupId: BACKUP_ID })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(created).toHaveLength(2)
    })

    it('refuses an unknown or failed backup', async () => {
        const failed = metadata({
            status: 'failed',
            error: 'boom',
            sha256: null,
        })
        const { service } = makeService({
            exitCodes: [0],
            outputs: [JSON.stringify(failed)],
        })
        const error = await Effect.runPromise(
            Effect.flip(
                service.downloadBackup({ ...access, backupId: BACKUP_ID })
            )
        )
        expect(error).toBeInstanceOf(RuntimeConflict)
    })
})

describe('restore backup', () => {
    it('refuses without confirm and never starts pg_restore', async () => {
        const { service, created } = makeService({
            exitCodes: [0],
            outputs: [JSON.stringify(metadata())],
        })
        const error = await Effect.runPromise(
            Effect.flip(
                service.restoreBackup({
                    ...access,
                    backupId: BACKUP_ID,
                    confirm: false,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain(
            'overwrites the platform'
        )
        expect(created).toHaveLength(1)
        expect(created[0]?.Cmd?.[0]).toBe('cat')
    })

    it('runs pg_restore only after confirm and a matching checksum', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0, 0, 0],
            outputs: [JSON.stringify(metadata()), '2048', SHA, ''],
        })
        const result = await Effect.runPromise(
            service.restoreBackup({
                ...access,
                backupId: BACKUP_ID,
                confirm: true,
            })
        )
        expect(result.database).toBe('deployer')
        expect(result.message).toContain('overwritten')
        expect(created[3]?.Cmd?.slice(0, 2)).toEqual(['pg_restore', '--clean'])
        expect(JSON.stringify(created[3]?.Cmd)).not.toContain(PASSWORD)
    })

    it('refuses a corrupt archive before starting pg_restore', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0, 0],
            outputs: [
                JSON.stringify(metadata()),
                '2048',
                'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            ],
        })
        const error = await Effect.runPromise(
            Effect.flip(
                service.restoreBackup({
                    ...access,
                    backupId: BACKUP_ID,
                    confirm: true,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as RuntimeConflict).reason).toContain('SHA-256')
        expect(created).toHaveLength(3)
        expect(
            created.some((options) => options.Cmd?.[0] === 'pg_restore')
        ).toBe(false)
    })

    it('refuses a completed backup with no recorded checksum', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0],
            outputs: [JSON.stringify(metadata({ sha256: null })), '2048'],
        })
        const error = await Effect.runPromise(
            Effect.flip(
                service.restoreBackup({
                    ...access,
                    backupId: BACKUP_ID,
                    confirm: true,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as RuntimeConflict).reason).toContain('SHA-256')
        expect(created).toHaveLength(2)
    })

    it('refuses a backup that does not exist', async () => {
        const { service, created } = makeService({
            exitCodes: [1],
            outputs: [''],
        })
        const error = await Effect.runPromise(
            Effect.flip(
                service.restoreBackup({
                    ...access,
                    backupId: BACKUP_ID,
                    confirm: true,
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect(created).toHaveLength(1)
    })
})

describe('delete backup', () => {
    it('removes the archive and sidecar after confirming metadata', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0],
            outputs: [JSON.stringify(metadata()), ''],
        })
        const result = await Effect.runPromise(
            service.deleteBackup({ ...access, backupId: BACKUP_ID })
        )
        expect(result.success).toBe(true)
        expect(created[1]?.Cmd?.[0]).toBe('rm')
    })

    it('refuses a path-like id before touching a container', async () => {
        const { service, created } = makeService()
        const error = await Effect.runPromise(
            Effect.flip(
                service.deleteBackup({
                    ...access,
                    backupId: '../../etc/passwd',
                })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(created).toEqual([])
    })
})

describe('off-host destination', () => {
    const ARCHIVE = Buffer.from('abcd')
    const ARCHIVE_SHA = createHash('sha256').update(ARCHIVE).digest('hex')
    const CONFIGURED = {
        configured: true,
        misconfigured: false,
        healthy: true,
        endpoint: 'https://s3.example.com',
        bucket: 'backups',
        prefix: 'deployer-backups',
        reason: null,
    }

    function configuredDestination(overrides: Record<string, unknown> = {}) {
        return {
            ...fakeDestination(),
            status: vi.fn(() => Effect.succeed(CONFIGURED)),
            ...overrides,
        }
    }

    it('keeps the local backup successful when the upload fails and records a safe failure', async () => {
        const destination = configuredDestination({
            upload: vi.fn(() =>
                Effect.fail(
                    new BackupDestinationError('destination denied the upload')
                )
            ),
        })
        const { service, created } = makeService(
            {
                exitCodes: [0, 0, 0, 0, 0, 0],
                outputs: [
                    '',
                    '4',
                    ARCHIVE_SHA,
                    '',
                    ARCHIVE.toString('base64'),
                    '',
                ],
            },
            destination
        )

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result.status).toBe('completed')
        expect(result.remote.status).toBe('failed')
        expect(result.remote.error).toContain('destination denied')
        expect(result.remote.destination).toBeNull()
        // The last sidecar write contains the failure; the first was the
        // initial completed sidecar.
        const sidecars = created
            .map((options) => options.Env?.[0] ?? '')
            .filter((env) => env.startsWith('METADATA_JSON='))
        expect(sidecars).toHaveLength(2)
        expect(sidecars[1]).toContain('"status":"failed"')
        expect(sidecars[1]).not.toContain(PASSWORD)
    })

    it('keeps local backups working when the destination is misconfigured', async () => {
        const destination = {
            ...fakeDestination(),
            status: vi.fn(() =>
                Effect.succeed({
                    configured: false,
                    misconfigured: true,
                    healthy: null,
                    endpoint: 'https://s3.example.com',
                    bucket: null,
                    prefix: null,
                    reason: 'The backup destination is partially configured: BACKUP_S3_REGION is missing. Local backups continue.',
                })
            ),
        }
        const { service } = makeService(
            {
                exitCodes: [0, 0, 0, 0, 0],
                outputs: ['', '4', ARCHIVE_SHA, '', ''],
            },
            destination
        )

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result.status).toBe('completed')
        expect(result.remote.status).toBe('failed')
        expect(result.remote.error).toContain('BACKUP_S3_REGION')
        expect(destination.upload).not.toHaveBeenCalled()
    })

    it('lists remote-only backups without inventing a local row', async () => {
        const remote = metadata({
            source: 'remote',
            remote: {
                status: 'ok',
                destination: 's3://backups/deployer-backups',
                objectKey: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                uploadedAt: '2026-01-01T00:00:00.000Z',
                sizeBytes: 2048,
                etag: 'etag',
                error: null,
            },
        })
        const destination = configuredDestination({
            list: vi.fn(() =>
                Effect.succeed([
                    {
                        key: `deployer-backups/platform-db/${BACKUP_ID}.json`,
                        sizeBytes: 10,
                        etag: null,
                    },
                ])
            ),
            download: vi.fn(() =>
                Effect.succeed(new TextEncoder().encode(JSON.stringify(remote)))
            ),
            head: vi.fn(() =>
                Effect.succeed({
                    key: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                    sizeBytes: 2048,
                    etag: 'etag',
                    sha256: SHA,
                    contentType: 'application/octet-stream',
                })
            ),
        })
        const { service } = makeService(
            { exitCodes: [0], outputs: [''] },
            destination
        )

        const result = await Effect.runPromise(service.listBackups(access))

        expect(result.backups).toHaveLength(1)
        expect(result.backups[0]).toMatchObject({
            id: BACKUP_ID,
            source: 'remote',
            remote: { status: 'ok' },
        })
        expect(result.destination.configured).toBe(true)
    })

    it('restores a remote-only archive after verifying its checksum', async () => {
        const remoteMetadata = metadata({ sha256: ARCHIVE_SHA })
        const destination = configuredDestination({
            head: vi.fn(() =>
                Effect.succeed({
                    key: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                    sizeBytes: ARCHIVE.byteLength,
                    etag: 'etag',
                    sha256: ARCHIVE_SHA,
                    contentType: 'application/octet-stream',
                })
            ),
            download: vi.fn(() => Effect.succeed(new Uint8Array(ARCHIVE))),
        })
        const { service, created } = makeService(
            {
                exitCodes: [0, 1, 0, 0, 0, 0],
                outputs: [
                    JSON.stringify(remoteMetadata),
                    '',
                    '',
                    '4',
                    ARCHIVE_SHA,
                    '',
                ],
            },
            destination
        )

        const result = await Effect.runPromise(
            service.restoreBackup({
                ...access,
                backupId: BACKUP_ID,
                confirm: true,
            })
        )

        expect(result.database).toBe('deployer')
        expect(
            created.some((options) =>
                (options.Cmd ?? []).some((part) => part.includes('base64 -d'))
            )
        ).toBe(true)
        expect(created.at(-1)?.Cmd?.[0]).toBe('pg_restore')
    })

    it('deletes the remote copies when a local backup is deleted', async () => {
        const destination = configuredDestination()
        const { service } = makeService(
            { exitCodes: [0, 0], outputs: [JSON.stringify(metadata()), ''] },
            destination
        )

        await Effect.runPromise(
            service.deleteBackup({ ...access, backupId: BACKUP_ID })
        )

        expect(destination.delete).toHaveBeenCalledWith(
            `platform-db/${BACKUP_ID}.dump`
        )
        expect(destination.delete).toHaveBeenCalledWith(
            `platform-db/${BACKUP_ID}.json`
        )
    })

    it('copies a local-only backup and reports the verification state', async () => {
        const destination = configuredDestination({
            upload: vi.fn(() =>
                Effect.succeed({
                    destination: 's3://backups/deployer-backups',
                    objectKey: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                    sizeBytes: 4,
                    etag: 'etag',
                    uploadedAt: '2026-01-01T00:00:00.000Z',
                    verification: { status: 'ok' as const, reason: null },
                })
            ),
            head: vi.fn(() =>
                Effect.succeed({
                    key: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                    sizeBytes: 4,
                    etag: 'etag',
                    sha256: ARCHIVE_SHA,
                    contentType: 'application/octet-stream',
                })
            ),
        })
        const { service } = makeService(
            {
                exitCodes: [0, 0, 0],
                outputs: [
                    JSON.stringify(metadata({ sha256: ARCHIVE_SHA })),
                    ARCHIVE.toString('base64'),
                    '',
                ],
            },
            destination
        )

        const result = await Effect.runPromise(
            service.copyToDestination({ ...access, backupId: BACKUP_ID })
        )

        expect(result.backup.remote.status).toBe('ok')
        expect(result.message).toContain('Copied')
    })
})

describe('scheduled backup', () => {
    it('does not require a caller role', async () => {
        const { service } = makeService({
            exitCodes: [0, 0, 0, 0, 0],
            outputs: ['', '10', SHA, '', ''],
        })
        const result = await Effect.runPromise(service.createScheduledBackup())
        expect(result.status).toBe('completed')
    })
})
