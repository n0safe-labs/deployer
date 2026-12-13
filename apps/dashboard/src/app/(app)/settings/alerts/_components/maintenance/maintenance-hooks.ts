'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    AlertMaintenanceWindowCreate,
    AlertMaintenanceWindowUpdate,
} from '@deployer/bff-contracts/modules/alerts'

import { useQuery } from '@/lib/query/tanstack'

import { alertOrpc } from '../client'

const SCOPE = [alertOrpc.maintenance.key()] as const

/** Every maintenance window, with the server's active/until answer. */
export function useMaintenanceWindows() {
    return useQuery({
        ...alertOrpc.maintenance.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateMaintenance(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: AlertMaintenanceWindowCreate) =>
            alertOrpc.createMaintenance.call(input),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onSaved?.()
        },
    })
}

export function useUpdateMaintenance(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: {
            id: string
            body: AlertMaintenanceWindowUpdate
        }) =>
            alertOrpc.updateMaintenance.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onSaved?.()
        },
    })
}

export function useDeleteMaintenance(onDeleted?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (id: string) =>
            alertOrpc.deleteMaintenance.call({ params: { id } }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onDeleted?.()
        },
    })
}
