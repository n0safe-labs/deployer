import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../../../core/runtime.errors'

import {
    readObjectStoreBindingMetadata,
    requireObjectStoreBindingMetadata,
    STORAGE_ENV,
    storageBindingEnvironment,
    storageBindingLabels,
} from './storage-binding-env'

import type { DeploymentStorageBinding } from '../../base/storage-provider.interface'

const BUCKET_ID = '11111111-1111-4111-8111-111111111111'

function binding(
    overrides: Partial<DeploymentStorageBinding> = {}
): DeploymentStorageBinding {
    return {
        storageType: 's3',
        autoRedeployOnUpdate: false,
        updateStrategy: 'manual_update_button',
        mountPath: '/workspace/storage',
        metadata: {
            delivery: 'object-store',
            bucket: 'tenant-bucket',
            bucketId: BUCKET_ID,
            bucketName: 'tenant-bucket',
            endpoint: 'https://objects.example.com',
            region: 'eu-west-1',
            prefix: 'app',
            forcePathStyle: true,
            credentialAccessKeyId: 'ACCESSKEY',
        },
        ...overrides,
    }
}

describe('object-store storage binding', () => {
    it('reads the metadata and never exposes a secret', () => {
        expect(readObjectStoreBindingMetadata(binding())).toEqual({
            bucketId: BUCKET_ID,
            bucketName: 'tenant-bucket',
            endpoint: 'https://objects.example.com',
            region: 'eu-west-1',
            prefix: 'app',
            forcePathStyle: true,
            accessKeyId: 'ACCESSKEY',
        })
    })

    it('maps the binding to workload environment variables, not a mount', () => {
        const env = storageBindingEnvironment(binding())
        expect(env).toEqual({
            [STORAGE_ENV.backend]: 's3',
            [STORAGE_ENV.bucket]: 'tenant-bucket',
            [STORAGE_ENV.endpoint]: 'https://objects.example.com',
            [STORAGE_ENV.region]: 'eu-west-1',
            [STORAGE_ENV.prefix]: 'app',
            [STORAGE_ENV.forcePathStyle]: 'true',
            [STORAGE_ENV.accessKeyId]: 'ACCESSKEY',
            [STORAGE_ENV.credentialRef]: `storage-bucket:${BUCKET_ID}`,
        })
        expect(Object.values(env).join(' ')).not.toContain('SECRET')
    })

    it('emits delivery labels for auditability', () => {
        expect(storageBindingLabels(binding())).toEqual({
            'deployer.storage.delivery': 'object-store',
            'deployer.storage.bucket_id': BUCKET_ID,
            'deployer.storage.bucket_name': 'tenant-bucket',
            'deployer.storage.endpoint': 'https://objects.example.com',
            'deployer.storage.region': 'eu-west-1',
            'deployer.storage.prefix': 'app',
        })
    })

    it('fails closed when an s3 binding carries no object-store metadata', () => {
        const unscoped = binding({
            metadata: { bucket: 'tenant-bucket' },
        })
        expect(readObjectStoreBindingMetadata(unscoped)).toBeNull()
        expect(() => requireObjectStoreBindingMetadata(unscoped)).toThrow(
            RuntimeInvalid
        )
        expect(() => storageBindingEnvironment(unscoped)).toThrow(/unscoped/)
    })

    it('ignores non-s3 bindings', () => {
        const volume = binding({
            storageType: 'volume',
            metadata: { volumeName: 'data' },
        })
        expect(readObjectStoreBindingMetadata(volume)).toBeNull()
        expect(() => storageBindingEnvironment(volume)).toThrow(RuntimeInvalid)
    })
})
