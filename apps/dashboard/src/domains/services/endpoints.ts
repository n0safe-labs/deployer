'use client'

import { orpc } from '@/lib/orpc'

/**
 * The services domain's `services.*` procedures, flat by operation.
 *
 * `groups.moveService` is NOT aliased here: it is a `groups.*` procedure
 * owned by the tree domain, so `useMoveServiceToGroup` calls
 * `treeEndpoints.groupsMoveService` (see `../tree/endpoints`).
 */
export const servicesEndpoints = {
    get: orpc.services.get,
    create: orpc.services.create,
    update: orpc.services.update,
    remove: orpc.services.remove,
    environments: orpc.services.environments,
    variables: orpc.services.variables,
    attachDomain: orpc.services.attachDomain,
    detachDomain: orpc.services.detachDomain,
} as const

export const serviceDraftsEndpoints = {
    list: orpc.services.drafts.list,
    update: orpc.services.drafts.update,
    publish: orpc.services.drafts.publish,
    discard: orpc.services.drafts.discard,
    adoptLegacy: orpc.services.drafts.adoptLegacy,
} as const

export type ServiceDraftsEndpoints = typeof serviceDraftsEndpoints

export type ServicesEndpoints = typeof servicesEndpoints
