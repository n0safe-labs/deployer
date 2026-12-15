'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    PlatformAuditExportQuery,
    PlatformAuditListQuery,
    PlatformAuditVerifyQuery,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useInfiniteQuery, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { platformAuditEndpoints } from './endpoints'
import { platformAuditInvalidations } from './invalidations'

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
    return useInfiniteQuery({
        ...platformAuditEndpoints.list.infiniteOptions({
            input: (beforeId: number | undefined) => ({
                query: {
                    ...auditListQuery(filters),
                    ...(beforeId === undefined ? {} : { beforeId }),
                    limit: 50,
                },
            }),
            initialPageParam: undefined as number | undefined,
            getNextPageParam: (page) => page.nextCursor ?? undefined,
        }),
        placeholderData: keepPreviousData,
    })
}

// Button-triggered reads with a transformed variable (`query` alone, `id`
// alone) and no invalidation in the original code: they keep a plain
// `useMutation` over the endpoint's `call`, with no invalidation entry.
export function useVerifyPlatformAudit() {
    return useMutation({
        mutationFn: (query: PlatformAuditVerifyQuery) =>
            platformAuditEndpoints.verify.call({ query }),
    })
}

export function useExportPlatformAudit() {
    return useMutation({
        mutationFn: (query: PlatformAuditExportQuery) =>
            platformAuditEndpoints.export.call({ query }),
    })
}

// ─── Retention and legal holds (B07/W1) ─────────────────────────────────────

export function usePlatformAuditRetention() {
    return useQuery({
        ...platformAuditEndpoints.retention.queryOptions({
            input: {},
        }),
    })
}

export function usePlatformAuditRetentionPolicies() {
    return useQuery({
        ...platformAuditEndpoints.retentionPolicies.queryOptions({
            input: {},
        }),
    })
}

export function useUpdateRetentionPolicy() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformAuditEndpoints,
        platformAuditInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save retention policy',
        success: 'Retention policy saved',
        mutationFn: (
            input: Parameters<
                typeof platformAuditEndpoints.retentionUpdate.call
            >[0]
        ) => platformAuditEndpoints.retentionUpdate.call(input),
        onSuccess: enhanced.retentionUpdate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useEnforceRetention() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformAuditEndpoints,
        platformAuditInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Run retention enforcement',
        success: (data) => {
            const degraded = data.runs.filter(
                (run) => run.status === 'degraded'
            ).length
            const failed = data.runs.filter(
                (run) => run.status === 'failed'
            ).length
            if (degraded === 0 && failed === 0) {
                return 'Retention enforcement finished'
            }
            return `Retention enforcement finished with ${String(failed)} failed and ${String(degraded)} degraded scope${failed + degraded === 1 ? '' : 's'}`
        },
        successWhen: (data) =>
            data.runs.every(
                (run) => run.status !== 'failed' && run.status !== 'degraded'
            ),
        failure: 'One or more retention scopes failed or could not be checked',
        mutationFn: () => platformAuditEndpoints.retentionEnforceAll.call({}),
        onSuccess: enhanced.retentionEnforceAll.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

export function useLegalHolds(query: {
    scope?: 'platform_audit' | 'auth_audit'
    active?: 'true' | 'false'
}) {
    return useQuery({
        ...platformAuditEndpoints.holds.queryOptions({
            input: { query },
        }),
    })
}

export function useCreateLegalHold() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformAuditEndpoints,
        platformAuditInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create legal hold',
        success: 'Legal hold created',
        mutationFn: (
            input: Parameters<typeof platformAuditEndpoints.holdCreate.call>[0]
        ) => platformAuditEndpoints.holdCreate.call(input),
        onSuccess: enhanced.holdCreate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useReleaseLegalHold() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformAuditEndpoints,
        platformAuditInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Release legal hold',
        success: 'Legal hold released',
        mutationFn: (input: { id: string; reason: string }) =>
            platformAuditEndpoints.holdRelease.call({
                params: { id: input.id },
                body: { reason: input.reason },
            }),
        onSuccess: enhanced.holdRelease.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

// ─── Evidence bundles ───────────────────────────────────────────────────────

export function useEvidenceBundles() {
    return useInfiniteQuery({
        ...platformAuditEndpoints.evidenceList.infiniteOptions({
            input: (beforeId: string | undefined) => ({
                query: {
                    ...(beforeId === undefined ? {} : { beforeId }),
                    limit: 20,
                },
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (page) => page.nextCursor ?? undefined,
        }),
        placeholderData: keepPreviousData,
    })
}

export function useGenerateEvidence() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformAuditEndpoints,
        platformAuditInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Generate evidence bundle',
        success: 'Evidence bundle generated and signed',
        mutationFn: (
            input: Parameters<
                typeof platformAuditEndpoints.evidenceGenerate.call
            >[0]
        ) => platformAuditEndpoints.evidenceGenerate.call(input),
        onSuccess: enhanced.evidenceGenerate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useVerifyEvidence() {
    return useMutation({
        mutationFn: (id: string) =>
            platformAuditEndpoints.evidenceVerify.call({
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
    return useInfiniteQuery({
        ...platformAuditEndpoints.dsarList.infiniteOptions({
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
        }),
        placeholderData: keepPreviousData,
    })
}

export function useDsarExport() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformAuditEndpoints,
        platformAuditInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Export subject data',
        success: 'DSAR export completed',
        mutationFn: (
            input: Parameters<typeof platformAuditEndpoints.dsarExport.call>[0]
        ) => platformAuditEndpoints.dsarExport.call(input),
        onSuccess: enhanced.dsarExport.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useDsarErasure() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        platformAuditEndpoints,
        platformAuditInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Erase subject data',
        success: 'DSAR erasure recorded',
        mutationFn: (
            input: Parameters<typeof platformAuditEndpoints.dsarErasure.call>[0]
        ) => platformAuditEndpoints.dsarErasure.call(input),
        onSuccess: enhanced.dsarErasure.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useGetDsar(id: string | null) {
    return useQuery({
        ...platformAuditEndpoints.dsarGet.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: id !== null,
    })
}
