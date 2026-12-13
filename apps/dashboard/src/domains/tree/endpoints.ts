'use client'

import { orpc } from '@/lib/orpc'

/**
 * The tree domain's oRPC procedures, flat by operation.
 *
 * Three namespaces meet here: `projects` (the project row behind a top-level
 * group, plus its domains), `groups` (the tree itself, its schema and its
 * domain rows) and `groupAccess` (grants on a group). Every tree hook —
 * top-level and nested under `components/` — reads and writes through this
 * record; no tree file names `orpc.*` directly.
 *
 * `groupsMoveService` is the one groups write owned by a caller in another
 * domain (`services` moves a service between groups): it lives here because
 * it is a `groups.*` procedure, so the services hooks call it as
 * `treeEndpoints.groupsMoveService` instead of reaching into `orpc.groups`.
 * The `groups.settings.*` procedures are NOT here: the group-settings
 * domain aliases those in its own endpoints record.
 */
export const treeEndpoints = {
    // Project row behind a top-level group
    projectsList: orpc.projects.list,
    projectsGet: orpc.projects.get,
    projectsCreate: orpc.projects.create,
    projectsAddDomain: orpc.projects.addDomain,
    projectsVerifyDomain: orpc.projects.verifyDomain,
    projectsRemoveDomain: orpc.projects.removeDomain,

    // The group tree itself
    groupsTree: orpc.groups.tree,
    groupsSave: orpc.groups.save,
    groupsSchema: orpc.groups.schema,
    groupsDomains: orpc.groups.domains,
    groupsMoveService: orpc.groups.moveService,

    // Grants held on a group
    groupAccessList: orpc.groupAccess.list,
    groupAccessEffective: orpc.groupAccess.effective,
    groupAccessCreate: orpc.groupAccess.create,
    groupAccessUpdate: orpc.groupAccess.update,
    groupAccessRemove: orpc.groupAccess.remove,
} as const

export type TreeEndpoints = typeof treeEndpoints
