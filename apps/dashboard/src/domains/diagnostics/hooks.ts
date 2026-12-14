'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { DiagnosticUploadDestination } from '@deployer/bff-contracts/modules/diagnostics'

import {
    defineInvalidations,
    wrapWithInvalidations,
} from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { diagnosticsEndpoints } from './endpoints'
import { downloadDiagnosticArchive, uploadResultSentence } from './model'

/**
 * The diagnostics screen's data hooks.
 *
 * Collecting a bundle invalidates the history list; uploading invalidates the
 * list and the open bundle. Downloading writes nothing and invalidates
 * nothing. No hook polls: a bundle is a snapshot, so the screen refetches
 * only when an operator acts or asks for a refresh.
 */
const diagnosticsInvalidations = defineInvalidations(diagnosticsEndpoints, {
    collect: ({ keys }) => [keys.list.key()],
    upload: ({ keys }) => [keys.list.key(), keys.get.key()],
})

/** The stored bundles, newest first, with their section and upload summaries. */
export function useDiagnosticsList(limit = 50) {
    return useQuery({
        ...diagnosticsEndpoints.list.queryOptions({
            input: { query: { limit } },
        }),
        placeholderData: keepPreviousData,
    })
}

/** One stored bundle and its summary; disabled until a bundle is selected. */
export function useDiagnostic(id: string | null) {
    return useQuery({
        ...diagnosticsEndpoints.get.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null && id !== '',
    })
}

/** Collect a fresh bundle from every section, under the contract's window limits. */
export function useCollectDiagnostic() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        diagnosticsEndpoints,
        diagnosticsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Collect diagnostics bundle',
        success: (data) =>
            `Diagnostics bundle ${data.bundle.supportReference} collected`,
        mutationFn: () => diagnosticsEndpoints.collect.call({}),
        onSuccess: enhanced.collect.withInvalidationOnSuccess(() => undefined),
    })
}

/**
 * Download the stored gzip archive. The procedure returns base64 inside its
 * JSON body, so the browser turns it back into a file before saving it.
 */
export function useDownloadDiagnostic() {
    return useMutationToast({
        label: 'Download diagnostics bundle',
        success: (file) => `Downloaded ${file.filename}`,
        mutationFn: async (id: string) => {
            const file = await diagnosticsEndpoints.download.call({
                params: { id },
            })
            downloadDiagnosticArchive(file)
            return file
        },
    })
}

/**
 * Send one bundle to the configured S3 destination or webhook.
 *
 * Only an `uploaded` answer is a success toast: `not_configured` and
 * `failed` are reported as failures with the attempt's own sentence, never
 * dressed up as sent. The caller still receives the typed result either way.
 */
export function useUploadDiagnostic() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        diagnosticsEndpoints,
        diagnosticsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Upload diagnostics bundle',
        success: (result) => uploadResultSentence(result),
        successWhen: (result) => result.status === 'uploaded',
        failure: (result) => uploadResultSentence(result),
        mutationFn: (input: {
            id: string
            destination: DiagnosticUploadDestination
        }) =>
            diagnosticsEndpoints.upload.call({
                params: { id: input.id },
                body: { destination: input.destination },
            }),
        onSuccess: enhanced.upload.withInvalidationOnSuccess(() => undefined),
    })
}
