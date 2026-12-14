'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    ProjectArchiveOutput,
    ProjectInvitationAcceptResult,
    ProjectInvitationIssued,
    ProjectTransferOffer,
    ProjectTransferResult,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { projectsEndpoints } from './endpoints'
import { projectsInvalidations } from './invalidations'
import type { AssignableProjectRole } from './model'

/**
 * Data for the project lifecycle surface (E02): the project detail read, its
 * members and copy-link invitations, the ownership-transfer offer flow, and
 * archive/restore.
 *
 * Nothing polls. Every write is one explicit call, and a successful one
 * invalidates the projects scope (plus the groups scope where the tree
 * changes) through `./invalidations`. The server decides who may act; these
 * hooks only forward the caller's credentials via the shared client.
 */

// ── Reads ────────────────────────────────────────────────────────────────────

/** One project with the viewer's id and the summary's `archived`/`ownerId`. */
export function useProjectDetail(projectId: string) {
    return useQuery({
        ...projectsEndpoints.get.queryOptions({
            input: { params: { projectId } },
        }),
        enabled: projectId !== '',
        staleTime: 30_000,
    })
}

/** The project's collaborator rows. */
export function useProjectMembers(projectId: string) {
    return useQuery({
        ...projectsEndpoints.membersList.queryOptions({
            input: { params: { projectId } },
        }),
        enabled: projectId !== '',
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

/** The outstanding (pending) invitations of one project. Never carries a token. */
export function useProjectInvitations(projectId: string) {
    return useQuery({
        ...projectsEndpoints.invitationsList.queryOptions({
            input: { params: { projectId } },
        }),
        enabled: projectId !== '',
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

/**
 * What a transfer to `targetUserId` would do, without creating anything.
 * Disabled until a target is chosen; `canTransfer`/`refusal` carry the answer.
 */
export function useTransferPreview(projectId: string, targetUserId: string) {
    return useQuery({
        ...projectsEndpoints.ownershipPreview.queryOptions({
            input: {
                params: { projectId },
                query: { userId: targetUserId },
            },
        }),
        enabled: projectId !== '' && targetUserId !== '',
        staleTime: 15_000,
    })
}

/**
 * The project's pending ownership offer, if any (`offer: null` when none).
 * The server only answers the owner and the offer's target, so a refusal
 * here is not retried and the panel simply shows no offer.
 */
export function usePendingTransfer(projectId: string) {
    return useQuery({
        ...projectsEndpoints.ownershipGet.queryOptions({
            input: { params: { projectId } },
        }),
        enabled: projectId !== '',
        retry: false,
        staleTime: 15_000,
    })
}

/**
 * What an invitation link points at, before anyone accepts. Callable with
 * the token alone; an unknown token fails once and the screen offers a retry.
 */
export function useInvitationPreview(token: string) {
    return useQuery({
        ...projectsEndpoints.invitationsPreview.queryOptions({
            input: { params: { token } },
        }),
        enabled: token !== '',
        retry: false,
        staleTime: 15_000,
    })
}

// ── Invitation writes ────────────────────────────────────────────────────────

/**
 * Mint a copy-link invitation. No email is sent: the issued link is returned
 * exactly once and the panel hands it over for copying.
 */
export function useInviteMember(
    onInvited?: (issued: ProjectInvitationIssued) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectsEndpoints,
        projectsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create invitation link',
        success: 'Invitation link created — no email was sent',
        mutationFn: (input: {
            projectId: string
            email: string
            role: AssignableProjectRole
        }) =>
            projectsEndpoints.invitationsCreate.call({
                params: { projectId: input.projectId },
                body: { email: input.email, role: input.role },
            }),
        onSuccess: enhanced.invitationsCreate.withInvalidationOnSuccess(
            (issued) => {
                onInvited?.(issued)
            }
        ),
    })
}

/** Revoke one pending invitation, by its row id. */
export function useRevokeInvitation(onRevoked?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectsEndpoints,
        projectsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Revoke invitation',
        success: 'Invitation revoked',
        mutationFn: (input: { projectId: string; invitationId: string }) =>
            projectsEndpoints.invitationsRevoke.call({
                params: {
                    projectId: input.projectId,
                    invitationId: input.invitationId,
                },
            }),
        onSuccess: enhanced.invitationsRevoke.withInvalidationOnSuccess(() => {
            onRevoked?.()
        }),
    })
}

/** Accept an invitation as the signed-in token holder. */
export function useAcceptInvitation(
    onAccepted?: (result: ProjectInvitationAcceptResult) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectsEndpoints,
        projectsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Accept invitation',
        success: (result) => `You joined ${result.projectName}`,
        mutationFn: (input: { token: string }) =>
            projectsEndpoints.invitationsAccept.call({
                params: { token: input.token },
            }),
        onSuccess: enhanced.invitationsAccept.withInvalidationOnSuccess(
            (result) => {
                onAccepted?.(result)
            }
        ),
    })
}

// ── Ownership-transfer writes ────────────────────────────────────────────────

/**
 * Propose an ownership transfer. This creates a pending offer only —
 * ownership does not move until the target accepts it.
 */
export function useOfferOwnership(
    onOffered?: (offer: ProjectTransferOffer) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectsEndpoints,
        projectsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Offer ownership',
        success: 'Ownership offer created — it moves only when accepted',
        mutationFn: (input: {
            projectId: string
            userId: string
            note?: string
        }) =>
            projectsEndpoints.ownershipOffer.call({
                params: { projectId: input.projectId },
                body: {
                    userId: input.userId,
                    ...(input.note === undefined || input.note === ''
                        ? {}
                        : { note: input.note }),
                },
            }),
        onSuccess: enhanced.ownershipOffer.withInvalidationOnSuccess(
            (offer) => {
                onOffered?.(offer)
            }
        ),
    })
}

/** Accept a pending offer as its target. Only now does ownership move. */
export function useAcceptTransfer(
    onAccepted?: (result: ProjectTransferResult) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectsEndpoints,
        projectsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Accept ownership',
        success: 'Ownership transferred to you',
        mutationFn: (input: { transferId: string }) =>
            projectsEndpoints.ownershipAccept.call({
                params: { transferId: input.transferId },
            }),
        onSuccess: enhanced.ownershipAccept.withInvalidationOnSuccess(
            (result) => {
                onAccepted?.(result)
            }
        ),
    })
}

/** Decline a pending offer as its target. Ownership stays put. */
export function useDeclineTransfer(onDeclined?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectsEndpoints,
        projectsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Decline ownership offer',
        success: 'Ownership offer declined',
        mutationFn: (input: { transferId: string }) =>
            projectsEndpoints.ownershipDecline.call({
                params: { transferId: input.transferId },
            }),
        onSuccess: enhanced.ownershipDecline.withInvalidationOnSuccess(() => {
            onDeclined?.()
        }),
    })
}

/** Cancel the project's pending offer as its owner. */
export function useCancelTransfer(onCancelled?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectsEndpoints,
        projectsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Cancel ownership offer',
        success: 'Ownership offer cancelled',
        mutationFn: (input: { projectId: string }) =>
            projectsEndpoints.ownershipCancel.call({
                params: { projectId: input.projectId },
            }),
        onSuccess: enhanced.ownershipCancel.withInvalidationOnSuccess(() => {
            onCancelled?.()
        }),
    })
}

// ── Archive / restore ────────────────────────────────────────────────────────

/**
 * Archive a project. The answer's `stops` are the archive effects the
 * server reports (refusals and hiding) — archiving does not stop running
 * workloads.
 */
export function useArchiveProject(
    onArchived?: (result: ProjectArchiveOutput) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectsEndpoints,
        projectsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Archive project',
        success: 'Project archived — hidden from default lists',
        mutationFn: (input: { projectId: string }) =>
            projectsEndpoints.archive.call({
                params: { projectId: input.projectId },
            }),
        onSuccess: enhanced.archive.withInvalidationOnSuccess((result) => {
            onArchived?.(result)
        }),
    })
}

/**
 * Restore an archived project: it returns to the default list and to
 * transfer eligibility. Restoring does not restart stopped work — nothing
 * was stopped by archiving itself.
 */
export function useRestoreProject(
    onRestored?: (
        project: Awaited<ReturnType<typeof projectsEndpoints.restore.call>>
    ) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        projectsEndpoints,
        projectsInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Restore project',
        success: 'Project restored',
        mutationFn: (input: { projectId: string }) =>
            projectsEndpoints.restore.call({
                params: { projectId: input.projectId },
            }),
        onSuccess: enhanced.restore.withInvalidationOnSuccess((project) => {
            onRestored?.(project)
        }),
    })
}
