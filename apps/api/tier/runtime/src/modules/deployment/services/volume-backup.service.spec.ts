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
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import { provideTo } from '../../runners/testing'
import { ServiceVolumeAccessPort } from '../deployment.ports'

import { VolumeBackupService } from './volume-backup.service'

import type { VolumeBackupMetadata } from './volume-backup.rules'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const VOLUME = `deployer-storage-${SERVICE_ID.slice(0, 12)}-production`
const BACKUP_ID = '33333333-3333-4333-8333-333333333333'

type FakeDockerInput = {
    readonly volumes?: readonly Record<string, unknown>[]
    readonly containers?: readonly Record<string, unknown>[]
    readonly exitCodes?: readonly number[]
    readonly outputs?: readonly string[]
    readonly missingVolume?: string | null
}

function fakeDocker(input: FakeDockerInput = {}) {
    const created: CreateContainerOptions[] = []
    const exitCodes = [...(input.exitCodes ?? [])]
    const outputs = [...(input.outputs ?? [])]

    const engine = {
        volumes: {
            list: vi.fn(() => Effect.succeed([...(input.volumes ?? [])])),
            ensure: vi.fn(() => Effect.void),
            inspect: vi.fn((name: string) =>
                input.missingVolume === name
                    ? Effect.fail(
                          new DockerNotFound({ resource: `volume '${name}'` })
                      )
                    : Effect.succeed({ Name: name })
            ),
        },
        containers: {
            list: vi.fn(() => Effect.succeed([...(input.containers ?? [])])),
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

const DISABLED_DESTINATION = {
    configured: false,
    misconfigured: false,
    healthy: null,
    endpoint: null,
    bucket: null,
    prefix: null,
    reason: null,
} as const

function fakeDestination() {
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
    docker: FakeDockerInput = {},
    destination: Record<string, ReturnType<typeof vi.fn>> = fakeDestination()
) {
    const fake = fakeDocker(docker)
    const access = {
        assertReadAccess: vi.fn(() => Effect.void),
        assertServiceWriteAccess: vi.fn(() => Effect.void),
    }
    const service = provideTo(new VolumeBackupService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(DockerEngine, fake.engine as never),
            Effect.provideService(ServiceVolumeAccessPort, access as never),
            Effect.provideService(BackupDestination, destination as never)
        )
    )
    return { service, access, destination, ...fake }
}

const access = {
    serviceId: SERVICE_ID,
    requesterId: 'user-1',
    requesterPlatformRole: null,
}

const CONFIGURED_DESTINATION = {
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
        status: vi.fn(() => Effect.succeed(CONFIGURED_DESTINATION)),
        ...overrides,
    }
}

const metadataOf = (
    overrides: Partial<VolumeBackupMetadata> = {}
): VolumeBackupMetadata => ({
    id: BACKUP_ID,
    volumeName: VOLUME,
    serviceId: SERVICE_ID,
    environment: 'production',
    sizeBytes: 2048,
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'completed',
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

describe('off-host destination', () => {
    const ARCHIVE = Buffer.from('gzip-bytes')
    const ARCHIVE_SHA = createHash('sha256').update(ARCHIVE).digest('hex')

    it('keeps the local backup successful when the upload fails', async () => {
        const destination = configuredDestination({
            upload: vi.fn(() =>
                Effect.fail(new BackupDestinationError('upload denied'))
            ),
        })
        const { service, created } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 0, 0, 0, 0],
                outputs: ['', '4', '', ARCHIVE.toString('base64'), ''],
            },
            destination
        )

        const result = await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(result.status).toBe('completed')
        expect(result.remote.status).toBe('failed')
        expect(result.remote.error).toContain('upload denied')
        const sidecars = created
            .map((options) => options.Env?.[0] ?? '')
            .filter((env) => env.startsWith('METADATA_JSON='))
        expect(sidecars).toHaveLength(2)
        expect(sidecars[1]).toContain('"status":"failed"')
    })

    it('restores a remote-only backup after proving the upload checksum', async () => {
        const remote = metadataOf({ source: 'remote' })
        const destination = configuredDestination({
            head: vi.fn(() =>
                Effect.succeed({
                    key: `deployer-backups/volumes/${SERVICE_ID}/${BACKUP_ID}.tar.gz`,
                    sizeBytes: ARCHIVE.byteLength,
                    etag: 'etag',
                    sha256: ARCHIVE_SHA,
                    contentType: 'application/gzip',
                })
            ),
            download: vi.fn(() => Effect.succeed(new Uint8Array(ARCHIVE))),
        })
        const { service, created } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 1, 0, 0, 0],
                outputs: [JSON.stringify(remote), '', '', '10', ''],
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

        expect(result.volumeName).toBe(VOLUME)
        expect(
            created.some((options) =>
                (options.Cmd ?? []).some((part) => part.includes('base64 -d'))
            )
        ).toBe(true)
        expect(created.at(-1)?.Cmd?.[0]).toBe('tar')
    })

    it('lists remote-only rows from S3', async () => {
        const remote = metadataOf({ source: 'remote' })
        const destination = configuredDestination({
            list: vi.fn(() =>
                Effect.succeed([
                    {
                        key: `deployer-backups/volumes/${SERVICE_ID}/${BACKUP_ID}.json`,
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
                    key: `deployer-backups/volumes/${SERVICE_ID}/${BACKUP_ID}.tar.gz`,
                    sizeBytes: 2048,
                    etag: 'etag',
                    sha256: ARCHIVE_SHA,
                    contentType: 'application/gzip',
                })
            ),
        })
        const { service } = makeService(
            { volumes: [{ Name: VOLUME }], exitCodes: [0], outputs: [''] },
            destination
        )

        const result = await Effect.runPromise(service.listBackups(access))

        expect(result.backups).toHaveLength(1)
        expect(result.backups[0]).toMatchObject({
            id: BACKUP_ID,
            source: 'remote',
        })
    })
})

describe('service volume listing', () => {
    it('returns only volumes attributed to the service and reports running use', async () => {
        const { service, access: accessCalls } = makeService({
            volumes: [
                {
                    Name: VOLUME,
                    Driver: 'local',
                    UsageData: { Size: 4096 },
                },
                {
                    Name: `deployer-storage-${SERVICE_ID}`,
                    Driver: 'local',
                },
                {
                    Name: 'custom-data',
                    Labels: { 'deployer.service_id': SERVICE_ID },
                },
                {
                    Name: `deployer-storage-${OTHER_SERVICE_ID.slice(0, 12)}-production`,
                },
                {
                    Name: 'unrelated',
                },
            ],
            containers: [
                {
                    Id: 'running-1',
                    Mounts: [{ Type: 'volume', Name: VOLUME }],
                },
            ],
        })

        const result = await Effect.runPromise(service.listVolumes(access))

        expect(new Set(result.volumes.map((volume) => volume.name))).toEqual(
            new Set([`deployer-storage-${SERVICE_ID}`, VOLUME, 'custom-data'])
        )
        expect(result.volumes.find((volume) => volume.name === VOLUME)).toEqual(
            {
                name: VOLUME,
                driver: 'local',
                createdAt: null,
                sizeBytes: 4096,
                environment: 'production',
                ownership: 'name',
                inUse: true,
            }
        )
        expect(
            result.volumes.find((volume) => volume.name === 'custom-data')
                ?.inUse
        ).toBe(false)
        expect(accessCalls.assertReadAccess).toHaveBeenCalledWith(
            { serviceId: SERVICE_ID },
            'user-1',
            null
        )
    })

    it('reports "in use unknown" when the running containers cannot be listed', async () => {
        const { service, engine } = makeService({
            volumes: [{ Name: VOLUME }],
        })
        ;(engine.containers.list as ReturnType<typeof vi.fn>).mockReturnValue(
            Effect.fail(new Error('engine down'))
        )

        const result = await Effect.runPromise(service.listVolumes(access))

        expect(result.volumes[0]?.inUse).toBeNull()
    })
})

describe('create backup', () => {
    it('refuses a volume that cannot be attributed to the service', async () => {
        const { service, created } = makeService({
            volumes: [{ Name: 'someone-elses-volume' }],
        })

        const error = await Effect.runPromise(
            Effect.flip(
                service.createBackup({
                    ...access,
                    volumeName: 'someone-elses-volume',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain(
            'refusing to back up'
        )
        expect(created).toEqual([])
    })

    it('runs tar with argv, mounts the source read-only, then records size and metadata', async () => {
        const {
            service,
            created,
            access: accessCalls,
        } = makeService({
            volumes: [{ Name: VOLUME }],
            exitCodes: [0, 0, 0],
            outputs: ['', '1024', ''],
        })

        const result = await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(result.volumeName).toBe(VOLUME)
        expect(result.environment).toBe('production')
        expect(result.sizeBytes).toBe(1024)
        expect(result.status).toBe('completed')

        expect(created).toHaveLength(3)
        expect(created[0]?.Cmd).toEqual([
            'tar',
            'czf',
            `/backups/${result.id}.tar.gz`,
            '-C',
            '/source',
            '.',
        ])
        expect(created[0]?.HostConfig?.Mounts).toEqual([
            {
                Type: 'volume',
                Source: VOLUME,
                Target: '/source',
                ReadOnly: true,
            },
            {
                Type: 'volume',
                Source: 'deployer-volume-backups',
                Target: '/backups',
                ReadOnly: false,
            },
        ])
        expect(created[1]?.Cmd).toEqual([
            'stat',
            '-c',
            '%s',
            `/backups/${result.id}.tar.gz`,
        ])
        expect(created[2]?.Cmd?.slice(0, 2)).toEqual(['sh', '-c'])
        expect(created[2]?.Env?.[0]).toContain(result.id)
        expect(accessCalls.assertServiceWriteAccess).toHaveBeenCalledWith(
            SERVICE_ID,
            'user-1',
            null
        )
    })

    it('removes a partial archive and fails when tar fails', async () => {
        const { service, created } = makeService({
            volumes: [{ Name: VOLUME }],
            exitCodes: [1, 0],
            outputs: ['tar: write error', ''],
        })

        const error = await Effect.runPromise(
            Effect.flip(service.createBackup({ ...access, volumeName: VOLUME }))
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as RuntimeConflict).reason).toContain('tar: write error')
        expect(created).toHaveLength(2)
        expect(created[1]?.Cmd?.[0]).toBe('rm')
    })
})

describe('restore backup', () => {
    it('refuses without confirmation, naming the running container that mounts the volume', async () => {
        const { service, created } = makeService({
            containers: [
                {
                    Id: 'running-1',
                    Names: ['/api'],
                    Mounts: [{ Type: 'volume', Name: VOLUME }],
                },
            ],
            exitCodes: [0],
            outputs: [JSON.stringify(metadataOf())],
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
        const reason = (error as RuntimeInvalid).reason
        expect(reason).toContain('writes the backup over')
        expect(reason).toContain('mounted by running container api')
        expect(reason).toContain('confirm: true')
        // Only the metadata read ran; nothing extracted yet.
        expect(created).toHaveLength(1)
        expect(created[0]?.Cmd).toEqual(['cat', `/backups/${BACKUP_ID}.json`])
    })

    it('extracts into the volume when the caller confirms the overwrite', async () => {
        const { service, created } = makeService({
            volumes: [{ Name: VOLUME }],
            containers: [
                {
                    Id: 'running-1',
                    Names: ['/api'],
                    Mounts: [{ Type: 'volume', Name: VOLUME }],
                },
            ],
            exitCodes: [0, 0, 0],
            outputs: [JSON.stringify(metadataOf()), '2048', ''],
        })

        const result = await Effect.runPromise(
            service.restoreBackup({
                ...access,
                backupId: BACKUP_ID,
                confirm: true,
            })
        )

        expect(result.volumeName).toBe(VOLUME)
        expect(result.environment).toBe('production')
        expect(created).toHaveLength(3)
        expect(created[2]?.Cmd).toEqual([
            'tar',
            'xzf',
            `/backups/${BACKUP_ID}.tar.gz`,
            '-C',
            '/target',
        ])
        expect(created[2]?.HostConfig?.Mounts).toEqual([
            {
                Type: 'volume',
                Source: 'deployer-volume-backups',
                Target: '/backups',
                ReadOnly: true,
            },
            {
                Type: 'volume',
                Source: VOLUME,
                Target: '/target',
                ReadOnly: false,
            },
        ])
    })

    it('refuses when the recorded volume now belongs to someone else', async () => {
        const { service, created } = makeService({
            volumes: [
                {
                    Name: VOLUME,
                    Labels: { 'deployer.service_id': OTHER_SERVICE_ID },
                },
            ],
            exitCodes: [0],
            outputs: [JSON.stringify(metadataOf())],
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

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain(
            'not currently a volume this service owns'
        )
        expect(created).toHaveLength(1)
    })

    it('refuses when the volume no longer exists', async () => {
        const { service } = makeService({
            containers: [],
            exitCodes: [0, 0],
            outputs: [JSON.stringify(metadataOf()), '2048'],
            missingVolume: VOLUME,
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
    })
})

describe('backup metadata and ownership', () => {
    it('lists only this service’s sidecars, newest first', async () => {
        const older = metadataOf({
            id: '44444444-4444-4444-8444-444444444444',
            createdAt: '2025-01-01T00:00:00.000Z',
        })
        const newer = metadataOf({
            id: '55555555-5555-4555-8555-555555555555',
            createdAt: '2026-02-01T00:00:00.000Z',
        })
        const other = metadataOf({
            id: '66666666-6666-4666-8666-666666666666',
            serviceId: OTHER_SERVICE_ID,
        })
        const { service } = makeService({
            exitCodes: [0],
            outputs: [
                `${JSON.stringify(older)}\n${JSON.stringify(other)}\n${JSON.stringify(newer)}\n`,
            ],
        })

        const result = await Effect.runPromise(service.listBackups(access))

        expect(result.backups.map((backup) => backup.id)).toEqual([
            newer.id,
            older.id,
        ])
    })

    it('downloads the archive as base64 without whitespace', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0, 0],
            outputs: [JSON.stringify(metadataOf()), '12', 'H4sI\nAAAA\n'],
        })

        const result = await Effect.runPromise(
            service.downloadBackup({ ...access, backupId: BACKUP_ID })
        )

        expect(result.content).toBe('H4sIAAAA')
        expect(result.filename).toBe(
            `${VOLUME}-${BACKUP_ID.slice(0, 8)}.tar.gz`
        )
        expect(created[2]?.Cmd).toEqual([
            'base64',
            `/backups/${BACKUP_ID}.tar.gz`,
        ])
    })

    it('deletes the archive and its sidecar', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0],
            outputs: [JSON.stringify(metadataOf()), ''],
        })

        const result = await Effect.runPromise(
            service.deleteBackup({ ...access, backupId: BACKUP_ID })
        )

        expect(result.success).toBe(true)
        expect(created[1]?.Cmd).toEqual([
            'rm',
            '-f',
            `/backups/${BACKUP_ID}.tar.gz`,
            `/backups/${BACKUP_ID}.json`,
        ])
    })

    it('treats another service’s backup as not found', async () => {
        const { service, created } = makeService({
            exitCodes: [0],
            outputs: [
                JSON.stringify(metadataOf({ serviceId: OTHER_SERVICE_ID })),
            ],
        })

        const error = await Effect.runPromise(
            Effect.flip(
                service.downloadBackup({
                    ...access,
                    backupId: BACKUP_ID,
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeNotFound)
        expect(created).toHaveLength(1)
    })

    it('refuses a path-like backup id before any container runs', async () => {
        const { service, created } = makeService()

        const error = await Effect.runPromise(
            Effect.flip(
                service.downloadBackup({
                    ...access,
                    backupId: '../../etc/passwd',
                })
            )
        )

        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect(created).toEqual([])
    })
})
