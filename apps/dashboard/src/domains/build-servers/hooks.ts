'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    BuildServerTestResult,
    BuildServerUpdate,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { buildServersEndpoints } from './endpoints'
import { buildServersInvalidations } from './invalidations'
import { buildServerTestSummary } from './model'

/**
 * Data hooks for Settings → Build servers.
 *
 * Nothing polls: the status read is one live probe when the screen mounts, and
 * every mutation invalidates the whole small scope so the form, the status and
 * the last test agree after a save or a test.
 */
export function useBuildServer() {
    return useQuery({
        ...buildServersEndpoints.get.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export function useBuildServerStatus() {
    return useQuery({
        ...buildServersEndpoints.status.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        // The status is one live probe per page open / Test, never a poll.
        // Focus and reconnect must not turn that into a background probe.
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export function useSaveBuildServer() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        buildServersEndpoints,
        buildServersInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save build server',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (input: BuildServerUpdate) =>
            buildServersEndpoints.update.call(input),
        onSuccess: enhanced.update.withInvalidationOnSuccess(() => undefined),
    })
}

export function useTestBuildServer() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        buildServersEndpoints,
        buildServersInvalidations,
        qc
    )
    return useMutationToast<
        BuildServerTestResult,
        Error,
        Record<string, never>
    >({
        ...buildServersEndpoints.test.mutationOptions(),
        label: 'Test build server',
        success: (result) => buildServerTestSummary(result),
        // An unreachable daemon is a result, not a failed request: report it
        // as a failure with the probe's own sentence.
        successWhen: (result) => result.reachable,
        failure: (result) => result.error ?? buildServerTestSummary(result),
        onSuccess: enhanced.test.withInvalidationOnSuccess(() => undefined),
    })
}
