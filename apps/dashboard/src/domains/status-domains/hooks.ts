'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { StatusDomainChallengeType } from '@deployer/bff-contracts/modules/status-domains/status-domains'

import { useQuery } from '@/lib/query'
import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'

import { statusDomainsEndpoints } from './endpoints'
import { statusDomainsInvalidations } from './invalidations'

function useInvalidated() {
    const queryClient = useQueryClient()
    return wrapWithInvalidations(
        statusDomainsEndpoints,
        statusDomainsInvalidations,
        queryClient
    )
}

function useListInvalidation(rootId: string) {
    const queryClient = useQueryClient()
    return () => {
        void queryClient.invalidateQueries({
            queryKey: statusDomainsEndpoints.list.queryKey({
                input: { rootId },
            }),
        })
    }
}

/** Reads are one-shot: refresh by button or after a write, never by polling. */
export function useStatusDomains(rootId: string | undefined) {
    return useQuery({
        ...statusDomainsEndpoints.list.queryOptions({
            input: { rootId: rootId ?? '' },
        }),
        enabled: rootId !== undefined && rootId !== '',
    })
}

export function useStatusDomainHistory(
    rootId: string | undefined,
    domainId: string | null,
    limit = 50
) {
    return useQuery({
        ...statusDomainsEndpoints.history.queryOptions({
            input: {
                params: { domainId: domainId ?? '' },
                query: { rootId: rootId ?? '', limit },
            },
        }),
        enabled: rootId !== undefined && domainId !== null && domainId !== '',
    })
}

export function useAddStatusDomain(rootId: string) {
    const enhanced = useInvalidated()
    return useMutation({
        mutationFn: (input: {
            readonly hostname: string
            readonly challengeType: StatusDomainChallengeType
        }) =>
            statusDomainsEndpoints.add.call({
                rootId,
                hostname: input.hostname,
                challengeType: input.challengeType,
            }),
        onSuccess: enhanced.add.withInvalidationOnSuccess(),
    })
}

export function useRemoveStatusDomain(rootId: string) {
    const enhanced = useInvalidated()
    const invalidateList = useListInvalidation(rootId)
    return useMutation({
        mutationFn: (domainId: string) =>
            statusDomainsEndpoints.remove.call({
                params: { domainId },
                query: { rootId },
            }),
        onSuccess: enhanced.remove.withInvalidationOnSuccess(),
        onError: invalidateList,
    })
}

export function useVerifyStatusDomain(rootId: string) {
    const enhanced = useInvalidated()
    const invalidateList = useListInvalidation(rootId)
    return useMutation({
        mutationFn: (domainId: string) =>
            statusDomainsEndpoints.verify.call({
                params: { domainId },
                body: { rootId },
            }),
        onSuccess: enhanced.verify.withInvalidationOnSuccess(),
        onError: invalidateList,
    })
}

export function useRequestStatusCertificate(rootId: string) {
    const enhanced = useInvalidated()
    const invalidateList = useListInvalidation(rootId)
    return useMutation({
        mutationFn: (domainId: string) =>
            statusDomainsEndpoints.requestCertificate.call({
                params: { domainId },
                body: { rootId },
            }),
        onSuccess: enhanced.requestCertificate.withInvalidationOnSuccess(),
        onError: invalidateList,
    })
}

export function useInstallStatusCertificate(rootId: string) {
    const enhanced = useInvalidated()
    const invalidateList = useListInvalidation(rootId)
    return useMutation({
        mutationFn: (input: {
            readonly domainId: string
            readonly certificatePem: string
        }) =>
            statusDomainsEndpoints.installCertificate.call({
                params: { domainId: input.domainId },
                body: { rootId, certificatePem: input.certificatePem },
            }),
        onSuccess: enhanced.installCertificate.withInvalidationOnSuccess(),
        onError: invalidateList,
    })
}
