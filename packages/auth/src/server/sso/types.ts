/**
 * Enterprise identity (`SEC-080`): one SSO provider as an administrator configures it.
 *
 * The platform stores providers as rows (the identity service owns them), but the auth runtime needs them at BOOT: the
 * generic OAuth/SAML plugins register each provider statically. This type is the boundary between the row and the
 * plugin, so the mapping rules live in one place instead of in the settings screen and in the auth factory.
 *
 * ── SECRETS ─────────────────────────────────────────────────────────────────
 * `clientSecret` and `spPrivateKey` are the plaintext fields. They are never stored: the identity service seals them
 * with {@link sealSsoSecret} and opens them only when it hands the provider list to the factory. Nothing here is logged.
 */

export type SsoProviderKind = 'oidc' | 'oauth2' | 'saml'

/** One group/role claim value → platform role. First match wins; an explicit mapping beats the default. */
export interface SsoRoleMapping {
    /** The claim value (a group id, a group name, a role name — whatever the IdP emits). */
    readonly value: string
    /** A platform role slug (`viewer`, `operator`, `admin`, …). Validated against the role catalogue where it is written. */
    readonly role: string
}

/** The fields a provider carries, before a template decides the protocol endpoints. */
export interface SsoProviderShape {
    /** Stable slug, also the Better Auth `providerId`. Unique across providers. */
    readonly providerId: string
    /** What the sign-in button says. */
    readonly name: string
    /** Protocol family. Absent means `oidc` (the pre-SAML shape). */
    readonly kind?: SsoProviderKind | undefined

    // ── OIDC / OAuth 2.0 ────────────────────────────────────────────────────
    /** OIDC discovery document (`https://idp.example.com/.well-known/openid-configuration`). Preferred over manual endpoints. */
    readonly discoveryUrl?: string | undefined
    /** Manual endpoints, used when a provider has no discovery document or an administrator pins them. */
    readonly authorizationUrl?: string | undefined
    readonly tokenUrl?: string | undefined
    readonly userInfoUrl?: string | undefined
    readonly clientId?: string | undefined
    readonly clientSecret?: string | undefined
    /** Defaults to `openid email profile`. */
    readonly scopes?: readonly string[] | undefined

    // ── SAML 2.0 ────────────────────────────────────────────────────────────
    /** IdP metadata URL (optional at runtime when the explicit IdP fields are populated). */
    readonly metadataUrl?: string | undefined
    readonly idpEntityId?: string | undefined
    readonly idpSsoUrl?: string | undefined
    readonly idpSloUrl?: string | undefined
    /** Primary IdP signing certificate (PEM). */
    readonly idpCertificatePem?: string | undefined
    /** Additional IdP signing certificates for rotation (PEM). */
    readonly idpCertificates?: readonly string[] | undefined
    /** Explicit SP entity id; absent uses `urn:deployer:sso:sp:<providerId>`. */
    readonly spEntityId?: string | undefined
    /** ACS URL derived from the public API base URL; absent is derived from the live Better Auth base URL. */
    readonly acsUrl?: string | undefined
    readonly nameIdFormat?: string | undefined
    /** Local attribute (`email`, `name`, `groups`) → SAML Attribute Name. */
    readonly attributeMapping?: Readonly<Record<string, string>> | undefined
    readonly signRequests?: boolean | undefined
    readonly spPrivateKey?: string | undefined
    /** Default true: the assertion must carry a valid XML-DSig signature. */
    readonly wantAssertionsSigned?: boolean | undefined
    /** Default false: a signed response can be required independently. */
    readonly wantResponseSigned?: boolean | undefined

    // ── shared routing / mapping ────────────────────────────────────────────
    /** The claim that carries group memberships (`groups`, `roles`, `cognito:groups`, …). */
    readonly groupClaim?: string | undefined
    /** Claim value → platform role. */
    readonly roleMappings?: readonly SsoRoleMapping[] | undefined
    /** The role a JIT account gets when no mapping matches. Absent means the schema default (`user`). */
    readonly defaultRole?: string | undefined
    /**
     * Email domains this provider is allowed to authenticate. Empty/absent means "any domain", which is only safe for a
     * single-provider deployment; the identity service refuses an unrestricted provider once a second one exists.
     */
    readonly emailDomains?: readonly string[] | undefined
    /** Create an account on first sign-in. Defaults to true; a provider set to false refuses unknown emails. */
    readonly jitProvisioning?: boolean | undefined
    /**
     * Refuse a sign-in when the IdP did not explicitly mark the email verified. Absent/false keeps the account
     * unverified instead of forcing `emailVerified: true`; SAML assertions validated by signature are trusted verified.
     */
    readonly requireVerifiedEmail?: boolean | undefined
}

/** A provider the auth factory registers. */
export type SsoProviderConfig = SsoProviderShape

/** What a sign-in screen may know: no discovery URL, no client id, no secret. */
export interface SsoProviderSummary {
    readonly providerId: string
    readonly name: string
    readonly kind: SsoProviderKind
    readonly emailDomains: readonly string[]
}

/** Extract the public half of a provider list, in a stable order. */
export function summarizeSsoProviders(
    providers: readonly SsoProviderConfig[]
): SsoProviderSummary[] {
    return providers
        .map((provider) => ({
            providerId: provider.providerId,
            name: provider.name,
            kind: provider.kind ?? 'oidc',
            emailDomains: [...(provider.emailDomains ?? [])],
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
}

/** The default scopes: OIDC needs `openid` for the id token, and every IdP emits `email`/`profile`. */
export const DEFAULT_SSO_SCOPES = ['openid', 'email', 'profile'] as const
