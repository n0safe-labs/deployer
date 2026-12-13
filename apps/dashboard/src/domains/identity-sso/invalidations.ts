'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { identitySsoEndpoints } from './endpoints'

/**
 * Every SSO write used to invalidate the whole hand-written `['identity-sso']`
 * prefix. The reads are now oRPC procedures, so the same scope is declared
 * as every read procedure. `providersProbe` deliberately has no entry: it
 * is a submit-once computation whose answer is shown in place.
 */
export const identitySsoInvalidations = defineInvalidations(
    identitySsoEndpoints,
    {
        providersCreate: ({ keys }) => [
            keys.providersList(),
            keys.publicProviders(),
            keys.scimTokensList(),
            keys.securityPolicyGet(),
        ],
        providersUpdate: ({ keys }) => [
            keys.providersList(),
            keys.publicProviders(),
            keys.scimTokensList(),
            keys.securityPolicyGet(),
        ],
        providersRemove: ({ keys }) => [
            keys.providersList(),
            keys.publicProviders(),
            keys.scimTokensList(),
            keys.securityPolicyGet(),
        ],
        scimTokensCreate: ({ keys }) => [
            keys.providersList(),
            keys.publicProviders(),
            keys.scimTokensList(),
            keys.securityPolicyGet(),
        ],
        scimTokensRevoke: ({ keys }) => [
            keys.providersList(),
            keys.publicProviders(),
            keys.scimTokensList(),
            keys.securityPolicyGet(),
        ],
        securityPolicyUpdate: ({ keys }) => [
            keys.providersList(),
            keys.publicProviders(),
            keys.scimTokensList(),
            keys.securityPolicyGet(),
        ],
    }
)
