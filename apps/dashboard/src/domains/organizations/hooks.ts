'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    OrganizationContext,
    OrganizationEffectiveAccessQuery,
    OrganizationInvitation,
    OrganizationMember,
    OrganizationRoleBinding,
    OrganizationRoleBindingListQuery,
    OrganizationServiceAccount,
    OrganizationServiceAccountIssuedToken,
    OrganizationServiceAccountRotatedToken,
    OrganizationSummary,
} from '@deployer/bff-contracts/modules/organizations'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import {
    clearActiveOrganizationCookie,
    writeActiveOrganizationCookie,
} from './active-organization'
import { organizationsEndpoints } from './endpoints'
import { organizationsInvalidations } from './invalidations'
import { SERVICE_ACCOUNTS_COPY } from './models/service-accounts-copy'

/**
 * The Organizations (tenancy) data, one hook per screen read and one per action.
 *
 * Every write refreshes the whole organizations read set: a role change moves the member list and
 * the switcher's role at once. Switching is stronger than a refetch — the project/service data in
 * the cache belongs to the OLD tenant, so the cache is cleared and every visible query re-reads
 * under the new cookie.
 */

// ── Reads ────────────────────────────────────────────────────────────────────

/** The shell's answer: the active organization, the caller's memberships and powers. */
export function useOrganizationsContext(options: { enabled?: boolean } = {}) {
    return useQuery({
        ...organizationsEndpoints.context.queryOptions(),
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
        ...organizationsEndpoints.members.queryOptions({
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
        ...organizationsEndpoints.invitations.queryOptions({
            input: {
                params: { organizationId: organizationId ?? '' },
            },
        }),
        enabled: organizationId !== null && organizationId !== '',
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

/** The role bindings of one organization, optionally filtered. */
export function useOrganizationRoleBindings(
    organizationId: string | null,
    query: OrganizationRoleBindingListQuery = {}
) {
    return useQuery({
        ...organizationsEndpoints.roleBindings.queryOptions({
            input: {
                params: { organizationId: organizationId ?? '' },
                query,
            },
        }),
        enabled: organizationId !== null && organizationId !== '',
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

/** The service accounts and token metadata of one organization. */
export function useServiceAccounts(organizationId: string | null) {
    return useQuery({
        ...organizationsEndpoints.serviceAccounts.queryOptions({
            input: {
                params: { organizationId: organizationId ?? '' },
            },
        }),
        enabled: organizationId !== null && organizationId !== '',
        placeholderData: keepPreviousData,
        staleTime: 15_000,
    })
}

/** Effective org role and scoped permissions of one subject at a target scope. */
export function useEffectiveAccess(
    organizationId: string | null,
    query: OrganizationEffectiveAccessQuery = {},
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...organizationsEndpoints.effectiveAccess.queryOptions({
            input: {
                params: { organizationId: organizationId ?? '' },
                query,
            },
        }),
        enabled:
            organizationId !== null &&
            organizationId !== '' &&
            (options.enabled ?? true),
        staleTime: 15_000,
    })
}

// ── Organization actions ────────────────────────────────────────────────────

export function useCreateOrganization(
    onCreated?: (organization: OrganizationSummary) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.create.mutationOptions({
            onSuccess: (organization) => {
                onCreated?.(organization)
            },
        }),
        label: 'Create organization',
        success: 'Organization created',
    })
}

/**
 * Switch the tenant. The answer names the new active organization; the cookie is written before
 * the cache is cleared, so the refetches that follow ask the BFF for the new tenant.
 */
export function useSwitchOrganization(
    onSwitched?: (context: OrganizationContext) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.switch.mutationOptions({
            onSuccess: (context) => {
                if (context.activeOrganizationId === null) {
                    clearActiveOrganizationCookie()
                } else {
                    writeActiveOrganizationCookie(context.activeOrganizationId)
                }
                // Project and service rows cached in the old tenant must not survive the switch.
                qc.clear()
                onSwitched?.(context)
            },
        }),
        label: 'Switch organization',
        success: (context) =>
            `Switched to ${
                context.organizations.find(
                    (organization) =>
                        organization.id === context.activeOrganizationId
                )?.name ?? 'the organization'
            }`,
    })
}

export function useUpdateOrganization(
    onSaved?: (organization: OrganizationSummary) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.update.mutationOptions({
            onSuccess: (organization) => {
                onSaved?.(organization)
            },
        }),
        label: 'Save organization',
        success: 'Organization saved',
    })
}

/** Delete the active organization. Its cached rows all belong to a tenant that no longer exists. */
export function useRemoveOrganization(onRemoved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.remove.mutationOptions({
            onSuccess: () => {
                clearActiveOrganizationCookie()
                qc.clear()
                onRemoved?.()
            },
        }),
        label: 'Delete organization',
        success: 'Organization deleted',
    })
}

// ── Member actions ──────────────────────────────────────────────────────────

export function useSetMemberRole(
    onChanged?: (member: OrganizationMember) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.memberSetRole.mutationOptions({
            onSuccess: (member) => {
                onChanged?.(member)
            },
        }),
        label: 'Change role',
        success: 'Role changed',
    })
}

export function useRemoveMember(onRemoved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.memberRemove.mutationOptions({
            onSuccess: () => {
                onRemoved?.()
            },
        }),
        label: 'Remove member',
        success: 'Member removed',
    })
}

/** Leave the active organization; the old tenant's cached rows are cleared with the cookie. */
export function useLeaveOrganization(onLeft?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.memberLeave.mutationOptions({
            onSuccess: () => {
                clearActiveOrganizationCookie()
                qc.clear()
                onLeft?.()
            },
        }),
        label: 'Leave organization',
        success: 'You left the organization',
    })
}

export function useTransferOwnership(onTransferred?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.transferOwnership.mutationOptions({
            onSuccess: () => {
                onTransferred?.()
            },
        }),
        label: 'Transfer ownership',
        success: 'Ownership transferred',
    })
}

// ── Invitation actions ─────────────────────────────────────────────────────

export function useInviteMember(
    onInvited?: (invitation: OrganizationInvitation) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.invitationCreate.mutationOptions({
            onSuccess: (invitation) => {
                onInvited?.(invitation)
            },
        }),
        label: 'Invite member',
        success: 'Invitation created',
    })
}

export function useRevokeInvitation(onRevoked?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.invitationRevoke.mutationOptions({
            onSuccess: () => {
                onRevoked?.()
            },
        }),
        label: 'Revoke invitation',
        success: 'Invitation revoked',
    })
}

export function useResendInvitation(
    onResent?: (issued: {
        invitation: OrganizationInvitation
        token: string
        emailDelivered: boolean
        emailReason: string | null
    }) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.invitationResend.mutationOptions({
            onSuccess: (issued) => {
                onResent?.(issued)
            },
        }),
        label: 'Resend invitation',
        success: 'Invitation resent',
    })
}

export function useAcceptInvitation(
    onAccepted?: (result: {
        accepted: true
        organizationId: string | null
    }) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.invitationAccept.mutationOptions({
            onSuccess: (result) => {
                onAccepted?.(result)
            },
        }),
        label: 'Accept invitation',
        success: 'Invitation accepted',
    })
}

export function useDeclineInvitation(onDeclined?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.invitationDecline.mutationOptions({
            onSuccess: () => {
                onDeclined?.()
            },
        }),
        label: 'Decline invitation',
        success: 'Invitation declined',
    })
}

// ── Role binding actions ────────────────────────────────────────────────────

export function useCreateRoleBinding(
    onCreated?: (binding: OrganizationRoleBinding) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.roleBindingCreate.mutationOptions({
            onSuccess: (binding) => {
                onCreated?.(binding)
            },
        }),
        label: 'Add role binding',
        success: 'Role binding added',
    })
}

export function useRemoveRoleBinding(onRemoved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.roleBindingRemove.mutationOptions({
            onSuccess: () => {
                onRemoved?.()
            },
        }),
        label: 'Remove role binding',
        success: 'Role binding removed',
    })
}

// ── Service account actions ────────────────────────────────────────────────

export function useCreateServiceAccount(
    onCreated?: (account: OrganizationServiceAccount) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.serviceAccountCreate.mutationOptions({
            onSuccess: (account) => {
                onCreated?.(account)
            },
        }),
        label: SERVICE_ACCOUNTS_COPY.create.submit,
        success: SERVICE_ACCOUNTS_COPY.create.success,
    })
}

export function useRevokeServiceAccount(onRevoked?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.serviceAccountRevoke.mutationOptions({
            onSuccess: () => {
                onRevoked?.()
            },
        }),
        label: SERVICE_ACCOUNTS_COPY.revokeAccount.confirm,
        success: SERVICE_ACCOUNTS_COPY.revokeAccount.success,
    })
}

export function useMintServiceAccountToken(
    onMinted?: (issued: OrganizationServiceAccountIssuedToken) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.serviceAccountTokenMint.mutationOptions({
            onSuccess: (issued) => {
                onMinted?.(issued)
            },
        }),
        label: SERVICE_ACCOUNTS_COPY.mint.submit,
        success: SERVICE_ACCOUNTS_COPY.mint.success,
    })
}

export function useRotateServiceAccountToken(
    onRotated?: (rotated: OrganizationServiceAccountRotatedToken) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.serviceAccountTokenRotate.mutationOptions({
            onSuccess: (rotated) => {
                onRotated?.(rotated)
            },
        }),
        label: SERVICE_ACCOUNTS_COPY.rotate.submit,
        success: SERVICE_ACCOUNTS_COPY.rotate.success,
    })
}

export function useRevokeServiceAccountToken(onRevoked?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        organizationsEndpoints,
        organizationsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.serviceAccountTokenRevoke.mutationOptions({
            onSuccess: () => {
                onRevoked?.()
            },
        }),
        label: SERVICE_ACCOUNTS_COPY.revokeToken.confirm,
        success: SERVICE_ACCOUNTS_COPY.revokeToken.success,
    })
}
