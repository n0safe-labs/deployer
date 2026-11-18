/**
 * The services-directory SCREEN contract.
 *
 * Same three layers as `projects-directory`:
 *   screen input (this file) → translated `ServiceListInput` (BFF service) →
 *   exhaustive `listBuilder` targets (project service repository).
 *
 * The browser may search by name, scope to a project and toggle activity. It
 * cannot send the service filter language (`{ field: { operator, value } }`),
 * sort by a field the screen does not list, or exceed the page cap.
 */

import z from 'zod/v4'

import { serviceObjectShape } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { screenListMetaSchema } from '../shared/meta'

export const servicesDirectoryQuerySchema = z
    .object({
        /** Matched against the service name by the service (`ilike`). */
        search: z.string().trim().max(200).optional(),
        /** Scope to one project; omitted means every accessible project. */
        projectId: z.uuid().optional(),
        activity: z.enum(['all', 'active', 'inactive']).default('all'),
        sortBy: z.enum(['name', 'createdAt', 'updatedAt']).default('name'),
        sortDirection: z.enum(['asc', 'desc']).default('asc'),
        limit: z.coerce.number().int().positive().max(100).default(20),
        offset: z.coerce.number().int().nonnegative().default(0),
    })
    .strict()

export type ServicesDirectoryQuery = z.infer<
    typeof servicesDirectoryQuerySchema
>

const serviceDirectoryOps = standard.zod(
    serviceObjectShape,
    'bffServiceDirectory'
)

export const bffServiceDirectoryContract = serviceDirectoryOps
    .list()
    .path('/services')
    .input((b) => b.query(servicesDirectoryQuerySchema))
    .output(
        z.object({
            data: z.array(serviceObjectShape),
            meta: screenListMetaSchema,
        })
    )
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
