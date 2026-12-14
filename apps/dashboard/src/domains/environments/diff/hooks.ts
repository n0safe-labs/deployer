'use client'

import { keepPreviousData } from '@tanstack/react-query'

import { useQuery } from '@/lib/query/tanstack'

import { environmentDiffEndpoints } from './endpoints'

/**
 * The divergence diff of two environments
 * (`GET /projects/{projectId}/environments/diff?leftId=&rightId=`).
 *
 * Disabled until both environments are chosen; a new pair keeps the
 * previous answer on screen while it loads (`keepPreviousData`, the
 * ledger convention). Sections the server could not read come back in
 * `unavailable` — the panel renders them as not read, never as equal.
 */
export function useEnvironmentDiff(
    projectId: string,
    leftId: string,
    rightId: string
) {
    return useQuery({
        ...environmentDiffEndpoints.diff.queryOptions({
            input: {
                params: { projectId },
                query: { leftId, rightId },
            },
        }),
        enabled: projectId !== '' && leftId !== '' && rightId !== '',
        placeholderData: keepPreviousData,
    })
}
