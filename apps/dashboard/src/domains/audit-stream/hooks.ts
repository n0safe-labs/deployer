'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type {
    AuditSiemCreate,
    AuditSiemDeliveriesQuery,
    AuditSiemListQuery,
    AuditSiemRotateCredential,
    AuditSiemTestBody,
    AuditSiemUpdate,
} from '@deployer/bff-contracts/modules/audit-stream/audit-stream'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'

import { auditStreamEndpoints } from './endpoints'
import { auditStreamInvalidations } from './invalidations'

/** Reads are explicit/refetch-on-action: never polled. */
export function useAuditStreams(query: AuditSiemListQuery = {}) {
    return useQuery({
        ...auditStreamEndpoints.list.queryOptions({
            input: {
                query: {
                    ...(query.kind === undefined ? {} : { kind: query.kind }),
                    ...(query.enabled === undefined
                        ? {}
                        : { enabled: query.enabled ? 'true' : 'false' }),
                },
            },
        }),
    })
}

export function useAuditStream(id: string | null) {
    return useQuery({
        ...auditStreamEndpoints.get.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null,
    })
}

export function useAuditStreamStatus(id: string | null) {
    return useQuery({
        ...auditStreamEndpoints.status.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null,
    })
}

export function useAuditStreamDeliveries(
    id: string | null,
    query: Partial<AuditSiemDeliveriesQuery> = {}
) {
    return useQuery({
        ...auditStreamEndpoints.deliveries.queryOptions({
            input: {
                params: { id: id ?? '' },
                query: {
                    limit: query.limit ?? 50,
                    ...(query.source === undefined
                        ? {}
                        : { source: query.source }),
                },
            },
        }),
        enabled: id !== null,
    })
}

function useInvalidated() {
    const queryClient = useQueryClient()
    return wrapWithInvalidations(
        auditStreamEndpoints,
        auditStreamInvalidations,
        queryClient
    )
}

export function useCreateAuditStream() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: AuditSiemCreate) =>
            auditStreamEndpoints.create.call(input),
        onSuccess: enhanced.create.withInvalidationOnSuccess(),
    })
}

export function useUpdateAuditStream() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly id: string
            readonly body: AuditSiemUpdate
        }) =>
            auditStreamEndpoints.update.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.update.withInvalidationOnSuccess(),
    })
}

export function useEnableAuditStream() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly id: string
            readonly rowVersion: number
        }) =>
            auditStreamEndpoints.enable.call({
                params: { id: input.id },
                body: { rowVersion: input.rowVersion },
            }),
        onSuccess: enhanced.enable.withInvalidationOnSuccess(),
    })
}

export function useDisableAuditStream() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly id: string
            readonly rowVersion: number
        }) =>
            auditStreamEndpoints.disable.call({
                params: { id: input.id },
                body: { rowVersion: input.rowVersion },
            }),
        onSuccess: enhanced.disable.withInvalidationOnSuccess(),
    })
}

export function useDeleteAuditStream() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly id: string
            readonly rowVersion: number
        }) =>
            auditStreamEndpoints.delete.call({
                params: { id: input.id },
                query: { rowVersion: input.rowVersion },
            }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess(),
    })
}

export function useTestAuditStream() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly id: string
            readonly body: AuditSiemTestBody
        }) =>
            auditStreamEndpoints.test.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.test.withInvalidationOnSuccess(),
    })
}

export function useRotateAuditStreamCredential() {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly id: string
            readonly body: AuditSiemRotateCredential
        }) =>
            auditStreamEndpoints.rotateCredential.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.rotateCredential.withInvalidationOnSuccess(),
    })
}
