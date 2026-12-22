'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'

import type {
    MfaPolicyUpdateInput,
    ScimGroupView,
    SsoProviderView,
} from '@deployer/bff-contracts/modules/identity-sso'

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

/** Runtime revision/loaded state persisted for the provider catalogue. */
export function useSsoStatus() {
    return useQuery({
        ...identitySsoEndpoints.providersStatus.queryOptions(),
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

export type ProbeSsoInput = {
    readonly kind?: 'oidc' | 'oauth2' | 'saml'
    readonly discoveryUrl?: string
    readonly metadataUrl?: string
}

export function useProbeSsoDiscovery() {
    return useMutation({
        mutationFn: (input: ProbeSsoInput) =>
            identitySsoEndpoints.providersProbe.call(input as never),
    })
}

/** Ask the runtime to apply the current catalogue; the typed result says honestly whether it did. */
export function useReloadSsoProviders() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: () =>
            identitySsoEndpoints.providersReload.call({} as never),
        onSuccess: enhanced.providersReload.withInvalidationOnSuccess(),
    })
}

/** Email-domain ownership proofs (DNS TXT). */
export function useSsoDomains() {
    return useQuery({
        ...identitySsoEndpoints.domainsList.queryOptions(),
    })
}

export function useCreateSsoDomainChallenge() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (domain: string) =>
            identitySsoEndpoints.domainsCreateChallenge.call({
                domain,
            } as never),
        onSuccess: enhanced.domainsCreateChallenge.withInvalidationOnSuccess(),
    })
}

export function useVerifySsoDomain() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (id: string) =>
            identitySsoEndpoints.domainsVerify.call({ id } as never),
        onSuccess: enhanced.domainsVerify.withInvalidationOnSuccess(),
    })
}

export function useRemoveSsoDomain() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (id: string) =>
            identitySsoEndpoints.domainsRemove.call({ params: { id } }),
        onSuccess: enhanced.domainsRemove.withInvalidationOnSuccess(),
    })
}

/** SCIM tokens (`SEC-081`). The raw value is returned once, by `useCreateScimToken`. */
export function useScimTokens() {
    return useQuery({
        ...identitySsoEndpoints.scimTokensList.queryOptions(),
    })
}

export interface CreateScimTokenInput {
    readonly name: string
    readonly organizationId?: string | null | undefined
}

export function useCreateScimToken() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (input: CreateScimTokenInput | string) => {
            const name = typeof input === 'string' ? input : input.name
            const organizationId =
                typeof input === 'string' ? undefined : input.organizationId
            return identitySsoEndpoints.scimTokensCreate.call({
                name,
                ...(organizationId === undefined || organizationId === null
                    ? {}
                    : { organizationId }),
            })
        },
        onSuccess: enhanced.scimTokensCreate.withInvalidationOnSuccess(),
    })
}

/** SCIM groups and their role mappings, optionally narrowed to one tenant. */
export function useScimGroups(organizationId?: string) {
    return useQuery({
        ...identitySsoEndpoints.scimGroupsList.queryOptions({
            input: {
                query:
                    organizationId === undefined || organizationId === ''
                        ? {}
                        : { organizationId },
            },
        }),
    })
}

export function useSetScimGroupRole() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (input: { id: string; role: string | null }) =>
            identitySsoEndpoints.scimGroupsSetRole.call({
                params: { id: input.id },
                body: { role: input.role },
            }),
        onSuccess: enhanced.scimGroupsSetRole.withInvalidationOnSuccess(),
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

/** One organization's policy view (platform floor + override + effective merge). */
export function useOrganizationMfaPolicy(organizationId: string | null) {
    return useQuery({
        ...identitySsoEndpoints.securityPolicyGetOrganization.queryOptions({
            input: { params: { organizationId: organizationId ?? '' } },
        }),
        enabled: organizationId !== null && organizationId !== '',
    })
}

export function useUpdateOrganizationMfaPolicy(organizationId: string | null) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: (body: MfaPolicyUpdateInput) =>
            identitySsoEndpoints.securityPolicyUpdateOrganization.call({
                params: { organizationId: organizationId ?? '' },
                body: body as never,
            }),
        onSuccess:
            enhanced.securityPolicyUpdateOrganization.withInvalidationOnSuccess(),
    })
}

export function useClearOrganizationMfaPolicy(organizationId: string | null) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        identitySsoEndpoints,
        identitySsoInvalidations,
        queryClient
    )
    return useMutation({
        mutationFn: () =>
            identitySsoEndpoints.securityPolicyClearOrganization.call({
                params: { organizationId: organizationId ?? '' },
            }),
        onSuccess:
            enhanced.securityPolicyClearOrganization.withInvalidationOnSuccess(),
    })
}

export type { ScimGroupView, SsoProviderView }
