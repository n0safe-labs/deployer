import z from 'zod/v4'

import { projectSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const projectOps = standard.zod(projectSchema, 'project')

/**
 * What archiving stops. Required (possibly empty) so the caller can tell
 * the operator exactly what went quiet instead of discovering it service
 * by service — e.g. `['schedules', 'webhooks']`.
 */
export const projectArchiveOutputSchema = z.object({
    project: projectSchema,
    stops: z.array(z.string()),
})
export type ProjectArchiveOutput = z.output<typeof projectArchiveOutputSchema>

/**
 * `POST /projects/{id}/archive` — archive the project.
 *
 * Archiving stamps `metadata.archivedAt` (there is no column by design);
 * the service stops the project's background work in the same operation
 * and reports what it stopped in `stops`. An archived project disappears
 * from list results by default (see the `archived` filter in `list.ts`)
 * and refuses ownership transfers until restored.
 */
export const projectArchiveContract = projectOps
    .archive({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/${p('id', z.uuid())}/archive`).body(z.object({}))
    )
    .output(projectArchiveOutputSchema)
    .errors((e) => [
        // 404 for an unknown project; 409 when already archived; 403 when
        // the caller may not manage the project.
        ...standardDomainErrorContracts(e),
    ])
    .build()
