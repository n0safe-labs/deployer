'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { servicesIndexEndpoints } from '@/domains/services-index/endpoints'
import { treeEndpoints } from '@/domains/tree/endpoints'

import { servicesEndpoints } from './endpoints'

/**
 * Every services write refreshes the service reads plus the group tree
 * (cross-domain: `treeEndpoints.groupsTree`, the `groups` scope kept
 * verbatim). The services-index list reads the same `services.get` /
 * `services.catalog` rows under its own aliases, already covered by the
 * `services` scope key below; the explicit cross keys name that edge.
 * Moving a service is a `groups.*` write and is declared in
 * `treeInvalidations`, not here.
 */
export const servicesInvalidations = defineInvalidations(servicesEndpoints, {
    create: ({ keys }) => [
        keys.get(),
        keys.environments(),
        keys.variables(),
        servicesIndexEndpoints.servicesGet.key(),
        servicesIndexEndpoints.catalog.key(),
        treeEndpoints.groupsTree.key(),
        orpc.services.key(),
        orpc.groups.key(),
    ],
    update: ({ keys }) => [
        keys.get(),
        keys.environments(),
        keys.variables(),
        servicesIndexEndpoints.servicesGet.key(),
        servicesIndexEndpoints.catalog.key(),
        treeEndpoints.groupsTree.key(),
        orpc.services.key(),
        orpc.groups.key(),
    ],
    remove: ({ keys }) => [
        keys.get(),
        keys.environments(),
        keys.variables(),
        servicesIndexEndpoints.servicesGet.key(),
        servicesIndexEndpoints.catalog.key(),
        treeEndpoints.groupsTree.key(),
        orpc.services.key(),
        orpc.groups.key(),
    ],
    attachDomain: ({ keys }) => [
        keys.get(),
        servicesIndexEndpoints.servicesGet.key(),
        servicesIndexEndpoints.catalog.key(),
        treeEndpoints.groupsTree.key(),
        orpc.services.key(),
        orpc.groups.key(),
    ],
    detachDomain: ({ keys }) => [
        keys.get(),
        servicesIndexEndpoints.servicesGet.key(),
        servicesIndexEndpoints.catalog.key(),
        treeEndpoints.groupsTree.key(),
        orpc.services.key(),
        orpc.groups.key(),
    ],
})
