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
} from '../../../../core/backup/backup-destination/backup-destination.service'
import {
    decryptBackupArchive,
    encryptBackupArchive,
    resolveBackupEncryption,
} from '../../../../core/backup/backup-encryption/backup-encryption.rules'
import { BackupEncryption } from '../../../../core/backup/backup-encryption/backup-encryption.service'
import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { provideTo } from '../../../runners/testing'
import { PlatformDbBackupConfigPort } from '../../platform-db-backup/platform-db-backup.ports'
import {
    type PlatformDbBackupMetadata,
    type PlatformDbConnection,
} from '../../platform-db-backup/platform-db-backup.rules'

import { PlatformDbBackupService } from './platform-db-backup.service'

const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const OTHER_ID = '44444444-4444-4444-8444-444444444444'
const PASSWORD = 's3cr3t-p@ss word'
const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const PLAINTEXT = Buffer.from('custom-format-dump-bytes')
const PLAINTEXT_SHA = createHash('sha256').update(PLAINTEXT).digest('hex')
const PLAINTEXT_B64 = PLAINTEXT.toString('base64')
const PLAINTEXT_SIZE = String(PLAINTEXT.byteLength)
const TEST_KEY =
    '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'
const OTHER_KEY =
    'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100'
const KEY_ENV = { BACKUP_ENCRYPTION_KEY: TEST_KEY }
const OTHER_KEY_ENV = { BACKUP_ENCRYPTION_KEY: OTHER_KEY }

function encryptedArchive() {
    const resolution = resolveBackupEncryption(KEY_ENV)
    if (resolution.kind !== 'configured') {
        throw new Error('test key must configure encryption')
    }
    return encryptBackupArchive({ plaintext: PLAINTEXT, resolution })
}

function encryptedFixture() {
    const encrypted = encryptedArchive()
    return {
        encrypted,
        meta: metadata({
            sizeBytes: encrypted.ciphertext.byteLength,
            sha256: createHash('sha256')
                .update(encrypted.ciphertext)
                .digest('hex'),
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

/**
 * The unencrypted create flow: dump -> stat scratch -> sha256 scratch ->
 * read scratch -> write ciphertext-to-be -> stat backup -> sha256 backup ->
 * sidecar -> retention list. No key is configured, so the stored bytes are the
 * dump bytes and `encryption.status` is `unencrypted`.
 */
const CREATE_EXIT_CODES = [0, 0, 0, 0, 0, 0, 0, 0] as const
const CREATE_OUTPUTS = [
    '',
    PLAINTEXT_SIZE,
    PLAINTEXT_SHA,
    PLAINTEXT_B64,
    '@written-size',
    '@written-sha',
    '',
    '',
] as const

/** Create + publish: the publish download must return the written archive bytes. */
const CONFIGURED_OUTPUTS = [
    ...CREATE_OUTPUTS.slice(0, 7),
    '@written-archive',
    '',
] as const
const CONFIGURED_EXIT_CODES = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] as const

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
        return value
    }

    const engine = {
        volumes: {
            ensure: vi.fn(() => Effect.void),
            remove: vi.fn(() => Effect.void),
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

    return { engine, created, exitCodes, outputs, exec: engine.exec }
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
    input: FakeDockerInput = {},
    destination: Record<string, ReturnType<typeof vi.fn>> = fakeDestination(),
    encryptionEnv: Record<string, string | undefined> = {}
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
            Effect.provideService(BackupDestination, destination as never),
            Effect.provideService(
                BackupEncryption,
                new BackupEncryption.live({
                    get: (key: string) => encryptionEnv[key],
                }) as never
            )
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
                exitCodes: [...CREATE_EXIT_CODES],
                outputs: [...CREATE_OUTPUTS],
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
            exitCodes: [...CREATE_EXIT_CODES],
            outputs: [...CREATE_OUTPUTS],
        })

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result).toMatchObject({
            database: 'deployer',
            sizeBytes: PLAINTEXT.byteLength,
            format: 'custom',
            status: 'completed',
            sha256: PLAINTEXT_SHA,
            encryption: { status: 'unencrypted' },
        })
        expect(created).toHaveLength(9)
        const dump = created[0]
        expect(dump?.Cmd?.[0]).toBe('pg_dump')
        expect(JSON.stringify(dump?.Cmd)).not.toContain(PASSWORD)
        expect(dump?.Env).toContain(`PGPASSWORD=${PASSWORD}`)
        expect(dump?.HostConfig?.NetworkMode).toBe('deployer-platform')
        // The dump wrote to the generated scratch volume, not the backup volume.
        expect(dump?.HostConfig?.Mounts?.[0]?.Source).not.toBe(
            'deployer-db-backups'
        )
        expect(created[1]?.Cmd?.slice(0, 3)).toEqual(['stat', '-c', '%s'])
        expect(created[2]?.Cmd?.[0]).toBe('sha256sum')
        expect(created[3]?.Cmd?.[0]).toBe('base64')
        expect(created[7]?.Env?.[0]).toContain('"sha256"')
        expect(config.retentionKeep).toHaveBeenCalled()
    })

    it('does not fail the backup when retention cannot list the volume', async () => {
        const { service, created } = makeService({
            exitCodes: [0, 0, 0, 0, 0, 0, 0, 1],
            outputs: [...CREATE_OUTPUTS.slice(0, 7), 'find failed'],
        })
        const result = await Effect.runPromise(service.createBackup(access))
        expect(result.status).toBe('completed')
        // Eight operation containers plus the failed retention list.
        expect(created).toHaveLength(9)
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
            sizeBytes: 3,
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

describe('encryption at rest', () => {
    it('encrypts the dump before writing it and keeps the sidecar key-free', async () => {
        const { service, created, engine, exec } = makeService(
            {
                exitCodes: [...CREATE_EXIT_CODES],
                outputs: [...CREATE_OUTPUTS],
            },
            undefined,
            KEY_ENV
        )

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result.encryption).toMatchObject({
            status: 'encrypted',
            algorithm: 'aes-256-gcm',
            version: 1,
            keyVersion: 1,
            kdfVersion: null,
        })

        const writeArchive = created[4]
        expect(writeArchive?.Cmd?.[0]).toBe('sleep')
        const stored = Buffer.from(
            exec.capture.mock.calls[0]?.[2] ?? '',
            'base64'
        )
        expect(stored.equals(PLAINTEXT)).toBe(false)
        expect(result.sizeBytes).toBe(stored.byteLength)
        expect(result.sha256).toBe(
            createHash('sha256').update(stored).digest('hex')
        )

        const sidecar = JSON.parse(
            (created[7]?.Env?.[0] ?? '').replace('METADATA_JSON=', '')
        ) as {
            encryption: {
                status: string
                nonceBase64: string
                tagBase64: string
                plaintextSha256: string
            }
            sha256: string
        }
        expect(sidecar.encryption.status).toBe('encrypted')
        expect(sidecar.encryption.nonceBase64).not.toBe('')
        expect(sidecar.encryption.tagBase64).not.toBe('')
        expect(sidecar.sha256).toBe(result.sha256)
        expect(JSON.stringify(sidecar)).not.toContain(TEST_KEY)
        expect(JSON.stringify(sidecar)).not.toContain(PLAINTEXT_B64)

        // The ciphertext really decrypts to the dump.
        const resolution = resolveBackupEncryption(KEY_ENV)
        if (resolution.kind !== 'configured') throw new Error('bad test key')
        const decrypted = decryptBackupArchive({
            state: {
                status: 'encrypted',
                algorithm: 'aes-256-gcm',
                version: 1,
                keyVersion: 1,
                kdfVersion: null,
            },
            ciphertext: stored,
            nonceBase64: sidecar.encryption.nonceBase64,
            tagBase64: sidecar.encryption.tagBase64,
            plaintextSha256: sidecar.encryption.plaintextSha256,
            resolution,
        })
        expect(decrypted.ok).toBe(true)
        if (decrypted.ok)
            expect(decrypted.plaintext.equals(PLAINTEXT)).toBe(true)

        // The scratch volume is always removed.
        expect(engine.volumes.remove).toHaveBeenCalled()
    })

    it('uploads the ciphertext, not the plaintext, to the destination', async () => {
        const upload = vi.fn(
            (_input: { body: Uint8Array; sha256: string; key: string }) =>
                Effect.succeed({
                    destination: 's3://backups/deployer-backups',
                    objectKey: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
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
                exitCodes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                outputs: [
                    '',
                    PLAINTEXT_SIZE,
                    PLAINTEXT_SHA,
                    PLAINTEXT_B64,
                    '@written-size',
                    '@written-sha',
                    '',
                    '@written-archive',
                    '',
                    '',
                ],
            },
            destination,
            KEY_ENV
        )

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result.remote.status).toBe('ok')
        const archivedUpload = upload.mock.calls[0]?.[0]
        if (archivedUpload === undefined) {
            throw new Error('Expected the archive to be uploaded')
        }
        const stored = Buffer.from(
            exec.capture.mock.calls[0]?.[2] ?? '',
            'base64'
        )
        expect(archivedUpload.key).toBe(`platform-db/${result.id}.dump`)
        expect(Buffer.from(archivedUpload.body).equals(stored)).toBe(true)
        expect(Buffer.from(archivedUpload.body).equals(PLAINTEXT)).toBe(false)
        expect(archivedUpload.sha256).toBe(result.sha256)
    })

    it('refuses to create a backup when the configured key is invalid', async () => {
        const { service, created } = makeService({}, undefined, {
            BACKUP_ENCRYPTION_KEY: 'not-a-32-byte-key',
        })
        const error = await Effect.runPromise(
            Effect.flip(service.createBackup(access))
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toContain(
            'BACKUP_ENCRYPTION_KEY'
        )
        expect(created).toEqual([])
    })

    it('refuses to download an encrypted backup without the key', async () => {
        const { meta, encrypted } = encryptedFixture()
        const { service, created } = makeService({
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
        expect(
            created.some((options) => options.Cmd?.[0] === 'pg_restore')
        ).toBe(false)
    })

    it('refuses to restore an encrypted backup with the wrong key', async () => {
        const { meta, encrypted } = encryptedFixture()
        const ciphertextSha = createHash('sha256')
            .update(encrypted.ciphertext)
            .digest('hex')
        const { service, created } = makeService(
            {
                exitCodes: [0, 0, 0],
                outputs: [
                    JSON.stringify(meta),
                    String(encrypted.ciphertext.byteLength),
                    ciphertextSha,
                ],
            },
            undefined,
            OTHER_KEY_ENV
        )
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
        expect((error as RuntimeConflict).reason).toContain('authenticate')
        expect(
            created.some((options) => options.Cmd?.[0] === 'pg_restore')
        ).toBe(false)
    })
})

describe('restore drill', () => {
    it('restores into a scratch database, verifies it and drops it', async () => {
        const { meta, encrypted } = encryptedFixture()
        const { service, created, engine } = makeService(
            {
                exitCodes: [0, 0, 0, 0, 0, 0, 0, 0],
                outputs: [
                    JSON.stringify(meta),
                    String(encrypted.ciphertext.byteLength),
                    encrypted.ciphertext.toString('base64'),
                    '',
                    '',
                    '12\n',
                    '',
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
            kind: 'database',
            tableCount: 12,
        })
        expect(result.drill.scratchName).toMatch(
            /^deployer_restore_drill_[a-z0-9]+$/
        )
        expect(result.backup.lastDrill?.status).toBe('passed')

        const commands = created.map((options) => options.Cmd?.[0])
        expect(commands).toContain('createdb')
        expect(commands).toContain('pg_restore')
        expect(commands).toContain('psql')
        expect(commands).toContain('dropdb')

        // Every --dbname names only the scratch database, never the live one.
        for (const options of created) {
            const args = options.Cmd ?? []
            for (let index = 0; index < args.length; index += 1) {
                if (args[index] === '--dbname') {
                    expect(args[index + 1]).toMatch(
                        /^deployer_restore_drill_[a-z0-9]+$/
                    )
                }
            }
        }
        // Admin commands use the maintenance database, never the live platform DB.
        const admin = created.find((options) => options.Cmd?.[0] === 'createdb')
        expect(admin?.Env).toContain('PGDATABASE=postgres')
        expect(engine.volumes.remove).toHaveBeenCalled()
    })

    it('records a failed drill and still drops the scratch database', async () => {
        const { meta, encrypted } = encryptedFixture()
        const { service, created, engine } = makeService(
            {
                exitCodes: [0, 0, 0, 0, 1, 0, 0],
                outputs: [
                    JSON.stringify(meta),
                    String(encrypted.ciphertext.byteLength),
                    encrypted.ciphertext.toString('base64'),
                    '',
                    'pg_restore: error: input file is truncated',
                    '',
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
        expect(created.some((options) => options.Cmd?.[0] === 'dropdb')).toBe(
            true
        )
        expect(engine.volumes.remove).toHaveBeenCalled()
        const sidecars = created
            .map((options) => options.Env?.[0] ?? '')
            .filter((env) => env.startsWith('METADATA_JSON='))
        expect(sidecars.at(-1)).toContain('"status":"failed"')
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
                exitCodes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                outputs: [...CREATE_OUTPUTS.slice(0, 7), PLAINTEXT_B64, '', ''],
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
                exitCodes: [0, 0, 0, 0, 0, 0, 0, 0, 0],
                outputs: [...CREATE_OUTPUTS.slice(0, 7), '', ''],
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
        const { service, created, exec } = makeService(
            {
                exitCodes: [0, 1, 0, 0, 0],
                outputs: [
                    JSON.stringify(remoteMetadata),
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
            exec.capture.mock.calls.some((call) =>
                ((call[1] as string[] | undefined) ?? []).some((part) =>
                    part.includes('base64 -d')
                )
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
            `platform-db/${BACKUP_ID}.dump`,
            'primary'
        )
        expect(destination.delete).toHaveBeenCalledWith(
            `platform-db/${BACKUP_ID}.json`,
            'primary'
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

    const SECONDARY_CONFIGURED = {
        configured: true,
        misconfigured: false,
        healthy: true,
        endpoint: 'https://replica.example.com',
        bucket: 'replica',
        prefix: 'deployer-backups',
        reason: null,
    }

    function dualDestination(
        overrides: {
            readonly uploadKind?: (kind: 'primary' | 'secondary') => boolean
        } = {}
    ) {
        const uploadKind = overrides.uploadKind ?? (() => true)
        return {
            ...fakeDestination(),
            status: vi.fn(() => Effect.succeed(CONFIGURED)),
            secondaryStatus: vi.fn(() => Effect.succeed(SECONDARY_CONFIGURED)),
            upload: vi.fn(
                (
                    input: {
                        readonly key: string
                        readonly body: Uint8Array
                        readonly sha256: string
                    },
                    kind: 'primary' | 'secondary' = 'primary'
                ) =>
                    uploadKind(kind)
                        ? Effect.succeed({
                              destination: `s3://${kind}/deployer-backups`,
                              objectKey: `deployer-backups/${input.key}`,
                              sizeBytes: input.body.byteLength,
                              etag: `${kind}-etag`,
                              uploadedAt: '2026-01-01T00:00:00.000Z',
                              verification: {
                                  status: 'ok' as const,
                                  reason: null,
                              },
                          })
                        : Effect.fail(
                              new BackupDestinationError(
                                  `${kind} destination denied the upload`
                              )
                          )
            ),
        }
    }

    it('uploads a completed archive to both destinations and records per-copy state', async () => {
        const destination = dualDestination()
        const { service, created } = makeService(
            {
                exitCodes: [...CONFIGURED_EXIT_CODES],
                outputs: [...CONFIGURED_OUTPUTS],
            },
            destination
        )

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result.status).toBe('completed')
        expect(result.remote).toMatchObject({
            status: 'ok',
            destination: 's3://primary/deployer-backups',
            etag: 'primary-etag',
        })
        expect(result.secondary).toMatchObject({
            status: 'ok',
            destination: 's3://secondary/deployer-backups',
            etag: 'secondary-etag',
        })
        expect(destination.upload.mock.calls.map((call) => call[1])).toEqual([
            'primary',
            'secondary',
            'primary',
            'secondary',
        ])

        const sidecars = created
            .map((options) => options.Env?.[0] ?? '')
            .filter((env) => env.startsWith('METADATA_JSON='))
        expect(sidecars).toHaveLength(2)
        expect(sidecars[1]).toContain('"secondary":{"status":"ok"')
        expect(sidecars[1]).toContain('"remote":{"status":"ok"')
    })

    it('keeps the primary copy when only the secondary upload fails', async () => {
        const destination = dualDestination({
            uploadKind: (kind) => kind === 'primary',
        })
        const { service, created } = makeService(
            {
                exitCodes: [...CONFIGURED_EXIT_CODES],
                outputs: [...CONFIGURED_OUTPUTS],
            },
            destination
        )

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result.status).toBe('completed')
        expect(result.remote.status).toBe('ok')
        expect(result.secondary.status).toBe('failed')
        expect(result.secondary.error).toContain('secondary destination denied')
        const sidecars = created
            .map((options) => options.Env?.[0] ?? '')
            .filter((env) => env.startsWith('METADATA_JSON='))
        expect(sidecars.at(-1)).toContain('"secondary":{"status":"failed"')
    })

    it('keeps the secondary copy when the primary upload fails', async () => {
        const destination = dualDestination({
            uploadKind: (kind) => kind === 'secondary',
        })
        const { service } = makeService(
            {
                exitCodes: [...CONFIGURED_EXIT_CODES],
                outputs: [...CONFIGURED_OUTPUTS],
            },
            destination
        )

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result.status).toBe('completed')
        expect(result.remote.status).toBe('failed')
        expect(result.remote.error).toContain('primary destination denied')
        expect(result.secondary.status).toBe('ok')
    })

    it('lists a secondary-only archive and labels its source destination', async () => {
        const remote = metadata({
            source: 'remote',
            sourceDestination: 'secondary',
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
        const destination = {
            ...fakeDestination(),
            status: vi.fn(() =>
                Effect.succeed({
                    ...CONFIGURED,
                    configured: false,
                    healthy: null,
                })
            ),
            secondaryStatus: vi.fn(() => Effect.succeed(SECONDARY_CONFIGURED)),
            list: vi.fn((_prefix: string, kind = 'primary') =>
                Effect.succeed(
                    kind === 'secondary'
                        ? [
                              {
                                  key: `deployer-backups/platform-db/${BACKUP_ID}.json`,
                                  sizeBytes: 10,
                                  etag: null,
                              },
                          ]
                        : []
                )
            ),
            download: vi.fn((_key: string, kind = 'primary') =>
                kind === 'secondary'
                    ? Effect.succeed(
                          new TextEncoder().encode(JSON.stringify(remote))
                      )
                    : Effect.succeed(null)
            ),
            head: vi.fn((_key: string, kind = 'primary') =>
                kind === 'secondary'
                    ? Effect.succeed({
                          key: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                          sizeBytes: 2048,
                          etag: 'etag',
                          sha256: SHA,
                          contentType: 'application/octet-stream',
                      })
                    : Effect.succeed(null)
            ),
        }
        const { service } = makeService(
            { exitCodes: [0], outputs: [''] },
            destination
        )

        const result = await Effect.runPromise(service.listBackups(access))

        expect(result.backups).toHaveLength(1)
        expect(result.backups[0]).toMatchObject({
            id: BACKUP_ID,
            source: 'remote',
            sourceDestination: 'secondary',
        })
        expect(result.secondaryDestination.configured).toBe(true)
        expect(result.copyCounts.secondaryOnly).toBe(1)
    })

    it('falls back from a down primary to the secondary on download', async () => {
        const destination = {
            ...dualDestination(),
            head: vi.fn((_key: string, kind = 'primary') =>
                kind === 'primary'
                    ? Effect.fail(new BackupDestinationError('primary is down'))
                    : Effect.succeed({
                          key: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                          sizeBytes: ARCHIVE.byteLength,
                          etag: 'secondary-etag',
                          sha256: ARCHIVE_SHA,
                          contentType: 'application/octet-stream',
                      })
            ),
            download: vi.fn((_key: string, kind = 'primary') =>
                kind === 'secondary'
                    ? Effect.succeed(new Uint8Array(ARCHIVE))
                    : Effect.fail(new BackupDestinationError('primary is down'))
            ),
        }
        const { service } = makeService(
            {
                exitCodes: [0, 1],
                outputs: [
                    JSON.stringify(metadata({ sha256: ARCHIVE_SHA })),
                    '',
                ],
            },
            destination
        )

        const result = await Effect.runPromise(
            service.downloadBackup({ ...access, backupId: BACKUP_ID })
        )

        expect(result.source).toBe('secondary')
        expect(Buffer.from(result.content, 'base64').equals(ARCHIVE)).toBe(true)
        expect(destination.head).toHaveBeenCalledWith(
            `platform-db/${BACKUP_ID}.dump`,
            'secondary'
        )
    })

    it('restores from the secondary when the primary is down', async () => {
        const destination = {
            ...dualDestination(),
            head: vi.fn((_key: string, kind = 'primary') =>
                kind === 'primary'
                    ? Effect.fail(new BackupDestinationError('primary is down'))
                    : Effect.succeed({
                          key: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                          sizeBytes: ARCHIVE.byteLength,
                          etag: 'secondary-etag',
                          sha256: ARCHIVE_SHA,
                          contentType: 'application/octet-stream',
                      })
            ),
            download: vi.fn((_key: string, kind = 'primary') =>
                kind === 'secondary'
                    ? Effect.succeed(new Uint8Array(ARCHIVE))
                    : Effect.fail(new BackupDestinationError('primary is down'))
            ),
        }
        const { service } = makeService(
            {
                exitCodes: [0, 1, 0, 0, 0, 0],
                outputs: [
                    JSON.stringify(metadata({ sha256: ARCHIVE_SHA })),
                    '',
                    String(ARCHIVE.byteLength),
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
        expect(result.source).toBe('secondary')
        expect(destination.download).toHaveBeenCalledWith(
            `platform-db/${BACKUP_ID}.dump`,
            'secondary'
        )
    })

    it('refuses a corrupt secondary copy when no verified copy exists', async () => {
        const destination = {
            ...dualDestination(),
            head: vi.fn((_key: string, kind = 'primary') =>
                kind === 'primary'
                    ? Effect.succeed(null)
                    : Effect.succeed({
                          key: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                          sizeBytes: Buffer.byteLength('tampered'),
                          etag: 'secondary-etag',
                          sha256: SHA,
                          contentType: 'application/octet-stream',
                      })
            ),
            download: vi.fn((_key: string, kind = 'primary') =>
                kind === 'primary'
                    ? Effect.succeed(null)
                    : Effect.succeed(new Uint8Array(Buffer.from('tampered')))
            ),
        }
        const { service } = makeService(
            {
                exitCodes: [0, 1],
                outputs: [
                    JSON.stringify(metadata({ sha256: ARCHIVE_SHA })),
                    '',
                ],
            },
            destination
        )

        const error = await Effect.runPromise(
            Effect.flip(
                service.downloadBackup({ ...access, backupId: BACKUP_ID })
            )
        )

        expect(error).toBeInstanceOf(RuntimeConflict)
        expect((error as RuntimeConflict).reason).toContain(
            'does not match its recorded SHA-256'
        )
    })

    it('copies only the missing secondary copy when the primary is already verified', async () => {
        const destination = dualDestination()
        const local = metadata({
            sha256: ARCHIVE_SHA,
            remote: {
                status: 'ok',
                destination: 's3://primary/deployer-backups',
                objectKey: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                uploadedAt: '2026-01-01T00:00:00.000Z',
                sizeBytes: ARCHIVE.byteLength,
                etag: 'primary-etag',
                error: null,
            },
            secondary: {
                status: 'failed',
                destination: null,
                objectKey: null,
                uploadedAt: null,
                sizeBytes: null,
                etag: null,
                error: 'replica was unreachable',
            },
        })
        const { service } = makeService(
            {
                exitCodes: [0, 0, 0],
                outputs: [
                    JSON.stringify(local),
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
        expect(result.backup.secondary.status).toBe('ok')
        expect(destination.upload.mock.calls.map((call) => call[1])).toEqual([
            'secondary',
            'secondary',
        ])
        expect(result.message).toContain('primary verified')
        expect(result.message).toContain('secondary verified')
    })

    it('keeps primary-only output unchanged when the secondary is not configured', async () => {
        const destination = configuredDestination({
            upload: vi.fn(() =>
                Effect.succeed({
                    destination: 's3://backups/deployer-backups',
                    objectKey: `deployer-backups/platform-db/${BACKUP_ID}.dump`,
                    sizeBytes: PLAINTEXT.byteLength,
                    etag: 'etag',
                    uploadedAt: '2026-01-01T00:00:00.000Z',
                    verification: { status: 'ok' as const, reason: null },
                })
            ),
        })
        const { service, created } = makeService(
            {
                exitCodes: [...CONFIGURED_EXIT_CODES],
                outputs: [...CONFIGURED_OUTPUTS],
            },
            destination
        )

        const result = await Effect.runPromise(service.createBackup(access))

        expect(result.remote.status).toBe('ok')
        expect(result.secondary.status).toBe('not-configured')
        expect(destination.secondaryStatus).toHaveBeenCalled()
        const sidecars = created
            .map((options) => options.Env?.[0] ?? '')
            .filter((env) => env.startsWith('METADATA_JSON='))
        expect(sidecars.at(-1)).toContain(
            '"secondary":{"status":"not-configured"'
        )
    })
})

describe('scheduled backup', () => {
    it('does not require a caller role', async () => {
        const { service } = makeService({
            exitCodes: [...CREATE_EXIT_CODES],
            outputs: [...CREATE_OUTPUTS],
        })
        const result = await Effect.runPromise(service.createScheduledBackup())
        expect(result.status).toBe('completed')
    })
})
