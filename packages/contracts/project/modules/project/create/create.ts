import {
    projectPlanIdSchema,
    projectSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const projectOps = standard.zod(projectSchema, 'project')

/**
 * The create body. A dashboard create sends only what the operator typed, so
 * every stored-optional column is OPTIONAL here, and the nullable ones keep
 * accepting `null` (the service stores `null`, not "absent").
 *
 * `unwrap()` was wrong: it turned `string | null` into `string`, so an explicit
 * `baseDomain: null` (what the web form sends to clear it) failed validation even
 * though the service accepts it.
 */
export const projectCreateInputSchema = projectSchema
    .omit({
        id: true,
        ownerId: true,
        createdAt: true,
        updatedAt: true,
        // Archive state is an update verb, never part of a create body.
        archivedAt: true,
        // Capacity is assigned by the platform (`project.setPlan`), never chosen
        // by a project creator.
        planId: true,
    })
    .extend({
        description: projectSchema.shape.description.optional(),
        baseDomain: projectSchema.shape.baseDomain.optional(),
        settings: projectSchema.shape.settings.optional(),
        // network is optional at create — defaults to null (inherit platform defaults)
        network: projectSchema.shape.network.optional(),
        /**
         * Platform-admin only: create on an explicit plan. Omitted means "inherit
         * the owner's current plan"; the service refuses a different plan from a
         * non-admin caller.
         */
        planId: projectPlanIdSchema.optional(),
    })

export const projectCreateContract = projectOps
    .create()
    .input((b) => b.body(projectCreateInputSchema))
    .errors((e) => [
        // Name collision, org-scope violations, quota limits → typed client catch path.
        ...standardDomainErrorContracts(e),
    ])
    .build()
