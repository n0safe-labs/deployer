'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    OnCallOverrideCreate,
    OnCallPolicyCreate,
    OnCallPolicyUpdate,
    OnCallSchedule,
    OnCallScheduleCreate,
    OnCallScheduleUpdate,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

const SCOPE = [orpc.onCall.key()] as const

/**
 * The page reads worker state ("who is on call now", what the escalator last tried);
 * a minute-scale refresh keeps that answer close without opening a second data path.
 */
const ON_CALL_REFRESH_MS = 30_000

/**
 * Settings → On-call.
 *
 * The whole page is one server read: schedules, overrides, policies, who is on
 * call now and what the worker attempted. A write invalidates that one scope; the
 * page never stitches together two generations of the same schedule.
 */
export function useOnCallOverview() {
    return useQuery({
        ...orpc.onCall.overview.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
        refetchInterval: ON_CALL_REFRESH_MS,
    })
}

export function useCreateSchedule(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: OnCallScheduleCreate) =>
            orpcClient.onCall.createSchedule(input),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onSaved?.()
        },
    })
}

export function useUpdateSchedule(
    editing: OnCallSchedule | null,
    onSaved?: () => void
) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: OnCallScheduleUpdate) => {
            if (editing === null)
                throw new Error('no schedule selected to update')
            return orpcClient.onCall.updateSchedule({
                params: { id: editing.id },
                body: input,
            })
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onSaved?.()
        },
    })
}

export function useDeleteSchedule(onDeleted?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (id: string) =>
            orpcClient.onCall.deleteSchedule({ params: { id } }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onDeleted?.()
        },
    })
}

export function useCreateOverride(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: OnCallOverrideCreate) =>
            orpcClient.onCall.createOverride(input),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onSaved?.()
        },
    })
}

export function useDeleteOverride(onDeleted?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (id: string) =>
            orpcClient.onCall.deleteOverride({ params: { id } }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onDeleted?.()
        },
    })
}

export function useCreatePolicy(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: OnCallPolicyCreate) =>
            orpcClient.onCall.createPolicy(input),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onSaved?.()
        },
    })
}

export function useUpdatePolicy(onSaved?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: { id: string; body: OnCallPolicyUpdate }) =>
            orpcClient.onCall.updatePolicy({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onSaved?.()
        },
    })
}

export function useDeletePolicy(onDeleted?: () => void) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (id: string) =>
            orpcClient.onCall.deletePolicy({ params: { id } }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: SCOPE })
            onDeleted?.()
        },
    })
}
