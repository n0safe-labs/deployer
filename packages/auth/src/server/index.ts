// Export the auth factory
export { maySignUp, betterAuthFactory } from './auth/auth'
export type { BetterAuthDatabase, SignUpAuthority } from './auth/auth'

// Server-side account creation for trusted paths (sign-up is disabled)
export { provisionUserAccount } from './provision-user/provision-user'
export type { ProvisionUserInput } from './provision-user/provision-user'

// Export the origin derivation shared by Better Auth and the API's CORS gateway
export { buildTrustedOrigins } from './origins'
export type { TrustedOriginsEnv } from './origins'

// Constant-time secret comparison, for every bearer/static-token check
export { bearerToken, secretsMatch } from './secrets/secrets'

// The actor claim: what the BFF tells a service about the caller (`AUTH-057`, `ARCH-054`, `SEC-030`)
export {
    ACTOR_CLAIM_TTL_SECONDS,
    actorFromClaim,
    CLAIM_HEADER,
    claimKeyPairFromPem,
    claimKeyPairFromSeed,
    claimKeyPairFromSecret,
    claimPublicKeyFromSecret,
    claimPublicKeyPem,
    claimSchema,
    memoryClaimReplayGuard,
    SERVICE_TOKEN_TTL_SECONDS,
    signActorClaim,
    signServiceToken,
    verifyClaim,
    type ActorClaim,
    type ActorClaimSubject,
    type Claim,
    type ClaimKeyPair,
    type ClaimReplayGuard,
    type ServiceClaim,
    type ServiceTokenSubject,
    type VerifyClaimOptions,
} from './actor-claim'

// The session token: Ed25519 projection of a Better Auth session, short-lived, domain-separated from actor claims
export {
    SESSION_TOKEN_AUDIENCE,
    SESSION_TOKEN_COOKIE,
    SESSION_TOKEN_HEADER,
    SESSION_TOKEN_TTL_SECONDS,
    sessionTokenClaimsSchema,
    sessionTokenKeyPair,
    sessionTokenRingKeys,
    signSessionToken,
    verifySessionToken,
    type SessionTokenClaims,
    type SessionTokenKeyPair,
    type SessionTokenKeyRing,
} from './session-token'

// Credential verifiers: one credential per request, failure closed (`AUTH-054`, `AUTH-056`, `AUTH-059`)
export {
    authenticate,
    apiTokenVerifier,
    CredentialsAmbiguous,
    hashSetupClaim,
    ipAllowed,
    memoryReplayGuard,
    meshSignaturePayload,
    meshSignatureVerifier,
    sessionVerifier,
    setupClaimVerifier,
    tokenCeilingRefusal,
    tokenRefusal,
    Unauthenticated,
    webhookVerifier,
    type ApiTokenRecord,
    type ApiTokenResolver,
    type CredentialRequest,
    type CredentialVerifier,
    type MeshReplayGuard,
    type MeshRoster,
    type MeshRosterMember,
    type SetupClaimStore,
    type TokenConstraints,
} from './credentials/credentials'

// The credential facts a resolved session carries (`AUTH-056`, `AUTH-064`)
export {
    apiKeyCredentialOfSession,
    applySessionCredential,
    fallbackSessionFacts,
    mfaMethodsOf,
    type SessionApiKeyCredential,
    type SessionCredentialFacts,
    type SessionLike,
} from './session'

// Export server plugins
export * from './plugins/index'

// Enterprise SSO/OIDC (`SEC-080`): provider mapping, sealing, the generic-oauth plugin
export * from './sso/index'

// Transactional auth mail templates (`AUTH-015`)
export {
    asMailMessage,
    renderEmailChangeEmail,
    renderEmailChangingEmail,
    renderInvitationEmail,
    renderPasswordResetEmail,
    renderVerifyEmail,
    type RenderedMail,
} from './mail-templates'

export { actionHash } from './action-hash'
