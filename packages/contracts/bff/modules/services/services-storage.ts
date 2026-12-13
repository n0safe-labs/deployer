/**
 * Screen-shaped alias for the runtime's managed object-storage bucket surface.
 *
 * The BFF composes screens; it does not own the bucket rules, so this module
 * re-exports the runtime contract under the BFF's `services*` naming. A later
 * BFF wiring step imports these procedures into the composed router and
 * delegates each story to the runtime service (`svc-runtime`), exactly as
 * `services.ts` does for the other service-scoped screens.
 *
 * Paths remain `/storage/buckets/...`: a bucket is addressed by its own id, not
 * forced under `/services/:serviceId`, because one bucket may be shared by
 * several deployments and a platform bucket has no service at all.
 */
export {
    storageBucketContract as servicesStorageContract,
    storageBucketBackendSchema as servicesStorageBackendSchema,
    storageBucketStatusSchema as servicesStorageStatusSchema,
    storageBucketViewSchema as servicesStorageBucketViewSchema,
    storageBucketCreateInputSchema as servicesStorageBucketCreateInputSchema,
    storageBucketListQuerySchema as servicesStorageBucketListQuerySchema,
    storageBucketListSchema as servicesStorageBucketListSchema,
    storageBucketDeleteInputSchema as servicesStorageBucketDeleteInputSchema,
    storageBucketDeleteResultSchema as servicesStorageBucketDeleteResultSchema,
    storageBucketRotateResultSchema as servicesStorageBucketRotateResultSchema,
    storageBucketPresignInputSchema as servicesStoragePresignInputSchema,
    storageBucketPresignPutInputSchema as servicesStoragePresignPutInputSchema,
    storageBucketPresignedUrlSchema as servicesStoragePresignedUrlSchema,
    storageBucketCorsRuleSchema as servicesStorageCorsRuleSchema,
    storageBucketCorsViewSchema as servicesStorageCorsViewSchema,
    storageBucketCorsPutInputSchema as servicesStorageCorsPutInputSchema,
    storageBucketLifecycleRuleSchema as servicesStorageLifecycleRuleSchema,
    storageBucketLifecycleViewSchema as servicesStorageLifecycleViewSchema,
    storageBucketLifecyclePutInputSchema as servicesStorageLifecyclePutInputSchema,
    storageBucketUsageSampleSchema as servicesStorageUsageSampleSchema,
    storageBucketUsageSchema as servicesStorageUsageSchema,
    storageBucketUsageViewSchema as servicesStorageUsageViewSchema,
    storageBucketMeasureAllResultSchema as servicesStorageMeasureAllResultSchema,
    storageBucketHealthSchema as servicesStorageHealthSchema,
} from '@deployer/runtime-contracts/modules/storage-buckets'

export type {
    StorageBucketView as ServicesStorageBucketView,
    StorageBucketCreateInput as ServicesStorageBucketCreateInput,
    StorageBucketListQuery as ServicesStorageBucketListQuery,
    StorageBucketList as ServicesStorageBucketList,
    StorageBucketDeleteResult as ServicesStorageBucketDeleteResult,
    StorageBucketPresignedUrl as ServicesStoragePresignedUrl,
    StorageBucketCorsView as ServicesStorageCorsView,
    StorageBucketLifecycleView as ServicesStorageLifecycleView,
    StorageBucketUsage as ServicesStorageUsage,
    StorageBucketUsageView as ServicesStorageUsageView,
    StorageBucketMeasureAllResult as ServicesStorageMeasureAllResult,
    StorageBucketHealth as ServicesStorageHealth,
    StorageBucketContract as ServicesStorageContract,
} from '@deployer/runtime-contracts/modules/storage-buckets'
