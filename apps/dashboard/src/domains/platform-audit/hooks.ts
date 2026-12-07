'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'

import type {
    PlatformAuditExportQuery,
    PlatformAuditListQuery,
    PlatformAuditVerifyQuery,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useInfiniteQuery } from '@/lib/query'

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
