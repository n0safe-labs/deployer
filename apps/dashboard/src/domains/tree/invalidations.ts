'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { treeEndpoints } from './endpoints'

/**
 * What each tree write refreshes.
 *
 * The domain-setup writes (`projectsAddDomain` / `projectsVerifyDomain` /
 * `projectsRemoveDomain`) keep their old scope verbatim: the whole `groups`
 * namespace plus the whole `services` namespace. The per-procedure
 * `keys.*` entries name the affected tree reads explicitly; the broad
 * router keys are kept (cross-domain within this set: `orpc.services.key()`
 * reaches the services reads an address change moves) so nothing the old
 * `invalidate: [orpc.groups.key(), orpc.services.key()]` refreshed is
 * narrowed — `groups.key()` also covers reads this domain does not own,
 * such as `groups.settings.*`.
 *
 * `projectsCreate` is deliberately unconfigured: it had no invalidation
 * at all (its caller re-read the tree by hand), so there is no entry for
 * it here and its mutation stays a plain leaf passthrough.
 *
 * `groupAccess*` keep the broad list+effective set their old
 * `onSettled` handler invalidated: update/remove inputs carry only a
 * grant id, never the group, and the effective view varies by person.
 *
 * `groupsSave` is declared for cross-domain callers, but the tree store
 * deliberately does not run it as a mutation: see `useTree` in `store.ts`.
 */
export const treeInvalidations = defineInvalidations(treeEndpoints, {
    projectsAddDomain: ({ keys }) => [
        keys.groupsTree(),
        keys.groupsDomains(),
        orpc.groups.key(),
        orpc.services.key(),
    ],
    projectsVerifyDomain: ({ keys }) => [
        keys.groupsTree(),
        keys.groupsDomains(),
        orpc.groups.key(),
        orpc.services.key(),
    ],
    projectsRemoveDomain: ({ keys }) => [
        keys.groupsTree(),
        keys.groupsDomains(),
        orpc.groups.key(),
        orpc.services.key(),
    ],
    groupsSave: ({ keys }) => [keys.groupsTree()],
    groupsMoveService: ({ keys }) => [
        keys.groupsTree(),
        orpc.groups.key(),
        orpc.services.key(),
    ],
    groupAccessCreate: ({ keys }) => [
        keys.groupAccessList(),
        keys.groupAccessEffective(),
    ],
    groupAccessUpdate: ({ keys }) => [
        keys.groupAccessList(),
        keys.groupAccessEffective(),
    ],
    groupAccessRemove: ({ keys }) => [
        keys.groupAccessList(),
        keys.groupAccessEffective(),
    ],
})
