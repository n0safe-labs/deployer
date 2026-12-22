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
    STORAGE_OBJECT_MAX_UPLOAD_BYTES as servicesStorageObjectMaxUploadBytes,
    STORAGE_OBJECT_MAX_DOWNLOAD_BYTES as servicesStorageObjectMaxDownloadBytes,
    storageBucketObjectSchema as servicesStorageObjectSchema,
    storageBucketObjectListQuerySchema as servicesStorageObjectListQuerySchema,
    storageBucketObjectListSchema as servicesStorageObjectListSchema,
    storageBucketObjectStatQuerySchema as servicesStorageObjectStatQuerySchema,
    storageBucketObjectStatSchema as servicesStorageObjectStatSchema,
    storageBucketObjectDownloadInputSchema as servicesStorageObjectDownloadInputSchema,
    storageBucketObjectDownloadSchema as servicesStorageObjectDownloadSchema,
    storageBucketObjectUploadInputSchema as servicesStorageObjectUploadInputSchema,
    storageBucketObjectDeleteInputSchema as servicesStorageObjectDeleteInputSchema,
    storageBucketObjectDeleteResultSchema as servicesStorageObjectDeleteResultSchema,
    storageBucketMeasureFailureSchema as servicesStorageMeasureFailureSchema,
    storageBucketMeasureRunTriggerSchema as servicesStorageMeasureRunTriggerSchema,
    storageBucketMeasureRunStatusSchema as servicesStorageMeasureRunStatusSchema,
    storageBucketMeasureRunSchema as servicesStorageMeasureRunSchema,
    storageBucketMeasureLeaseSchema as servicesStorageMeasureLeaseSchema,
    storageBucketMeasureRunsSchema as servicesStorageMeasureRunsSchema,
    storageBucketMeasureAllInputSchema as servicesStorageMeasureAllInputSchema,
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
    StorageBucketMeasureAllInput as ServicesStorageMeasureAllInput,
    StorageBucketMeasureAllResult as ServicesStorageMeasureAllResult,
    StorageBucketHealth as ServicesStorageHealth,
    StorageBucketObject as ServicesStorageObject,
    StorageBucketObjectListQuery as ServicesStorageObjectListQuery,
    StorageBucketObjectList as ServicesStorageObjectList,
    StorageBucketObjectStatQuery as ServicesStorageObjectStatQuery,
    StorageBucketObjectStat as ServicesStorageObjectStat,
    StorageBucketObjectDownloadInput as ServicesStorageObjectDownloadInput,
    StorageBucketObjectDownload as ServicesStorageObjectDownload,
    StorageBucketObjectUploadInput as ServicesStorageObjectUploadInput,
    StorageBucketObjectDeleteInput as ServicesStorageObjectDeleteInput,
    StorageBucketObjectDeleteResult as ServicesStorageObjectDeleteResult,
    StorageBucketMeasureFailure as ServicesStorageMeasureFailure,
    StorageBucketMeasureRunTrigger as ServicesStorageMeasureRunTrigger,
    StorageBucketMeasureRunStatus as ServicesStorageMeasureRunStatus,
    StorageBucketMeasureRun as ServicesStorageMeasureRun,
    StorageBucketMeasureLease as ServicesStorageMeasureLease,
    StorageBucketMeasureRuns as ServicesStorageMeasureRuns,
    StorageBucketContract as ServicesStorageContract,
} from '@deployer/runtime-contracts/modules/storage-buckets'
