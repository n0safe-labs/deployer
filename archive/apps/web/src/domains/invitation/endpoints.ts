import { orpc } from '@/lib/orpc'

/** The invitation ledger (`AUTH-065`): tokens are issued once, listed never, revoked by id. */
export const invitationEndpoints = {
    create: orpc.invitation.create,
    list: orpc.invitation.list,
    revoke: orpc.invitation.revoke,
    accept: orpc.invitation.accept,
} as const
