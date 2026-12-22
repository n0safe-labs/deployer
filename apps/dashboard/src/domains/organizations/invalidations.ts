'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import {
    organizationsEndpoints,
    type OrganizationsEndpoints,
} from './endpoints'

/**
 * Every organization read. The old scope was the whole `organizations`
 * namespace (`organizations.key()`): a role change moves the member list and
 * the switcher's role at once. Switching/removing/leaving also clear the
 * whole query cache in their hooks (the old tenant's rows must not survive);
 * that clear stays in the hook, not here.
 */
const organizationQueryKeys = (keys: OrganizationsEndpoints): QueryKey[] => [
    keys.context.key(),
    keys.members.key(),
    keys.invitations.key(),
    keys.roleBindings.key(),
    keys.effectiveAccess.key(),
    keys.serviceAccounts.key(),
    keys.serviceAccountGet.key(),
]

export const organizationsInvalidations = defineInvalidations(
    organizationsEndpoints,
    {
        create: ({ keys }) => organizationQueryKeys(keys),
        switch: ({ keys }) => organizationQueryKeys(keys),
        update: ({ keys }) => organizationQueryKeys(keys),
        remove: ({ keys }) => organizationQueryKeys(keys),
        memberSetRole: ({ keys }) => organizationQueryKeys(keys),
        memberRemove: ({ keys }) => organizationQueryKeys(keys),
        memberLeave: ({ keys }) => organizationQueryKeys(keys),
        transferOwnership: ({ keys }) => organizationQueryKeys(keys),
        invitationCreate: ({ keys }) => organizationQueryKeys(keys),
        invitationRevoke: ({ keys }) => organizationQueryKeys(keys),
        invitationResend: ({ keys }) => organizationQueryKeys(keys),
        invitationAccept: ({ keys }) => organizationQueryKeys(keys),
        invitationDecline: ({ keys }) => organizationQueryKeys(keys),
        roleBindingCreate: ({ keys }) => organizationQueryKeys(keys),
        roleBindingRemove: ({ keys }) => organizationQueryKeys(keys),
        serviceAccountCreate: ({ keys }) => organizationQueryKeys(keys),
        serviceAccountRevoke: ({ keys }) => organizationQueryKeys(keys),
        serviceAccountTokenMint: ({ keys }) => organizationQueryKeys(keys),
        serviceAccountTokenRotate: ({ keys }) => organizationQueryKeys(keys),
        serviceAccountTokenRevoke: ({ keys }) => organizationQueryKeys(keys),
    }
)
