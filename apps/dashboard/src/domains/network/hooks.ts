'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    NetworkDnsProvider,
    NetworkDnsRecordType,
} from '@deployer/bff-contracts'
import { errorMessage } from '@deployer/ui/dashboard'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { networkEndpoints } from './endpoints'
import { networkInvalidations } from './invalidations'

import type { AdoptionStep } from './core/records'

/**
 * The Network section's data.
 *
 * Reads keep their previous rows on screen while they refetch. Every write invalidates the whole
 * network read set: a lane change moves the exposure, the DNS rows and the teardown preview with it,
 * and the section is small enough that one refetch is cheaper than a wrong dependency list.
 */

// ─── Reads ────────────────────────────────────────────────────────────────

/** The lanes page in one call: link paths, doors and edge health, read on open or Refresh. */
export function useNetworkOverview() {
    return useQuery({
        ...networkEndpoints.overview.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useNetworkTunnels(enabled = true) {
    return useQuery({
        ...networkEndpoints.tunnels.queryOptions(),
        enabled,
        placeholderData: keepPreviousData,
    })
}

/** One tunnel's real connectors, configured ingress routes and health. */
export function useNetworkTunnelDetail(
    input: { providerId: string; tunnelId: string },
    enabled = true
) {
    return useQuery({
        ...networkEndpoints.tunnelDetail.queryOptions({
            input: {
                query: {
                    providerId: input.providerId,
                    tunnelId: input.tunnelId,
                },
            },
        }),
        enabled: enabled && input.providerId !== '' && input.tunnelId !== '',
        // Detail is a live provider read: never paint another tunnel's cached rows.
        staleTime: 0,
        gcTime: 0,
    })
}

export function useNetworkDnsProviders(enabled = true) {
    return useQuery({
        ...networkEndpoints.dnsProviders.queryOptions(),
        enabled,
        placeholderData: keepPreviousData,
    })
}

/** Whether the chosen account can host the lane domain; a fact about now, never cached. */
export function useInspectDomain(
    input: { providerId: string; domain: string },
    enabled: boolean
) {
    return useQuery({
        ...networkEndpoints.inspectDomain.queryOptions({
            input: { query: input },
        }),
        enabled: enabled && input.providerId !== '' && input.domain !== '',
        staleTime: 0,
        gcTime: 0,
    })
}

/** The zones one account can manage. Idle until an account is chosen. */
export function useNetworkDnsZones(providerId: string) {
    return useQuery({
        ...networkEndpoints.dnsZones.queryOptions({
            input: { query: { providerId } },
        }),
        enabled: providerId !== '',
        placeholderData: keepPreviousData,
    })
}

export interface DnsRecordsFilter {
    providerId: string
    zoneId: string
    type: NetworkDnsRecordType | undefined
    name: string
    page: number
    pageSize: number
}

/** One page of a zone's records. Idle until an account and a zone are chosen. */
export function useNetworkDnsRecords(filter: DnsRecordsFilter) {
    return useQuery({
        ...networkEndpoints.dnsRecords.queryOptions({
            input: {
                query: {
                    providerId: filter.providerId,
                    zoneId: filter.zoneId,
                    ...(filter.type === undefined ? {} : { type: filter.type }),
                    ...(filter.name === '' ? {} : { name: filter.name }),
                    page: filter.page,
                    pageSize: filter.pageSize,
                },
            },
        }),
        enabled: filter.providerId !== '' && filter.zoneId !== '',
        placeholderData: keepPreviousData,
    })
}

/** What a name answers in a zone now; only runs while `enabled` (the adoption sheet is open). */
export function useNetworkDnsRecordCheck(
    input: {
        providerId: string
        zoneId: string
        recordName: string
        /** Omitted when every type at the name matters, e.g. a CNAME conflict check. */
        recordType?: NetworkDnsRecordType | undefined
        recordContent?: string
    },
    enabled: boolean
) {
    return useQuery({
        ...networkEndpoints.dnsRecordCheck.queryOptions({
            input: {
                query: {
                    providerId: input.providerId,
                    zoneId: input.zoneId,
                    recordName: input.recordName,
                    ...(input.recordType === undefined
                        ? {}
                        : { recordType: input.recordType }),
                    ...(input.recordContent === undefined
                        ? {}
                        : { recordContent: input.recordContent }),
                },
            },
        }),
        enabled:
            enabled &&
            input.providerId !== '' &&
            input.zoneId !== '' &&
            input.recordName !== '',
        // A check is a fact about now: never show a cached answer for a name the zone may have changed.
        staleTime: 0,
        gcTime: 0,
    })
}

/** The address this API reaches the internet from; only read when asked for. */
export function useNetworkPublicIp(enabled: boolean) {
    return useQuery({
        ...networkEndpoints.publicIp.queryOptions(),
        enabled,
    })
}

// ─── Lane writes ──────────────────────────────────────────────────────────

export function useSetPrivateLane() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.setPrivateLane.mutationOptions(),
        label: 'Change the private lane',
        success: (_, vars) =>
            vars.exposeOnLan !== undefined
                ? vars.exposeOnLan
                    ? 'Same-network join allowed'
                    : 'Same-network join stopped'
                : vars.enabled
                  ? 'Private lane turned on'
                  : 'Private lane turned off',
    })
}

export function useSetConsoleVisibility() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.setConsoleVisibility.mutationOptions(),
        label: 'Change console visibility',
        success: (_, vars) =>
            vars.visibility === 'public'
                ? 'Console published on the public lane'
                : 'Console withdrawn from the public lane',
    })
}

/**
 * Create the domain's own zone and delegate it from the parent, both marked as
 * Deployer's. Idempotent, so retrying after a pending activation is safe.
 */
export function usePrepareDomain() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.prepareDomain.mutationOptions(),
        label: 'Prepare the domain',
        success: (state) =>
            state.status === 'zone'
                ? `${state.domain} is ready`
                : `${state.domain} prepared`,
    })
}

export function useServePublicLane() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.servePublicLane.mutationOptions(),
        label: 'Serve the public lane',
        success: 'Public lane serving',
    })
}

export function usePausePublicLane() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.pausePublicLane.mutationOptions(),
        label: 'Pause the public lane',
        success: 'Public lane paused',
    })
}

export function useResumePublicLane() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.resumePublicLane.mutationOptions(),
        label: 'Resume the public lane',
        success: 'Public lane resumed',
    })
}

export function useTeardownPublicLane() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.teardownPublicLane.mutationOptions(),
        label: 'Tear down the public lane',
        success: 'Public lane torn down',
    })
}

// ─── Checks (the result is shown in place, so no success toast) ───────────

/** Probe one lane. Failures are reported by the caller, next to the lane. */
export function useCheckLane() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutation(enhanced.checkLane.mutationOptions())
}

export function useCheckHostname() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutation(enhanced.checkHostname.mutationOptions())
}

// ─── DNS accounts ─────────────────────────────────────────────────────────

export function useCreateDnsProvider() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.createDnsProvider.mutationOptions(),
        label: 'Add DNS account',
        success: (provider: NetworkDnsProvider) => `Added ${provider.name}`,
    })
}

export function useUpdateDnsProvider() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.updateDnsProvider.mutationOptions(),
        label: 'Save DNS account',
        success: (provider: NetworkDnsProvider) => `Saved ${provider.name}`,
    })
}

export function useRemoveDnsProvider() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.removeDnsProvider.mutationOptions(),
        label: 'Remove DNS account',
        success: 'DNS account removed',
    })
}

export function useVerifyDnsProvider() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.verifyDnsProvider.mutationOptions(),
        label: 'Verify DNS account',
        success: (provider: NetworkDnsProvider) =>
            provider.tokenState === 'accepted'
                ? `${provider.name} verified`
                : `${provider.name} checked, token ${provider.tokenState === 'rejected' ? 'rejected' : 'not checked'}`,
    })
}

export function useReplaceDnsToken() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.replaceDnsToken.mutationOptions(),
        label: 'Replace token',
        success: (provider: NetworkDnsProvider) =>
            `Token replaced for ${provider.name}`,
    })
}

// ─── DNS records ──────────────────────────────────────────────────────────

export function useCreateDnsRecord() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.createDnsRecord.mutationOptions(),
        label: 'Add record',
        success: (_, vars) => `Added ${vars.type} ${vars.name}`,
    })
}

export function useUpdateDnsRecord() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.updateDnsRecord.mutationOptions(),
        label: 'Save record',
        success: (_, vars) => `Saved ${vars.type} ${vars.name}`,
    })
}

export function useRemoveDnsRecord() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.removeDnsRecord.mutationOptions(),
        label: 'Delete record',
        success: 'Record deleted',
    })
}

/**
 * Delete several records of one zone, one request each. One toast for the whole batch; a record
 * that could not be deleted is named in it, and the ones that went through stay deleted.
 * Composite hook: it borrows `removeDnsRecord`'s invalidation set (every network
 * mutation refreshes the same read set).
 */
export function useBulkRemoveDnsRecords() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Delete records',
        success: (result: { ok: number; failed: string[] }) =>
            result.failed.length === 0
                ? `Deleted ${String(result.ok)} ${result.ok === 1 ? 'record' : 'records'}`
                : `Deleted ${String(result.ok)} of ${String(result.ok + result.failed.length)} records. Not deleted: ${result.failed.join('; ')}`,
        mutationFn: async (input: {
            providerId: string
            zoneId: string
            records: readonly { id: string; label: string }[]
        }) => {
            let ok = 0
            const failed: string[] = []
            for (const record of input.records) {
                try {
                    await networkEndpoints.removeDnsRecord.call({
                        providerId: input.providerId,
                        zoneId: input.zoneId,
                        id: record.id,
                    })
                    ok += 1
                } catch (error) {
                    failed.push(`${record.label} (${errorMessage(error)})`)
                }
            }
            return { ok, failed }
        },
        onSuccess: enhanced.removeDnsRecord.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

/**
 * Write the records an adoption planned: updates in place, creates only where the name has nothing
 * of that type. One toast for the batch.
 * Composite hook: it borrows `updateDnsRecord`'s invalidation set (every network
 * mutation refreshes the same read set).
 */
export function useAdoptLaneRecord() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Adopt record',
        success: (result: { written: number }) =>
            `Wrote ${String(result.written)} ${result.written === 1 ? 'record' : 'records'}`,
        mutationFn: async (input: {
            providerId: string
            zoneId: string
            steps: readonly AdoptionStep[]
        }) => {
            for (const step of input.steps) {
                if (step.kind === 'create') {
                    await networkEndpoints.createDnsRecord.call({
                        providerId: input.providerId,
                        zoneId: input.zoneId,
                        type: step.type,
                        name: step.name,
                        content: step.content,
                    })
                } else {
                    await networkEndpoints.updateDnsRecord.call({
                        providerId: input.providerId,
                        zoneId: input.zoneId,
                        id: step.id,
                        type: step.type,
                        name: step.name,
                        content: step.content,
                        ttl: step.ttl,
                        ...(step.proxied === null
                            ? {}
                            : { proxied: step.proxied }),
                    })
                }
            }
            return { written: input.steps.length }
        },
        onSuccess: enhanced.updateDnsRecord.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

// ─── Tunnels ──────────────────────────────────────────────────────────────

export function useCreateTunnel() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.createTunnel.mutationOptions(),
        label: 'Create tunnel',
        success: (_, vars) => `Created tunnel ${vars.name}`,
    })
}

export function useRemoveTunnel() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        networkEndpoints,
        networkInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.removeTunnel.mutationOptions(),
        label: 'Delete tunnel',
        success: 'Tunnel deleted',
    })
}
