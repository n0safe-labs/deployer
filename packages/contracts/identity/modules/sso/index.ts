import { oc } from '@orpc/contract'

import {
    scimGroupListContract,
    scimGroupSetRoleContract,
    scimTokenCreateContract,
    scimTokenListContract,
    scimTokenRevokeContract,
    ssoDomainChallengeContract,
    ssoDomainListContract,
    ssoDomainRemoveContract,
    ssoDomainVerifyContract,
    ssoProviderCreateContract,
    ssoProviderListContract,
    ssoProviderProbeContract,
    ssoProviderReloadContract,
    ssoProviderRemoveContract,
    ssoProviderStatusContract,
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
        status: ssoProviderStatusContract,
        reload: ssoProviderReloadContract,
    },
    domains: {
        list: ssoDomainListContract,
        createChallenge: ssoDomainChallengeContract,
        verify: ssoDomainVerifyContract,
        remove: ssoDomainRemoveContract,
    },
    publicProviders: ssoPublicProvidersContract,
    scimTokens: {
        list: scimTokenListContract,
        create: scimTokenCreateContract,
        revoke: scimTokenRevokeContract,
    },
    scimGroups: {
        list: scimGroupListContract,
        setRole: scimGroupSetRoleContract,
    },
})

export type SsoContract = typeof ssoContract

export * from './schema'
export * from './crud'
