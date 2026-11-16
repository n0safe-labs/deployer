// Export the auth factory
export { maySignUp, betterAuthFactory } from './auth'
export type { SignUpAuthority } from './auth'

// Server-side account creation for trusted paths (sign-up is disabled)
export { provisionUserAccount } from './provision-user'
export type { ProvisionUserInput } from './provision-user'

// Export the origin derivation shared by Better Auth and the API's CORS gateway
export { buildTrustedOrigins } from './origins'
export type { TrustedOriginsEnv } from './origins'

// Constant-time secret comparison, for every bearer/static-token check
export { bearerToken, secretsMatch } from './secrets'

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
} from './credentials'

// Export server plugins
export * from './plugins/index'
export { actionHash } from './action-hash'
