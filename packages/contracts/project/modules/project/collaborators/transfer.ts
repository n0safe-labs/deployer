import z from 'zod/v4'

import { projectSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const projectOps = standard.zod(projectSchema, 'project')

/**
 * `POST /projects/{id}/transfer` — hand the project to another member.
 *
 * Owner-only (the service enforces it): the caller must already own the project,
 * and the target must already be a collaborator. Ownership moves on the project
 * row, and the memberships move with it in the same transaction: the target's
 * row is kept as `owner` so the team table agrees with `ownerId`, and the
 * previous owner becomes `maintainer` — a hand-over is not an eviction.
 */
export const projectTransferOwnershipContract = projectOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/transfer`)
            .body(z.object({ userId: z.string().min(1) }))
    )
    .output(projectSchema)
    .errors((e) => [
        // 404 for an unknown project or target; 409 when the target is not a
        // member; 403 when the caller is not the owner.
        ...standardDomainErrorContracts(e),
    ])
    .build()
