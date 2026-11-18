import z from 'zod/v4'

import { projectAssignableRoleSchema } from '@deployer/contracts-entities'
import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { projectCollaboratorOps } from './shared'

export const projectUpdateCollaboratorContract = projectCollaboratorOps
    .update({ idFieldName: 'userId', idSchema: z.string() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/collaborators/${p('userId', z.string())}`
            )
            .body(
                z.object({
                    // Ownership is not grantable through a role patch.
                    role: projectAssignableRoleSchema.optional(),
                    permissions: b.entitySchema.shape.permissions.optional(),
                })
            )
    )
    .output((b) => b.entitySchema)
    .errors((e) => [
        // 404 for unknown project/user; 403 for the owner's row (ownership is
        // transferred, never patched) or a role at/above the caller's own.
        ...standardDomainErrorContracts(e),
    ])
    .build()
