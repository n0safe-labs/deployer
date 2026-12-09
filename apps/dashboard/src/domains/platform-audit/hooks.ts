'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'

import type {
    PlatformAuditExportQuery,
    PlatformAuditListQuery,
    PlatformAuditVerifyQuery,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * The platform audit screen's data.
 *
 * The list is keyset-paged by the event id, so new events arriving at the head do not shift the
 * rows an operator is reading. Verification is a read but is triggered by a button, so it is a
 * mutation in the query cache's terms: no polling, one explicit answer.
 */

export interface PlatformAuditFilters {
    from: string
    to: string
    actor: string
    action: string
    resourceType: string
    projectId: string
    serviceId: string
    text: string
}

/** A date input is `YYYY-MM-DD`; the contract takes an ISO instant. */
function startOfDay(value: string): string | undefined {
    if (value === '') return undefined
    const date = new Date(`${value}T00:00:00.000Z`)
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

function endOfDay(value: string): string | undefined {
    if (value === '') return undefined
    const date = new Date(`${value}T23:59:59.999Z`)
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

/** Blank filters are absent: the repository treats a present value as an exact match. */
export function auditListQuery(
    filters: PlatformAuditFilters
): Omit<PlatformAuditListQuery, 'limit' | 'beforeId'> {
    const from = startOfDay(filters.from)
    const to = endOfDay(filters.to)
    return {
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        ...(filters.actor.trim() === ''
            ? {}
            : { actorUserId: filters.actor.trim() }),
        ...(filters.action.trim() === ''
            ? {}
            : { action: filters.action.trim() }),
        ...(filters.resourceType.trim() === ''
            ? {}
            : { resourceType: filters.resourceType.trim() }),
        ...(filters.projectId.trim() === ''
            ? {}
            : { projectId: filters.projectId.trim() }),
        ...(filters.serviceId.trim() === ''
            ? {}
            : { serviceId: filters.serviceId.trim() }),
        ...(filters.text.trim() === '' ? {} : { text: filters.text.trim() }),
    }
}

export function usePlatformAudit(filters: PlatformAuditFilters) {
    return useInfiniteQuery(
        orpc.audit.list.infiniteOptions({
            input: (beforeId: number | undefined) => ({
                query: {
                    ...auditListQuery(filters),
                    ...(beforeId === undefined ? {} : { beforeId }),
                    limit: 50,
                },
            }),
            initialPageParam: undefined as number | undefined,
            getNextPageParam: (page) => page.nextCursor ?? undefined,
            placeholderData: keepPreviousData,
        })
    )
}

export function useVerifyPlatformAudit() {
    return useMutation({
        mutationFn: (query: PlatformAuditVerifyQuery) =>
            orpcClient.audit.verify({ query }),
    })
}

export function useExportPlatformAudit() {
    return useMutation({
        mutationFn: (query: PlatformAuditExportQuery) =>
            orpcClient.audit.export({ query }),
    })
}

// ─── Retention and legal holds (B07/W1) ─────────────────────────────────────

export function usePlatformAuditRetention() {
    return useQuery(
        orpc.audit.retention.queryOptions({
            input: {},
        })
    )
}

export function usePlatformAuditRetentionPolicies() {
    return useQuery(
        orpc.audit.retentionPolicies.queryOptions({
            input: {},
        })
    )
}

export function useUpdateRetentionPolicy() {
    return useMutationToast({
        label: 'Save retention policy',
        success: 'Retention policy saved',
        mutationFn: (
            input: Parameters<typeof orpcClient.audit.retentionUpdate>[0]
        ) => orpcClient.audit.retentionUpdate(input),
        invalidate: [orpc.audit.key()],
    })
}

export function useEnforceRetention() {
    return useMutationToast({
        label: 'Run retention enforcement',
        success: 'Retention enforcement finished',
        mutationFn: () => orpcClient.audit.retentionEnforce({}),
        invalidate: [orpc.audit.key()],
    })
}

export function useLegalHolds(query: {
    scope?: 'platform_audit' | 'auth_audit'
    active?: 'true' | 'false'
}) {
    return useQuery(
        orpc.audit.holds.queryOptions({
            input: { query },
        })
    )
}

export function useCreateLegalHold() {
    return useMutationToast({
        label: 'Create legal hold',
        success: 'Legal hold created',
        mutationFn: (
            input: Parameters<typeof orpcClient.audit.holdCreate>[0]
        ) => orpcClient.audit.holdCreate(input),
        invalidate: [orpc.audit.key()],
    })
}

export function useReleaseLegalHold() {
    return useMutationToast({
        label: 'Release legal hold',
        success: 'Legal hold released',
        mutationFn: (input: { id: string; reason: string }) =>
            orpcClient.audit.holdRelease({
                params: { id: input.id },
                body: { reason: input.reason },
            }),
        invalidate: [orpc.audit.key()],
    })
}

// ─── Evidence bundles ───────────────────────────────────────────────────────

export function useEvidenceBundles() {
    return useInfiniteQuery(
        orpc.audit.evidence.list.infiniteOptions({
            input: (beforeId: string | undefined) => ({
                query: {
                    ...(beforeId === undefined ? {} : { beforeId }),
                    limit: 20,
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (page) => page.nextCursor ?? undefined,
            placeholderData: keepPreviousData,
        })
    )
}

export function useGenerateEvidence() {
    return useMutationToast({
        label: 'Generate evidence bundle',
        success: 'Evidence bundle generated and signed',
        mutationFn: (
            input: Parameters<typeof orpcClient.audit.evidence.generate>[0]
        ) => orpcClient.audit.evidence.generate(input),
        invalidate: [orpc.audit.key()],
    })
}

export function useVerifyEvidence() {
    return useMutation({
        mutationFn: (id: string) =>
            orpcClient.audit.evidence.verify({
                params: { id },
            }),
    })
}

// ─── DSAR ──────────────────────────────────────────────────────────────────

export interface DsarListFilters {
    status?: 'completed' | 'refused' | 'failed'
    kind?: 'export' | 'erasure'
}

export function useDsarRequests(filters: DsarListFilters) {
    return useInfiniteQuery(
        orpc.audit.dsar.list.infiniteOptions({
            input: (beforeId: string | undefined) => ({
                query: {
                    ...(beforeId === undefined ? {} : { beforeId }),
                    ...(filters.status === undefined
                        ? {}
                        : { status: filters.status }),
                    ...(filters.kind === undefined
                        ? {}
                        : { kind: filters.kind }),
                    limit: 20,
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (page) => page.nextCursor ?? undefined,
            placeholderData: keepPreviousData,
        })
    )
}

export function useDsarExport() {
    return useMutationToast({
        label: 'Export subject data',
        success: 'DSAR export completed',
        mutationFn: (
            input: Parameters<typeof orpcClient.audit.dsar.export>[0]
        ) => orpcClient.audit.dsar.export(input),
        invalidate: [orpc.audit.key()],
    })
}

export function useDsarErasure() {
    return useMutationToast({
        label: 'Erase subject data',
        success: 'DSAR erasure recorded',
        mutationFn: (
            input: Parameters<typeof orpcClient.audit.dsar.erasure>[0]
        ) => orpcClient.audit.dsar.erasure(input),
        invalidate: [orpc.audit.key()],
    })
}

export function useGetDsar(id: string | null) {
    return useQuery({
        ...orpc.audit.dsar.get.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null,
    })
}
