'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { SsoProviderView } from '@deployer/bff-contracts/modules/identity-sso'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'

import { identitySsoEndpoints } from './endpoints'
import { identitySsoInvalidations } from './invalidations'

/** The provider catalogue and its write actions (`SEC-080`). */
export function useSsoProviders() {
    return useQuery({
        ...identitySsoEndpoints.providersList.queryOptions(),
    })
}

/** The public provider picker. No session needed; used by the sign-in screen. */
export function usePublicSsoProviders() {
    return useQuery({
        ...identitySsoEndpoints.publicProviders.queryOptions(),
        staleTime: 60_000,
    })
}

export function useCreateSsoProvider() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (input: Record<string, unknown>) =>
            identitySsoEndpoints.providersCreate.call(input as never),
        onSuccess: enhanced.providersCreate.withInvalidationOnSuccess(),
    })
}

export function useUpdateSsoProvider() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (input: { id: string; body: Record<string, unknown> }) =>
            identitySsoEndpoints.providersUpdate.call({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: enhanced.providersUpdate.withInvalidationOnSuccess(),
    })
}

export function useDeleteSsoProvider() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (id: string) =>
            identitySsoEndpoints.providersRemove.call({ params: { id } }),
        onSuccess: enhanced.providersRemove.withInvalidationOnSuccess(),
    })
}

export function useProbeSsoDiscovery() {
    return useMutation({
        mutationFn: (discoveryUrl: string) =>
            identitySsoEndpoints.providersProbe.call({
                discoveryUrl,
            }),
    })
}

/** SCIM tokens (`SEC-081`). The raw value is returned once, by `useCreateScimToken`. */
export function useScimTokens() {
    return useQuery({
        ...identitySsoEndpoints.scimTokensList.queryOptions(),
    })
}

export function useCreateScimToken() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (name: string) =>
            identitySsoEndpoints.scimTokensCreate.call({ name }),
        onSuccess: enhanced.scimTokensCreate.withInvalidationOnSuccess(),
    })
}

export function useRevokeScimToken() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (id: string) =>
            identitySsoEndpoints.scimTokensRevoke.call({ params: { id } }),
        onSuccess: enhanced.scimTokensRevoke.withInvalidationOnSuccess(),
    })
}

/** The organisation MFA policy (`AUTH-064`). The identity service enforces it; this screen edits it. */
export function useMfaPolicy() {
    return useQuery({
        ...identitySsoEndpoints.securityPolicyGet.queryOptions({
            input: {},
        }),
    })
}

export function useUpdateMfaPolicy() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        ...identitySsoEndpoints.securityPolicyUpdate.mutationOptions(),
        onSuccess: enhanced.securityPolicyUpdate.withInvalidationOnSuccess(),
    })
}

export type { SsoProviderView }
