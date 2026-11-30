'use client'

/**
 * Hooks for the service runtime screens (logs, metrics, variables).
 *
 * None of these has a backend procedure yet. Every hook keeps the shape of a real one, so
 * moving a screen to a real procedure means replacing the body of the hook (see the marked line).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'
import { useStore } from '@/mocks/store'

import {
    generateLogEntry,
    seedLogEntries,
    type RuntimeLogEntry,
} from './logs-mock'
import {
    buildMetrics,
    markReplicaRestarted,
    replicaOverridesStore,
    type MetricsRange,
    type ServiceMetrics,
} from './metrics-mock'
import {
    pendingRestartStore,
    type EnvImportItem,
    type ServiceVariable,
    type VariableDraft,
} from './variables-mock'

const MAX_KEPT = 2000
const STREAM_MS = 1200

/**
 * Live log stream. Swap for a real subscription (SSE or polling) returning the same
 * `{ entries, paused, setPaused }` shape.
 */
export function useServiceLogStream(serviceId: string) {
    const [entries, setEntries] = useState<RuntimeLogEntry[]>([])
    const [paused, setPaused] = useState(false)
    const sequence = useRef(0)

    useEffect(() => {
        setEntries(seedLogEntries(serviceId, 90, Date.now()))
        sequence.current = 0
    }, [serviceId])

    useEffect(() => {
        if (paused) return undefined
        const timer = setInterval(() => {
            const now = Date.now()
            const count = 1 + (sequence.current % 3)
            const fresh: RuntimeLogEntry[] = []
            for (let index = 0; index < count; index += 1) {
                const next = sequence.current
                sequence.current += 1
                fresh.push(generateLogEntry(serviceId, next, now + index))
            }
            setEntries((current) => [...current, ...fresh].slice(-MAX_KEPT))
        }, STREAM_MS)
        return () => {
            clearInterval(timer)
        }
    }, [serviceId, paused])

    const clear = useCallback(() => {
        setEntries([])
    }, [])

    return { entries, paused, setPaused, clear }
}

/** Metrics for a range. Swap the `read` for a real procedure. */
export function useServiceMetrics(serviceId: string, range: MetricsRange) {
    return useMockQuery<ServiceMetrics>(
        ['service-metrics', serviceId, range],
        () => buildMetrics(serviceId, range, replicaOverridesStore.get())
    )
}

export function useRestartReplica(serviceId: string) {
    return useMockMutation<{ replicaId: string; name: string }>({
        label: 'Restart replica',
        success: (_data, variables) => `Replica ${variables.name} restarted`,
        run: ({ replicaId }) => {
            markReplicaRestarted(serviceId, replicaId)
        },
        invalidate: [['service-metrics', serviceId]],
    })
}

/**
 * The service's environment variables, from the project that owns it. The tab used to keep a
 * browser-only list; the API stores these rows, so a reload (or another person) sees them.
 */
export function useServiceVariables(serviceId: string, environmentId: string) {
    const query = useQuery({
        ...orpc.services.variables.queryOptions({
            input: { params: { serviceId, environmentId } },
        }),
        enabled: serviceId !== '' && environmentId !== '',
    })
    const data = useMemo<ServiceVariable[] | undefined>(() => {
        const view = query.data
        if (view === undefined) return undefined
        return view.variables.map((variable) => ({
            id: variable.id,
            serviceId,
            environmentId,
            key: variable.key,
            value: variable.value ?? '',
            secret: variable.isSecret,
            scope: 'runtime' as const,
            updatedAt: view.generatedAt,
        }))
    }, [query.data, serviceId, environmentId])
    return { ...query, data }
}

const invalidateVariables = () => [orpc.services.key()]

export function useSaveVariable(serviceId: string, environmentId: string) {
    return useMutationToast({
        label: 'Save variable',
        success: (_data, variables) => (variables.id === undefined ? 'Variable added' : 'Variable saved'),
        mutationFn: (draft: VariableDraft & { id?: string }) =>
            draft.id === undefined
                ? orpcClient.services.createVariable({
                      params: { serviceId, environmentId },
                      body: { key: draft.key, value: draft.value, isSecret: draft.secret },
                  })
                : orpcClient.services.updateVariable({
                      params: { serviceId, environmentId, variableId: draft.id },
                      body: { key: draft.key, value: draft.value, isSecret: draft.secret },
                  }),
        invalidate: invalidateVariables(),
    })
}

export function useDeleteVariable(serviceId: string) {
    return useMutationToast({
        label: 'Delete variable',
        success: (_data, variables) => `${variables.key} deleted`,
        mutationFn: (variables: { id: string; key: string; environmentId: string }) =>
            orpcClient.services.removeVariable({
                params: {
                    serviceId,
                    environmentId: variables.environmentId,
                    variableId: variables.id,
                },
            }),
        invalidate: invalidateVariables(),
    })
}

export function useImportVariables(serviceId: string, environmentId: string) {
    const client = useQueryClient()
    return useMutationToast({
        label: 'Import variables',
        success: (data) => `${String(data.added)} added, ${String(data.updated)} updated`,
        mutationFn: async (items: EnvImportItem[]) => {
            let added = 0
            let updated = 0
            for (const item of items) {
                const existing = item.exists
                    ? (await orpcClient.services.variables({
                          params: { serviceId, environmentId },
                      })).variables.find((variable) => variable.key === item.key)
                    : undefined
                if (existing === undefined) {
                    await orpcClient.services.createVariable({
                        params: { serviceId, environmentId },
                        body: { key: item.key, value: item.value, isSecret: item.secret },
                    })
                    added += 1
                } else {
                    await orpcClient.services.updateVariable({
                        params: { serviceId, environmentId, variableId: existing.id },
                        body: { value: item.value, isSecret: item.secret },
                    })
                    updated += 1
                }
            }
            return { added, updated }
        },
        invalidate: invalidateVariables(),
        onSuccess: () => {
            void client.invalidateQueries({ queryKey: orpc.services.key() })
        },
    })
}

export function useRestartNeeded(serviceId: string): boolean {
    return useStore(pendingRestartStore).has(serviceId)
}

export function useRestartService(serviceId: string) {
    return useMockMutation<void>({
        label: 'Restart service',
        success: 'Service restarted with the new variables',
        latency: 900,
        run: () => {
            pendingRestartStore.update((current) => {
                const next = new Set(current)
                next.delete(serviceId)
                return next
            })
        },
    })
}
