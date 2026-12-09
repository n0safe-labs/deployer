import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { s3StorageProvider } from '../s3/s3-storage-provider.service'

import { StorageBucketLookupPort } from './bucket-lookup.port'
import { ObjectStorageUnavailable } from './object-storage-unavailable.error'

import type { StorageBucketLookupShape } from './bucket-lookup.port'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'

const INPUT: DeploymentTriggerInput = {
    serviceId: SERVICE_ID,
    environment: 'production',
    source: {
        sourceType: 'upload',
        uploadId: 'upload',
        fileName: 'bundle.zip',
        fileSize: 1024,
        customData: {
            storage: {
                type: 's3',
                s3: { bucket: 'tenant-bucket' },
            },
        },
    },
}

function lookup(): ReturnType<
    StorageBucketLookupShape['resolveForDeployment']
> {
    return Effect.succeed({
        bucketId: '22222222-2222-4222-8222-222222222222',
        name: 'tenant-bucket',
        bucketName: 'tenant-bucket',
        endpoint: 'https://objects.example.com',
        region: 'eu-west-1',
        prefix: 'app',
        forcePathStyle: true,
        accessKeyId: 'ACCESSKEY',
    })
}

describe('s3 storage provider', () => {
    it('fails closed when the bucket lookup is not wired', async () => {
        await expect(
            runPromiseUnwrapped(s3StorageProvider.resolveStorageBinding(INPUT))
        ).rejects.toBeInstanceOf(RuntimeInvalid)
    })

    it('returns object-store metadata, not a volume', async () => {
        const binding = await runPromiseUnwrapped(
            s3StorageProvider.resolveStorageBinding(INPUT).pipe(
                Effect.provideService(StorageBucketLookupPort, {
                    resolveForDeployment: lookup,
                })
            )
        )
        expect(binding).not.toBeNull()
        expect(binding?.metadata).toEqual({
            delivery: 'object-store',
            bucket: 'tenant-bucket',
            bucketId: '22222222-2222-4222-8222-222222222222',
            bucketName: 'tenant-bucket',
            endpoint: 'https://objects.example.com',
            region: 'eu-west-1',
            prefix: 'app',
            forcePathStyle: true,
            credentialAccessKeyId: 'ACCESSKEY',
        })
        expect(binding?.storageType).toBe('s3')
        // Kept for schema compatibility; the runner must not mount it.
        expect(binding?.mountPath).toBe('/workspace/storage')
    })

    it('propagates an absent or foreign bucket as a validation failure', async () => {
        await expect(
            runPromiseUnwrapped(
                s3StorageProvider.resolveStorageBinding(INPUT).pipe(
                    Effect.provideService(StorageBucketLookupPort, {
                        resolveForDeployment: () =>
                            Effect.fail(
                                new ObjectStorageUnavailable({
                                    reason: 'OBJECT_STORAGE_ENDPOINT is required',
                                })
                            ),
                    })
                )
            )
        ).rejects.toBeInstanceOf(RuntimeInvalid)
    })
})
