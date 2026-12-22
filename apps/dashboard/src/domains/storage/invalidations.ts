import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { storageEndpoints } from './endpoints'

/** Both storage roots: a write to either surface moves the other's reads. */
const STORAGE_KEYS = () => [orpc.storageBuckets.key(), orpc.storage.key()]

/**
 * Every bucket write invalidates both storage scopes.
 *
 * `bucketsPresignGet` / `bucketsPresignPut` deliberately have NO entry: they
 * sign a URL and write nothing, exactly as before the trio migration.
 */
export const storageInvalidations = defineInvalidations(storageEndpoints, {
    bucketsCreate: STORAGE_KEYS,
    bucketsDelete: STORAGE_KEYS,
    bucketsMeasure: STORAGE_KEYS,
    measureAll: () => [
        ...STORAGE_KEYS(),
        orpc.storageBuckets.measureRuns.key(),
    ],
    bucketObjectUpload: STORAGE_KEYS,
    bucketObjectDelete: STORAGE_KEYS,
    bucketLifecyclePut: STORAGE_KEYS,
    bucketLifecycleDelete: STORAGE_KEYS,
    policyPut: STORAGE_KEYS,
    policyDelete: STORAGE_KEYS,
    credentialsRotate: STORAGE_KEYS,
    credentialsRevoke: STORAGE_KEYS,
})
