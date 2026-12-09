'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { SsoProviderView } from '@deployer/bff-contracts/modules/identity-sso'

import { orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

const SSO_KEY = ['identity-sso'] as const

/** The provider catalogue and its write actions (`SEC-080`). */
export function useSsoProviders() {
    return useQuery({
        queryKey: [...SSO_KEY, 'providers'],
        queryFn: () => orpcClient.identitySso.providers.list(),
    })
}

/** The public provider picker. No session needed; used by the sign-in screen. */
export function usePublicSsoProviders() {
    return useQuery({
        queryKey: [...SSO_KEY, 'public'],
        queryFn: () => orpcClient.identitySso.publicProviders(),
        staleTime: 60_000,
    })
}

export function useCreateSsoProvider() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: Record<string, unknown>) =>
            orpcClient.identitySso.providers.create(input as never),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: [...SSO_KEY] }),
    })
}

export function useUpdateSsoProvider() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (input: { id: string; body: Record<string, unknown> }) =>
            orpcClient.identitySso.providers.update({
                params: { id: input.id },
                body: input.body,
            }),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: [...SSO_KEY] }),
    })
}

export function useDeleteSsoProvider() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (id: string) =>
            orpcClient.identitySso.providers.remove({ params: { id } }),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: [...SSO_KEY] }),
    })
}

export function useProbeSsoDiscovery() {
    return useMutation({
        mutationFn: (discoveryUrl: string) =>
            orpcClient.identitySso.providers.probe({
                discoveryUrl,
            }),
    })
}

/** SCIM tokens (`SEC-081`). The raw value is returned once, by `useCreateScimToken`. */
export function useScimTokens() {
    return useQuery({
        queryKey: [...SSO_KEY, 'scim-tokens'],
        queryFn: () => orpcClient.identitySso.scimTokens.list(),
    })
}

export function useCreateScimToken() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (name: string) =>
            orpcClient.identitySso.scimTokens.create({ name }),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: [...SSO_KEY] }),
    })
}

export function useRevokeScimToken() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (id: string) =>
            orpcClient.identitySso.scimTokens.revoke({ params: { id } }),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: [...SSO_KEY] }),
    })
}

/** The organisation MFA policy (`AUTH-064`). The identity service enforces it; this screen edits it. */
export function useMfaPolicy() {
    return useQuery({
        queryKey: [...SSO_KEY, 'mfa-policy'],
        queryFn: () => orpcClient.identitySso.securityPolicy.get({}),
    })
}

export function useUpdateMfaPolicy() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (body: {
            enabled: boolean
            factor: 'totp' | 'passkey' | 'either'
            roles: string[]
            projects: string[]
        }) => orpcClient.identitySso.securityPolicy.update(body),
        onSuccess: () =>
            queryClient.invalidateQueries({ queryKey: [...SSO_KEY] }),
    })
}

export type { SsoProviderView }
