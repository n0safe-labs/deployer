import { oc } from '@orpc/contract'

import {
    invitationAcceptContract,
    invitationCreateContract,
    invitationListContract,
    invitationPreviewContract,
    invitationResendContract,
    invitationRevokeContract,
} from './crud'

/** The invitation namespace the identity service exposes. */
export const invitationContract = oc.router({
    create: invitationCreateContract,
    list: invitationListContract,
    revoke: invitationRevokeContract,
    resend: invitationResendContract,
    accept: invitationAcceptContract,
    preview: invitationPreviewContract,
})

export type InvitationContract = typeof invitationContract

export * from './schema'
export * from './crud'
