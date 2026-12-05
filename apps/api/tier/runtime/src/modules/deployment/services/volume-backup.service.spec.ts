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
    encryptBackupArchive,
    resolveBackupEncryption,
} from '../../../core/backup/backup-encryption.rules'
import { BackupEncryption } from '../../../core/backup/backup-encryption.service'
import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import { provideTo } from '../../runners/testing'
import { ServiceVolumeAccessPort } from '../deployment.ports'

import { VolumeBackupConfigPort } from './volume-backup.ports'
import { VolumeBackupService } from './volume-backup.service'

import type { VolumeBackupMetadata } from './volume-backup.rules'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const VOLUME = `deployer-storage-${SERVICE_ID.slice(0, 12)}-production`
const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const ARCHIVE = Buffer.from('gzip-bytes')
const ARCHIVE_SHA = createHash('sha256').update(ARCHIVE).digest('hex')
const ARCHIVE_SIZE = String(ARCHIVE.byteLength)
const ARCHIVE_B64 = ARCHIVE.toString('base64')

/**
 * Unencrypted volume create: tar scratch -> stat -> download -> write backup ->
 * stat backup -> sidecar. No key is configured, so the bytes are unchanged.
 * The last two entries are automatic retention: list sidecars, then record the
 * (empty) prune result.
 */
const CREATE_EXIT_CODES = [0, 0, 0, 0, 0, 0, 0] as const
const CREATE_OUTPUTS = [
    '',
    ARCHIVE_SIZE,
    ARCHIVE_B64,
    '@written-size',
    '',
    '',
    '',
] as const
const TEST_KEY =
    '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'
const KEY_ENV = { BACKUP_ENCRYPTION_KEY: TEST_KEY }

function encryptedArchive() {
    const resolution = resolveBackupEncryption(KEY_ENV)
    if (resolution.kind !== 'configured') {
        throw new Error('test key must configure encryption')
    }
    return encryptBackupArchive({ plaintext: ARCHIVE, resolution })
}

function encryptedFixture() {
    const encrypted = encryptedArchive()
    return {
        encrypted,
        meta: metadataOf({
            sizeBytes: encrypted.ciphertext.byteLength,
            encryption: {
                ...encrypted.state,
                nonceBase64: encrypted.nonceBase64,
                tagBase64: encrypted.tagBase64,
                plaintextSizeBytes: encrypted.plaintextSizeBytes,
                plaintextSha256: encrypted.plaintextSha256,
            },
        }),
    }
}

type FakeDockerInput = {
    readonly volumes?: readonly Record<string, unknown>[]
    readonly containers?: readonly Record<string, unknown>[]
    readonly exitCodes?: readonly number[]
    readonly outputs?: readonly string[]
    readonly missingVolume?: string | null
    /** Sidecars the fake `find` reports before any written by this operation. */
    readonly metadataRows?: readonly VolumeBackupMetadata[]
    /** Archive ids whose local `stat` fails (the archive is gone locally). */
    readonly missingArchiveIds?: ReadonlySet<string>
}

function fakeDocker(input: FakeDockerInput = {}) {
    const created: CreateContainerOptions[] = []
    const byContainerId = new Map<string, CreateContainerOptions>()
    const metadataById = new Map<string, string>()
    let lastRetentionJson: string | null = null
    const exitCodes = [...(input.exitCodes ?? [])]
    const outputs = [...(input.outputs ?? [])]

    const writtenInputs: string[] = []
    const writtenArchiveBase64 = () => writtenInputs.at(-1) ?? ''
    const outputOf = (value: string): string => {
        if (value === '@written-archive') return writtenArchiveBase64()
        if (value === '@written-size') {
            return String(
                Buffer.from(writtenArchiveBase64(), 'base64').byteLength
            )
        }
        if (value === '@written-sha') {
            return createHash('sha256')
                .update(Buffer.from(writtenArchiveBase64(), 'base64'))
                .digest('hex')
        }
        if (value === '@backup-lines') {
            return [
                ...(input.metadataRows ?? []).map((row) =>
                    JSON.stringify(row)
                ),
                ...metadataById.values(),
            ].join('\n')
        }
        if (value === '@retention-json') return lastRetentionJson ?? ''
        return value
    }

    const engine = {
        volumes: {
            list: vi.fn(() => Effect.succeed([...(input.volumes ?? [])])),
            ensure: vi.fn(() => Effect.void),
            remove: vi.fn(() => Effect.void),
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
                const id = `container-${String(created.length)}`
                byContainerId.set(id, options)
                const operation =
                    options.Labels?.['deployer.volume_backup_operation']
                const backupId =
                    options.Labels?.['deployer.volume_backup_id']
                const metadataJson = options.Env?.find((entry) =>
                    entry.startsWith('METADATA_JSON=')
                )
                if (
                    operation === 'write-metadata' &&
                    backupId !== undefined &&
                    metadataJson !== undefined
                ) {
                    metadataById.set(
                        backupId,
                        metadataJson.slice('METADATA_JSON='.length)
                    )
                }
                const retentionJson = options.Env?.find((entry) =>
                    entry.startsWith('RETENTION_JSON=')
                )
                if (
                    operation === 'write-retention' &&
                    retentionJson !== undefined
                ) {
                    lastRetentionJson = retentionJson.slice(
                        'RETENTION_JSON='.length
                    )
                }
                return Effect.succeed({ id })
            }),
            start: vi.fn(() => Effect.void),
            wait: vi.fn((id: string) => {
                const options = byContainerId.get(id)
                const operation =
                    options?.Labels?.['deployer.volume_backup_operation']
                const backupId =
                    options?.Labels?.['deployer.volume_backup_id']
                if (
                    operation === 'stat' &&
                    backupId !== undefined &&
                    input.missingArchiveIds?.has(backupId) === true
                ) {
                    return Effect.succeed(1)
                }
                return Effect.succeed(exitCodes.shift() ?? 0)
            }),
            remove: vi.fn(() => Effect.void),
        },
        exec: {
            capture: vi.fn((_id: string, _cmd: string[], input?: string) => {
                if (input !== undefined) writtenInputs.push(input)
                return Effect.succeed({ exitCode: 0, output: '' })
            }),
        },
        logs: {
            read: vi.fn(() => Effect.succeed(outputOf(outputs.shift() ?? ''))),
        },
    }

    return {
        engine,
        created,
        exitCodes,
        outputs,
        exec: engine.exec,
        metadataById,
        retentionJson: () => lastRetentionJson,
    }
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
        secondaryStatus: vi.fn(() => Effect.succeed(DISABLED_DESTINATION)),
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
    destination: Record<string, ReturnType<typeof vi.fn>> = fakeDestination(),
    encryptionEnv: Record<string, string | undefined> = {},
    retentionKeep = 7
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
            Effect.provideService(BackupDestination, destination as never),
            Effect.provideService(VolumeBackupConfigPort, {
                retentionKeep: () => retentionKeep,
            } as never),
            Effect.provideService(
                BackupEncryption,
                new BackupEncryption.live({
                    get: (key: string) => encryptionEnv[key],
                }) as never
            )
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
    encryption: {
        status: 'unencrypted',
        algorithm: null,
        version: null,
        keyVersion: null,
        kdfVersion: null,
        nonceBase64: null,
        tagBase64: null,
        plaintextSizeBytes: null,
        plaintextSha256: null,
    },
    lastDrill: null,
    drills: [],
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

describe('volume backup encryption and drills', () => {
    it('encrypts the tar before it reaches the backup volume', async () => {
        const { service, created, exec } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [...CREATE_EXIT_CODES],
                outputs: [...CREATE_OUTPUTS],
            },
            undefined,
            KEY_ENV
        )

        const result = await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(result.encryption).toMatchObject({
            status: 'encrypted',
            algorithm: 'aes-256-gcm',
        })
        expect(created[0]?.HostConfig?.Mounts?.[1]?.Source).toMatch(
            /^deployer-volume-backup-scratch-/
        )
        const writeArchive = created[3]
        expect(writeArchive?.Cmd?.[0]).toBe('sleep')
        const stored = Buffer.from(
            exec.capture.mock.calls[0]?.[2] ?? '',
            'base64'
        )
        expect(stored.equals(ARCHIVE)).toBe(false)
        expect(result.sizeBytes).toBe(stored.byteLength)
        expect(created[5]?.Env?.[0]).not.toContain(TEST_KEY)
    })

    it('uploads the ciphertext, not the plaintext, for a volume backup', async () => {
        const upload = vi.fn(
            (_input: { body: Uint8Array; sha256: string; key: string }) =>
                Effect.succeed({
                    destination: 's3://backups/deployer-backups',
                    objectKey: `deployer-backups/volumes/${SERVICE_ID}/${BACKUP_ID}.tar.gz`,
                    sizeBytes: 0,
                    etag: 'etag',
                    uploadedAt: '2026-01-01T00:00:00.000Z',
                    verification: { status: 'ok' as const, reason: null },
                })
        )
        const destination = {
            ...fakeDestination(),
            status: vi.fn(() =>
                Effect.succeed({
                    configured: true,
                    misconfigured: false,
                    healthy: true,
                    endpoint: 'https://s3.example.com',
                    bucket: 'backups',
                    prefix: 'deployer-backups',
                    reason: null,
                })
            ),
            upload,
        }
        const { service, exec } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 0, 0, 0, 0, 0, 0, 0, 0],
                outputs: [
                    '',
                    ARCHIVE_SIZE,
                    ARCHIVE_B64,
                    '@written-size',
                    '',
                    '@written-archive',
                    '',
                    '',
                    '',
                ],
            },
            destination,
            KEY_ENV
        )

        const result = await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(result.remote.status).toBe('ok')
        const stored = Buffer.from(
            exec.capture.mock.calls[0]?.[2] ?? '',
            'base64'
        )
        const archived = upload.mock.calls[0]?.[0]
        if (archived === undefined) throw new Error('expected an upload')
        expect(Buffer.from(archived.body).equals(stored)).toBe(true)
        expect(Buffer.from(archived.body).equals(ARCHIVE)).toBe(false)
        expect(archived.sha256).toBe(
            createHash('sha256').update(stored).digest('hex')
        )
    })

    it('uploads to the primary and the secondary and records both copy states', async () => {
        const SECONDARY = {
            configured: true,
            misconfigured: false,
            healthy: true,
            endpoint: 'https://replica.example.com',
            bucket: 'replica',
            prefix: 'deployer-backups',
            reason: null,
        }
        const upload = vi.fn(
            (
                input: { readonly body: Uint8Array; readonly key: string },
                kind: 'primary' | 'secondary' = 'primary'
            ) =>
                Effect.succeed({
                    destination: `s3://${kind}/deployer-backups`,
                    objectKey: `deployer-backups/${input.key}`,
                    sizeBytes: input.body.byteLength,
                    etag: `${kind}-etag`,
                    uploadedAt: '2026-01-01T00:00:00.000Z',
                    verification: { status: 'ok' as const, reason: null },
                })
        )
        const destination = {
            ...fakeDestination(),
            status: vi.fn(() => Effect.succeed(CONFIGURED_DESTINATION)),
            secondaryStatus: vi.fn(() => Effect.succeed(SECONDARY)),
            upload,
        }
        const { service, created } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 0, 0, 0, 0, 0, 0, 0, 0],
                outputs: [
                    '',
                    ARCHIVE_SIZE,
                    ARCHIVE_B64,
                    '@written-size',
                    '',
                    '@written-archive',
                    '',
                    '',
                    '',
                ],
            },
            destination
        )

        const result = await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(result.remote).toMatchObject({
            status: 'ok',
            destination: 's3://primary/deployer-backups',
        })
        expect(result.secondary).toMatchObject({
            status: 'ok',
            destination: 's3://secondary/deployer-backups',
        })
        expect(upload.mock.calls.map((call) => call[1])).toEqual([
            'primary',
            'secondary',
            'primary',
            'secondary',
        ])
        const sidecars = created
            .map((options) => options.Env?.[0] ?? '')
            .filter((env) => env.startsWith('METADATA_JSON='))
        expect(sidecars.at(-1)).toContain('"secondary":{"status":"ok"')
    })

    it('extracts into scratch volumes and removes them after a passed drill', async () => {
        const { meta, encrypted } = encryptedFixture()
        const { service, created, engine } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 0, 0, 0, 0, 0],
                outputs: [
                    JSON.stringify(meta),
                    String(encrypted.ciphertext.byteLength),
                    encrypted.ciphertext.toString('base64'),
                    '',
                    '7\n',
                    '',
                ],
            },
            undefined,
            KEY_ENV
        )

        const result = await Effect.runPromise(
            service.drillBackup({ ...access, backupId: BACKUP_ID })
        )

        expect(result.drill).toMatchObject({
            status: 'passed',
            kind: 'volume',
            fileCount: 7,
        })
        expect(result.backup.lastDrill?.status).toBe('passed')
        // The live volume is never mounted during a drill.
        for (const options of created) {
            for (const mount of options.HostConfig?.Mounts ?? []) {
                expect(mount.Source).not.toBe(VOLUME)
            }
        }
        expect(engine.volumes.remove).toHaveBeenCalledTimes(2)
    })

    it('removes both scratch volumes and records a failed drill', async () => {
        const { meta, encrypted } = encryptedFixture()
        const { service, created, engine } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 0, 0, 1, 0],
                outputs: [
                    JSON.stringify(meta),
                    String(encrypted.ciphertext.byteLength),
                    encrypted.ciphertext.toString('base64'),
                    'tar: unexpected EOF',
                    '',
                ],
            },
            undefined,
            KEY_ENV
        )

        const error = await Effect.runPromise(
            Effect.flip(service.drillBackup({ ...access, backupId: BACKUP_ID }))
        )
        expect(error).toBeInstanceOf(RuntimeConflict)
        expect(engine.volumes.remove).toHaveBeenCalledTimes(2)
        const sidecars = created
            .map((options) => options.Env?.[0] ?? '')
            .filter((env) => env.startsWith('METADATA_JSON='))
        expect(sidecars.at(-1)).toContain('"status":"failed"')
    })

    it('refuses to download an encrypted backup when the key is missing', async () => {
        const { meta, encrypted } = encryptedFixture()
        const { service } = makeService({
            exitCodes: [0, 0, 0],
            outputs: [
                JSON.stringify(meta),
                String(encrypted.ciphertext.byteLength),
                encrypted.ciphertext.toString('base64'),
            ],
        })

        const error = await Effect.runPromise(
            Effect.flip(
                service.downloadBackup({ ...access, backupId: BACKUP_ID })
            )
        )
        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as RuntimeConflict).reason).toContain(
            'BACKUP_ENCRYPTION_KEY'
        )
    })
})

describe('off-host destination', () => {
    it('keeps the local backup successful when the upload fails', async () => {
        const destination = configuredDestination({
            upload: vi.fn(() =>
                Effect.fail(new BackupDestinationError('upload denied'))
            ),
        })
        const { service, created } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 0, 0, 0, 0, 0, 0, 0, 0],
                outputs: [
                    ...CREATE_OUTPUTS.slice(0, 5),
                    ARCHIVE_B64,
                    '',
                    '',
                    '',
                ],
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
        const { service, created, exec } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 1, 0, 0],
                outputs: [
                    JSON.stringify(remote),
                    '',
                    String(ARCHIVE.byteLength),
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

        expect(result.volumeName).toBe(VOLUME)
        expect(
            exec.capture.mock.calls.some((call) =>
                ((call[1] as string[] | undefined) ?? []).some((part) =>
                    part.includes('base64 -d')
                )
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
            exitCodes: [...CREATE_EXIT_CODES],
            outputs: [...CREATE_OUTPUTS],
        })

        const result = await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(result.volumeName).toBe(VOLUME)
        expect(result.environment).toBe('production')
        expect(result.sizeBytes).toBe(ARCHIVE.byteLength)
        expect(result.status).toBe('completed')
        expect(result.encryption.status).toBe('unencrypted')

        expect(created).toHaveLength(8)
        expect(created[0]?.Cmd).toEqual([
            'tar',
            'czf',
            `/backups/${result.id}.tar.gz`,
            '-C',
            '/source',
            '.',
        ])
        expect(created[0]?.HostConfig?.Mounts?.[0]).toEqual({
            Type: 'volume',
            Source: VOLUME,
            Target: '/source',
            ReadOnly: true,
        })
        // The tar wrote to a generated scratch volume, never the backup volume.
        expect(created[0]?.HostConfig?.Mounts?.[1]).toMatchObject({
            Target: '/backups',
            ReadOnly: false,
        })
        expect(created[0]?.HostConfig?.Mounts?.[1]?.Source).toMatch(
            /^deployer-volume-backup-scratch-/
        )
        expect(created[1]?.Cmd).toEqual([
            'stat',
            '-c',
            '%s',
            `/backups/${result.id}.tar.gz`,
        ])
        expect(created[2]?.Cmd?.[0]).toBe('base64')
        expect(created[5]?.Cmd?.slice(0, 2)).toEqual(['sh', '-c'])
        expect(created[5]?.Env?.[0]).toContain(result.id)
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

describe('automatic volume-backup retention', () => {
    const OLD_IDS = [
        'aaaaaaaa-0000-4000-8000-000000000001',
        'aaaaaaaa-0000-4000-8000-000000000002',
        'aaaaaaaa-0000-4000-8000-000000000003',
        'aaaaaaaa-0000-4000-8000-000000000004',
        'aaaaaaaa-0000-4000-8000-000000000005',
    ] as const

    const oldBackup = (
        id: string,
        minute: number,
        overrides: Partial<VolumeBackupMetadata> = {}
    ) =>
        metadataOf({
            id,
            createdAt: `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`,
            ...overrides,
        })

    const deletedIds = (created: CreateContainerOptions[]) =>
        created
            .filter(
                (options) =>
                    options.Labels?.['deployer.volume_backup_operation'] ===
                    'delete'
            )
            .map(
                (options) =>
                    options.Labels?.['deployer.volume_backup_id'] ?? ''
            )

    const createOutputs = (listOutput: string) => [
        ...CREATE_OUTPUTS.slice(0, 5),
        listOutput,
        '',
    ]

    it('prunes the oldest completed backups beyond keep=3 and protects the newest', async () => {
        const { service, created } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [...CREATE_EXIT_CODES],
                outputs: createOutputs('@backup-lines'),
                metadataRows: OLD_IDS.map((id, index) => oldBackup(id, index)),
            },
            undefined,
            {},
            3
        )

        const result = await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(result.status).toBe('completed')
        expect(deletedIds(created).sort()).toEqual(
            [OLD_IDS[0], OLD_IDS[1], OLD_IDS[2]].sort()
        )
        expect(created).not.toContainEqual(
            expect.objectContaining({
                Labels: expect.objectContaining({
                    'deployer.volume_backup_id': result.id,
                    'deployer.volume_backup_operation': 'delete',
                }),
            })
        )
        expect(created).toContainEqual(
            expect.objectContaining({
                Labels: expect.objectContaining({
                    'deployer.volume_backup_operation': 'write-retention',
                }),
            })
        )
    })

    it('keeps only the newest completed backup when keep=1', async () => {
        const { service, created } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [...CREATE_EXIT_CODES],
                outputs: createOutputs('@backup-lines'),
                metadataRows: OLD_IDS.slice(0, 2).map((id, index) =>
                    oldBackup(id, index)
                ),
            },
            undefined,
            {},
            1
        )

        await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(deletedIds(created).sort()).toEqual(
            [OLD_IDS[0], OLD_IDS[1]].sort()
        )
    })

    it('deletes nothing while under the default limit and reports the result', async () => {
        const { service, created } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 0, 0, 0, 0, 0, 0, 0, 0],
                outputs: [
                    ...createOutputs('@backup-lines'),
                    '',
                    '',
                    '',
                    '@backup-lines',
                    '@retention-json',
                ],
                metadataRows: OLD_IDS.slice(0, 2).map((id, index) =>
                    oldBackup(id, index)
                ),
            },
            undefined,
            {},
            7
        )

        await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )
        const answer = await Effect.runPromise(service.listBackups(access))

        expect(deletedIds(created)).toEqual([])
        expect(answer.retentionKeep).toBe(7)
        expect(answer.lastPrune).toMatchObject({
            keep: 7,
            completedCount: 3,
            prunedCount: 0,
            failed: false,
        })
    })

    it('never deletes a row whose only remaining copy is remote', async () => {
        const remoteOnlyOld = oldBackup(OLD_IDS[1], 2, {
            remote: {
                status: 'ok',
                destination: 's3://backups/deployer-backups',
                objectKey: `deployer-backups/volumes/${SERVICE_ID}/${OLD_IDS[1]}.tar.gz`,
                uploadedAt: '2026-01-01T00:02:00.000Z',
                sizeBytes: 2048,
                etag: 'etag',
                error: null,
            },
        })
        const { service, created, retentionJson } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [...CREATE_EXIT_CODES],
                outputs: createOutputs('@backup-lines'),
                metadataRows: [oldBackup(OLD_IDS[0], 1), remoteOnlyOld],
                missingArchiveIds: new Set([OLD_IDS[1]]),
            },
            undefined,
            {},
            1
        )

        await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(deletedIds(created)).toEqual([OLD_IDS[0]])
        expect(retentionJson()).toContain(
            `"skippedRemoteOnlyIds":["${OLD_IDS[1]}"]`
        )
    })

    it('ignores failed and in-flight rows', async () => {
        const { service, created } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [...CREATE_EXIT_CODES],
                outputs: createOutputs('@backup-lines'),
                metadataRows: [
                    oldBackup(OLD_IDS[0], 1, { status: 'failed' }),
                    oldBackup(OLD_IDS[1], 2, { status: 'creating' }),
                    oldBackup(OLD_IDS[2], 3),
                ],
            },
            undefined,
            {},
            1
        )

        await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(deletedIds(created)).toEqual([OLD_IDS[2]])
    })

    it('does not fail the backup when the prune listing fails', async () => {
        const { service, created, retentionJson } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 0, 0, 0, 0, 1],
                outputs: [...CREATE_OUTPUTS.slice(0, 5), 'find: boom'],
            },
            undefined,
            {},
            1
        )

        const result = await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(result.status).toBe('completed')
        expect(deletedIds(created)).toEqual([])
        expect(retentionJson()).toContain('"failed":true')
    })

    it('records a failed prune and keeps the new backup when one delete fails', async () => {
        const { service, created, retentionJson } = makeService(
            {
                volumes: [{ Name: VOLUME }],
                exitCodes: [0, 0, 0, 0, 0, 0, 0, 0, 1],
                outputs: createOutputs('@backup-lines'),
                metadataRows: [oldBackup(OLD_IDS[0], 1)],
            },
            undefined,
            {},
            1
        )

        const result = await Effect.runPromise(
            service.createBackup({ ...access, volumeName: VOLUME })
        )

        expect(result.status).toBe('completed')
        expect(deletedIds(created)).toEqual([OLD_IDS[0]])
        expect(retentionJson()).toContain('"failed":true')
        expect(retentionJson()).toContain('"prunedCount":0')
        expect(created).not.toContainEqual(
            expect.objectContaining({
                Labels: expect.objectContaining({
                    'deployer.volume_backup_id': result.id,
                    'deployer.volume_backup_operation': 'delete',
                }),
            })
        )
    })
})
