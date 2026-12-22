import { oc } from '@orpc/contract'

import {
    organizationCreateContract,
    organizationGetContract,
    organizationInvitationsAcceptContract,
    organizationInvitationsCreateContract,
    organizationInvitationsDeclineContract,
    organizationInvitationsListContract,
    organizationInvitationsPreviewContract,
    organizationInvitationsResendContract,
    organizationInvitationsRevokeContract,
    organizationListContract,
    organizationMembersLeaveContract,
    organizationMembersListContract,
    organizationMembersRemoveContract,
    organizationMembersSetRoleContract,
    organizationMembersTransferOwnershipContract,
    organizationRemoveContract,
    organizationRoleBindingsCreateContract,
    organizationRoleBindingsEffectiveAccessContract,
    organizationRoleBindingsListContract,
    organizationRoleBindingsRemoveContract,
    organizationSwitchContextContract,
    organizationUpdateContract,
} from './crud'
import {
    organizationServiceAccountsCreateContract,
    organizationServiceAccountsGetContract,
    organizationServiceAccountsListContract,
    organizationServiceAccountsMintTokenContract,
    organizationServiceAccountsRevokeContract,
    organizationServiceAccountsRevokeTokenContract,
    organizationServiceAccountsRotateTokenContract,
} from './service-account'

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
        resend: organizationInvitationsResendContract,
        preview: organizationInvitationsPreviewContract,
        accept: organizationInvitationsAcceptContract,
        decline: organizationInvitationsDeclineContract,
    }),
    roleBindings: oc.router({
        list: organizationRoleBindingsListContract,
        create: organizationRoleBindingsCreateContract,
        remove: organizationRoleBindingsRemoveContract,
        effective: organizationRoleBindingsEffectiveAccessContract,
    }),
    serviceAccounts: oc.router({
        list: organizationServiceAccountsListContract,
        get: organizationServiceAccountsGetContract,
        create: organizationServiceAccountsCreateContract,
        revoke: organizationServiceAccountsRevokeContract,
        mintToken: organizationServiceAccountsMintTokenContract,
        rotateToken: organizationServiceAccountsRotateTokenContract,
        revokeToken: organizationServiceAccountsRevokeTokenContract,
    }),
})

export type OrganizationContract = typeof organizationContract

export * from './schema'
export * from './crud'
export * from './service-account'
