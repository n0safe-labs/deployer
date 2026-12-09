import { oc } from '@orpc/contract'

import {
    organizationCreateContract,
    organizationGetContract,
    organizationInvitationsAcceptContract,
    organizationInvitationsCreateContract,
    organizationInvitationsDeclineContract,
    organizationInvitationsListContract,
    organizationInvitationsPreviewContract,
    organizationInvitationsRevokeContract,
    organizationListContract,
    organizationMembersLeaveContract,
    organizationMembersListContract,
    organizationMembersRemoveContract,
    organizationMembersSetRoleContract,
    organizationMembersTransferOwnershipContract,
    organizationRemoveContract,
    organizationSwitchContextContract,
    organizationUpdateContract,
} from './crud'

/** The organization (tenancy) namespace the identity service exposes. */
export const organizationContract = oc.router({
    list: organizationListContract,
    create: organizationCreateContract,
    get: organizationGetContract,
    update: organizationUpdateContract,
    remove: organizationRemoveContract,
    switchContext: organizationSwitchContextContract,
    members: oc.router({
        list: organizationMembersListContract,
        setRole: organizationMembersSetRoleContract,
        remove: organizationMembersRemoveContract,
        leave: organizationMembersLeaveContract,
        transferOwnership: organizationMembersTransferOwnershipContract,
    }),
    invitations: oc.router({
        list: organizationInvitationsListContract,
        create: organizationInvitationsCreateContract,
        revoke: organizationInvitationsRevokeContract,
        preview: organizationInvitationsPreviewContract,
        accept: organizationInvitationsAcceptContract,
        decline: organizationInvitationsDeclineContract,
    }),
})

export type OrganizationContract = typeof organizationContract

export * from './schema'
export * from './crud'
