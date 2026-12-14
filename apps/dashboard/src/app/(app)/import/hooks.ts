'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'

import type {
    ImportConfigApplyInput,
    ImportConfigApplyOutput,
    ImportConfigLiveInput,
    ImportConfigLiveOutput,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query/tanstack'

/** The project picker on the import screen; no second project store. */
export function useImportProjects() {
    return useQuery({
        ...orpc.projects.list.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * The apply mutation. The BFF re-parses the YAML, runs the project manifest
 * plan, and refuses a `expectedPlanHash` that moved. A failure here is shown
 * verbatim; the page never claims an import happened without this response.
 */
export function useApplyImport() {
    return useMutation<ImportConfigApplyOutput, Error, ImportConfigApplyInput>({
        mutationFn: (input) => orpcClient.services.importConfig.apply(input),
    })
}

/** Optional token mode. The token is passed through and cleared by the page. */
export function useLiveImport() {
    return useMutation<ImportConfigLiveOutput, Error, ImportConfigLiveInput>({
        mutationFn: (input) => orpcClient.services.importConfig.live(input),
    })
}
