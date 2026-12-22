'use client'

import { organizations } from '@/domains/organizations/client'

/**
 * The organizations domain's oRPC endpoints, flat-aliased. This domain reads
 * its own contract through `lib/orpc/organizations` (see that module), so the
 * aliases come from that client, not the shared `orpc` utils.
 */
export const organizationsEndpoints = {
    context: organizations.context,
    members: organizations.members,
    invitations: organizations.invitations,
    create: organizations.create,
    switch: organizations.switch,
    update: organizations.update,
    remove: organizations.remove,
    memberSetRole: organizations.memberSetRole,
    memberRemove: organizations.memberRemove,
    memberLeave: organizations.memberLeave,
    transferOwnership: organizations.transferOwnership,
    invitationCreate: organizations.invitationCreate,
    invitationRevoke: organizations.invitationRevoke,
    invitationResend: organizations.invitationResend,
    invitationAccept: organizations.invitationAccept,
    invitationDecline: organizations.invitationDecline,
    roleBindings: organizations.roleBindings,
    roleBindingCreate: organizations.roleBindingCreate,
    roleBindingRemove: organizations.roleBindingRemove,
    effectiveAccess: organizations.effectiveAccess,
    serviceAccounts: organizations.serviceAccounts.list,
    serviceAccountGet: organizations.serviceAccounts.get,
    serviceAccountCreate: organizations.serviceAccounts.create,
    serviceAccountRevoke: organizations.serviceAccounts.revoke,
    serviceAccountTokenMint: organizations.serviceAccounts.mintToken,
    serviceAccountTokenRotate: organizations.serviceAccounts.rotateToken,
    serviceAccountTokenRevoke: organizations.serviceAccounts.revokeToken,
} as const

export type OrganizationsEndpoints = typeof organizationsEndpoints
