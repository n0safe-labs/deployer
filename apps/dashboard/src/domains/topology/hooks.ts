'use client'

import { useMockMutation } from '@/mocks/use-mock'

import { applySplitPlan } from './state'
import { topologyStore } from './store'

import type { SplitPlan } from './compose'
import type { ComposeSource } from './compose-source'
import type { ProjectTopologyState } from './seed'
import type { Primitive } from './types'

/**
 * Mutation hooks over the pure reducers in `./state`. Each one is a `useMockMutation` (a short
 * wait, a toast in the button's verb) whose `run` hands the reducer to the project's store.
 * When a backend learns the topology, `run` becomes a procedure call and the screens stay.
 */

export type ApplyTopology = (change: (current: ProjectTopologyState) => ProjectTopologyState) => void

/**
 * One topology edit. `change` receives the current state and the variables and returns the next
 * state; unknown ids are no-ops by the reducers' own rule.
 *
 * ```tsx
 * const remove = useTopologyMutation<string>(apply, {
 *     label: 'Remove port', success: 'Port removed',
 *     change: (state, portId) => removePort(state, service.serviceId, portId),
 * })
 * remove.mutate(port.id)
 * ```
 */
export function useTopologyMutation<TVariables>(
    apply: ApplyTopology,
    options: {
        label: string
        success: string | ((variables: TVariables) => string)
        change: (state: ProjectTopologyState, variables: TVariables) => ProjectTopologyState
        onSuccess?: (variables: TVariables) => void
    }
) {
    const { success, onSuccess } = options
    return useMockMutation<TVariables>({
        label: options.label,
        success: typeof success === 'function' ? (_data, variables) => success(variables) : success,
        run: (variables) => {
            apply((state) => options.change(state, variables))
        },
        ...(onSuccess ? { onSuccess: (_data: void, variables: TVariables) => { onSuccess(variables) } } : {}),
    })
}

// ── primitives chosen when creating a real service ───────────────────────────

/**
 * The real API has no notion of a primitive, so when "Add a service" is told it is a cache or a
 * tool, the choice is remembered here until the service's topology is read (the store is seeded
 * from the real rows later). The service pages consume it with `takePrimitiveHint`.
 */
const primitiveHints = new Map<string, Primitive>()

export function rememberPrimitive(projectId: string, serviceId: string, primitive: Primitive): void {
    primitiveHints.set(`${projectId}/${serviceId}`, primitive)
}

export function takePrimitiveHint(projectId: string, serviceId: string): Primitive | undefined {
    const key = `${projectId}/${serviceId}`
    const hint = primitiveHints.get(key)
    primitiveHints.delete(key)
    return hint
}

export interface CreatedLocalService {
    id: string
    name: string
}

/** Applies an import plan and answers with the services it created (their ids start with `local-`). */
export function useApplySplitPlan(
    projectId: string,
    onCreated: (created: CreatedLocalService[]) => void
) {
    return useMockMutation<{ plan: SplitPlan; composeName: string; compose?: ComposeSource }, CreatedLocalService[]>({
        label: 'Import compose file',
        success: (created) => `${String(created.length)} ${created.length === 1 ? 'service' : 'services'} created`,
        run: ({ plan, composeName, compose }) => {
            const store = topologyStore(projectId)
            const before = new Set(store.get().services.map((service) => service.serviceId))
            store.update((state) => applySplitPlan(state, plan, composeName, compose))
            return store
                .get()
                .services.filter((service) => !before.has(service.serviceId))
                .map((service) => ({ id: service.serviceId, name: service.name }))
        },
        onSuccess: (created) => {
            onCreated(created)
        },
        latency: 700,
    })
}
