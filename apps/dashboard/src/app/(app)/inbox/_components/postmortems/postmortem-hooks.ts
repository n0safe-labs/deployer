'use client'

import { useQueryClient } from '@tanstack/react-query'

import type {
    InboxPostmortemActionCreateInput,
    InboxPostmortemActionUpdateInput,
    InboxPostmortemCreateInput,
    InboxPostmortemUpdateInput,
} from '@deployer/bff-contracts'

import { inboxEndpoints } from '@/domains/inbox/endpoints'
import { inboxInvalidations } from '@/domains/inbox/invalidations'
import { usageEndpoints } from '@/domains/usage/endpoints'
import { usageInvalidations } from '@/domains/usage/invalidations'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

/**
 * The postmortem reads and writes.
 *
 * This route keeps its own hooks because the writes take custom inputs
 * (`{ incidentId, body }`, a bare `incidentId`, …) and the download is a
 * two-step generate-then-fetch; they invalidate through the shared
 * `domains/inbox` trio leaves below. A write refetches the whole inbox
 * scope: the incident detail carries the postmortem summary, and the
 * incident page's panel must agree with the document page after a transition.
 */

/** The document, or `null` when the incident has none yet. */
export function usePostmortem(incidentId: string) {
    return useQuery({
        ...orpc.inbox.incidentPostmortemGet.queryOptions({
            input: { params: { incidentId } },
        }),
        enabled: incidentId !== '',
    })
}

export function useCreatePostmortem() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create postmortem',
        success: 'Postmortem created',
        mutationFn: (input: {
            incidentId: string
            body: InboxPostmortemCreateInput
        }) =>
            inboxEndpoints.incidentPostmortemCreate.call({
                params: { incidentId: input.incidentId },
                body: input.body,
            }),
        onSuccess:
            enhanced.incidentPostmortemCreate.withInvalidationOnSuccess(),
    })
}

export function useUpdatePostmortem() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save postmortem',
        success: 'Postmortem saved',
        mutationFn: (input: {
            incidentId: string
            body: InboxPostmortemUpdateInput
        }) =>
            inboxEndpoints.incidentPostmortemUpdate.call({
                params: { incidentId: input.incidentId },
                body: input.body,
            }),
        onSuccess:
            enhanced.incidentPostmortemUpdate.withInvalidationOnSuccess(),
    })
}

export function useApprovePostmortem() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Approve postmortem',
        success: 'Postmortem approved',
        mutationFn: (incidentId: string) =>
            inboxEndpoints.incidentPostmortemApprove.call({
                params: { incidentId },
            }),
        onSuccess:
            enhanced.incidentPostmortemApprove.withInvalidationOnSuccess(),
    })
}

export function usePublishPostmortem() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Publish postmortem',
        success: 'Postmortem published',
        mutationFn: (incidentId: string) =>
            inboxEndpoints.incidentPostmortemPublish.call({
                params: { incidentId },
            }),
        onSuccess:
            enhanced.incidentPostmortemPublish.withInvalidationOnSuccess(),
    })
}

export function useCreatePostmortemAction() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Add action item',
        success: 'Action item added',
        mutationFn: (input: {
            incidentId: string
            body: InboxPostmortemActionCreateInput
        }) =>
            inboxEndpoints.incidentPostmortemActionCreate.call({
                params: { incidentId: input.incidentId },
                body: input.body,
            }),
        onSuccess:
            enhanced.incidentPostmortemActionCreate.withInvalidationOnSuccess(),
    })
}

export function useUpdatePostmortemAction() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Update action item',
        success: 'Action item updated',
        mutationFn: (input: {
            incidentId: string
            actionId: string
            body: InboxPostmortemActionUpdateInput
        }) =>
            inboxEndpoints.incidentPostmortemActionUpdate.call({
                params: {
                    incidentId: input.incidentId,
                    actionId: input.actionId,
                },
                body: input.body,
            }),
        onSuccess:
            enhanced.incidentPostmortemActionUpdate.withInvalidationOnSuccess(),
    })
}

export function useDeletePostmortemAction() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        inboxEndpoints,
        inboxInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete action item',
        success: 'Action item deleted',
        mutationFn: (input: { incidentId: string; actionId: string }) =>
            inboxEndpoints.incidentPostmortemActionDelete.call({
                params: {
                    incidentId: input.incidentId,
                    actionId: input.actionId,
                },
            }),
        onSuccess:
            enhanced.incidentPostmortemActionDelete.withInvalidationOnSuccess(),
    })
}

/**
 * Generate the incident report for the last 30 days and save it.
 *
 * The generation is server-side over the live ledger; the stored file is what the
 * browser receives. A failed generation is an error, not an empty download.
 */
export function useDownloadIncidentReport() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Generate incident report',
        success: 'Incident report downloaded',
        mutationFn: async () => {
            const generated = await orpcClient.usage.reportGenerate({
                kind: 'incident',
                range: '30d',
                format: 'json',
            })
            if (generated.status === 'failed') {
                throw new Error(generated.message)
            }
            const file = await orpcClient.usage.reportFile({
                reportId: generated.reportId,
            })
            const url = URL.createObjectURL(
                new Blob([file.text], { type: file.mediaType })
            )
            const anchor = window.document.createElement('a')
            anchor.href = url
            anchor.download = file.filename
            window.document.body.append(anchor)
            anchor.click()
            anchor.remove()
            URL.revokeObjectURL(url)
        },
        onSuccess: enhanced.reportGenerate.withInvalidationOnSuccess(),
    })
}
