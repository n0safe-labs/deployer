'use client'

import { useMemo } from 'react'

import { useMockMutation } from '@/mocks/use-mock'

import {
    addLoadBalancer,
    addMiddleware,
    addRouter,
    removeLoadBalancer,
    removeMiddleware,
    removeRouter,
    updateLoadBalancer,
    updateMiddleware,
    updateRouter,
} from './state'

import type { RoutingContext } from './route'
import type { ProjectTopologyState } from './seed'
import type { Entrypoint, LoadBalancerDecl, MiddlewareDecl, RouterDecl } from './types'

/**
 * The routing screen's writes. Every one is a pure reducer from `./state` (or the entrypoint
 * reducers below) applied to the preview store through `apply`, wrapped in a mock mutation so the
 * button shows a spinner and the toast says what happened, exactly as a real procedure would.
 */

export type Apply = (change: (current: ProjectTopologyState) => ProjectTopologyState) => void

// ── entrypoint reducers (state.ts has none) ──────────────────────────────────

export function addEntrypoint(state: ProjectTopologyState, entrypoint: Omit<Entrypoint, 'id'>): ProjectTopologyState {
    const id = `ep-${entrypoint.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${String(entrypoint.port)}`
    return { ...state, entrypoints: [...state.entrypoints, { ...entrypoint, id }] }
}

export function updateEntrypoint(state: ProjectTopologyState, entrypointId: string, patch: Partial<Omit<Entrypoint, 'id'>>): ProjectTopologyState {
    return { ...state, entrypoints: state.entrypoints.map((entry) => (entry.id === entrypointId ? { ...entry, ...patch } : entry)) }
}

/** A router that listened only here would listen nowhere, so the id is dropped from every router. */
export function removeEntrypoint(state: ProjectTopologyState, entrypointId: string): ProjectTopologyState {
    return {
        ...state,
        entrypoints: state.entrypoints.filter((entry) => entry.id !== entrypointId),
        routers: state.routers.map((router) => ({ ...router, entrypoints: router.entrypoints.filter((id) => id !== entrypointId) })),
    }
}

export function routingContext(state: ProjectTopologyState): RoutingContext {
    return {
        entrypoints: state.entrypoints,
        routers: state.routers,
        middlewares: state.middlewares,
        loadBalancers: state.loadBalancers,
        services: state.services,
    }
}

export function useRoutingContext(state: ProjectTopologyState): RoutingContext {
    return useMemo(() => routingContext(state), [state])
}

// ── mutations ────────────────────────────────────────────────────────────────

export function useRoutingActions(apply: Apply) {
    const saveRouter = useMockMutation<{ id: string | null; router: Omit<RouterDecl, 'id'> }>({
        label: 'Save router',
        success: (_data, variables) => (variables.id === null ? 'Router added' : 'Router saved'),
        run: ({ id, router }) => {
            apply((state) => (id === null ? addRouter(state, router) : updateRouter(state, id, router)))
        },
    })
    const toggleRouter = useMockMutation<{ id: string; enabled: boolean }>({
        label: 'Change router',
        success: (_data, variables) => (variables.enabled ? 'Router enabled' : 'Router disabled'),
        latency: 120,
        run: ({ id, enabled }) => {
            apply((state) => updateRouter(state, id, { enabled }))
        },
    })
    const deleteRouter = useMockMutation<string>({
        label: 'Delete router',
        success: 'Router deleted',
        run: (id) => {
            apply((state) => removeRouter(state, id))
        },
    })

    const saveMiddleware = useMockMutation<{ id: string | null; middleware: Omit<MiddlewareDecl, 'id'> }>({
        label: 'Save middleware',
        success: (_data, variables) => (variables.id === null ? 'Middleware added' : 'Middleware saved'),
        run: ({ id, middleware }) => {
            apply((state) => (id === null ? addMiddleware(state, middleware) : updateMiddleware(state, id, middleware)))
        },
    })
    const deleteMiddleware = useMockMutation<string>({
        label: 'Delete middleware',
        success: 'Middleware deleted',
        run: (id) => {
            apply((state) => removeMiddleware(state, id))
        },
    })

    const saveLoadBalancer = useMockMutation<{ id: string | null; loadBalancer: Omit<LoadBalancerDecl, 'id'> }>({
        label: 'Save load balancer',
        success: (_data, variables) => (variables.id === null ? 'Load balancer added' : 'Load balancer saved'),
        run: ({ id, loadBalancer }) => {
            apply((state) => (id === null ? addLoadBalancer(state, loadBalancer) : updateLoadBalancer(state, id, loadBalancer)))
        },
    })
    const deleteLoadBalancer = useMockMutation<string>({
        label: 'Delete load balancer',
        success: 'Load balancer deleted',
        run: (id) => {
            apply((state) => removeLoadBalancer(state, id))
        },
    })

    const saveEntrypoint = useMockMutation<{ id: string | null; entrypoint: Omit<Entrypoint, 'id'> }>({
        label: 'Save entrypoint',
        success: (_data, variables) => (variables.id === null ? 'Entrypoint added' : 'Entrypoint saved'),
        run: ({ id, entrypoint }) => {
            apply((state) => (id === null ? addEntrypoint(state, entrypoint) : updateEntrypoint(state, id, entrypoint)))
        },
    })
    const deleteEntrypoint = useMockMutation<string>({
        label: 'Delete entrypoint',
        success: 'Entrypoint deleted',
        run: (id) => {
            apply((state) => removeEntrypoint(state, id))
        },
    })

    return {
        saveRouter,
        toggleRouter,
        deleteRouter,
        saveMiddleware,
        deleteMiddleware,
        saveLoadBalancer,
        deleteLoadBalancer,
        saveEntrypoint,
        deleteEntrypoint,
    }
}
