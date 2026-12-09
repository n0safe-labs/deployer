'use client'

import type {
    InboxPostmortemActionCreateInput,
    InboxPostmortemActionUpdateInput,
    InboxPostmortemCreateInput,
    InboxPostmortemUpdateInput,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * The postmortem reads and writes.
 *
 * The shared `domains/inbox` hooks predate the postmortem procedures and are owned by
 * another workstream, so this route keeps its own hooks. A write refetches the whole
 * inbox scope: the incident detail carries the postmortem summary, and the incident
 * page's panel must agree with the document page after a transition.
 */
const invalidate = [orpc.inbox.key()] as const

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
    return useMutationToast({
        label: 'Create postmortem',
        success: 'Postmortem created',
        mutationFn: (input: {
            incidentId: string
            body: InboxPostmortemCreateInput
        }) =>
            orpcClient.inbox.incidentPostmortemCreate({
                params: { incidentId: input.incidentId },
                body: input.body,
            }),
        invalidate,
    })
}

export function useUpdatePostmortem() {
    return useMutationToast({
        label: 'Save postmortem',
        success: 'Postmortem saved',
        mutationFn: (input: {
            incidentId: string
            body: InboxPostmortemUpdateInput
        }) =>
            orpcClient.inbox.incidentPostmortemUpdate({
                params: { incidentId: input.incidentId },
                body: input.body,
            }),
        invalidate,
    })
}

export function useApprovePostmortem() {
    return useMutationToast({
        label: 'Approve postmortem',
        success: 'Postmortem approved',
        mutationFn: (incidentId: string) =>
            orpcClient.inbox.incidentPostmortemApprove({
                params: { incidentId },
            }),
        invalidate,
    })
}

export function usePublishPostmortem() {
    return useMutationToast({
        label: 'Publish postmortem',
        success: 'Postmortem published',
        mutationFn: (incidentId: string) =>
            orpcClient.inbox.incidentPostmortemPublish({
                params: { incidentId },
            }),
        invalidate,
    })
}

export function useCreatePostmortemAction() {
    return useMutationToast({
        label: 'Add action item',
        success: 'Action item added',
        mutationFn: (input: {
            incidentId: string
            body: InboxPostmortemActionCreateInput
        }) =>
            orpcClient.inbox.incidentPostmortemActionCreate({
                params: { incidentId: input.incidentId },
                body: input.body,
            }),
        invalidate,
    })
}

export function useUpdatePostmortemAction() {
    return useMutationToast({
        label: 'Update action item',
        success: 'Action item updated',
        mutationFn: (input: {
            incidentId: string
            actionId: string
            body: InboxPostmortemActionUpdateInput
        }) =>
            orpcClient.inbox.incidentPostmortemActionUpdate({
                params: {
                    incidentId: input.incidentId,
                    actionId: input.actionId,
                },
                body: input.body,
            }),
        invalidate,
    })
}

export function useDeletePostmortemAction() {
    return useMutationToast({
        label: 'Delete action item',
        success: 'Action item deleted',
        mutationFn: (input: { incidentId: string; actionId: string }) =>
            orpcClient.inbox.incidentPostmortemActionDelete({
                params: {
                    incidentId: input.incidentId,
                    actionId: input.actionId,
                },
            }),
        invalidate,
    })
}

/**
 * Generate the incident report for the last 30 days and save it.
 *
 * The generation is server-side over the live ledger; the stored file is what the
 * browser receives. A failed generation is an error, not an empty download.
 */
export function useDownloadIncidentReport() {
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
        invalidate: [orpc.usage.key()],
    })
}
