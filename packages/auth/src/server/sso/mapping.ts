import {
    DEFAULT_SSO_SCOPES,
    type SsoProviderConfig,
    type SsoRoleMapping,
} from './types'

/**
 * Claim → platform role mapping, and the email-domain gate (`SEC-080`).
 *
 * Everything here is pure: the decisions an SSO sign-in makes must be testable without an IdP, a session or a running
 * Better Auth instance. The caller supplies the claims; this module answers "which role" and "may this person in".
 */

/** A claim value may be a string, an array of strings, or a comma/space separated string. */
export function claimValues(value: unknown): string[] {
    if (typeof value === 'string') {
        return value
            .split(/[\s,]+/)
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0)
    }
    if (Array.isArray(value)) {
        return value.flatMap((entry) => claimValues(entry))
    }
    if (value !== null && typeof value === 'object') {
        // Some IdPs nest groups as `{ groups: [...] }` or `{ value: "..." }`.
        if ('groups' in value) return claimValues(value.groups)
        if ('value' in value) return claimValues(value.value)
    }
    return []
}

/** Lowercase and drop a leading `@`, so `Example.com` and `@example.com` are the same rule. */
export function normalizeEmailDomain(domain: string): string {
    return domain.trim().toLowerCase().replace(/^@/, '')
}

/**
 * Whether the provider is authoritative for the account's platform role.
 *
 * A provider with group mappings or a default role defines the role on EVERY sign-in (including a demotion back to
 * `user` when a group disappears). A provider with neither says nothing about roles and must not rewrite a locally
 * administered role.
 */
export function ssoRoleAuthority(provider: SsoProviderConfig): boolean {
    return (
        (provider.roleMappings !== undefined &&
            provider.roleMappings.length > 0) ||
        provider.defaultRole !== undefined
    )
}

/** `user@example.com` is in `example.com`; the comparison is case-insensitive and exact (no suffix matching). */
export function emailAllowedForProvider(
    email: string,
    domains: readonly string[] | undefined
): boolean {
    if (domains === undefined || domains.length === 0) return true
    const at = email.lastIndexOf('@')
    if (at < 0) return false
    const domain = normalizeEmailDomain(email.slice(at + 1))
    return domains.some((allowed) => normalizeEmailDomain(allowed) === domain)
}

/**
 * The provider that should handle this email, or `null`.
 *
 * Domain routing is deliberately explicit: a provider with domains wins only for those domains, and a provider with NO
 * domains is the catch-all for everything else. Two catch-alls is ambiguous configuration and answers the first one (the
 * identity service refuses to save the second). Exact domain matching, never a suffix: `example.com` must not match
 * `evil-example.com`.
 */
export function providerForEmail(
    providers: readonly SsoProviderConfig[],
    email: string
): SsoProviderConfig | null {
    const normalized = email.trim().toLowerCase()
    for (const provider of providers) {
        if (emailAllowedForProvider(normalized, provider.emailDomains)) {
            if (
                provider.emailDomains !== undefined &&
                provider.emailDomains.length > 0
            ) {
                return provider
            }
        }
    }
    return (
        providers.find(
            (provider) =>
                provider.emailDomains === undefined ||
                provider.emailDomains.length === 0
        ) ?? null
    )
}

/**
 * The role a mapped claim grants. First matching rule wins; otherwise the provider's default role; otherwise `null`
 * (leave the account's current role alone — a role the IdP says nothing about is not a demotion).
 */
export function resolveSsoRole(
    groups: readonly string[],
    mappings: readonly SsoRoleMapping[] | undefined,
    defaultRole: string | undefined
): string | null {
    if (mappings !== undefined) {
        const granted = new Set(groups)
        for (const mapping of mappings) {
            if (granted.has(mapping.value)) return mapping.role
        }
    }
    return defaultRole ?? null
}

/** Why an SSO sign-in was refused. The message is safe to show a person; it never echoes the token or claim bag. */
export class SsoSignInRefused extends Error {
    readonly code:
        | 'email_missing'
        | 'email_unverified'
        | 'domain_not_allowed'
        | 'provisioning_disabled'

    constructor(code: SsoSignInRefused['code'], message: string) {
        super(message)
        this.name = 'SsoSignInRefused'
        this.code = code
    }
}

export interface SsoProfile {
    readonly email?: unknown
    readonly emailVerified?: unknown
    readonly name?: unknown
    readonly image?: unknown
    readonly [claim: string]: unknown
}

/** What a mapped profile contributes to the local account. */
export interface SsoProfileResult {
    readonly email: string
    readonly name: string
    readonly emailVerified: boolean
    readonly image: string | undefined
    /**
     * Absent when the provider has no role authority: Better Auth then leaves the account's role untouched. When the
     * provider maps roles and nothing matches, this is `defaultRole ?? 'user'` so a removed group demotes the account.
     */
    readonly role?: string
    /** The claim values that produced the role, for an audit row. Never the whole profile. */
    readonly matchedGroups: readonly string[]
}

/**
 * Decide whether a profile may become/continue a local account and which role it holds.
 *
 * `emailVerified` is copied from the IdP's explicit claim, never forced true: a missing or false claim leaves the
 * account unverified unless the provider sets `requireVerifiedEmail`, in which case the sign-in is refused with the
 * typed `email_unverified` refusal. A validated SAML assertion is trusted because the assertion itself was signed; its
 * caller passes `emailVerified: true` only after signature, time, Audience and Recipient checks.
 *
 * When the provider is authoritative for roles (mappings/defaultRole), no matching group demotes the next sign-in to
 * `defaultRole` or the baseline `user` role instead of leaving a stale high role behind.
 */
export function mapSsoProfile(
    provider: SsoProviderConfig,
    profile: SsoProfile
): SsoProfileResult {
    const email =
        typeof profile.email === 'string'
            ? profile.email.trim().toLowerCase()
            : ''
    if (email === '') {
        throw new SsoSignInRefused(
            'email_missing',
            'The identity provider did not return an email address.'
        )
    }
    const emailVerified = profile.emailVerified === true
    if (!emailVerified && provider.requireVerifiedEmail === true) {
        throw new SsoSignInRefused(
            'email_unverified',
            'The identity provider has not verified this email address.'
        )
    }
    if (!emailAllowedForProvider(email, provider.emailDomains)) {
        throw new SsoSignInRefused(
            'domain_not_allowed',
            `This identity provider cannot sign in ${email}.`
        )
    }

    const claimName = provider.groupClaim ?? 'groups'
    const groups = claimValues(profile[claimName])
    const resolvedRole = resolveSsoRole(
        groups,
        provider.roleMappings,
        provider.defaultRole
    )
    const role = resolvedRole ?? (ssoRoleAuthority(provider) ? 'user' : null)

    const name =
        typeof profile.name === 'string' && profile.name.trim() !== ''
            ? profile.name.trim()
            : email.slice(0, email.lastIndexOf('@'))

    return {
        email,
        name,
        emailVerified,
        image: typeof profile.image === 'string' ? profile.image : undefined,
        ...(role === null ? {} : { role }),
        matchedGroups: groups,
    }
}

/** The scopes a provider requests: the operator's list or the OIDC defaults, always including `openid`. */
export function scopesForProvider(
    scopes: readonly string[] | undefined
): string[] {
    const merged = [...(scopes ?? DEFAULT_SSO_SCOPES)]
    if (!merged.includes('openid')) merged.unshift('openid')
    return merged
}
