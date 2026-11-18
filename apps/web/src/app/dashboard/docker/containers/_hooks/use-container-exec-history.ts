'use client'

import { useMemo } from 'react'

import type { DockerRuntimeActivityEntity } from '@deployer/contracts-entities'

import { useDockerRuntimeActivityList } from '@/domains/docker/hooks'

/**
 * The engine's exec lifecycle actions. `exec_create`/`exec_die` bracket a
 * session; `exec_start` is the command itself. The activity table persists every
 * runtime event, so these rows are the only exec history the API can serve — the
 * operator who opened the session is not part of any contract.
 */
export const EXEC_HISTORY_ACTIONS = [
    'exec_create',
    'exec_start',
    'exec_die',
] as const

export interface ContainerExecHistory {
    rows: DockerRuntimeActivityEntity[]
    isLoading: boolean
    hasError: boolean
    refetch: () => void
}

/** The last exec events recorded for one container, newest first. */
export function useContainerExecHistory(
    containerId: string,
    enabled = true
): ContainerExecHistory {
    const input = useMemo(
        () => ({
            query: {
                limit: 10,
                offset: 0,
                sortBy: 'occurredAt' as const,
                sortDirection: 'desc' as const,
                filter: {
                    actorId: { operator: 'eq' as const, value: containerId },
                    action: {
                        operator: 'in' as const,
                        value: [...EXEC_HISTORY_ACTIONS],
                    },
                },
            },
        }),
        [containerId]
    )
    const query = useDockerRuntimeActivityList(input, { enabled })

    return {
        rows: query.data?.data ?? [],
        isLoading: query.isLoading,
        hasError: query.isError,
        refetch: () => {
            void query.refetch()
        },
    }
}
