'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type {
    EdgeFunction,
    EdgeFunctionCreateBody,
    EdgeFunctionDeploymentResult,
    EdgeFunctionUpdateBody,
} from '@deployer/bff-contracts/modules/edge'

import { useTree } from '@/domains/tree/store'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { edgeClient, edgeOrpc } from './client'
import { deployResultText } from './model'

const SCOPE = [edgeOrpc.list.key()] as const

/**
 * Data hooks for `/edge` → Functions.
 *
 * The runtime owns the rows, version snapshots and the deploy ledger. These
 * hooks only read the screen shape and invalidate the affected scopes after a
 * write or an attempt.
 */
export function useEdgeFunctions() {
    return useQuery({
        ...edgeOrpc.list.queryOptions({ input: { query: {} } }),
        placeholderData: keepPreviousData,
    })
}

export function useEdgeFunctionVersions(id: string | null) {
    return useQuery({
        ...edgeOrpc.versions.queryOptions({
            input: { params: { id: id ?? ZERO_UUID } },
        }),
        enabled: id !== null,
    })
}

export function useEdgeFunctionDeployments(id: string | null) {
    return useQuery({
        ...edgeOrpc.deployments.queryOptions({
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
    return useMutationToast<
        EdgeFunction,
        Error,
        EdgeFunctionCreateBody | EdgeFunctionUpdateBody
    >({
        label: editing ? 'Save edge function' : 'Add edge function',
        success: (saved) => `${saved.name} saved`,
        mutationFn: (values) => {
            if (editing === null) {
                return edgeClient.create(values as EdgeFunctionCreateBody)
            }
            return edgeClient.update({
                params: { id: editing.id },
                body: values as EdgeFunctionUpdateBody,
            })
        },
        invalidate: SCOPE,
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: edgeOrpc.list.key(),
            })
            onSaved?.()
        },
    })
}

export function useDeleteEdgeFunction(onDeleted?: () => void) {
    return useMutationToast({
        label: 'Delete edge function',
        success: 'Edge function deleted',
        mutationFn: (id: string) => edgeClient.delete({ params: { id } }),
        invalidate: SCOPE,
        onSuccess: () => {
            onDeleted?.()
        },
    })
}

/**
 * Deploy the current version. A typed refusal is a normal response, so the
 * toast says what the RESULT says: only `deployed` is a success.
 */
export function useDeployEdgeFunction(onSettled?: () => void) {
    const queryClient = useQueryClient()
    return useMutationToast<
        EdgeFunctionDeploymentResult,
        Error,
        { id: string }
    >({
        label: 'Deploy edge function',
        success: (result) => deployResultText(result),
        successWhen: (result) => result.outcome === 'deployed',
        failure: (result) => deployResultText(result),
        mutationFn: (input) => edgeClient.deploy({ params: { id: input.id } }),
        invalidate: [edgeOrpc.list.key(), edgeOrpc.deployments.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: edgeOrpc.versions.key(),
            })
            onSettled?.()
        },
        onError: () => {
            onSettled?.()
        },
    })
}

export function useRollbackEdgeFunction(onSettled?: () => void) {
    const queryClient = useQueryClient()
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
            edgeClient.rollback({
                params: { id: input.id },
                body: { version: input.version },
            }),
        invalidate: [edgeOrpc.list.key(), edgeOrpc.deployments.key()],
        onSuccess: () => {
            void queryClient.invalidateQueries({
                queryKey: edgeOrpc.versions.key(),
            })
            onSettled?.()
        },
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
