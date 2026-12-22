import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    BackupDestinationAdapter,
    type BackupDestinationAdapterShape,
} from './backup-destination-adapter.service'

import type {
    BackupDestinationAdapterInput,
    BackupDestinationS3Client,
    NfsFsPort,
    SftpSshPort,
} from './backup-destination-adapter.types'

const s3Input = (
    kind: 's3' | 'r2' | 'b2' | 'minio',
    overrides: Partial<BackupDestinationAdapterInput> = {}
): BackupDestinationAdapterInput => ({
    kind,
    endpoint: 'https://s3.example.test',
    region: kind === 'r2' ? 'auto' : 'us-east-1',
    bucket: 'deployer-backups',
    prefix: 'platform',
    forcePathStyle: kind === 'minio',
    accessKeyId: 'AKIAEXAMPLE',
    credentials: { secretAccessKey: 'super-secret-access-key' },
    ...overrides,
})

const nfsInput = (
    overrides: Partial<BackupDestinationAdapterInput> = {}
): BackupDestinationAdapterInput => ({
    kind: 'nfs',
    mountPath: '/mnt/backups',
    remotePath: 'platform',
    credentials: {},
    ...overrides,
})

const sftpInput = (
    overrides: Partial<BackupDestinationAdapterInput> = {}
): BackupDestinationAdapterInput => ({
    kind: 'sftp',
    host: 'backup.example.test',
    port: 22,
    username: 'backup',
    remotePath: '/backups',
    credentials: { password: 'sftp-secret-password' },
    ...overrides,
})

function fakeS3Client(
    health: { healthy: true } | { healthy: false; reason: string } = {
        healthy: true,
    }
): BackupDestinationS3Client {
    return {
        checkHealth: vi.fn(() => Promise.resolve(health)),
        putObject: vi.fn((key: string, body: Uint8Array) =>
            Promise.resolve({
                key,
                sizeBytes: body.byteLength,
                etag: 'etag',
            })
        ),
    }
}

function adapter(
    options: ConstructorParameters<typeof BackupDestinationAdapter.live>[0] = {}
): BackupDestinationAdapterShape {
    return new BackupDestinationAdapter.live({
        now: () => 1_000,
        ...options,
    })
}

describe('BackupDestinationAdapter', () => {
    it.each(['s3', 'r2', 'b2', 'minio'] as const)(
        'probes %s through the capabilities S3 client and reports a real success',
        async (kind) => {
            const client = fakeS3Client()
            const factory = vi.fn(() => client)
            const service = adapter({ s3ClientFactory: factory })

            const result = await Effect.runPromise(service.test(s3Input(kind)))

            expect(result).toEqual({ status: 'ok', latencyMs: 0 })
            expect(factory).toHaveBeenCalledWith(
                expect.objectContaining({
                    endpoint: 'https://s3.example.test',
                    bucket: 'deployer-backups',
                    region: kind === 'r2' ? 'auto' : 'us-east-1',
                    credentials: expect.objectContaining({
                        accessKeyId: 'AKIAEXAMPLE',
                        secretAccessKey: 'super-secret-access-key',
                    }),
                })
            )
            expect(client.checkHealth).toHaveBeenCalledTimes(1)
        }
    )

    it.each(['s3', 'r2', 'b2', 'minio'] as const)(
        'returns a typed dependency_missing refusal for %s when the S3 client dependency is absent',
        async (kind) => {
            const service = adapter({ s3ClientFactory: null })

            const result = await Effect.runPromise(service.test(s3Input(kind)))

            expect(result.status).toBe('dependency_missing')
            if (result.status !== 'dependency_missing') return
            expect(result.dependency).toContain('S3 client')
            expect(result.manualPath).toContain('aws s3')
            expect(JSON.stringify(result)).not.toContain(
                'super-secret-access-key'
            )
        }
    )

    it('reports a real S3 probe failure and never echoes the secret', async () => {
        const service = adapter({
            s3ClientFactory: () =>
                fakeS3Client({
                    healthy: false,
                    reason: 'denied for secret super-secret-access-key on bucket',
                }),
        })

        const result = await Effect.runPromise(service.test(s3Input('s3')))

        expect(result.status).toBe('failed')
        if (result.status !== 'failed') return
        expect(result.reason).toContain('[redacted]')
        expect(result.reason).not.toContain('super-secret-access-key')
    })

    it('probes an NFS mount through the injectable filesystem port', async () => {
        const fs: NfsFsPort = {
            probe: vi.fn(() => Promise.resolve({ kind: 'ok' as const })),
            writeFile: vi.fn(() => Promise.resolve()),
        }
        const service = adapter({ fs })

        const result = await Effect.runPromise(service.test(nfsInput()))

        expect(result).toEqual({ status: 'ok', latencyMs: 0 })
        expect(fs.probe).toHaveBeenCalledWith('/mnt/backups')
    })

    it('refuses a missing NFS mount with dependency + manual path, and refuses a missing fs port', async () => {
        const missingMount = adapter({
            fs: {
                probe: () => Promise.resolve({ kind: 'missing' as const }),
                writeFile: () => Promise.resolve(),
            },
        })
        const result = await Effect.runPromise(missingMount.test(nfsInput()))
        expect(result.status).toBe('dependency_missing')
        if (result.status !== 'dependency_missing') return
        expect(result.dependency).toContain('NFS mount')
        expect(result.manualPath).toContain('mount -t nfs')

        const noFs = adapter({ fs: null })
        const noFsResult = await Effect.runPromise(noFs.test(nfsInput()))
        expect(noFsResult.status).toBe('dependency_missing')
        if (noFsResult.status !== 'dependency_missing') return
        expect(noFsResult.dependency).toContain('node:fs/promises')
        expect(noFsResult.manualPath).toContain('mount -t nfs')
    })

    it('probes SFTP through the injectable ssh port and reports ok', async () => {
        const ssh: SftpSshPort = {
            probe: vi.fn(() => Promise.resolve({ kind: 'ok' as const })),
            upload: vi.fn(() => Promise.resolve({ kind: 'ok' as const })),
        }
        const service = adapter({ ssh })

        const result = await Effect.runPromise(service.test(sftpInput()))

        expect(result).toEqual({ status: 'ok', latencyMs: 0 })
        expect(ssh.probe).toHaveBeenCalledWith(
            expect.objectContaining({
                host: 'backup.example.test',
                port: 22,
                username: 'backup',
                password: 'sftp-secret-password',
                remotePath: '/backups',
            })
        )
    })

    it('returns a typed dependency_missing refusal for SFTP when ssh2 is absent', async () => {
        const service = adapter({ ssh: null })

        const result = await Effect.runPromise(service.test(sftpInput()))

        expect(result.status).toBe('dependency_missing')
        if (result.status !== 'dependency_missing') return
        expect(result.dependency).toContain('ssh2')
        expect(result.manualPath).toContain('sftp')
        expect(JSON.stringify(result)).not.toContain('sftp-secret-password')
    })

    it('uploads through the S3 and NFS adapters and refuses SFTP upload when unavailable', async () => {
        const client = fakeS3Client()
        const s3 = adapter({ s3ClientFactory: () => client })
        const body = Buffer.from('archive-bytes').toString('base64')
        const sha256 = 'a'.repeat(64)

        const uploaded = await Effect.runPromise(
            s3.upload({
                destination: s3Input('minio'),
                objectKey: 'platform-db/backup-1.dump',
                bodyBase64: body,
                sha256,
            })
        )
        expect(uploaded).toEqual({
            status: 'ok',
            objectKey: 'platform/platform-db/backup-1.dump',
            sizeBytes: 13,
        })
        expect(client.putObject).toHaveBeenCalledWith(
            'platform/platform-db/backup-1.dump',
            expect.any(Buffer),
            expect.objectContaining({ sha256 })
        )

        const written: { path?: string; bytes?: number } = {}
        const nfs = adapter({
            fs: {
                probe: () => Promise.resolve({ kind: 'ok' as const }),
                writeFile: (path, data) => {
                    written.path = path
                    written.bytes = data.byteLength
                    return Promise.resolve()
                },
            },
        })
        const nfsUploaded = await Effect.runPromise(
            nfs.upload({
                destination: nfsInput(),
                objectKey: 'platform-db/backup-1.dump',
                bodyBase64: body,
                sha256,
            })
        )
        expect(nfsUploaded).toEqual({
            status: 'ok',
            objectKey: '/mnt/backups/platform/platform-db/backup-1.dump',
            sizeBytes: 13,
        })
        expect(written).toEqual({
            path: '/mnt/backups/platform/platform-db/backup-1.dump',
            bytes: 13,
        })

        const sftp = adapter({ ssh: null })
        const refused = await Effect.runPromise(
            sftp.upload({
                destination: sftpInput(),
                objectKey: 'platform-db/backup-1.dump',
                bodyBase64: body,
                sha256,
            })
        )
        expect(refused.status).toBe('dependency_missing')
        if (refused.status !== 'dependency_missing') return
        expect(refused.dependency).toContain('ssh2')
        expect(refused.manualPath).toContain('sftp')
    })
})
