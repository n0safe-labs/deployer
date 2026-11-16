import { oc } from '@orpc/contract'

import {
    invitationAcceptContract,
    invitationCreateContract,
    invitationListContract,
    invitationRevokeContract,
} from './crud'

/** The invitation namespace the identity service exposes. */
export const invitationContract = oc.router({
    create: invitationCreateContract,
    list: invitationListContract,
    revoke: invitationRevokeContract,
    accept: invitationAcceptContract,
})

export type InvitationContract = typeof invitationContract

export * from './schema'
export * from './crud'
