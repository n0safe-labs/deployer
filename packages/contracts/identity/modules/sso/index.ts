import { oc } from '@orpc/contract'

import {
    scimTokenCreateContract,
    scimTokenListContract,
    scimTokenRevokeContract,
    ssoProviderCreateContract,
    ssoProviderListContract,
    ssoProviderProbeContract,
    ssoProviderRemoveContract,
    ssoProviderUpdateContract,
    ssoPublicProvidersContract,
} from './crud'

/** The SSO + SCIM administration surface, and the public provider picker. */
export const ssoContract = oc.router({
    providers: {
        list: ssoProviderListContract,
        create: ssoProviderCreateContract,
        update: ssoProviderUpdateContract,
        remove: ssoProviderRemoveContract,
        probe: ssoProviderProbeContract,
    },
    publicProviders: ssoPublicProvidersContract,
    scimTokens: {
        list: scimTokenListContract,
        create: scimTokenCreateContract,
        revoke: scimTokenRevokeContract,
    },
})

export type SsoContract = typeof ssoContract

export * from './schema'
export * from './crud'
