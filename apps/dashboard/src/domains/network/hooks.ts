'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'

import type {
    NetworkDnsProvider,
    NetworkDnsRecordType,
} from '@deployer/bff-contracts'
import { errorMessage } from '@deployer/ui/dashboard'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import type { AdoptionStep } from './records'

/**
 * The Network section's data.
 *
 * Reads keep their previous rows on screen while they refetch. Every write invalidates the whole
 * `network` scope: a lane change moves the exposure, the DNS rows and the teardown preview with it,
 * and the section is small enough that one refetch is cheaper than a wrong dependency list.
 */

const NETWORK = [orpc.network.key()] as const

// ─── Reads ────────────────────────────────────────────────────────────────

/** The lanes page in one call: link paths, doors and edge health, read on open or Refresh. */
export function useNetworkOverview() {
    return useQuery({
        ...orpc.network.overview.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useNetworkTunnels(enabled = true) {
    return useQuery({
        ...orpc.network.tunnels.queryOptions(),
        enabled,
        placeholderData: keepPreviousData,
    })
}

export function useNetworkDnsProviders(enabled = true) {
    return useQuery({
        ...orpc.network.dnsProviders.queryOptions(),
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
        ...orpc.network.inspectDomain.queryOptions({ input: { query: input } }),
        enabled: enabled && input.providerId !== '' && input.domain !== '',
        staleTime: 0,
        gcTime: 0,
    })
}

/** The zones one account can manage. Idle until an account is chosen. */
export function useNetworkDnsZones(providerId: string) {
    return useQuery({
        ...orpc.network.dnsZones.queryOptions({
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
        ...orpc.network.dnsRecords.queryOptions({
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
        ...orpc.network.dnsRecordCheck.queryOptions({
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
        ...orpc.network.publicIp.queryOptions(),
        enabled,
    })
}

// ─── Lane writes ──────────────────────────────────────────────────────────

export function useSetPrivateLane() {
    return useMutationToast({
        ...orpc.network.setPrivateLane.mutationOptions(),
        label: 'Change the private lane',
        success: (_, vars) =>
            vars.exposeOnLan !== undefined
                ? vars.exposeOnLan
                    ? 'Same-network join allowed'
                    : 'Same-network join stopped'
                : vars.enabled
                  ? 'Private lane turned on'
                  : 'Private lane turned off',
        invalidate: NETWORK,
    })
}

export function useSetConsoleVisibility() {
    return useMutationToast({
        ...orpc.network.setConsoleVisibility.mutationOptions(),
        label: 'Change console visibility',
        success: (_, vars) =>
            vars.visibility === 'public'
                ? 'Console published on the public lane'
                : 'Console withdrawn from the public lane',
        invalidate: NETWORK,
    })
}

/**
 * Create the domain's own zone and delegate it from the parent, both marked as
 * Deployer's. Idempotent, so retrying after a pending activation is safe.
 */
export function usePrepareDomain() {
    return useMutationToast({
        ...orpc.network.prepareDomain.mutationOptions(),
        label: 'Prepare the domain',
        success: (state) =>
            state.status === 'zone'
                ? `${state.domain} is ready`
                : `${state.domain} prepared`,
        invalidate: NETWORK,
    })
}

export function useServePublicLane() {
    return useMutationToast({
        ...orpc.network.servePublicLane.mutationOptions(),
        label: 'Serve the public lane',
        success: 'Public lane serving',
        invalidate: NETWORK,
    })
}

export function usePausePublicLane() {
    return useMutationToast({
        ...orpc.network.pausePublicLane.mutationOptions(),
        label: 'Pause the public lane',
        success: 'Public lane paused',
        invalidate: NETWORK,
    })
}

export function useResumePublicLane() {
    return useMutationToast({
        ...orpc.network.resumePublicLane.mutationOptions(),
        label: 'Resume the public lane',
        success: 'Public lane resumed',
        invalidate: NETWORK,
    })
}

export function useTeardownPublicLane() {
    return useMutationToast({
        ...orpc.network.teardownPublicLane.mutationOptions(),
        label: 'Tear down the public lane',
        success: 'Public lane torn down',
        invalidate: NETWORK,
    })
}

// ─── Checks (the result is shown in place, so no success toast) ───────────

/** Probe one lane. Failures are reported by the caller, next to the lane. */
export function useCheckLane() {
    return useMutation(orpc.network.checkLane.mutationOptions())
}

export function useCheckHostname() {
    return useMutation(orpc.network.checkHostname.mutationOptions())
}

// ─── DNS accounts ─────────────────────────────────────────────────────────

export function useCreateDnsProvider() {
    return useMutationToast({
        ...orpc.network.createDnsProvider.mutationOptions(),
        label: 'Add DNS account',
        success: (provider: NetworkDnsProvider) => `Added ${provider.name}`,
        invalidate: NETWORK,
    })
}

export function useUpdateDnsProvider() {
    return useMutationToast({
        ...orpc.network.updateDnsProvider.mutationOptions(),
        label: 'Save DNS account',
        success: (provider: NetworkDnsProvider) => `Saved ${provider.name}`,
        invalidate: NETWORK,
    })
}

export function useRemoveDnsProvider() {
    return useMutationToast({
        ...orpc.network.removeDnsProvider.mutationOptions(),
        label: 'Remove DNS account',
        success: 'DNS account removed',
        invalidate: NETWORK,
    })
}

export function useVerifyDnsProvider() {
    return useMutationToast({
        ...orpc.network.verifyDnsProvider.mutationOptions(),
        label: 'Verify DNS account',
        success: (provider: NetworkDnsProvider) =>
            provider.tokenState === 'accepted'
                ? `${provider.name} verified`
                : `${provider.name} checked, token ${provider.tokenState === 'rejected' ? 'rejected' : 'not checked'}`,
        invalidate: NETWORK,
    })
}

export function useReplaceDnsToken() {
    return useMutationToast({
        ...orpc.network.replaceDnsToken.mutationOptions(),
        label: 'Replace token',
        success: (provider: NetworkDnsProvider) =>
            `Token replaced for ${provider.name}`,
        invalidate: NETWORK,
    })
}

// ─── DNS records ──────────────────────────────────────────────────────────

export function useCreateDnsRecord() {
    return useMutationToast({
        ...orpc.network.createDnsRecord.mutationOptions(),
        label: 'Add record',
        success: (_, vars) => `Added ${vars.type} ${vars.name}`,
        invalidate: NETWORK,
    })
}

export function useUpdateDnsRecord() {
    return useMutationToast({
        ...orpc.network.updateDnsRecord.mutationOptions(),
        label: 'Save record',
        success: (_, vars) => `Saved ${vars.type} ${vars.name}`,
        invalidate: NETWORK,
    })
}

export function useRemoveDnsRecord() {
    return useMutationToast({
        ...orpc.network.removeDnsRecord.mutationOptions(),
        label: 'Delete record',
        success: 'Record deleted',
        invalidate: NETWORK,
    })
}

/**
 * Delete several records of one zone, one request each. One toast for the whole batch; a record
 * that could not be deleted is named in it, and the ones that went through stay deleted.
 */
export function useBulkRemoveDnsRecords() {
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
                    await orpcClient.network.removeDnsRecord({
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
        invalidate: NETWORK,
    })
}

/**
 * Write the records an adoption planned: updates in place, creates only where the name has nothing
 * of that type. One toast for the batch.
 */
export function useAdoptLaneRecord() {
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
                    await orpcClient.network.createDnsRecord({
                        providerId: input.providerId,
                        zoneId: input.zoneId,
                        type: step.type,
                        name: step.name,
                        content: step.content,
                    })
                } else {
                    await orpcClient.network.updateDnsRecord({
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
        invalidate: NETWORK,
    })
}

// ─── Tunnels ──────────────────────────────────────────────────────────────

export function useCreateTunnel() {
    return useMutationToast({
        ...orpc.network.createTunnel.mutationOptions(),
        label: 'Create tunnel',
        success: (_, vars) => `Created tunnel ${vars.name}`,
        invalidate: NETWORK,
    })
}

export function useRemoveTunnel() {
    return useMutationToast({
        ...orpc.network.removeTunnel.mutationOptions(),
        label: 'Delete tunnel',
        success: 'Tunnel deleted',
        invalidate: NETWORK,
    })
}
