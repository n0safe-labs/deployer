import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    projectInvitationAcceptResultSchema,
    projectInvitationPreviewSchema,
    projectInvitationSchema,
} from './invitation.schema'

const projectInvitationOps = standard.zod(
    projectInvitationSchema,
    'projectInvitation'
)

/**
 * `GET /projects/{id}/invitations` — pending, unexpired invitations only.
 * The service filters; this shape never carries a token, so a listing
 * cannot be used to accept.
 */
export const projectListInvitationsContract = projectInvitationOps
    .list()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/invitations`))
    .output(z.object({ invitations: z.array(projectInvitationSchema) }))
    .errors((e) => [
        // 404 for an unknown project; 403 when the caller may not manage
        // collaborators.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `DELETE /projects/{id}/invitations/{invitationId}` — revoke a pending
 * invitation. Revoked rows leave the pending unique index and stay as
 * history; the token stops resolving immediately.
 */
export const projectRevokeInvitationContract = projectInvitationOps
    .delete({ idFieldName: 'invitationId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', z.uuid())}/invitations/${p(
                    'invitationId',
                    z.uuid()
                )}`
        )
    )
    .output(z.object({ success: z.literal(true), message: z.string() }))
    .errors((e) => [
        // 404 for an unknown project or invitation; 403 insufficient role.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/**
 * `GET /projects/invitations/{token}` — what the link points at, for the
 * accept screen. Anonymous by design (the token is the credential). An
 * expired, accepted or revoked token answers `valid: false` with its reason
 * and the invitation's real fields; an UNKNOWN token is a 404, because the
 * response never invents a project, address or role for a link that does
 * not exist.
 */
export const projectInvitationPreviewContract = projectInvitationOps
    .read({ idFieldName: 'token', idSchema: z.string().min(20) })
    .input((b) =>
        b.params((p) => p`/invitations/${p('token', z.string().min(20))}`)
    )
    .output(projectInvitationPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * `POST /projects/invitations/{token}/accept` — the signed-in holder of
 * the link joins the project. The service creates the collaborator row
 * (and refuses when the caller's email does not match the invitation);
 * the response names the membership it created.
 */
export const projectAcceptInvitationContract = projectInvitationOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/invitations/${p('token', z.string().min(20))}/accept`
            )
            .body(z.object({}))
    )
    .output(projectInvitationAcceptResultSchema)
    .errors((e) => [
        // 404 for an unknown token; 409 when expired/accepted/revoked or
        // already a member; 403 when the signed-in email does not match.
        ...standardDomainErrorContracts(e),
    ])
    .build()
