import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DockerEngine,
    DockerNotFound,
    type CreateContainerOptions,
} from '@deployer/docker'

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
    ...overrides,
})

function makeService(input: FakeDockerInput = {}) {
    const fake = fakeDocker(input)
    const config = {
        connection: vi.fn(() => Effect.succeed(CONNECTION)),
        retentionKeep: vi.fn(() => 7),
        intervalSeconds: vi.fn(() => 0),
    }
    const service = provideTo(new PlatformDbBackupService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(DockerEngine, fake.engine as never),
            Effect.provideService(PlatformDbBackupConfigPort, config as never)
        )
    )
    return { service, config, ...fake }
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
        expect(result).toEqual({ backups: [], retentionKeep: 7 })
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
