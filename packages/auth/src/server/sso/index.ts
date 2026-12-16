export {
    DEFAULT_SSO_SCOPES,
    summarizeSsoProviders,
    type SsoProviderConfig,
    type SsoProviderKind,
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
    ssoRoleAuthority,
    type SsoProfile,
    type SsoProfileResult,
} from './mapping'

export {
    assertSamlProviderConfig,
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

export {
    attributeValue,
    canonicalizeXml,
    childElements,
    descendants,
    findElementById,
    firstChildElement,
    parseSamlXml,
    SamlXmlError,
    textContent,
    type CanonicalizationOptions,
    type SamlXmlAttribute,
    type SamlXmlElement,
    type SamlXmlNode,
} from './saml-xml'

export {
    buildSamlAuthnRequest,
    buildSamlRedirectUrl,
    buildSpMetadata,
    DEFAULT_SAML_NAME_ID_FORMAT,
    normalizeSamlCertificatePem,
    parseSamlMetadata,
    SAML_ASSERTION_NAMESPACE,
    SAML_BINDING_POST,
    SAML_BINDING_REDIRECT,
    SAML_DSIG_NAMESPACE,
    SAML_METADATA_NAMESPACE,
    SAML_PROTOCOL_NAMESPACE,
    SamlMetadataError,
    type SamlIdpMetadata,
} from './saml-metadata'

export {
    claimSamlAssertion,
    collectIdpCertificates,
    samlNameIdFormat,
    SsoSamlAdapterUnavailable,
    SsoSamlValidationError,
    validateSamlResponse,
    type SamlReplayStore,
    type SamlValidationErrorCode,
    type ValidatedSamlAssertion,
    type ValidateSamlResponseOptions,
} from './saml-assertion'

export {
    buildSamlPlugin,
    defaultSamlSpEntityId,
    samlProviderNotLoadedRefusal,
    type SamlPluginOptions,
    type SamlProviderRefusal,
} from './saml-plugin'
