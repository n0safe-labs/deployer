import { oc } from '@orpc/contract'

import {
    invitationAcceptContract,
    invitationCreateContract,
    invitationListContract,
    invitationPreviewContract,
    invitationRevokeContract,
} from './crud'

/** The invitation namespace the identity service exposes. */
export const invitationContract = oc.router({
    create: invitationCreateContract,
    list: invitationListContract,
    revoke: invitationRevokeContract,
    accept: invitationAcceptContract,
    preview: invitationPreviewContract,
})

export type InvitationContract = typeof invitationContract

export * from './schema'
export * from './crud'
