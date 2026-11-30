'use client'

import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query'

import { useNetworkPublicIp } from '@/domains/network/hooks'
import { useProjectGroups } from '@/domains/tree/use-project-groups'
import { useTree } from '@/domains/tree/store'
import { orpc } from '@/lib/orpc'
import { useStore } from '@/mocks/store'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'

import {
    certificatesStore,
    ensureCertificates,
    readTls,
    renewCertificates,
    resolverStore,
    saveResolver,
    saveTls,
    setAutoRenew,
    switchToAutomatic,
    tlsStore,
    uploadCertificate,
    type RenewResult,
    type UploadInput,
} from './mock-data'
import type { CertificateRow, DomainRef, ResolverSettings, TlsSettings } from './model'

/**
 * Certificate hooks.
 *
 * REAL: the domains (`useProjectDomains`, `useNodeDomains` read the projects contract) and the node's
 * public address. MOCK: the certificate of each domain, TLS settings and the ACME resolver, which
 * have no bff procedure yet. The mocked hooks return the shape a real `useQuery` would (`data`,
 * `isPending`, `isError`, `refetch`), so swapping one to a procedure means replacing its body with
 * an `orpc.certificates.*.queryOptions` call and deleting the store behind it.
 */

// ─── Domains (real) ───────────────────────────────────────────────────────

/** The domains of one project, read from the group behind it. */
export function useProjectDomains(projectId: string) {
    const { state } = useTree()
    const group = state.groups.find((entry) => entry.projectId === projectId)
    const query = useQuery({
        ...orpc.groups.domains.queryOptions({ input: { params: { groupId: group?.id ?? '' } } }),
        enabled: group !== undefined,
        placeholderData: keepPreviousData,
    })
    const refs: DomainRef[] =
        query.data?.domains.map((domain) => ({
            id: domain.id,
            projectId,
            projectName: group?.name ?? 'Group',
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
            ...orpc.groups.domains.queryOptions({ input: { params: { groupId: project.groupId } } }),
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
            refs.push({ id: domain.id, projectId: project.id, projectName: project.name, domain: domain.domain, verification: domain.verification })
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

// ─── Certificates (mock) ──────────────────────────────────────────────────

/** The certificates of these domains. */
export function useCertificates(refs: readonly DomainRef[], enabled = true) {
    const signature = refs.map((ref) => `${ref.id}:${ref.verification}:${ref.domain}`).join('|')
    const query = useMockQuery(
        ['certificates', signature],
        () => {
            ensureCertificates(refs)
            return true
        },
        { enabled }
    )
    const all = useStore(certificatesStore)
    const ids = new Set(refs.map((ref) => ref.id))
    const data: CertificateRow[] | undefined =
        query.data === true ? all.filter((row) => ids.has(row.id)) : undefined
    return {
        data,
        isPending: data === undefined,
        isError: query.isError,
        isFetching: query.isFetching,
        refetch: query.refetch,
    }
}

function renewedWords(result: RenewResult): string {
    const total = result.ok + result.failed.length
    if (result.failed.length === 0) {
        return result.ok === 1 ? 'Certificate renewed' : `Renewed ${String(result.ok)} certificates`
    }
    return `Renewed ${String(result.ok)} of ${String(total)}. Not renewed: ${result.failed.join(' ')}`
}

/** Renew one or several certificates by domain id. The row shows the steps while it runs. */
export function useRenewCertificates() {
    return useMockMutation<readonly string[], RenewResult>({
        label: 'Renew certificate',
        success: (result) => renewedWords(result),
        latency: 0,
        run: async (ids) => {
            const result = await renewCertificates(ids)
            // Nothing renewed is a failure, and the toast says why.
            if (result.ok === 0) throw new Error(result.failed.join(' '))
            return result
        },
    })
}

export function useUploadCertificate() {
    return useMockMutation<{ id: string; input: UploadInput }>({
        label: 'Install certificate',
        success: 'Custom certificate installed',
        run: ({ id, input }) => uploadCertificate(id, input),
    })
}

export function useSwitchToAutomatic() {
    return useMockMutation<string>({
        label: 'Switch to automatic',
        success: 'Switched to automatic certificates',
        latency: 0,
        run: (id) => switchToAutomatic(id),
    })
}

export function useSetAutoRenew() {
    return useMockMutation<{ id: string; autoRenew: boolean }>({
        label: 'Change auto-renew',
        success: (_, vars) => (vars.autoRenew ? 'Auto-renew turned on' : 'Auto-renew turned off'),
        latency: 150,
        run: ({ id, autoRenew }) => {
            setAutoRenew(id, autoRenew)
        },
    })
}

// ─── TLS settings (mock) ──────────────────────────────────────────────────

export function useTlsSettings(projectId: string) {
    const query = useMockQuery(['tls', projectId], () => true)
    const all = useStore(tlsStore)
    const data: TlsSettings | undefined =
        query.data === true ? (all[projectId] ?? readTls(projectId)) : undefined
    return { data, isPending: data === undefined, isError: query.isError, refetch: query.refetch }
}

export function useSaveTlsSettings(projectId: string) {
    return useMockMutation<TlsSettings, TlsSettings>({
        label: 'Save TLS settings',
        success: 'TLS settings saved',
        run: (settings) => saveTls(projectId, settings),
    })
}

// ─── Certificate resolver (mock) ──────────────────────────────────────────

export function useResolverSettings() {
    const query = useMockQuery(['resolver'], () => true)
    const stored = useStore(resolverStore)
    const data: ResolverSettings | undefined = query.data === true ? stored : undefined
    return { data, isPending: data === undefined, isError: query.isError, refetch: query.refetch }
}

export function useSaveResolverSettings() {
    return useMockMutation<ResolverSettings, ResolverSettings>({
        label: 'Save resolver',
        success: 'Certificate resolver saved',
        run: (settings) => saveResolver(settings),
    })
}
