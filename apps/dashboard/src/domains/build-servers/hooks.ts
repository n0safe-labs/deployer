'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    BuildServerTestResult,
    BuildServerUpdate,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { buildServerTestSummary } from './model'

/**
 * Data hooks for Settings → Build servers.
 *
 * Nothing polls: the status read is one live probe when the screen mounts, and
 * every mutation invalidates the whole small scope so the form, the status and
 * the last test agree after a save or a test.
 */
const SCOPE = [orpc.buildServers.key()] as const

export function useBuildServer() {
    return useQuery({
        ...orpc.buildServers.get.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export function useBuildServerStatus() {
    return useQuery({
        ...orpc.buildServers.status.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        // The status is one live probe per page open / Test, never a poll.
        // Focus and reconnect must not turn that into a background probe.
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
}

export function useSaveBuildServer() {
    return useMutationToast({
        label: 'Save build server',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (input: BuildServerUpdate) =>
            orpcClient.buildServers.update(input),
        invalidate: SCOPE,
    })
}

export function useTestBuildServer() {
    return useMutationToast<
        BuildServerTestResult,
        Error,
        Record<string, never>
    >({
        ...orpc.buildServers.test.mutationOptions(),
        label: 'Test build server',
        success: (result) => buildServerTestSummary(result),
        // An unreachable daemon is a result, not a failed request: report it
        // as a failure with the probe's own sentence.
        successWhen: (result) => result.reachable,
        failure: (result) => result.error ?? buildServerTestSummary(result),
        invalidate: SCOPE,
    })
}
