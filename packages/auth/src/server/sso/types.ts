/**
 * Enterprise identity (`SEC-080`): one SSO/OIDC provider as an administrator configures it.
 *
 * The platform stores providers as rows (the identity service owns them), but the auth runtime needs them at BOOT: the
 * generic OAuth plugin registers each provider as a first-class social provider, and Better Auth resolves
 * `signIn.social({ provider })` from that static list. This type is the boundary between the row and the plugin, so the
 * mapping rules live in one place instead of in the settings screen and in the auth factory.
 *
 * ── SECRETS ─────────────────────────────────────────────────────────────────
 * `clientSecret` is the ONE plaintext field. It is never stored: the identity service seals it with
 * {@link sealSsoSecret} and opens it only when it hands the provider list to the factory. Nothing here is logged, and
 * `describeSsoProvider` exists so a screen can show a provider without ever touching the secret.
 */

/** One group/role claim value → platform role. First match wins; an explicit mapping beats the default. */
export interface SsoRoleMapping {
    /** The claim value (a group id, a group name, a role name — whatever the IdP emits). */
    readonly value: string
    /** A platform role slug (`viewer`, `operator`, `admin`, …). Validated against the role catalogue where it is written. */
    readonly role: string
}

/** The fields every provider needs, before a template decides the endpoints. */
export interface SsoProviderShape {
    /** Stable slug, also the Better Auth `providerId` and the `signIn.social` key. Unique across providers. */
    readonly providerId: string
    /** What the sign-in button says. */
    readonly name: string
    /** OIDC discovery document (`https://idp.example.com/.well-known/openid-configuration`). Preferred over manual endpoints. */
    readonly discoveryUrl?: string | undefined
    /** Manual endpoints, used when a provider has no discovery document or an administrator pins them. */
    readonly authorizationUrl?: string | undefined
    readonly tokenUrl?: string | undefined
    readonly userInfoUrl?: string | undefined
    readonly clientId: string
    readonly clientSecret: string
    /** Defaults to `openid email profile`. */
    readonly scopes?: readonly string[] | undefined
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
}

/** A provider the auth factory registers. */
export type SsoProviderConfig = SsoProviderShape

/** What a sign-in screen may know: no discovery URL, no client id, no secret. */
export interface SsoProviderSummary {
    readonly providerId: string
    readonly name: string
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
            emailDomains: [...(provider.emailDomains ?? [])],
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
}

/** The default scopes: OIDC needs `openid` for the id token, and every IdP emits `email`/`profile`. */
export const DEFAULT_SSO_SCOPES = ['openid', 'email', 'profile'] as const
