'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

import type { NetworkCertificate } from '@deployer/bff-contracts'

import { useNetworkPublicIp } from '@/domains/network/hooks'
import { pathOfGroup } from '@/domains/tree/core/path'
import { useTree } from '@/domains/tree/core/store'
import { useProjectGroups } from '@/domains/tree/hooks/use-project-groups'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQueries, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { certificatesEndpoints } from './endpoints'
import { certificatesInvalidations } from './invalidations'

import type { CertificateRow, DomainRef } from './model'

/**
 * Certificate hooks.
 *
 * REAL: the domains (`useProjectDomains`, `useNodeDomains` read the projects contract), the node's
 * public address, and the certificate inventory the fleet probes for every verified domain. The
 * inventory has no upload, auto-renew, TLS-policy or ACME procedure, so this domain offers none of
 * those actions; the page says so instead of drawing controls that cannot work.
 */

// ─── Domains (real) ───────────────────────────────────────────────────────

/** The domains of one project, read from the group behind it. */
export function useProjectDomains(projectId: string) {
    const { state } = useTree()
    const group = state.groups.find((entry) => entry.projectId === projectId)
    const query = useQuery({
        ...certificatesEndpoints.groupDomains.queryOptions({
            input: { params: { groupId: group?.id ?? '' } },
        }),
        enabled: group !== undefined,
        placeholderData: keepPreviousData,
    })
    const refs: DomainRef[] =
        query.data?.domains.map((domain) => ({
            id: domain.id,
            projectId,
            projectName: group?.name ?? 'Group',
            groupPath: group === undefined ? '' : pathOfGroup(state, group.id),
            domain: domain.domain,
            verification: domain.verification,
        })) ?? []
    return {
        refs,
        projectName: group?.name ?? null,
        loading: group !== undefined && query.isPending,
        failed: query.isError && query.data === undefined,
        unread: false,
        refetch: () => void query.refetch(),
    }
}

/** Every domain of every project group, one group read per group. */
export function useNodeDomains() {
    const projects = useProjectGroups()
    const details = useQueries({
        queries: projects.items.map((project) => ({
            ...certificatesEndpoints.groupDomains.queryOptions({
                input: { params: { groupId: project.groupId } },
            }),
            placeholderData: keepPreviousData,
        })),
    })

    const refs: DomainRef[] = []
    const unread: string[] = []
    details.forEach((detail, index) => {
        const project = projects.items[index]
        if (project === undefined) return
        if (detail.data === undefined) {
            if (detail.isError) unread.push(project.name)
            return
        }
        for (const domain of detail.data.domains) {
            refs.push({
                id: domain.id,
                projectId: project.id,
                projectName: project.name,
                groupPath: project.path,
                domain: domain.domain,
                verification: domain.verification,
            })
        }
    })

    return {
        refs,
        unread,
        loading: !projects.ready || details.some((detail) => detail.isPending),
        failed: false,
        refetch: () => {
            for (const detail of details) void detail.refetch()
        },
    }
}

/** The address this node reaches the internet from; null when it could not be read. */
export function useNodeAddress() {
    const query = useNetworkPublicIp(true)
    return {
        ip: query.data?.ip ?? null,
        loading: query.isPending,
    }
}

// ─── Certificates (real) ──────────────────────────────────────────────────

/**
 * The fleet's certificate inventory: one row per verified domain, as the last TLS handshake saw it.
 *
 * When the fleet does not answer (or refuses), `rows` is empty and `notChecked`/`denied` name the
 * source, so the page can say so instead of drawing an empty, healthy-looking table.
 */
export function useCertificates(enabled = true) {
    const query = useQuery({
        ...certificatesEndpoints.certificates.queryOptions(),
        enabled,
        placeholderData: keepPreviousData,
    })
    const data = query.data
    const generatedAt = data?.generatedAt
    return {
        rows: data?.certificates ?? [],
        notChecked: data?.notChecked ?? [],
        denied: data?.denied ?? [],
        detail: data?.detail ?? null,
        /** The inventory's timestamp; null when there is no inventory or it carries none. */
        generatedAt:
            generatedAt === undefined || generatedAt === ''
                ? null
                : generatedAt,
        /** Whether an inventory has answered at all; a missing timestamp is not a failed read. */
        loaded: data !== undefined,
        isPending: query.isPending,
        failed: query.isError && query.data === undefined,
        isFetching: query.isFetching,
        refetch: query.refetch,
    }
}

/** Probe every verified domain now; the answer is the fresh inventory, so the table updates in place. */
export function useRefreshCertificates() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...certificatesEndpoints.refreshCertificates.mutationOptions(),
        label: 'Check certificates',
        success: 'Certificate inventory refreshed',
        onSuccess: enhanced.refreshCertificates.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

// ─── Rows ─────────────────────────────────────────────────────────────────

/** Join an inventory row to the project group that owns the domain, when the tree read it. */
export function certificateRows(
    certificates: readonly NetworkCertificate[],
    refs: readonly DomainRef[]
): CertificateRow[] {
    const byId = new Map(refs.map((ref) => [ref.id, ref]))
    return certificates.map((certificate) => {
        const ref = byId.get(certificate.projectDomainId)
        return {
            ...certificate,
            projectName: ref?.projectName ?? null,
            groupPath: ref?.groupPath ?? null,
        }
    })
}
