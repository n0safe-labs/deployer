'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import {
    type EnvImportItem,
    type ServiceVariable,
    type VariableDraft,
} from './variables'

/**
 * Hooks for the service runtime screens (variables and restart).
 *
 * The log and metric tabs moved to `domains/service-config/observability-hooks.ts`, which
 * composes the real `serviceObservability` procedures.
 */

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
            source:
                variable.serviceId === serviceId ? 'service' : 'environment',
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
        success: (_data, variables) =>
            variables.id === undefined ? 'Variable added' : 'Variable saved',
        mutationFn: (draft: VariableDraft & { id?: string }) =>
            draft.id === undefined
                ? orpcClient.services.createVariable({
                      params: { serviceId, environmentId },
                      body: {
                          key: draft.key,
                          value: draft.value,
                          isSecret: draft.secret,
                      },
                  })
                : orpcClient.services.updateVariable({
                      params: {
                          serviceId,
                          environmentId,
                          variableId: draft.id,
                      },
                      body: {
                          key: draft.key,
                          value: draft.value,
                          isSecret: draft.secret,
                      },
                  }),
        invalidate: invalidateVariables(),
    })
}

export function useDeleteVariable(serviceId: string) {
    return useMutationToast({
        label: 'Delete variable',
        success: (_data, variables) => `${variables.key} deleted`,
        mutationFn: (variables: {
            id: string
            key: string
            environmentId: string
        }) =>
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
        success: (data) =>
            `${String(data.added)} added, ${String(data.updated)} updated`,
        mutationFn: async (items: EnvImportItem[]) => {
            let added = 0
            let updated = 0
            for (const item of items) {
                const existing = item.exists
                    ? (
                          await orpcClient.services.variables({
                              params: { serviceId, environmentId },
                          })
                      ).variables.find((variable) => variable.key === item.key)
                    : undefined
                if (existing === undefined) {
                    await orpcClient.services.createVariable({
                        params: { serviceId, environmentId },
                        body: {
                            key: item.key,
                            value: item.value,
                            isSecret: item.secret,
                        },
                    })
                    added += 1
                } else {
                    await orpcClient.services.updateVariable({
                        params: {
                            serviceId,
                            environmentId,
                            variableId: existing.id,
                        },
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
