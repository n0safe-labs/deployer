'use client'

import { orpc } from '@/lib/orpc'

/** Flat alias record for every operation the identity-sso hooks call. */
export const identitySsoEndpoints = {
    providersList: orpc.identitySso.providers.list,
    providersStatus: orpc.identitySso.providers.status,
    providersReload: orpc.identitySso.providers.reload,
    publicProviders: orpc.identitySso.publicProviders,
    providersCreate: orpc.identitySso.providers.create,
    providersUpdate: orpc.identitySso.providers.update,
    providersRemove: orpc.identitySso.providers.remove,
    providersProbe: orpc.identitySso.providers.probe,
    domainsList: orpc.identitySso.domains.list,
    domainsCreateChallenge: orpc.identitySso.domains.createChallenge,
    domainsVerify: orpc.identitySso.domains.verify,
    domainsRemove: orpc.identitySso.domains.remove,
    scimTokensList: orpc.identitySso.scimTokens.list,
    scimTokensCreate: orpc.identitySso.scimTokens.create,
    scimTokensRevoke: orpc.identitySso.scimTokens.revoke,
    scimGroupsList: orpc.identitySso.scimGroups.list,
    scimGroupsSetRole: orpc.identitySso.scimGroups.setRole,
    securityPolicyGet: orpc.identitySso.securityPolicy.get,
    securityPolicyUpdate: orpc.identitySso.securityPolicy.update,
    securityPolicyGetOrganization:
        orpc.identitySso.securityPolicy.getOrganization,
    securityPolicyUpdateOrganization:
        orpc.identitySso.securityPolicy.updateOrganization,
    securityPolicyClearOrganization:
        orpc.identitySso.securityPolicy.clearOrganization,
} as const

export type IdentitySsoEndpoints = typeof identitySsoEndpoints
