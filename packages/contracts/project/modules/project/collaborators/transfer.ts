import z from 'zod/v4'

import { projectSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const projectOps = standard.zod(projectSchema, 'project')

/**
 * `POST /projects/{id}/transfer` — hand the project to another member.
 *
 * Owner-only (the service enforces it): the caller must already own the project,
 * and the target must already be a collaborator. The previous owner is demoted
 * to `maintainer`; the new owner's collaborator row is dropped because ownership
 * lives on the project row.
 */
export const projectTransferOwnershipContract = projectOps
    .create()
    .path('/{id}/transfer')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(z.object({ userId: z.string().min(1) }))
    )
    .output(projectSchema)
    .errors((e) => [
        // 404 for an unknown project or target; 409 when the target is not a member.
        ...standardDomainErrorContracts(e),
    ])
    .build()
