import z from 'zod/v4'

import {
    projectPlanIdSchema,
    projectSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const projectOps = standard.zod(projectSchema, 'project')

/**
 * Move a project onto another plan.
 *
 * A dedicated procedure, not a field on the generic project update: capacity is
 * platform-admin territory, and the project update is reachable by a project
 * maintainer. Keeping it separate is what makes the gate explicit.
 */
export const projectSetPlanInputSchema = z.object({
    planId: projectPlanIdSchema,
})
export type ProjectSetPlanInput = z.output<typeof projectSetPlanInputSchema>

export const projectSetPlanContract = projectOps
    .update({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/plan`)
            .body(projectSetPlanInputSchema)
    )
    .output(projectSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
