import { Context, type Effect } from 'effect'

import type { ObjectStorageUnavailable } from './object-storage-unavailable.error'
import type {
    RuntimeConflict,
    RuntimeInvalid,
} from '../../../../core/runtime.errors'

/**
 * What a deployment binding needs from a ready bucket. Deliberately no secret:
 * the workload receives an access key id and a credential REFERENCE, never the
 * sealed material.
 */
export type ObjectStoreBucketTarget = {
    readonly bucketId: string
    readonly name: string
    readonly bucketName: string
    readonly endpoint: string
    readonly region: string
    readonly prefix: string | null
    readonly forcePathStyle: boolean
    readonly accessKeyId: string
}

/**
 * The s3 storage provider's narrow view of the bucket service. A provider is a
 * plain constant, so it yields this tag inside its Effect instead of taking the
 * service as a constructor argument.
 */
export type StorageBucketLookupShape = {
    readonly resolveForDeployment: (input: {
        readonly reference: string
        readonly serviceId: string
    }) => Effect.Effect<
        ObjectStoreBucketTarget,
        RuntimeInvalid | RuntimeConflict | ObjectStorageUnavailable
    >
}

export class StorageBucketLookupPort extends Context.Service<
    StorageBucketLookupPort,
    StorageBucketLookupShape
>()('runtime/StorageBucketLookupPort') {}
