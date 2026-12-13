'use client'

import { orpc } from '@/lib/orpc'

/** Flat alias record for every operation the identity-sso hooks call. */
export const identitySsoEndpoints = {
    providersList: orpc.identitySso.providers.list,
    publicProviders: orpc.identitySso.publicProviders,
    providersCreate: orpc.identitySso.providers.create,
    providersUpdate: orpc.identitySso.providers.update,
    providersRemove: orpc.identitySso.providers.remove,
    providersProbe: orpc.identitySso.providers.probe,
    scimTokensList: orpc.identitySso.scimTokens.list,
    scimTokensCreate: orpc.identitySso.scimTokens.create,
    scimTokensRevoke: orpc.identitySso.scimTokens.revoke,
    securityPolicyGet: orpc.identitySso.securityPolicy.get,
    securityPolicyUpdate: orpc.identitySso.securityPolicy.update,
} as const

export type IdentitySsoEndpoints = typeof identitySsoEndpoints
