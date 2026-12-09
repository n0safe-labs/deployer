'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    OrganizationContext,
    OrganizationInvitation,
    OrganizationMember,
    OrganizationSummary,
} from '@deployer/bff-contracts/modules/organizations'

import { organizations } from '@/lib/orpc/organizations'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import {
    clearActiveOrganizationCookie,
    writeActiveOrganizationCookie,
} from './active-organization'

/**
 * The Organizations (tenancy) data, one hook per screen read and one per action.
 *
 * Every write refreshes the whole `organizations` scope: a role change moves the member list and
 * the switcher's role at once. Switching is stronger than a refetch — the project/service data in
 * the cache belongs to the OLD tenant, so the cache is cleared and every visible query re-reads
 * under the new cookie.
 */

const ORGANIZATIONS_SCOPE = () => [organizations.key()]

// ── Reads ────────────────────────────────────────────────────────────────────

/** The shell's answer: the active organization, the caller's memberships and powers. */
export function useOrganizationsContext(options: { enabled?: boolean } = {}) {
    return useQuery({
        ...organizations.context.queryOptions(),
        enabled: options.enabled ?? true,
        // The active organization changes on another device/tab; focus refetch keeps up without
        // polling. No interval: the console has one read per focus.
        staleTime: 30_000,
    })
}

/**
 * The active organization and the capabilities the server resolved for it. `active` is `null`
 * when the caller belongs to none (or the context has not answered yet).
 */
export function useActiveOrganization() {
    const query = useOrganizationsContext()
    const data = query.data
    const active =
        data?.activeOrganizationId == null
            ? null
            : (data.organizations.find(
                  (organization) =>
                      organization.id === data.activeOrganizationId
              ) ?? null)
    return {
        query,
        active,
        capabilities: data?.capabilities ?? null,
    }
}

/** The full member list of one organization. */
export function useOrganizationMembers(organizationId: string | null) {
    return useQuery({
        ...organizations.members.queryOptions({
            input: {
                params: { organizationId: organizationId ?? '' },
            },
        }),
        enabled: organizationId !== null && organizationId !== '',
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

/** Every invitation of one organization, all states included. */
export function useOrganizationInvitations(organizationId: string | null) {
    return useQuery({
        ...organizations.invitations.queryOptions({
            input: {
                params: { organizationId: organizationId ?? '' },
            },
        }),
        enabled: organizationId !== null && organizationId !== '',
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

// ── Organization actions ────────────────────────────────────────────────────

export function useCreateOrganization(
    onCreated?: (organization: OrganizationSummary) => void
) {
    return useMutationToast({
        ...organizations.create.mutationOptions(),
        label: 'Create organization',
        success: 'Organization created',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: (organization) => {
            onCreated?.(organization)
        },
    })
}

/**
 * Switch the tenant. The answer names the new active organization; the cookie is written before
 * the cache is cleared, so the refetches that follow ask the BFF for the new tenant.
 */
export function useSwitchOrganization(
    onSwitched?: (context: OrganizationContext) => void
) {
    const queryClient = useQueryClient()
    return useMutationToast({
        ...organizations.switch.mutationOptions(),
        label: 'Switch organization',
        success: (context) =>
            `Switched to ${
                context.organizations.find(
                    (organization) =>
                        organization.id === context.activeOrganizationId
                )?.name ?? 'the organization'
            }`,
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: (context) => {
            if (context.activeOrganizationId === null) {
                clearActiveOrganizationCookie()
            } else {
                writeActiveOrganizationCookie(context.activeOrganizationId)
            }
            // Project and service rows cached in the old tenant must not survive the switch.
            queryClient.clear()
            onSwitched?.(context)
        },
    })
}

export function useUpdateOrganization(
    onSaved?: (organization: OrganizationSummary) => void
) {
    return useMutationToast({
        ...organizations.update.mutationOptions(),
        label: 'Save organization',
        success: 'Organization saved',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: (organization) => {
            onSaved?.(organization)
        },
    })
}

/** Delete the active organization. Its cached rows all belong to a tenant that no longer exists. */
export function useRemoveOrganization(onRemoved?: () => void) {
    const queryClient = useQueryClient()
    return useMutationToast({
        ...organizations.remove.mutationOptions(),
        label: 'Delete organization',
        success: 'Organization deleted',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: () => {
            clearActiveOrganizationCookie()
            queryClient.clear()
            onRemoved?.()
        },
    })
}

// ── Member actions ──────────────────────────────────────────────────────────

export function useSetMemberRole(
    onChanged?: (member: OrganizationMember) => void
) {
    return useMutationToast({
        ...organizations.memberSetRole.mutationOptions(),
        label: 'Change role',
        success: 'Role changed',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: (member) => {
            onChanged?.(member)
        },
    })
}

export function useRemoveMember(onRemoved?: () => void) {
    return useMutationToast({
        ...organizations.memberRemove.mutationOptions(),
        label: 'Remove member',
        success: 'Member removed',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: () => {
            onRemoved?.()
        },
    })
}

/** Leave the active organization; the old tenant's cached rows are cleared with the cookie. */
export function useLeaveOrganization(onLeft?: () => void) {
    const queryClient = useQueryClient()
    return useMutationToast({
        ...organizations.memberLeave.mutationOptions(),
        label: 'Leave organization',
        success: 'You left the organization',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: () => {
            clearActiveOrganizationCookie()
            queryClient.clear()
            onLeft?.()
        },
    })
}

export function useTransferOwnership(onTransferred?: () => void) {
    return useMutationToast({
        ...organizations.transferOwnership.mutationOptions(),
        label: 'Transfer ownership',
        success: 'Ownership transferred',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: () => {
            onTransferred?.()
        },
    })
}

// ── Invitation actions ─────────────────────────────────────────────────────

export function useInviteMember(
    onInvited?: (invitation: OrganizationInvitation) => void
) {
    return useMutationToast({
        ...organizations.invitationCreate.mutationOptions(),
        label: 'Invite member',
        success: 'Invitation created',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: (invitation) => {
            onInvited?.(invitation)
        },
    })
}

export function useRevokeInvitation(onRevoked?: () => void) {
    return useMutationToast({
        ...organizations.invitationRevoke.mutationOptions(),
        label: 'Revoke invitation',
        success: 'Invitation revoked',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: () => {
            onRevoked?.()
        },
    })
}

export function useAcceptInvitation(
    onAccepted?: (result: {
        accepted: true
        organizationId: string | null
    }) => void
) {
    return useMutationToast({
        ...organizations.invitationAccept.mutationOptions(),
        label: 'Accept invitation',
        success: 'Invitation accepted',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: (result) => {
            onAccepted?.(result)
        },
    })
}

export function useDeclineInvitation(onDeclined?: () => void) {
    return useMutationToast({
        ...organizations.invitationDecline.mutationOptions(),
        label: 'Decline invitation',
        success: 'Invitation declined',
        invalidate: ORGANIZATIONS_SCOPE(),
        onSuccess: () => {
            onDeclined?.()
        },
    })
}
