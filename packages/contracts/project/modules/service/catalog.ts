import * as z from 'zod'

import { serviceObjectShape } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The service catalog: one page of services with the facts a catalog screen shows
 * beside each row.
 *
 * ── WHY A SEPARATE READ ─────────────────────────────────────────────────────
 * `crud.list` is the full service DTO (config, secrets, patches). A catalog needs the
 * identity fields plus three small facts: who owns it, how many declared dependencies
 * it has, and when it last changed. Reading the whole DTO for a list page would carry
 * secrets and file overlays the screen never renders.
 *
 * ── WHY `owner` IS A STRING ─────────────────────────────────────────────────
 * Ownership is a group setting (`ownership.owner`), not a service column, so it is the
 * nearest value on the service's group chain. It is a team or person label written by
 * the operator; the catalog reports it as stored and never invents one.
 *
 * Health is NOT read here: probe history is owned by the fleet tier and read by the
 * BFF, which joins it into the catalog response. The project tier must not learn the
 * health tables just to answer a list.
 */

const serviceOps = standard.zod(serviceObjectShape, 'serviceCatalog')

export const serviceCatalogQuerySchema = z.object({
    /** One project, when a screen scopes the catalog to it. */
    projectId: z.uuid().optional(),
    /** A bounded set of ids, so a page can ask for the rows it already renders. */
    serviceIds: z.array(z.uuid()).max(100).default([]),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
})
export type ServiceCatalogQuery = z.output<typeof serviceCatalogQuerySchema>

export const serviceCatalogEntrySchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    /** The tree group that holds it; null until the tree is written. */
    groupId: z.uuid().nullable(),
    name: z.string(),
    description: z.string().nullable(),
    type: serviceObjectShape.shape.type,
    providerId: serviceObjectShape.shape.providerId,
    port: z.number().int().nullable(),
    active: z.boolean(),
    updatedAt: z.string(),
    /**
     * The nearest `ownership.owner` on the service's group chain, or null when no
     * group above it sets one. Never a user id.
     */
    owner: z.string().nullable(),
    /** Declared edges of `service_dependencies` (own edges only). */
    dependencies: z.object({
        declared: z.number().int().nonnegative(),
        required: z.number().int().nonnegative(),
    }),
})
export type ServiceCatalogEntry = z.output<typeof serviceCatalogEntrySchema>

export const serviceCatalogOutputSchema = z.object({
    items: z.array(serviceCatalogEntrySchema),
    total: z.number().int().nonnegative(),
})

export const serviceCatalogContract = serviceOps
    .list()
    .path('/services/catalog')
    .summary('Service catalog with ownership and declared dependency counts')
    .input((b) => b.query(serviceCatalogQuerySchema))
    .output(serviceCatalogOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
