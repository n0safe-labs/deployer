export {
    DEFAULT_SSO_SCOPES,
    summarizeSsoProviders,
    type SsoProviderConfig,
    type SsoProviderShape,
    type SsoProviderSummary,
    type SsoRoleMapping,
} from './types'

export {
    claimValues,
    emailAllowedForProvider,
    mapSsoProfile,
    normalizeEmailDomain,
    providerForEmail,
    resolveSsoRole,
    scopesForProvider,
    SsoSignInRefused,
    type SsoProfile,
    type SsoProfileResult,
} from './mapping'

export {
    assertSsoEndpointUrl,
    assertSsoProvider,
    buildSsoPlugin,
    genericOAuthConfigFor,
    providerAcceptsEmail,
} from './provider'

export {
    isSealedSsoSecret,
    openSsoSecret,
    sealSsoSecret,
    SsoSecretUnreadable,
} from './sealing'
