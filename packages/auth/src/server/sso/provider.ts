import { genericOAuth } from 'better-auth/plugins/generic-oauth'

import {
    emailAllowedForProvider,
    mapSsoProfile,
    scopesForProvider,
    type SsoProfile,
} from './mapping'
import type { SsoProviderConfig } from './types'

/**
 * Turn configured providers into Better Auth's generic OAuth plugin (`SEC-080`).
 *
 * ── WHY GENERIC OAUTH, NOT A PROVIDER PACKAGE ───────────────────────────────
 * Enterprise IdPs are configured, not compiled: Okta, Entra ID, Keycloak, Authentik and a customer's own OIDC issuer
 * are all discovery documents with a client id and secret. `genericOAuth` registers each one as a first-class social
 * provider, so `signIn.social({ provider })`, the callback route, account linking, id-token verification and PKCE are
 * Better Auth's, not a second OAuth implementation.
 *
 * ── WHY THE PROFILE MAPPER CAN REFUSE ───────────────────────────────────────
 * `mapProfileToUser` is the only place the IdP's claims are available before an account is created or linked, so the
 * email-domain gate and the role mapping live here. Throwing from it fails the sign-in with a message the person can
 * act on; returning a role stamps it on the account Better Auth creates (JIT).
 *
 * ── WHY `overrideUserInfo` IS PER PROVIDER ──────────────────────────────────
 * Role/group claims must re-apply when a person signs in again (a removed group is a demotion), which is what
 * `overrideUserInfo` does. It is enabled only when the provider actually maps claims; a provider with no mapping must
 * not rewrite a locally administered display name on every sign-in.
 */

/** A discovery/authorization endpoint must be an absolute https URL without embedded credentials. */
export function assertSsoEndpointUrl(raw: string, field: string): URL {
    let url: URL
    try {
        url = new URL(raw)
    } catch {
        throw new Error(`${field} is not a valid URL`)
    }
    if (url.protocol !== 'https:') {
        throw new Error(`${field} must use https`)
    }
    if (url.username !== '' || url.password !== '') {
        throw new Error(`${field} must not embed credentials`)
    }
    return url
}

/**
 * Validate the provider before it reaches the plugin.
 *
 * A provider with neither a discovery document nor a full manual endpoint pair cannot complete a flow, and registering
 * it would put a button on the sign-in screen that always fails. Fail at boot (or at save time) instead.
 */
export function assertSsoProvider(provider: SsoProviderConfig): void {
    if (!/^[a-z][a-z0-9_-]{1,31}$/.test(provider.providerId)) {
        throw new Error(
            `SSO provider id "${provider.providerId}" must be a lowercase slug (2-32 chars)`
        )
    }
    if (provider.clientId.trim() === '') {
        throw new Error(
            `SSO provider "${provider.providerId}" has no client id`
        )
    }
    if (provider.clientSecret.trim() === '') {
        throw new Error(
            `SSO provider "${provider.providerId}" has no client secret`
        )
    }
    if (provider.discoveryUrl !== undefined) {
        assertSsoEndpointUrl(provider.discoveryUrl, 'discoveryUrl')
    }
    if (provider.authorizationUrl !== undefined) {
        assertSsoEndpointUrl(provider.authorizationUrl, 'authorizationUrl')
    }
    if (provider.tokenUrl !== undefined) {
        assertSsoEndpointUrl(provider.tokenUrl, 'tokenUrl')
    }
    if (provider.userInfoUrl !== undefined) {
        assertSsoEndpointUrl(provider.userInfoUrl, 'userInfoUrl')
    }
    if (
        provider.discoveryUrl === undefined &&
        (provider.authorizationUrl === undefined ||
            provider.tokenUrl === undefined)
    ) {
        throw new Error(
            `SSO provider "${provider.providerId}" needs a discoveryUrl or both authorizationUrl and tokenUrl`
        )
    }
    for (const domain of provider.emailDomains ?? []) {
        if (
            !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(
                domain.replace(/^@/, '')
            )
        ) {
            throw new Error(
                `SSO provider "${provider.providerId}" has an invalid email domain "${domain}"`
            )
        }
    }
}

/** The plugin's config for one provider, with the platform's security defaults applied. */
export function genericOAuthConfigFor(provider: SsoProviderConfig) {
    assertSsoProvider(provider)
    const mapsRoles =
        (provider.roleMappings !== undefined &&
            provider.roleMappings.length > 0) ||
        provider.defaultRole !== undefined

    return {
        providerId: provider.providerId,
        name: provider.name,
        ...(provider.discoveryUrl === undefined
            ? {}
            : { discoveryUrl: provider.discoveryUrl }),
        ...(provider.authorizationUrl === undefined
            ? {}
            : { authorizationUrl: provider.authorizationUrl }),
        ...(provider.tokenUrl === undefined
            ? {}
            : { tokenUrl: provider.tokenUrl }),
        ...(provider.userInfoUrl === undefined
            ? {}
            : { userInfoUrl: provider.userInfoUrl }),
        clientId: provider.clientId,
        clientSecret: provider.clientSecret,
        scopes: scopesForProvider(provider.scopes),
        // PKCE is the default in Better Auth 1.7; stated so a future default flip cannot silently lower it.
        pkce: true,
        // An OIDC provider advertises signing algorithms, and generic-oauth then verifies the id token against its JWKS.
        // Requiring that verification keeps a discovery outage from downgrading to "decode without checking".
        ...(provider.discoveryUrl === undefined
            ? {}
            : { requireIdTokenVerification: true }),
        // A provider may be JIT or pre-provisioned. `disableSignUp` is positive, so it is derived, never left implicit.
        disableSignUp: provider.jitProvisioning === false,
        // Only a provider that maps claims rewrites the local user on every sign-in.
        ...(mapsRoles ? { overrideUserInfo: true } : {}),
        mapProfileToUser: (profile: SsoProfile) => {
            const mapped = mapSsoProfile(provider, profile)
            return {
                email: mapped.email,
                name: mapped.name,
                emailVerified: mapped.emailVerified,
                ...(mapped.image === undefined ? {} : { image: mapped.image }),
                ...(mapped.role === undefined ? {} : { role: mapped.role }),
            }
        },
    }
}

/**
 * The plugin for every enabled provider.
 *
 * `genericOAuth` takes a static list because Better Auth resolves `socialProviders` during `init`, before a request can
 * read the database — so the identity service loads and decrypts the enabled rows at boot and passes them here. A save
 * in the settings screen therefore takes effect on the next restart, which the screen states.
 */
export function buildSsoPlugin(providers: readonly SsoProviderConfig[]) {
    const seen = new Set<string>()
    const configs = providers.map((provider) => {
        if (seen.has(provider.providerId)) {
            throw new Error(
                `Duplicate SSO provider id "${provider.providerId}"`
            )
        }
        seen.add(provider.providerId)
        return genericOAuthConfigFor(provider)
    })
    return genericOAuth({ config: configs })
}

/** Is this provider allowed to sign in this email? Exposed for the sign-in screen's provider picker. */
export function providerAcceptsEmail(
    provider: SsoProviderConfig,
    email: string
): boolean {
    return emailAllowedForProvider(
        email.trim().toLowerCase(),
        provider.emailDomains
    )
}
