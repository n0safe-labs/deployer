import { describe, expect, it } from 'vitest'

import {
    platformDbBackupObjectKeys,
    resolveBackupDestination,
    resolveBackupS3Prefix,
    resolveSecondaryBackupDestination,
    safeBackupRemoteError,
    verifyRemoteUpload,
    volumeBackupObjectKeys,
    volumeBackupListPrefix,
} from './backup-destination.rules'

const COMPLETE = {
    BACKUP_S3_ENDPOINT: 'https://s3.example.com',
    BACKUP_S3_REGION: 'eu-west-1',
    BACKUP_S3_BUCKET: 'deployer-backups',
    BACKUP_S3_ACCESS_KEY_ID: 'AKIDEXAMPLE',
    BACKUP_S3_SECRET_ACCESS_KEY: 'secret-value-that-must-not-leak',
} as const

describe('backup destination configuration', () => {
    it('is disabled when no S3 variable is set', () => {
        const resolved = resolveBackupDestination({})
        expect(resolved.kind).toBe('disabled')
        expect(resolved.status).toMatchObject({
            configured: false,
            misconfigured: false,
            healthy: null,
        })
    })

    it('names the missing variables in a partial configuration', () => {
        const resolved = resolveBackupDestination({
            BACKUP_S3_ENDPOINT: COMPLETE.BACKUP_S3_ENDPOINT,
            BACKUP_S3_BUCKET: 'backups',
        })
        expect(resolved.kind).toBe('misconfigured')
        expect(resolved.status.configured).toBe(false)
        expect(resolved.status.misconfigured).toBe(true)
        expect(resolved.status.reason).toContain('BACKUP_S3_REGION')
        expect(resolved.status.reason).toContain('BACKUP_S3_ACCESS_KEY_ID')
        expect(resolved.status.reason).toContain('BACKUP_S3_SECRET_ACCESS_KEY')
        expect(resolved.status.reason).not.toContain('secret-value')
    })

    it('treats an optional-only configuration as a misconfiguration', () => {
        const resolved = resolveBackupDestination({
            BACKUP_S3_PREFIX: 'somewhere',
        })
        expect(resolved.kind).toBe('misconfigured')
    })

    it('refuses an invalid endpoint, bucket or prefix', () => {
        for (const override of [
            { BACKUP_S3_ENDPOINT: 'ftp://s3.example.com' },
            { BACKUP_S3_ENDPOINT: 'https://user:secret@s3.example.com' },
            { BACKUP_S3_BUCKET: 'UPPER' },
            { BACKUP_S3_PREFIX: '../escape' },
        ]) {
            const resolved = resolveBackupDestination({
                ...COMPLETE,
                ...override,
            })
            expect(resolved.kind).toBe('misconfigured')
            expect(resolved.status.reason).not.toContain(
                COMPLETE.BACKUP_S3_SECRET_ACCESS_KEY
            )
        }
    })

    it('resolves the complete block, defaults and optional token', () => {
        const resolved = resolveBackupDestination({
            ...COMPLETE,
            BACKUP_S3_SESSION_TOKEN: 'token',
            BACKUP_S3_FORCE_PATH_STYLE: 'true',
        })
        expect(resolved.kind).toBe('configured')
        if (resolved.kind !== 'configured') return
        expect(resolved.config).toMatchObject({
            endpoint: COMPLETE.BACKUP_S3_ENDPOINT,
            region: COMPLETE.BACKUP_S3_REGION,
            bucket: COMPLETE.BACKUP_S3_BUCKET,
            prefix: 'deployer-backups',
            forcePathStyle: true,
            credentials: {
                accessKeyId: COMPLETE.BACKUP_S3_ACCESS_KEY_ID,
                secretAccessKey: COMPLETE.BACKUP_S3_SECRET_ACCESS_KEY,
                sessionToken: 'token',
            },
        })
        expect(resolved.status).toMatchObject({
            configured: true,
            misconfigured: false,
            healthy: null,
            bucket: COMPLETE.BACKUP_S3_BUCKET,
            prefix: 'deployer-backups',
        })
    })

    it('normalizes prefixes and refuses dot segments', () => {
        expect(resolveBackupS3Prefix('/team/backups/')).toBe('team/backups')
        expect(() => resolveBackupS3Prefix('a/../b')).toThrow()
        expect(() => resolveBackupS3Prefix('a\\b')).toThrow()
    })
})

describe('secondary backup destination configuration', () => {
    const SECONDARY = {
        BACKUP_S3_SECONDARY_ENDPOINT: 'https://replica.example.com',
        BACKUP_S3_SECONDARY_REGION: 'eu-central-1',
        BACKUP_S3_SECONDARY_BUCKET: 'deployer-replica',
        BACKUP_S3_SECONDARY_ACCESS_KEY_ID: 'ReplicaKey',
        BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY: 'replica-secret',
    } as const

    it('is disabled when no secondary variable is set, independently of the primary', () => {
        const resolved = resolveSecondaryBackupDestination(COMPLETE)
        expect(resolved.kind).toBe('disabled')
        expect(resolved.status).toMatchObject({
            configured: false,
            misconfigured: false,
        })
        // The primary still resolves from the same source.
        expect(resolveBackupDestination(COMPLETE).kind).toBe('configured')
    })

    it('resolves a complete secondary block with its own prefix and credentials', () => {
        const resolved = resolveSecondaryBackupDestination({
            ...COMPLETE,
            ...SECONDARY,
            BACKUP_S3_SECONDARY_PREFIX: '/replica/',
            BACKUP_S3_SECONDARY_FORCE_PATH_STYLE: 'true',
        })
        expect(resolved.kind).toBe('configured')
        if (resolved.kind !== 'configured') return
        expect(resolved.config).toMatchObject({
            endpoint: SECONDARY.BACKUP_S3_SECONDARY_ENDPOINT,
            region: SECONDARY.BACKUP_S3_SECONDARY_REGION,
            bucket: SECONDARY.BACKUP_S3_SECONDARY_BUCKET,
            prefix: 'replica',
            forcePathStyle: true,
            credentials: {
                accessKeyId: SECONDARY.BACKUP_S3_SECONDARY_ACCESS_KEY_ID,
                secretAccessKey:
                    SECONDARY.BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY,
            },
        })
    })

    it('names the secondary variables in a partial configuration without disabling the primary', () => {
        const resolved = resolveSecondaryBackupDestination({
            ...COMPLETE,
            BACKUP_S3_SECONDARY_ENDPOINT:
                SECONDARY.BACKUP_S3_SECONDARY_ENDPOINT,
            BACKUP_S3_SECONDARY_BUCKET: SECONDARY.BACKUP_S3_SECONDARY_BUCKET,
        })
        expect(resolved.kind).toBe('misconfigured')
        expect(resolved.status.reason).toContain('BACKUP_S3_SECONDARY_REGION')
        expect(resolved.status.reason).toContain(
            'BACKUP_S3_SECONDARY_ACCESS_KEY_ID'
        )
        expect(resolved.status.reason).toContain(
            'BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY'
        )
        expect(resolved.status.reason).not.toContain(
            SECONDARY.BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY
        )
        expect(resolveBackupDestination(COMPLETE).kind).toBe('configured')
    })

    it('refuses an invalid secondary endpoint, bucket or prefix', () => {
        for (const override of [
            { BACKUP_S3_SECONDARY_ENDPOINT: 'ftp://replica.example.com' },
            {
                BACKUP_S3_SECONDARY_ENDPOINT:
                    'https://user:secret@replica.example.com',
            },
            { BACKUP_S3_SECONDARY_BUCKET: 'UPPER' },
            { BACKUP_S3_SECONDARY_PREFIX: '../escape' },
        ]) {
            const resolved = resolveSecondaryBackupDestination({
                ...COMPLETE,
                ...SECONDARY,
                ...override,
            })
            expect(resolved.kind).toBe('misconfigured')
            expect(resolved.status.reason).not.toContain(
                SECONDARY.BACKUP_S3_SECONDARY_SECRET_ACCESS_KEY
            )
        }
    })
})

describe('object layout', () => {
    it('keeps platform and volume objects under separate prefixes', () => {
        expect(platformDbBackupObjectKeys('id')).toEqual({
            archiveKey: 'platform-db/id.dump',
            metadataKey: 'platform-db/id.json',
        })
        expect(volumeBackupObjectKeys('service', 'id')).toEqual({
            archiveKey: 'volumes/service/id.tar.gz',
            metadataKey: 'volumes/service/id.json',
        })
        expect(volumeBackupListPrefix('service')).toBe('volumes/service/')
    })
})

describe('remote verification', () => {
    const sha = 'c'.repeat(64)

    it('is ok only when size and checksum both match', () => {
        expect(
            verifyRemoteUpload({
                expectedSizeBytes: 10,
                expectedSha256: sha,
                head: {
                    key: 'k',
                    sizeBytes: 10,
                    etag: 'e',
                    sha256: sha,
                    contentType: null,
                },
            })
        ).toEqual({ status: 'ok', reason: null })
    })

    it('is unverified without a checksum, on a size mismatch or a missing HEAD', () => {
        expect(
            verifyRemoteUpload({
                expectedSizeBytes: 10,
                expectedSha256: sha,
                head: {
                    key: 'k',
                    sizeBytes: 10,
                    etag: null,
                    sha256: null,
                    contentType: null,
                },
            }).status
        ).toBe('unverified')
        expect(
            verifyRemoteUpload({
                expectedSizeBytes: 10,
                expectedSha256: sha,
                head: {
                    key: 'k',
                    sizeBytes: 9,
                    etag: null,
                    sha256: sha,
                    contentType: null,
                },
            }).status
        ).toBe('unverified')
        expect(
            verifyRemoteUpload({
                expectedSizeBytes: 10,
                expectedSha256: sha,
                head: null,
            }).status
        ).toBe('unverified')
    })
})

describe('safe remote errors', () => {
    it('redacts signatures and bounds the sentence', () => {
        const safe = safeBackupRemoteError(
            new Error(
                'AWS4-HMAC-SHA256 Credential=AKID/20260101/eu-west-1/s3/aws4_request, SignedHeaders=host, Signature=deadbeef X-Amz-Signature=abc'
            )
        )
        expect(safe).not.toContain('deadbeef')
        expect(safe).not.toContain('X-Amz-Signature=abc')
        expect(safe.length).toBeLessThanOrEqual(401)
    })
})
