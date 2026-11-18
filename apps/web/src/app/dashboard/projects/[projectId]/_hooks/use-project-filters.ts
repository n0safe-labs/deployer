'use client'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { deploymentFilterSchema } from '../_models/project-filters-schema'

/**
 * Deployments tab filters hook
 *
 * URL-synced status / environment / service / search state for the project
 * deployments table.
 */
export function useDeploymentFilters() {
    const [filters, setFilters] = useSafeQueryParamStatesFromZod(
        deploymentFilterSchema
    )

    const resetFilters = () => {
        setFilters(null)
    }

    return { filters, setFilters, resetFilters }
}
