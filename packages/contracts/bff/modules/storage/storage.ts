/**
 * Screen-shaped alias for the runtime's object-storage policy and credential
 * surface (C08).
 *
 * Policy and credentials are runtime facts: the runtime signs the real
 * `?policy` request, records it only after a 2xx, and owns the MinIO STS mint.
 * This module re-exports that contract under the BFF's `storage*` naming, the
 * same way `services-storage.ts` re-exports the bucket surface. The BFF barrel
 * mounts it as `storage` beside `storageBuckets`; application code imports
 * the module file directly, never a composed router.
 *
 * No plaintext secret appears in any schema here: a credential view carries the
 * access key id and its state, never the sealed secret.
 */
export {
    storageProductContract as storageContract,
    bucketVisibilitySchema as storagePolicyVisibilitySchema,
    bucketPolicyStatusSchema as storagePolicyStatusSchema,
    bucketPolicyViewSchema as storagePolicyViewSchema,
    bucketPolicyGetSchema as storagePolicyGetSchema,
    bucketPolicyPutInputSchema as storagePolicyPutInputSchema,
    bucketPolicyDeleteResultSchema as storagePolicyDeleteResultSchema,
    bucketPolicyGetContract as storagePolicyGetContract,
    bucketPolicyPutContract as storagePolicyPutContract,
    bucketPolicyDeleteContract as storagePolicyDeleteContract,
    bucketCredentialStatusSchema as storageCredentialStatusSchema,
    bucketCredentialOriginSchema as storageCredentialOriginSchema,
    bucketCredentialViewSchema as storageCredentialViewSchema,
    bucketCredentialListSchema as storageCredentialListSchema,
    bucketCredentialRotateInputSchema as storageCredentialRotateInputSchema,
    bucketCredentialRotateResultSchema as storageCredentialRotateResultSchema,
    bucketCredentialRevokeInputSchema as storageCredentialRevokeInputSchema,
    bucketCredentialRevokeResultSchema as storageCredentialRevokeResultSchema,
    bucketCredentialListContract as storageCredentialListContract,
    bucketCredentialRotateContract as storageCredentialRotateContract,
    bucketCredentialRevokeContract as storageCredentialRevokeContract,
} from '@deployer/runtime-contracts/modules/storage/index'

export type {
    BucketVisibility as StoragePolicyVisibility,
    BucketPolicyStatus as StoragePolicyStatus,
    BucketPolicyView as StoragePolicyView,
    BucketPolicyGet as StoragePolicyGet,
    BucketPolicyPutInput as StoragePolicyPutInput,
    BucketPolicyDeleteResult as StoragePolicyDeleteResult,
    BucketCredentialStatus as StorageCredentialStatus,
    BucketCredentialOrigin as StorageCredentialOrigin,
    BucketCredentialView as StorageCredentialView,
    BucketCredentialList as StorageCredentialList,
    BucketCredentialRotateInput as StorageCredentialRotateInput,
    BucketCredentialRotateResult as StorageCredentialRotateResult,
    BucketCredentialRevokeInput as StorageCredentialRevokeInput,
    BucketCredentialRevokeResult as StorageCredentialRevokeResult,
    StorageProductContract as StorageContract,
} from '@deployer/runtime-contracts/modules/storage/index'
