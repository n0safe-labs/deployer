import { orpc } from '@/lib/orpc'

/**
 * The storage domain's oRPC endpoints, flat-aliased.
 *
 * Two BFF roots serve this screen: `storageBuckets.*` (managed buckets) and
 * `storage.*` (the policy/credential surface). `projectsList` is a
 * cross-domain read for the project picker (see `hooks.ts`); it is aliased
 * here so the hook names one module, reported as a cross-domain edge.
 */
export const storageEndpoints = {
    bucketsList: orpc.storageBuckets.list,
    bucketGet: orpc.storageBuckets.get,
    bucketLifecycleGet: orpc.storageBuckets.lifecycle.get,
    bucketUsage: orpc.storageBuckets.usage,
    policyGet: orpc.storage.policy.get,
    credentialsList: orpc.storage.credentials.list,
    bucketsCreate: orpc.storageBuckets.create,
    bucketsDelete: orpc.storageBuckets.delete,
    bucketsMeasure: orpc.storageBuckets.measure,
    bucketLifecyclePut: orpc.storageBuckets.lifecycle.put,
    bucketLifecycleDelete: orpc.storageBuckets.lifecycle.delete,
    policyPut: orpc.storage.policy.put,
    policyDelete: orpc.storage.policy.delete,
    credentialsRotate: orpc.storage.credentials.rotate,
    credentialsRevoke: orpc.storage.credentials.revoke,
    bucketsPresignGet: orpc.storageBuckets.presignGet,
    bucketsPresignPut: orpc.storageBuckets.presignPut,
    measureAll: orpc.storageBuckets.measureAll,
    measureRuns: orpc.storageBuckets.measureRuns,
    bucketObjectsList: orpc.storageBuckets.objects.list,
    bucketObjectStat: orpc.storageBuckets.objects.stat,
    bucketObjectDownload: orpc.storageBuckets.objects.download,
    bucketObjectUpload: orpc.storageBuckets.objects.upload,
    bucketObjectPresignGet: orpc.storageBuckets.objects.presignGet,
    bucketObjectPresignPut: orpc.storageBuckets.objects.presignPut,
    bucketObjectDelete: orpc.storageBuckets.objects.delete,
    projectsList: orpc.projects.list,
} as const

export type StorageEndpoints = typeof storageEndpoints
