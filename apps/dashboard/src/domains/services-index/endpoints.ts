'use client'

import { orpc } from '@/lib/orpc'

/**
 * The cross-project services list's procedures, flat by operation.
 *
 * No server read returns every row the table needs, so the list composes
 * `projects.list` / `projects.get` pages and `services.list` pages by hand
 * (see `hooks.ts`); those aliases cover the `.call` reads and `.key()`
 * builders for the manual queries. `update` is the bulk pause/resume write
 * and `releaseTrigger` the bulk redeploy write — a `releases.*` procedure
 * aliased here because the bulk hook's work closure is the only caller.
 */
export const servicesIndexEndpoints = {
    projectsList: orpc.projects.list,
    projectsGet: orpc.projects.get,
    servicesList: orpc.services.list,
    servicesGet: orpc.services.get,
    catalog: orpc.services.catalog,
    dependencies: orpc.services.dependencies,
    dependencyGraph: orpc.services.dependencyGraph,
    addDependency: orpc.services.addDependency,
    updateDependency: orpc.services.updateDependency,
    removeDependency: orpc.services.removeDependency,
    update: orpc.services.update,
    environments: orpc.services.environments,
    releaseTrigger: orpc.releases.trigger,
} as const

export type ServicesIndexEndpoints = typeof servicesIndexEndpoints
