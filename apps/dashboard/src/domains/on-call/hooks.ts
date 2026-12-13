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

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'

import { onCallEndpoints } from './endpoints'
import { onCallInvalidations } from './invalidations'

/**
 * Settings → On-call.
 *
 * The whole page is one server read: schedules, overrides, policies, who is on
 * call now and what the worker attempted. A write invalidates that one read; the
 * page never stitches together two generations of the same schedule.
 */
export function useOnCallOverview() {
    return useQuery({
        ...onCallEndpoints.overview.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
}

export function useCreateSchedule(onSaved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onCallEndpoints,
        onCallInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (input: OnCallScheduleCreate) =>
            onCallEndpoints.createSchedule.call(input),
        onSuccess: enhanced.createSchedule.withInvalidationOnSuccess(() => {
            onSaved?.()
        }),
    })
}

export function useUpdateSchedule(
    editing: OnCallSchedule | null,
    onSaved?: () => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onCallEndpoints,
        onCallInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (input: OnCallScheduleUpdate) => {
            if (editing === null)
                throw new Error('no schedule selected to update')
            return onCallEndpoints.updateSchedule.call({
                params: { id: editing.id },
                body: input,
            })
        },
        onSuccess: enhanced.updateSchedule.withInvalidationOnSuccess(() => {
            onSaved?.()
        }),
    })
}

export function useDeleteSchedule(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onCallEndpoints,
        onCallInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (id: string) =>
            onCallEndpoints.deleteSchedule.call({ params: { id } }),
        onSuccess: enhanced.deleteSchedule.withInvalidationOnSuccess(() => {
            onDeleted?.()
        }),
    })
}

export function useCreateOverride(onSaved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onCallEndpoints,
        onCallInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (input: OnCallOverrideCreate) =>
            onCallEndpoints.createOverride.call(input),
        onSuccess: enhanced.createOverride.withInvalidationOnSuccess(() => {
            onSaved?.()
        }),
    })
}

export function useDeleteOverride(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onCallEndpoints,
        onCallInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (id: string) =>
            onCallEndpoints.deleteOverride.call({ params: { id } }),
        onSuccess: enhanced.deleteOverride.withInvalidationOnSuccess(() => {
            onDeleted?.()
        }),
    })
}

export function useCreatePolicy(onSaved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onCallEndpoints,
        onCallInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (input: OnCallPolicyCreate) =>
            onCallEndpoints.createPolicy.call(input),
        onSuccess: enhanced.createPolicy.withInvalidationOnSuccess(() => {
            onSaved?.()
        }),
    })
}

export function useUpdatePolicy(onSaved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onCallEndpoints,
        onCallInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (input: { id: string; body: OnCallPolicyUpdate }) =>
            onCallEndpoints.updatePolicy.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.updatePolicy.withInvalidationOnSuccess(() => {
            onSaved?.()
        }),
    })
}

export function useDeletePolicy(onDeleted?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        onCallEndpoints,
        onCallInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (id: string) =>
            onCallEndpoints.deletePolicy.call({ params: { id } }),
        onSuccess: enhanced.deletePolicy.withInvalidationOnSuccess(() => {
            onDeleted?.()
        }),
    })
}
