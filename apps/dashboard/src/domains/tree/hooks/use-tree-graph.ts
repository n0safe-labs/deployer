'use client'

import { useCallback, useMemo, useSyncExternalStore } from 'react'

import { buildTreeInfra } from '@/domains/infra/core/tree'
import type { InfraGraph } from '@/domains/infra/types'
import type { ProjectTopologyState } from '@/domains/topology/core/seed'
import { topologyStore } from '@/domains/topology/core/store'

import { useTree } from '../core/store'

const stateIds = new WeakMap<object, number>()
let stateCounter = 0
const idOfState = (state: object): number => {
    let id = stateIds.get(state)
    if (id === undefined) {
        stateCounter += 1
        id = stateCounter
        stateIds.set(state, id)
    }
    return id
}

function useTopologyStates(
    projectIds: readonly string[]
): (ProjectTopologyState | null)[] {
    const key = projectIds.join('|')
    const subscribe = useCallback(
        (listener: () => void) => {
            const off = projectIds.map((id) =>
                topologyStore(id).subscribe(listener)
            )
            return () => {
                for (const unsubscribe of off) unsubscribe()
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [key]
    )
    const signature = useSyncExternalStore(
        subscribe,
        () =>
            projectIds
                .map((id) => idOfState(topologyStore(id).get()))
                .join(','),
        () => ''
    )
    return useMemo(
        () =>
            projectIds.map((id) => {
                const state = topologyStore(id).get()
                return state.services.length > 0 ? state : null
            }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [key, signature]
    )
}

/**
 * The tree graph: groups, services, instances, real tree ports/bindings, and the components the
 * browser topology supplies until the backend stores processes.
 */
export function useTreeInfraGraph(): InfraGraph | null {
    const { state, ready } = useTree()
    const projectIds = useMemo(
        () => [
            ...new Set(
                state.services
                    .map((service) => service.projectId)
                    .filter((id): id is string => id !== null)
            ),
        ],
        [state.services]
    )
    const topologies = useTopologyStates(projectIds)
    return useMemo(() => {
        if (!ready) return null
        return buildTreeInfra({
            state,
            topology: topologies.filter(
                (entry): entry is ProjectTopologyState => entry !== null
            ),
        })
    }, [ready, state, topologies])
}
