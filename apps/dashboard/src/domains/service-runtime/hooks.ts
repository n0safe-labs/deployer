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
            // The stored literal only. A dynamic row's resolved value is server-side
            // material and never arrives; `maskedResolved` is its only rendering, so
            // it must not be folded into this field (the row would then look editable
            // and copyable as if it held a value).
            value: variable.value ?? '',
            secret: variable.isSecret,
            scope: 'runtime' as const,
            updatedAt: view.generatedAt,
            dynamic: variable.isDynamic,
            template: variable.template,
            resolutionStatus: variable.resolutionStatus,
            resolutionError: variable.resolutionError,
            lastResolved: variable.lastResolved,
            references: variable.references,
            maskedResolved: variable.maskedResolved,
            hasResolvedValue: variable.hasResolvedValue,
            secretVersion: variable.secretVersion,
            previousVersion: variable.previousVersion,
            hasPreviousValue: variable.hasPreviousValue,
            rotationPending: variable.rotationPending,
            rotatedAt: variable.rotatedAt,
            scanFindings: variable.scanFindings,
            valueRedacted: variable.valueRedacted,
        }))
    }, [query.data, serviceId, environmentId])
    return { ...query, data }
}

const invalidateVariables = () => [orpc.services.key()]

/**
 * Apply the saved variables to the release in force in one environment.
 *
 * Saving a variable never does this: the operator chooses when the running
 * service restarts with the new values, so a save cannot silently roll out.
 */
export function useApplyEnvironmentChanges(serviceId: string) {
    return useMutationToast({
        label: 'Apply environment changes',
        success: (data) => data.message,
        mutationFn: (environmentId: string) =>
            orpcClient.serviceRuntime.applyEnvironmentChanges({
                params: { serviceId },
                body: { environmentId },
            }),
        invalidate: [
            orpc.serviceRuntime.key(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
        ],
    })
}

export function useSaveVariable(serviceId: string, environmentId: string) {
    return useMutationToast({
        label: 'Save variable',
        success: (_data, variables) =>
            variables.id === undefined ? 'Variable added' : 'Variable saved',
        mutationFn: (draft: VariableDraft & { id?: string }) => {
            const body = {
                key: draft.key,
                // Still sent: create requires it, and a dynamic row's own literal is
                // empty. The template, not this, is what the resolver reads.
                value: draft.value,
                isSecret: draft.secret,
                isDynamic: draft.dynamic,
                // `null` is the contract's "this row has no template" signal; sending
                // the textarea's leftover text for a fixed row would be rejected.
                template: draft.dynamic ? draft.template : null,
            }
            return draft.id === undefined
                ? orpcClient.services.createVariable({
                      params: { serviceId, environmentId },
                      body,
                  })
                : orpcClient.services.updateVariable({
                      params: {
                          serviceId,
                          environmentId,
                          variableId: draft.id,
                      },
                      body,
                  })
        },
        invalidate: invalidateVariables(),
    })
}

/**
 * Store a new generation of a secret.
 *
 * Nothing auto-rotates: this is the operator's explicit action, and the
 * previous generation stays valid until the service's next successful deploy.
 */
export function useRotateVariable(serviceId: string, environmentId: string) {
    return useMutationToast({
        label: 'Rotate secret',
        success: (_data, input) =>
            input.retirePrevious === true
                ? 'Secret rotated; the older generation was discarded'
                : 'Secret rotated; the previous value stays valid until the next successful deploy',
        mutationFn: (input: {
            variableId: string
            value: string
            retirePrevious?: boolean
        }) =>
            orpcClient.services.rotateVariable({
                params: {
                    serviceId,
                    environmentId,
                    variableId: input.variableId,
                },
                body: {
                    value: input.value,
                    ...(input.retirePrevious === true
                        ? { retirePrevious: true }
                        : {}),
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
                            // A `.env` line is a literal; importing it must never
                            // start resolving anything.
                            isDynamic: false,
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
