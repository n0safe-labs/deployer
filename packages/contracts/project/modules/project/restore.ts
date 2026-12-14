import z from 'zod/v4'

import { projectSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const projectOps = standard.zod(projectSchema, 'project')

/**
 * `POST /projects/{id}/restore` — bring an archived project back.
 *
 * Restoring clears the `metadata.archivedAt` stamp; the project returns
 * to the default (non-archived) list and to transfer eligibility. Stopped
 * background work is not restarted implicitly — that stays with the
 * operations that own it.
 */
export const projectRestoreContract = projectOps
    .restore({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/${p('id', z.uuid())}/restore`).body(z.object({}))
    )
    .output(projectSchema)
    .errors((e) => [
        // 404 for an unknown project; 409 when the project is not archived;
        // 403 when the caller may not manage the project.
        ...standardDomainErrorContracts(e),
    ])
    .build()
