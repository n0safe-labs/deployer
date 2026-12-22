'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type {
    AccessReviewExtensionAssignmentCreate,
    AccessReviewExtensionReminderSettingsUpdate,
    AccessReviewExtensionReviewerDecisionBody,
} from '@deployer/bff-contracts/modules/access-review/access-review'

import { useQuery } from '@/lib/query'

import { accessReviewExtensionEndpoints } from './endpoints'

export function useAccessReviewReminderSettings() {
    return useQuery({
        ...accessReviewExtensionEndpoints.reminderSettingsGet.queryOptions({
            input: { params: { id: '' }, query: {} },
        }),
        staleTime: 10_000,
    })
}

export function useUpdateAccessReviewReminderSettings() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: AccessReviewExtensionReminderSettingsUpdate) =>
            accessReviewExtensionEndpoints.reminderSettingsUpdate.call({
                params: { id: '' },
                body: input,
            }),
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey:
                    accessReviewExtensionEndpoints.reminderSettingsGet.key(),
            })
        },
    })
}

export function useReviewerAssignments(campaignId: string | null) {
    return useQuery({
        ...accessReviewExtensionEndpoints.assignmentsList.queryOptions({
            input: { params: { id: campaignId ?? '' } },
        }),
        enabled: campaignId !== null && campaignId !== '',
        staleTime: 5_000,
    })
}

export function useCreateReviewerAssignment(
    campaignId: string,
    onCreated?: () => void
) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: AccessReviewExtensionAssignmentCreate) =>
            accessReviewExtensionEndpoints.assignmentCreate.call({
                params: { id: campaignId },
                body: input,
            }),
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: accessReviewExtensionEndpoints.assignmentsList.key({
                    input: { params: { id: campaignId } },
                }),
            })
            onCreated?.()
        },
    })
}

export function useRevokeReviewerAssignment(campaignId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (assignmentId: string) =>
            accessReviewExtensionEndpoints.assignmentRevoke.call({
                params: { id: campaignId, assignmentId },
                body: {},
            }),
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: accessReviewExtensionEndpoints.assignmentsList.key({
                    input: { params: { id: campaignId } },
                }),
            })
        },
    })
}

export function useReviewerSession(token: string | null) {
    return useQuery({
        ...accessReviewExtensionEndpoints.reviewerSession.queryOptions({
            input: { token: token ?? '' },
        }),
        enabled: token !== null && token !== '',
        retry: false,
        staleTime: 0,
        gcTime: 0,
    })
}

export function useReviewerDecision(
    campaignId: string | null,
    token: string | null,
    onDecided?: () => void
) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: {
            readonly itemId: string
            readonly body: Omit<
                AccessReviewExtensionReviewerDecisionBody,
                'token'
            >
        }) =>
            accessReviewExtensionEndpoints.reviewerDecide.call({
                params: {
                    id: campaignId ?? '',
                    itemId: input.itemId,
                },
                body: {
                    token: token ?? '',
                    decision: input.body.decision,
                    ...(input.body.note === undefined
                        ? {}
                        : { note: input.body.note }),
                },
            }),
        onSuccess: () => {
            if (campaignId !== null && token !== null) {
                void queryClient.invalidateQueries({
                    queryKey:
                        accessReviewExtensionEndpoints.reviewerSession.key({
                            input: { token },
                        }),
                })
            }
            onDecided?.()
        },
        onError: () => {
            if (token !== null) {
                void queryClient.invalidateQueries({
                    queryKey:
                        accessReviewExtensionEndpoints.reviewerSession.key({
                            input: { token },
                        }),
                })
            }
        },
    })
}
