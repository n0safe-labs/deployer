'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { servicesIndexEndpoints } from './endpoints'

/**
 * Dependency writes refresh the dependency reads plus the releases scope
 * (their old set, router keys verbatim). `update` / `releaseTrigger` are
 * the bulk pause/resume and redeploy writes: the bulk hook is a composite
 * of per-service calls with no single endpoint op, so it keeps its manual
 * success/error invalidation in `hooks.ts`; these entries record the same
 * AFTER_BULK set declaratively for the underlying procedures.
 */
export const servicesIndexInvalidations = defineInvalidations(
    servicesIndexEndpoints,
    {
        addDependency: ({ keys }) => [
            keys.dependencies(),
            keys.dependencyGraph(),
            keys.catalog(),
            keys.servicesGet(),
            orpc.services.key(),
            orpc.releases.key(),
        ],
        updateDependency: ({ keys }) => [
            keys.dependencies(),
            keys.dependencyGraph(),
            keys.catalog(),
            keys.servicesGet(),
            orpc.services.key(),
            orpc.releases.key(),
        ],
        removeDependency: ({ keys }) => [
            keys.dependencies(),
            keys.dependencyGraph(),
            keys.catalog(),
            keys.servicesGet(),
            orpc.services.key(),
            orpc.releases.key(),
        ],
        update: ({ keys }) => [
            keys.servicesGet(),
            keys.catalog(),
            keys.servicesList(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
            orpc.projects.key(),
        ],
        releaseTrigger: ({ keys }) => [
            keys.servicesGet(),
            keys.catalog(),
            keys.servicesList(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
            orpc.projects.key(),
        ],
    }
)
