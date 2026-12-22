'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    ServicesStorageBucketCreateInput,
    ServicesStorageBucketListQuery,
    ServicesStorageBucketView,
    ServicesStorageObjectDownload,
    ServicesStorageObjectListQuery,
    ServicesStorageObjectStat,
} from '@deployer/bff-contracts'
import type {
    StorageCredentialRotateInput,
    StorageCredentialView,
    StoragePolicyPutInput,
    StoragePolicyView,
} from '@deployer/bff-contracts/modules/storage'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { storageCopy } from './copy'
import { storageEndpoints } from './endpoints'
import { storageInvalidations } from './invalidations'

/**
 * The `/storage` screen's data.
 *
 * `storageBuckets.*` is the existing managed-bucket surface; `storage.*` is the
 * C08 policy/credential surface. Both are forwarded verbatim by the BFF and the
 * runtime owns every access and backend rule. A write invalidates the storage
 * scope; nothing here polls and nothing ever carries a secret.
 */

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'

export function useStorageBuckets(input: ServicesStorageBucketListQuery) {
    return useQuery({
        ...storageEndpoints.bucketsList.queryOptions({
            input: { params: { id: ZERO_UUID }, query: input },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useStorageBucket(bucketId: string) {
    return useQuery({
        ...storageEndpoints.bucketGet.queryOptions({
            input: { params: { bucketId } },
        }),
        placeholderData: keepPreviousData,
        enabled: bucketId !== '',
    })
}

export function useStorageBucketLifecycle(bucketId: string) {
    return useQuery({
        ...storageEndpoints.bucketLifecycleGet.queryOptions({
            input: { params: { bucketId } },
        }),
        placeholderData: keepPreviousData,
        enabled: bucketId !== '',
    })
}

export function useStorageBucketUsage(bucketId: string, limit = 20) {
    return useQuery({
        ...storageEndpoints.bucketUsage.queryOptions({
            input: { params: { bucketId }, query: { limit } },
        }),
        placeholderData: keepPreviousData,
        enabled: bucketId !== '',
    })
}

export function useBucketPolicy(bucketId: string) {
    return useQuery({
        ...storageEndpoints.policyGet.queryOptions({
            input: { params: { bucketId } },
        }),
        placeholderData: keepPreviousData,
        enabled: bucketId !== '',
    })
}

export function useBucketCredentials(bucketId: string) {
    return useQuery({
        ...storageEndpoints.credentialsList.queryOptions({
            input: { params: { bucketId } },
        }),
        placeholderData: keepPreviousData,
        enabled: bucketId !== '',
    })
}

// ── bucket lifecycle ────────────────────────────────────────────────────────

export function useCreateStorageBucket(
    onCreated?: (bucket: ServicesStorageBucketView) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast<
        ServicesStorageBucketView,
        Error,
        ServicesStorageBucketCreateInput
    >({
        label: 'Create bucket',
        success: (bucket) => `${bucket.name} created`,
        mutationFn: (input) => storageEndpoints.bucketsCreate.call(input),
        onSuccess: enhanced.bucketsCreate.withInvalidationOnSuccess(
            (bucket) => {
                onCreated?.(bucket)
            }
        ),
    })
}

export function useDeleteStorageBucket(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast<
        { success: boolean; message: string },
        Error,
        { bucketId: string; force: boolean }
    >({
        label: 'Delete bucket',
        success: (result) => result.message,
        mutationFn: ({ bucketId, force }) =>
            storageEndpoints.bucketsDelete.call({
                params: { bucketId },
                body: { force },
            }),
        onSuccess: enhanced.bucketsDelete.withInvalidationOnSuccess(() => {
            onDeleted?.()
        }),
    })
}

export function useMeasureStorageBucket() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Measure bucket',
        success: 'Bucket measured',
        mutationFn: (bucketId: string) =>
            storageEndpoints.bucketsMeasure.call({
                params: { bucketId },
            }),
        onSuccess: enhanced.bucketsMeasure.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function usePutStorageBucketLifecycle(bucketId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save lifecycle',
        success: 'Lifecycle saved',
        mutationFn: (input: {
            retentionDays?: number | null
            rules?: {
                expirationDays: number
                prefix?: string
                id?: string
                enabled?: boolean
            }[]
        }) =>
            storageEndpoints.bucketLifecyclePut.call({
                params: { bucketId },
                body: input,
            }),
        onSuccess: enhanced.bucketLifecyclePut.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useDeleteStorageBucketLifecycle(bucketId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Clear lifecycle',
        success: 'Lifecycle cleared',
        mutationFn: () =>
            storageEndpoints.bucketLifecycleDelete.call({
                params: { bucketId },
            }),
        onSuccess: enhanced.bucketLifecycleDelete.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

// ── policy ──────────────────────────────────────────────────────────────────

export function usePutBucketPolicy(bucketId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast<StoragePolicyView, Error, StoragePolicyPutInput>({
        label: 'Save bucket policy',
        success: 'Bucket policy applied',
        mutationFn: (input) =>
            storageEndpoints.policyPut.call({
                params: { bucketId },
                body: input,
            }),
        onSuccess: enhanced.policyPut.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useDeleteBucketPolicy(bucketId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Remove bucket policy',
        success: 'Bucket policy removed',
        mutationFn: () =>
            storageEndpoints.policyDelete.call({
                params: { bucketId },
            }),
        onSuccess: enhanced.policyDelete.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

// ── credentials ─────────────────────────────────────────────────────────────

export function useRotateBucketCredential(bucketId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast<
        { credential: StorageCredentialView; notes: string[] },
        Error,
        StorageCredentialRotateInput
    >({
        label: 'Rotate credential',
        success: (result) =>
            `${result.credential.accessKeyId} is now the live key`,
        mutationFn: (input) =>
            storageEndpoints.credentialsRotate.call({
                params: { bucketId },
                body: input,
            }),
        onSuccess: enhanced.credentialsRotate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useRevokeBucketCredential(bucketId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Record credential as revoked',
        success: 'Credential recorded as revoked',
        mutationFn: (accessKeyId: string) =>
            storageEndpoints.credentialsRevoke.call({
                params: { bucketId },
                body: { accessKeyId },
            }),
        onSuccess: enhanced.credentialsRevoke.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

// ── presigning ──────────────────────────────────────────────────────────────

export function usePresignGet(bucketId: string) {
    return useMutationToast({
        label: 'Sign a download URL',
        success: 'Download URL signed',
        mutationFn: (input: { key: string; expiresSeconds: number }) =>
            storageEndpoints.bucketsPresignGet.call({
                params: { bucketId },
                body: input,
            }),
    })
}

export function usePresignPut(bucketId: string) {
    return useMutationToast({
        label: 'Sign an upload URL',
        success: 'Upload URL signed',
        mutationFn: (input: {
            key: string
            expiresSeconds: number
            contentType?: string
        }) =>
            storageEndpoints.bucketsPresignPut.call({
                params: { bucketId },
                body: input,
            }),
    })
}

// ── object browser (H08) ────────────────────────────────────────────────────

export function useBucketObjects(
    bucketId: string,
    query: ServicesStorageObjectListQuery
) {
    return useQuery({
        ...storageEndpoints.bucketObjectsList.queryOptions({
            input: { params: { bucketId }, query },
        }),
        placeholderData: keepPreviousData,
        enabled: bucketId !== '',
    })
}

export function useBucketObjectStat(bucketId: string, key: string) {
    return useQuery({
        ...storageEndpoints.bucketObjectStat.queryOptions({
            input: { params: { bucketId }, query: { key } },
        }),
        placeholderData: keepPreviousData,
        enabled: bucketId !== '' && key !== '',
    })
}

export function useBucketObjectDownload(bucketId: string) {
    return useMutationToast<ServicesStorageObjectDownload, Error, string>({
        label: storageCopy.objectBrowser.downloadSubmit,
        success: (result) =>
            storageCopy.objectBrowser.downloadDone(
                result.key,
                String(result.sizeBytes)
            ),
        mutationFn: (key: string) =>
            storageEndpoints.bucketObjectDownload.call({
                params: { bucketId },
                body: { key },
            }),
    })
}

export function useBucketObjectUpload(bucketId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast<
        ServicesStorageObjectStat,
        Error,
        { key: string; bodyBase64: string; contentType?: string }
    >({
        label: storageCopy.objectBrowser.uploadSubmit,
        success: (result) => storageCopy.objectBrowser.uploadDone(result.key),
        mutationFn: (input) =>
            storageEndpoints.bucketObjectUpload.call({
                params: { bucketId },
                body: input,
            }),
        onSuccess: enhanced.bucketObjectUpload.withInvalidationOnSuccess(() => {
            /* invalidation handled */
        }),
    })
}

export function useBucketObjectPresignGet(bucketId: string) {
    return useMutationToast({
        label: storageCopy.objectBrowser.presignGet,
        success: storageCopy.objectBrowser.presignGet,
        mutationFn: (input: { key: string; expiresSeconds: number }) =>
            storageEndpoints.bucketObjectPresignGet.call({
                params: { bucketId },
                body: input,
            }),
    })
}

export function useBucketObjectPresignPut(bucketId: string) {
    return useMutationToast({
        label: storageCopy.objectBrowser.presignPut,
        success: storageCopy.objectBrowser.presignPut,
        mutationFn: (input: {
            key: string
            expiresSeconds: number
            contentType?: string
        }) =>
            storageEndpoints.bucketObjectPresignPut.call({
                params: { bucketId },
                body: input,
            }),
    })
}

export function useBucketObjectDelete(bucketId: string) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast<
        { success: boolean; key: string },
        Error,
        { key: string; expectedEtag?: string }
    >({
        label: storageCopy.objectBrowser.deleteSubmit,
        success: (result) => storageCopy.objectBrowser.deleteDone(result.key),
        mutationFn: (input) =>
            storageEndpoints.bucketObjectDelete.call({
                params: { bucketId },
                body: {
                    key: input.key,
                    confirm: true,
                    ...(input.expectedEtag === undefined ||
                    input.expectedEtag === ''
                        ? {}
                        : { expectedEtag: input.expectedEtag }),
                },
            }),
        onSuccess: enhanced.bucketObjectDelete.withInvalidationOnSuccess(() => {
            /* invalidation handled */
        }),
    })
}

// ── measure-all runs (H08) ──────────────────────────────────────────────────

export function useMeasureRuns(limit = 20) {
    return useQuery({
        ...storageEndpoints.measureRuns.queryOptions({
            input: { query: { limit } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useMeasureAllBuckets() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        storageEndpoints,
        storageInvalidations,
        qc
    )
    return useMutationToast({
        label: storageCopy.measureRuns.runNow,
        success: (result: {
            status: string
            measured: number
            failed: unknown[]
        }) =>
            storageCopy.measureRuns.runDone(
                result.status,
                String(result.measured),
                String(result.failed.length)
            ),
        mutationFn: () => storageEndpoints.measureAll.call({}),
        onSuccess: enhanced.measureAll.withInvalidationOnSuccess(() => {
            /* invalidation handled */
        }),
    })
}

// ── project choices ─────────────────────────────────────────────────────────

export interface StorageProjectOption {
    value: string
    label: string
    archived: boolean
}

export function useStorageProjectChoices() {
    const query = useQuery({
        ...storageEndpoints.projectsList.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
    })
    const options: StorageProjectOption[] = (query.data?.items ?? []).map(
        (project) => ({
            value: project.id,
            label: project.name,
            archived: project.archived,
        })
    )
    return {
        options,
        loading: query.isPending,
        failed: query.isError && query.data === undefined,
        error: query.error,
    }
}

/** Invalidate the storage scope without a mutation (the detail page's refresh). */
export function useRefreshStorage() {
    const queryClient = useQueryClient()
    return () =>
        queryClient.invalidateQueries({ queryKey: orpc.storageBuckets.key() })
}
