'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { identitySsoEndpoints, type IdentitySsoEndpoints } from './endpoints'

/**
 * Every SSO write invalidates the provider catalogue, runtime status, public picker and domain ownership proofs.
 * `providersProbe` deliberately has no entry: it is a submit-once computation whose answer is shown in place.
 */
type IdentitySsoQueryKeyFactories = Pick<
    { [K in keyof IdentitySsoEndpoints]: { (): QueryKey; key(): QueryKey } },
    | 'providersList'
    | 'publicProviders'
    | 'providersStatus'
    | 'domainsList'
    | 'scimTokensList'
    | 'scimGroupsList'
    | 'securityPolicyGet'
    | 'securityPolicyGetOrganization'
>

const allReads = (keys: IdentitySsoQueryKeyFactories): QueryKey[] => [
    keys.providersList(),
    keys.providersStatus(),
    keys.publicProviders(),
    keys.domainsList(),
    keys.scimTokensList(),
    keys.scimGroupsList(),
    keys.securityPolicyGet(),
    keys.securityPolicyGetOrganization.key(),
]

export const identitySsoInvalidations = defineInvalidations(
    identitySsoEndpoints,
    {
        providersCreate: ({ keys }) => allReads(keys),
        providersUpdate: ({ keys }) => allReads(keys),
        providersRemove: ({ keys }) => allReads(keys),
        providersReload: ({ keys }) => allReads(keys),
        domainsCreateChallenge: ({ keys }) => allReads(keys),
        domainsVerify: ({ keys }) => allReads(keys),
        domainsRemove: ({ keys }) => allReads(keys),
        scimTokensCreate: ({ keys }) => allReads(keys),
        scimTokensRevoke: ({ keys }) => allReads(keys),
        scimGroupsSetRole: ({ keys }) => allReads(keys),
        securityPolicyUpdate: ({ keys }) => allReads(keys),
        securityPolicyUpdateOrganization: ({ keys }) => allReads(keys),
        securityPolicyClearOrganization: ({ keys }) => allReads(keys),
    }
)
