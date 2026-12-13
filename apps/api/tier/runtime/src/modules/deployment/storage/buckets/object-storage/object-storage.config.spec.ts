import { describe, expect, it } from 'vitest'

import {
    OBJECT_STORAGE_ENV,
    resolveObjectStorageConfig,
} from './object-storage.config'

describe('object storage configuration', () => {
    it('defaults to MinIO with path-style URLs and an unconfigured reason', () => {
        const config = resolveObjectStorageConfig({})
        expect(config.backend).toBe('minio')
        expect(config.region).toBe('us-east-1')
        expect(config.forcePathStyle).toBe(true)
        expect(config.available).toBe(false)
        expect(config.reason).toContain(OBJECT_STORAGE_ENV.endpoint)
    })

    it('resolves a MinIO endpoint and credentials', () => {
        const config = resolveObjectStorageConfig({
            [OBJECT_STORAGE_ENV.endpoint]: 'http://minio:9000/',
            [OBJECT_STORAGE_ENV.publicEndpoint]: 'https://objects.example.com/',
            [OBJECT_STORAGE_ENV.region]: 'eu-west-1',
            [OBJECT_STORAGE_ENV.accessKeyId]: 'root',
            [OBJECT_STORAGE_ENV.secretAccessKey]: 'root-secret',
        })
        expect(config).toMatchObject({
            backend: 'minio',
            endpoint: 'http://minio:9000',
            publicEndpoint: 'https://objects.example.com',
            region: 'eu-west-1',
            forcePathStyle: true,
            accessKeyId: 'root',
            secretAccessKey: 'root-secret',
            available: true,
            reason: null,
        })
    })

    it('resolves external S3 with virtual-host addressing by default', () => {
        const config = resolveObjectStorageConfig({
            [OBJECT_STORAGE_ENV.backend]: 'external-s3',
            [OBJECT_STORAGE_ENV.endpoint]: 'https://s3.eu-west-1.amazonaws.com',
            [OBJECT_STORAGE_ENV.region]: 'eu-west-1',
            [OBJECT_STORAGE_ENV.accessKeyId]: 'AKID',
            [OBJECT_STORAGE_ENV.secretAccessKey]: 'secret',
        })
        expect(config.backend).toBe('external-s3')
        expect(config.forcePathStyle).toBe(false)
        expect(config.available).toBe(true)
    })

    it('honours an explicit force-path-style override', () => {
        const config = resolveObjectStorageConfig({
            [OBJECT_STORAGE_ENV.backend]: 'external-s3',
            [OBJECT_STORAGE_ENV.endpoint]: 'http://s3.internal:9000',
            [OBJECT_STORAGE_ENV.accessKeyId]: 'AKID',
            [OBJECT_STORAGE_ENV.secretAccessKey]: 'secret',
            [OBJECT_STORAGE_ENV.forcePathStyle]: 'true',
        })
        expect(config.forcePathStyle).toBe(true)
    })

    it('fails closed with a safe reason for a bad backend or URL', () => {
        const badBackend = resolveObjectStorageConfig({
            [OBJECT_STORAGE_ENV.backend]: 'ceph',
            [OBJECT_STORAGE_ENV.endpoint]: 'http://minio:9000',
            [OBJECT_STORAGE_ENV.accessKeyId]: 'root',
            [OBJECT_STORAGE_ENV.secretAccessKey]: 'secret',
        })
        expect(badBackend.available).toBe(false)
        expect(badBackend.reason).toContain(OBJECT_STORAGE_ENV.backend)

        const badUrl = resolveObjectStorageConfig({
            [OBJECT_STORAGE_ENV.endpoint]: 'http://user:pass@minio:9000',
            [OBJECT_STORAGE_ENV.accessKeyId]: 'root',
            [OBJECT_STORAGE_ENV.secretAccessKey]: 'secret',
        })
        expect(badUrl.available).toBe(false)
        expect(badUrl.reason).toContain(OBJECT_STORAGE_ENV.endpoint)

        const missingSecret = resolveObjectStorageConfig({
            [OBJECT_STORAGE_ENV.endpoint]: 'http://minio:9000',
            [OBJECT_STORAGE_ENV.accessKeyId]: 'root',
        })
        expect(missingSecret.available).toBe(false)
        expect(missingSecret.reason).toContain(
            OBJECT_STORAGE_ENV.secretAccessKey
        )
    })
})
