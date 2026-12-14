import { RuntimeInvalid } from '../../../../../core/runtime.errors'

import type { DeploymentStorageBinding } from '../../base/storage-provider.interface'

/**
 * What a runner does with an object-store storage binding.
 *
 * An `s3` binding is NOT a mount: the workload talks to the bucket over the
 * network with the environment described here. The secret never travels in this
 * map — only the access key id and a credential REFERENCE that the workload's
 * platform side resolves against the runtime.
 *
 * An `s3` binding that lacks object-store metadata is a hard failure: falling
 * back to a local volume is exactly the silent data loss this feature removes.
 */

export const STORAGE_BINDING_OBJECT_STORE = 'object-store'

export type ObjectStoreBindingMetadata = {
    readonly bucketId: string
    readonly bucketName: string
    readonly endpoint: string
    readonly region: string
    readonly prefix: string | null
    readonly forcePathStyle: boolean
    readonly accessKeyId: string
}

export const STORAGE_ENV = {
    backend: 'DEPLOYER_STORAGE_BACKEND',
    bucket: 'DEPLOYER_STORAGE_BUCKET',
    endpoint: 'DEPLOYER_STORAGE_ENDPOINT',
    region: 'DEPLOYER_STORAGE_REGION',
    prefix: 'DEPLOYER_STORAGE_PREFIX',
    forcePathStyle: 'DEPLOYER_STORAGE_FORCE_PATH_STYLE',
    accessKeyId: 'DEPLOYER_STORAGE_ACCESS_KEY_ID',
    credentialRef: 'DEPLOYER_STORAGE_CREDENTIAL_REF',
} as const

export const STORAGE_BINDING_LABELS = {
    delivery: 'deployer.storage.delivery',
    bucketId: 'deployer.storage.bucket_id',
    bucketName: 'deployer.storage.bucket_name',
    endpoint: 'deployer.storage.endpoint',
    region: 'deployer.storage.region',
    prefix: 'deployer.storage.prefix',
} as const

/** The metadata of an object-store binding, or null for any other binding. */
export function readObjectStoreBindingMetadata(
    binding: DeploymentStorageBinding
): ObjectStoreBindingMetadata | null {
    if (binding.storageType !== 's3') return null
    const metadata = binding.metadata
    if (metadata.delivery !== STORAGE_BINDING_OBJECT_STORE) return null
    const bucketId = stringField(metadata, 'bucketId')
    const bucketName = stringField(metadata, 'bucketName')
    const endpoint = stringField(metadata, 'endpoint')
    const region = stringField(metadata, 'region')
    const accessKeyId = stringField(metadata, 'credentialAccessKeyId')
    if (
        bucketId === null ||
        bucketName === null ||
        endpoint === null ||
        region === null ||
        accessKeyId === null
    ) {
        return null
    }
    const prefix =
        typeof metadata.prefix === 'string' && metadata.prefix !== ''
            ? metadata.prefix
            : null
    return {
        bucketId,
        bucketName,
        endpoint,
        region,
        prefix,
        forcePathStyle: metadata.forcePathStyle === true,
        accessKeyId,
    }
}

/**
 * The metadata or a `RuntimeInvalid`. Runners call this for every `s3` binding:
 * a binding produced before this feature (name only, no delivery) must refuse
 * the deploy instead of being mounted as a volume.
 */
export function requireObjectStoreBindingMetadata(
    binding: DeploymentStorageBinding
): ObjectStoreBindingMetadata {
    const metadata = readObjectStoreBindingMetadata(binding)
    if (metadata === null) {
        throw new RuntimeInvalid({
            reason: 'S3 storage binding is unscoped: it names no ready managed bucket, so there is no object-store endpoint to deliver',
        })
    }
    return metadata
}

/** The environment a workload receives. Never contains the secret access key. */
export function storageBindingEnvironment(
    binding: DeploymentStorageBinding
): Record<string, string> {
    const metadata = requireObjectStoreBindingMetadata(binding)
    return {
        [STORAGE_ENV.backend]: 's3',
        [STORAGE_ENV.bucket]: metadata.bucketName,
        [STORAGE_ENV.endpoint]: metadata.endpoint,
        [STORAGE_ENV.region]: metadata.region,
        [STORAGE_ENV.prefix]: metadata.prefix ?? '',
        [STORAGE_ENV.forcePathStyle]: String(metadata.forcePathStyle),
        [STORAGE_ENV.accessKeyId]: metadata.accessKeyId,
        // A NAME, not a value: the workload resolves the pair at run time.
        [STORAGE_ENV.credentialRef]: `storage-bucket:${metadata.bucketId}`,
    }
}

/** Labels that make the delivery auditable on the workload. */
export function storageBindingLabels(
    binding: DeploymentStorageBinding
): Record<string, string> {
    const metadata = requireObjectStoreBindingMetadata(binding)
    return {
        [STORAGE_BINDING_LABELS.delivery]: STORAGE_BINDING_OBJECT_STORE,
        [STORAGE_BINDING_LABELS.bucketId]: metadata.bucketId,
        [STORAGE_BINDING_LABELS.bucketName]: metadata.bucketName,
        [STORAGE_BINDING_LABELS.endpoint]: metadata.endpoint,
        [STORAGE_BINDING_LABELS.region]: metadata.region,
        ...(metadata.prefix === null
            ? {}
            : { [STORAGE_BINDING_LABELS.prefix]: metadata.prefix }),
    }
}

function stringField(
    metadata: Readonly<Record<string, unknown>>,
    key: string
): string | null {
    const value = metadata[key]
    return typeof value === 'string' && value.trim() !== '' ? value : null
}
