'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    NetworkCertificate,
    NetworkIssueCertificateOutput,
    NetworkTlsCertificateAssignResult,
    NetworkTlsCertificateRevokeResult,
    NetworkTlsCertificateUploadResult,
} from '@deployer/bff-contracts'
import type {
    AcmeHttp01ListQuery,
    AcmeHttp01OrderView,
} from '@deployer/bff-contracts/modules/acme-http01/schemas'

import { useNetworkPublicIp } from '@/domains/network/hooks'
import { pathOfGroup } from '@/domains/tree/core/path'
import { useTree } from '@/domains/tree/core/store'
import { useProjectGroups } from '@/domains/tree/hooks/use-project-groups'
import { isForbiddenError } from '@/lib/errors/http-errors'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQueries, useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { copy } from './copy'
import { certificatesEndpoints } from './endpoints'
import { certificatesInvalidations } from './invalidations'
import { issueResultModel } from './models/management'

import type { CertificateRow, DomainRef } from './model'

/**
 * Certificate hooks.
 *
 * REAL: the domains (`useProjectDomains`, `useNodeDomains` read the projects contract), the node's
 * public address, the certificate inventory the fleet probes for every verified domain, transferred
 * managed certificate versions/assignments, the TLS/ACME settings and ACME issuance history.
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

// ─── Managed certificate reads ────────────────────────────────────────────

/** Every uploaded/ACME certificate version, including superseded/revoked history. */
export function useManagedCertificates(enabled = true) {
    const query = useQuery({
        ...certificatesEndpoints.managedCertificates.queryOptions(),
        enabled,
        placeholderData: keepPreviousData,
    })
    const data = query.data
    return {
        certificates: data?.certificates ?? [],
        loaded: data !== undefined,
        isPending: query.isPending,
        failed: query.isError && data === undefined,
        stale: query.isError && data !== undefined,
        denied: isForbiddenError(query.error),
        error: query.error,
        isFetching: query.isFetching,
        refetch: () => {
            void query.refetch()
        },
    }
}

/** The active certificate version each hostname serves. */
export function useCertificateAssignments(enabled = true) {
    const query = useQuery({
        ...certificatesEndpoints.certificateAssignments.queryOptions(),
        enabled,
        placeholderData: keepPreviousData,
    })
    const data = query.data
    return {
        assignments: data?.assignments ?? [],
        loaded: data !== undefined,
        isPending: query.isPending,
        failed: query.isError && data === undefined,
        stale: query.isError && data !== undefined,
        denied: isForbiddenError(query.error),
        error: query.error,
        isFetching: query.isFetching,
        refetch: () => {
            void query.refetch()
        },
    }
}

/** The singleton TLS policy and ACME settings row. */
export function useTlsSettings(enabled = true) {
    const query = useQuery({
        ...certificatesEndpoints.tlsSettings.queryOptions(),
        enabled,
        placeholderData: keepPreviousData,
    })
    const data = query.data
    return {
        settings: data ?? null,
        loaded: data !== undefined,
        isPending: query.isPending,
        failed: query.isError && data === undefined,
        stale: query.isError && data !== undefined,
        denied: isForbiddenError(query.error),
        error: query.error,
        isFetching: query.isFetching,
        refetch: () => {
            void query.refetch()
        },
    }
}

/** Recent manual and automatic ACME issuance/renewal attempts. */
export function useCertificateAttempts(query?: {
    host?: string | undefined
    limit?: number | undefined
}) {
    const result = useQuery({
        ...certificatesEndpoints.certificateAttempts.queryOptions({
            input: {
                query: {
                    ...(query?.host === undefined ? {} : { host: query.host }),
                    ...(query?.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
    const data = result.data
    return {
        attempts: data?.attempts ?? [],
        loaded: data !== undefined,
        isPending: result.isPending,
        failed: result.isError && data === undefined,
        stale: result.isError && data !== undefined,
        denied: isForbiddenError(result.error),
        error: result.error,
        isFetching: result.isFetching,
        refetch: () => {
            void result.refetch()
        },
    }
}

// ─── Managed certificate mutations ────────────────────────────────────────

export function useUploadCertificate() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.uploadCertificate.mutationOptions(),
        label: copy.toasts.uploadLabel,
        success: (data: NetworkTlsCertificateUploadResult) =>
            copy.toasts.uploadSuccess(
                data.certificate.host,
                data.certificate.version
            ),
    })
}

export function useAssignCertificate() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.assignCertificate.mutationOptions(),
        label: copy.toasts.assignLabel,
        success: (data: NetworkTlsCertificateAssignResult) =>
            copy.toasts.assignSuccess(
                data.assignment.hostname,
                data.assignment.version
            ),
    })
}

export function useRevokeCertificate() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.revokeCertificate.mutationOptions(),
        label: copy.toasts.revokeLabel,
        success: (data: NetworkTlsCertificateRevokeResult) =>
            copy.toasts.revokeSuccess(
                data.certificate.host,
                data.removedAssignments
            ),
    })
}

export function useUpdateTlsSettings() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.updateTlsSettings.mutationOptions(),
        label: copy.toasts.settingsLabel,
        success: copy.toasts.settingsSuccess,
    })
}

/** A reachability probe is shown in place; it does not toast a success claim. */
export function useCheckCertificateReachability() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutation({
        ...enhanced.checkCertificateReachability.mutationOptions(),
    })
}

export function useIssueCertificate() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.issueCertificate.mutationOptions(),
        label: copy.toasts.issueLabel,
        successWhen: (data: NetworkIssueCertificateOutput) =>
            issueResultModel(data).issued,
        success: (data: NetworkIssueCertificateOutput) =>
            data.certificate === null
                ? copy.toasts.issueFailed
                : copy.toasts.issueSuccess(
                      data.attempt.host,
                      data.certificate.version
                  ),
        failure: (data: NetworkIssueCertificateOutput) =>
            issueResultModel(data).detail,
    })
}

// ─── ACME HTTP-01 orders ─────────────────────────────────────────────────

/** Persisted HTTP-01 orders, newest first; no polling, refresh on invalidation. */
export function useAcmeHttp01Orders(
    query: AcmeHttp01ListQuery = {},
    enabled = true
) {
    const result = useQuery({
        ...certificatesEndpoints.acmeHttp01List.queryOptions({
            input: { query },
        }),
        enabled,
        placeholderData: keepPreviousData,
    })
    const data = result.data
    return {
        orders: data?.orders ?? [],
        loaded: data !== undefined,
        isPending: result.isPending,
        failed: result.isError && data === undefined,
        stale: result.isError && data !== undefined,
        denied: isForbiddenError(result.error),
        error: result.error,
        isFetching: result.isFetching,
        refetch: () => {
            void result.refetch()
        },
    }
}

/** One HTTP-01 order's current persisted view. Disabled until an order id is selected. */
export function useAcmeHttp01Order(id: string | null) {
    const requested = id !== null && id.trim() !== ''
    const result = useQuery({
        ...certificatesEndpoints.acmeHttp01Status.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: requested,
    })
    const data = result.data
    return {
        order: data ?? null,
        loaded: data !== undefined,
        isPending: requested && result.isPending,
        failed: result.isError && data === undefined,
        stale: result.isError && data !== undefined,
        denied: isForbiddenError(result.error),
        error: result.error,
        isFetching: result.isFetching,
        refetch: () => {
            void result.refetch()
        },
    }
}

/** The persisted attempts ledger for one order. Disabled until an order id is selected. */
export function useAcmeHttp01Attempts(id: string | null) {
    const requested = id !== null && id.trim() !== ''
    const result = useQuery({
        ...certificatesEndpoints.acmeHttp01Attempts.queryOptions({
            input: { params: { id: id ?? '' } },
        }),
        enabled: requested,
    })
    const data = result.data
    return {
        attempts: data?.attempts ?? [],
        loaded: data !== undefined,
        isPending: requested && result.isPending,
        failed: result.isError && data === undefined,
        stale: result.isError && data !== undefined,
        denied: isForbiddenError(result.error),
        error: result.error,
        isFetching: result.isFetching,
        refetch: () => {
            void result.refetch()
        },
    }
}

export function useStartAcmeHttp01Order() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.acmeHttp01Start.mutationOptions(),
        label: copy.acmeHttp01.toasts.startLabel,
        success: (order: AcmeHttp01OrderView) =>
            copy.acmeHttp01.toasts.startSuccess(order.hostname),
    })
}

export function useResumeAcmeHttp01Order() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.acmeHttp01Resume.mutationOptions(),
        label: copy.acmeHttp01.toasts.resumeLabel,
        success: (order: AcmeHttp01OrderView) =>
            copy.acmeHttp01.toasts.resumeSuccess(order.hostname),
    })
}

export function useRetryAcmeHttp01Order() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.acmeHttp01Retry.mutationOptions(),
        label: copy.acmeHttp01.toasts.retryLabel,
        success: (order: AcmeHttp01OrderView) =>
            copy.acmeHttp01.toasts.retrySuccess(order.hostname),
    })
}

export function useCancelAcmeHttp01Order() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        certificatesEndpoints,
        certificatesInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.acmeHttp01Cancel.mutationOptions(),
        label: copy.acmeHttp01.toasts.cancelLabel,
        success: (order: AcmeHttp01OrderView) =>
            copy.acmeHttp01.toasts.cancelSuccess(order.hostname),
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
