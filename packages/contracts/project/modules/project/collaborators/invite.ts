import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { projectInvitationIssuedSchema } from './invitation.schema'
import { projectCollaboratorInviteOps } from './shared'

/**
 * `POST /projects/{id}/collaborators` — mint a copy-link invitation.
 *
 * The body stays `inviteCollaboratorSchema`; the response is the issued
 * invitation: the pending row, the raw token and its accept path
 * (`/projects/invitations/${token}`), returned exactly once — only the
 * token hash is stored. There is no `inviteId`/message any more, and no
 * mail is sent (`delivery.method: 'link'`): the caller hands over the
 * link.
 */
export const projectInviteCollaboratorContract = projectCollaboratorInviteOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/collaborators`)
            .body(b.entitySchema)
    )
    .output(projectInvitationIssuedSchema)
    .errors((e) => [
        // 404 for unknown project/user; 409 already-invited or ceiling reached;
        // 403 insufficient role.
        ...standardDomainErrorContracts(e),
    ])
    .build()
