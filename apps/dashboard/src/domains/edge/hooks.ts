'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    EdgeFunction,
    EdgeFunctionCreateBody,
    EdgeFunctionDeploymentResult,
    EdgeFunctionUpdateBody,
} from '@deployer/bff-contracts/modules/edge'

import { useTree } from '@/domains/tree/core/store'
import { wrapWithInvalidations } from '@/lib/query/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { edgeEndpoints } from './endpoints'
import { edgeInvalidations } from './invalidations'
import { deployResultText } from './model'

/**
 * Data hooks for `/edge` → Functions.
 *
 * The runtime owns the rows, version snapshots and the deploy ledger. These
 * hooks only read the screen shape and invalidate the affected scopes after a
 * write or an attempt.
 */
export function useEdgeFunctions() {
    return useQuery({
        ...edgeEndpoints.list.queryOptions({ input: { query: {} } }),
        placeholderData: keepPreviousData,
    })
}

export function useEdgeFunctionVersions(id: string | null) {
    return useQuery({
        ...edgeEndpoints.versions.queryOptions({
            input: { params: { id: id ?? ZERO_UUID } },
        }),
        enabled: id !== null,
    })
}

export function useEdgeFunctionDeployments(id: string | null) {
    return useQuery({
        ...edgeEndpoints.deployments.queryOptions({
            input: { params: { id: id ?? ZERO_UUID }, query: { limit: 50 } },
        }),
        enabled: id !== null,
        placeholderData: keepPreviousData,
    })
}

export function useSaveEdgeFunction(
    editing: EdgeFunction | null,
    onSaved?: () => void
) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        edgeEndpoints,
        edgeInvalidations,
        queryClient
    )
    return useMutationToast<
        EdgeFunction,
        Error,
        EdgeFunctionCreateBody | EdgeFunctionUpdateBody
    >({
        label: editing ? 'Save edge function' : 'Add edge function',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (values) => {
            if (editing === null) {
                return edgeEndpoints.create.call(
                    values as EdgeFunctionCreateBody
                )
            }
            return edgeEndpoints.update.call({
                params: { id: editing.id },
                body: values as EdgeFunctionUpdateBody,
            })
        },
        onSuccess: editing
            ? enhanced.update.withInvalidationOnSuccess?.(() => {
                  onSaved?.()
              })
            : enhanced.create.withInvalidationOnSuccess?.(() => {
                  onSaved?.()
              }),
    })
}

export function useDeleteEdgeFunction(onDeleted?: () => void) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        edgeEndpoints,
        edgeInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete edge function',
        success: 'Edge function deleted',
        mutationFn: (id: string) =>
            edgeEndpoints.delete.call({ params: { id } }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess?.(() => {
            onDeleted?.()
        }),
    })
}

/**
 * Deploy the current version. A typed refusal is a normal response, so the
 * toast says what the RESULT says: only `deployed` is a success.
 */
export function useDeployEdgeFunction(onSettled?: () => void) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        edgeEndpoints,
        edgeInvalidations,
        queryClient
    )
    return useMutationToast<
        EdgeFunctionDeploymentResult,
        Error,
        { id: string }
    >({
        label: 'Deploy edge function',
        success: (result) => deployResultText(result),
        successWhen: (result) => result.outcome === 'deployed',
        failure: (result) => deployResultText(result),
        mutationFn: (input) =>
            edgeEndpoints.deploy.call({ params: { id: input.id } }),
        onSuccess: enhanced.deploy.withInvalidationOnSuccess?.(() => {
            onSettled?.()
        }),
        onError: () => {
            onSettled?.()
        },
    })
}

export function useRollbackEdgeFunction(onSettled?: () => void) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        edgeEndpoints,
        edgeInvalidations,
        queryClient
    )
    return useMutationToast<
        EdgeFunctionDeploymentResult,
        Error,
        { id: string; version: number }
    >({
        label: 'Roll back edge function',
        success: (result) => deployResultText(result),
        successWhen: (result) => result.outcome === 'deployed',
        failure: (result) => deployResultText(result),
        mutationFn: (input) =>
            edgeEndpoints.rollback.call({
                params: { id: input.id },
                body: { version: input.version },
            }),
        onSuccess: enhanced.rollback.withInvalidationOnSuccess?.(() => {
            onSettled?.()
        }),
        onError: () => {
            onSettled?.()
        },
    })
}

/**
 * Project/service choices from the SAME tree every other screen reads. A
 * service with no project cannot back an edge function, so it is not offered.
 */
export function useEdgeFunctionChoices() {
    const { state } = useTree()
    const projectNames = new Map<string, string>()
    for (const group of state.groups) {
        if (group.projectId !== null) {
            projectNames.set(group.projectId, group.name)
        }
    }
    for (const service of state.services) {
        if (
            service.projectId !== null &&
            !projectNames.has(service.projectId)
        ) {
            projectNames.set(service.projectId, service.projectId.slice(0, 8))
        }
    }
    const projectOptions = [...projectNames]
        .map(([value, label]) => ({ value, label }))
        .sort((left, right) => left.label.localeCompare(right.label))
    const services = state.services
        .filter(
            (service): service is typeof service & { projectId: string } =>
                service.projectId !== null
        )
        .map((service) => ({
            value: service.id,
            label: service.name,
            projectId: service.projectId,
        }))
        .sort((left, right) => left.label.localeCompare(right.label))
    return { projectOptions, services }
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'
