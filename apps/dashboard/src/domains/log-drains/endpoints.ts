'use client'

import { orpc } from '@/lib/orpc'

/**
 * The log-drains domain's oRPC endpoints, flat-aliased.
 *
 * `projectsList` / `groupsTree` are cross-domain reads (the filter choices in
 * `useLogDrainChoices`); log-drain mutations never invalidate them.
 */
export const logDrainsEndpoints = {
    list: orpc.logDrains.list,
    status: orpc.logDrains.status,
    deliveries: orpc.logDrains.deliveries,
    create: orpc.logDrains.create,
    update: orpc.logDrains.update,
    delete: orpc.logDrains.delete,
    test: orpc.logDrains.test,
    flush: orpc.logDrains.flush,
    projectsList: orpc.projects.list,
    groupsTree: orpc.groups.tree,
} as const

export type LogDrainsEndpoints = typeof logDrainsEndpoints
