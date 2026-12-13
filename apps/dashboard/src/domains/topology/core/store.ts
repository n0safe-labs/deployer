'use client'

import { useCallback, useEffect, useMemo } from 'react'

import { visibleEnvironments } from '@/domains/tree/environments/environments'
import { resolveSetting } from '@/domains/tree/settings-previews/settings'
import { useTree } from '@/domains/tree/core/store'
import { createStore, useStore, type Store } from '@/lib/state/store'

import { parseTopology, serializeTopology, storageKey } from './persist'
import {
    seedService,
    seedTopology,
    type ProjectTopologyState,
    type RealEnvironment,
    type RealService,
} from './seed'

/**
 * One reactive topology store per project, seeded from the project's REAL services the first
 * time they are read and kept in sync after: a service created or deleted through the real API
 * appears or disappears here, while everything an operator edited about the others stays.
 *
 * Services created in the preview (a compose import, a new composite) have ids starting with
 * `local-`; they belong to this store only and are never removed by a sync.
 *
 * ```tsx
 * const { state, ready, apply } = useProjectTopology(projectId)
 * apply((s) => addBinding(s, { … }))        // pure functions from ./state
 * ```
 */

const stores = new Map<string, Store<ProjectTopologyState>>()
const seeded = new Set<string>()
/** Projects whose state was read back from the browser: the first sync must not seed over it. */
const restored = new Set<string>()

function emptyState(projectId: string): ProjectTopologyState {
    return {
        projectId,
        services: [],
        bindings: [],
        entrypoints: [],
        routers: [],
        middlewares: [],
        loadBalancers: [],
        network: {
            projectId,
            name: 'network',
            cidr: '10.0.0.0/24',
            dnsSuffix: 'project.internal',
            defaultStance: 'allow-project',
            mutualTls: false,
            egress: 'open',
            egressAllow: [],
            policies: [],
        },
        toolInstalls: [],
        customTools: [],
    }
}

export function topologyStore(projectId: string): Store<ProjectTopologyState> {
    let store = stores.get(projectId)
    if (!store) {
        const created = createStore(() => emptyState(projectId))
        store = created
        stores.set(projectId, created)
        // Read back what an earlier visit saved, and save every change from now on.
        if (typeof window !== 'undefined') {
            try {
                const saved = parseTopology(
                    window.localStorage.getItem(storageKey(projectId)),
                    projectId
                )
                if (saved !== null) {
                    created.set(saved)
                    restored.add(projectId)
                }
            } catch {
                // Storage can be blocked or full: the model then lives for the tab only, as before.
            }
            created.subscribe(() => {
                try {
                    window.localStorage.setItem(
                        storageKey(projectId),
                        serializeTopology(created.get())
                    )
                } catch {
                    // Not saved this time; nothing else depends on it.
                }
            })
        }
    }
    return store
}

export const isLocalService = (serviceId: string): boolean =>
    serviceId.startsWith('local-')

export interface RealProject {
    name: string
    baseDomain: string | null
    services: readonly RealService[]
    environments: readonly RealEnvironment[]
}

/** First read seeds; later reads add new real services and drop vanished ones. */
export function syncTopology(
    store: Store<ProjectTopologyState>,
    projectId: string,
    project: RealProject
): void {
    if (!seeded.has(projectId)) {
        seeded.add(projectId)
        const fresh = seedTopology(
            projectId,
            project.name,
            project.baseDomain,
            project.services,
            project.environments
        )
        // Keep anything already configured (a fast create before the first read, a compose import):
        // a service with the same id keeps its configured topology instead of being seeded over,
        // and links/routes/installs the operator created survive the first seed.
        const before = store.get()
        const configured = new Map(
            before.services.map((service) => [service.serviceId, service])
        )
        const services = fresh.services.map(
            (service) => configured.get(service.serviceId) ?? service
        )
        // Only services that never existed as a project row survive (a compose import). A saved service
        // whose row has since been deleted must not come back from the browser's copy.
        for (const service of before.services) {
            if (
                isLocalService(service.serviceId) &&
                !services.some((entry) => entry.serviceId === service.serviceId)
            )
                services.push(service)
        }
        const autoKeys = new Set(
            fresh.bindings.map(
                (binding) =>
                    `${binding.consumerId}|${binding.providerId}|${binding.alias}`
            )
        )
        const bindings = [
            ...fresh.bindings,
            ...before.bindings.filter(
                (binding) =>
                    !autoKeys.has(
                        `${binding.consumerId}|${binding.providerId}|${binding.alias}`
                    )
            ),
        ]
        const routers = [
            ...fresh.routers,
            ...before.routers.filter(
                (router) =>
                    !fresh.routers.some((entry) => entry.id === router.id)
            ),
        ]
        const loadBalancers = [
            ...fresh.loadBalancers,
            ...before.loadBalancers.filter(
                (lb) => !fresh.loadBalancers.some((entry) => entry.id === lb.id)
            ),
        ]
        const toolInstalls = [
            ...fresh.toolInstalls,
            ...before.toolInstalls.filter(
                (install) =>
                    !fresh.toolInstalls.some((entry) => entry.id === install.id)
            ),
        ]
        // Whatever was saved wins over the seed for the project-wide settings an operator may have edited.
        const settings = restored.has(projectId)
            ? {
                  network: before.network,
                  entrypoints: before.entrypoints,
                  middlewares: before.middlewares,
                  customTools: before.customTools,
              }
            : {}
        store.set({
            ...fresh,
            ...settings,
            services,
            bindings,
            routers,
            loadBalancers,
            toolInstalls,
        })
        return
    }
    const state = store.get()
    const realIds = new Set(project.services.map((service) => service.id))
    const have = new Set(state.services.map((service) => service.serviceId))
    const slug = state.network.dnsSuffix.replace(/\.internal$/, '')
    const added = project.services
        .filter((service) => !have.has(service.id))
        .map((service) =>
            seedService(projectId, slug, service, project.environments)
        )
    const kept = state.services.filter(
        (service) =>
            isLocalService(service.serviceId) || realIds.has(service.serviceId)
    )
    if (added.length === 0 && kept.length === state.services.length) return
    store.set({ ...state, services: [...kept, ...added] })
}

export function useProjectTopology(projectId: string) {
    const { state: tree, ready: treeReady } = useTree()
    const store = topologyStore(projectId)
    const state = useStore(store)
    const group = tree.groups.find((entry) => entry.projectId === projectId)

    const data = useMemo<RealProject | null>(() => {
        if (group === undefined) return null
        const domain = resolveSetting(tree, group.id, 'domains.domain')?.value
        return {
            name: group.name,
            baseDomain: typeof domain === 'string' ? domain : null,
            environments: visibleEnvironments(tree, group.id).map(
                (environment) => ({
                    id: environment.declarationIds[0] ?? environment.name,
                    name: environment.name,
                    slug: environment.name,
                    kind: environment.kind,
                })
            ),
            services: tree.services
                .filter((service) => service.projectId === projectId)
                .map((service) => ({
                    id: service.id,
                    name: service.name,
                    type: service.type ?? 'application',
                    port: service.port ?? null,
                    active: true,
                })),
        }
    }, [group, projectId, tree])

    useEffect(() => {
        if (data === null) return
        syncTopology(store, projectId, data)
    }, [data, projectId, store])

    const apply = useCallback(
        (change: (current: ProjectTopologyState) => ProjectTopologyState) => {
            store.update(change)
        },
        [store]
    )
    const reset = useCallback(() => {
        seeded.delete(projectId)
        store.set(emptyState(projectId))
        if (data !== null) syncTopology(store, projectId, data)
    }, [projectId, data, store])

    return useMemo(
        () => ({
            state,
            ready: treeReady && data !== null && seeded.has(projectId),
            isPending: !treeReady,
            isError: false,
            refetch: () => {
                /* empty */
            },
            project:
                data === null
                    ? null
                    : {
                          id: projectId,
                          name: data.name,
                          baseDomain: data.baseDomain,
                      },
            apply,
            reset,
        }),
        [state, data, projectId, treeReady, apply, reset]
    )
}

export function useServiceTopology(projectId: string, serviceId: string) {
    const topology = useProjectTopology(projectId)
    const service =
        topology.state.services.find(
            (entry) => entry.serviceId === serviceId
        ) ?? null
    return { ...topology, service }
}
