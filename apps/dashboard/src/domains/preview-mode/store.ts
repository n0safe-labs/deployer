'use client'

import { useCallback, useEffect } from 'react'

import { useProjectEnvironments } from '@/domains/topology/network-hooks'
import { useProjectTopology } from '@/domains/topology/store'
import { createStore, useStore, type Store } from '@/mocks/store'

import { defaultProvides } from './defaults'
import { demoState, emptyState } from './demo'

import type { EnvRef, PreviewState, ServiceRef } from './types'

/**
 * One reactive preview-mode store per project (Preview data: no backend holds policies yet).
 *
 * It starts from the project's REAL services and environments with preview mode off everywhere,
 * so the screens show an honest starting point. "Load the sample" swaps in the demo company, whose
 * previews were built by running the real planner, so every action has something to act on.
 * Everything is a pure function of `./plan`; the store only holds the state and tells React.
 *
 * ```tsx
 * const { state, apply, loadSample } = useProjectPreviewMode(projectId)
 * apply((s) => repoint(s, previewId, 'db', resolution, 'you'))
 * ```
 */

const stores = new Map<string, Store<PreviewState>>()

export function previewModeStore(projectId: string): Store<PreviewState> {
    let store = stores.get(projectId)
    if (!store) {
        store = createStore(() => ({ ...emptyState(projectId), environments: [], services: [] }))
        stores.set(projectId, store)
    }
    return store
}

/** Keep real services and environments in the state, preserving what an operator set up. */
export function syncPreviewMode(
    state: PreviewState,
    real: { environments: readonly EnvRef[]; services: readonly Pick<ServiceRef, 'id' | 'name' | 'kind' | 'dependsOn' | 'environmentIds' | 'stateful'>[] }
): PreviewState {
    const known = new Map(state.services.map((service) => [service.id, service]))
    const realIds = new Set(real.services.map((service) => service.id))
    const services: ServiceRef[] = real.services.map((service) => {
        const existing = known.get(service.id)
        return existing
            ? { ...existing, name: service.name, kind: service.kind, dependsOn: [...service.dependsOn], environmentIds: [...service.environmentIds], stateful: service.stateful }
            : { ...service, dependsOn: [...service.dependsOn], environmentIds: [...service.environmentIds], preview: null, provides: defaultProvides(service.kind, service.stateful) }
    })
    // Services that only exist in the sample stay while the sample is loaded.
    for (const service of state.services) if (!realIds.has(service.id) && state.sample) services.push(service)
    const same =
        services.length === state.services.length &&
        services.every((service, index) => {
            const before = state.services[index]
            return before !== undefined && before.id === service.id && before.name === service.name && before.dependsOn.join() === service.dependsOn.join() && before.environmentIds.join() === service.environmentIds.join()
        }) &&
        real.environments.length === state.environments.length &&
        real.environments.every((env, index) => state.environments[index]?.id === env.id && state.environments[index]?.name === env.name)
    if (same) return state
    return { ...state, environments: state.sample ? state.environments : [...real.environments], services }
}

export function useProjectPreviewMode(projectId: string) {
    const store = previewModeStore(projectId)
    const state = useStore(store)
    const { state: topology } = useProjectTopology(projectId)
    const { environments } = useProjectEnvironments(projectId)

    useEffect(() => {
        if (topology.services.length === 0 && environments.length === 0) return
        const next = syncPreviewMode(store.get(), {
            environments: environments.map((env) => ({ id: env.id, name: env.name, kind: env.kind })),
            services: topology.services.map((service) => ({
                id: service.serviceId,
                name: service.name,
                kind: service.kind,
                dependsOn: [...new Set(topology.bindings.filter((binding) => binding.consumerId === service.serviceId).map((binding) => binding.providerId))],
                environmentIds: service.scope === 'global' ? [] : [...service.environments],
                stateful: service.kind === 'database',
            })),
        })
        if (next !== store.get()) store.set(next)
    }, [store, topology, environments])

    const apply = useCallback((change: (current: PreviewState) => PreviewState) => store.update(change), [store])
    const loadSample = useCallback(() => store.set({ ...demoState(projectId), sample: true }), [store, projectId])
    const reset = useCallback(() => store.reset(), [store])
    return { state, apply, loadSample, reset, isSample: state.sample === true }
}
