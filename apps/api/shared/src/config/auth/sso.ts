import { Logger } from '@nestjs/common'
import { eq } from 'drizzle-orm'

import {
    openSsoSecret,
    SsoSecretUnreadable,
    type SsoProviderConfig,
} from '@deployer/auth/server'
import { ssoProviders } from '@deployer/schema/global/identity/sso'

import { openLegacySsoSecret } from './sso-legacy'

import type { AuthDatabase } from './database'

const logger = new Logger('SsoProviders')

export type SsoSecretKeys = {
    /** `sso` purpose ring (current + previous): envelopes sealed with the SSO purpose key. */
    readonly sso: readonly string[]
    /** `session` purpose ring: current v2 envelopes were sealed with session purpose material. */
    readonly session: readonly string[]
    /** `sso-legacy` projection keys: pre-v2 envelopes sealed with the raw root secret. */
    readonly legacy: readonly string[]
}

/**
 * Open an SSO client secret, trying the sso purpose keys, then the session purpose ring, then the documented
 * legacy compatibility key. The first envelope that authenticates wins; no key or value is logged or leaked.
 */
export function openSsoSecretWithKeys(
    sealed: string,
    keys: SsoSecretKeys
): string {
    for (const key of keys.sso) {
        try {
            return openSsoSecret(key, sealed)
        } catch {
            // try the next candidate
        }
    }
    for (const key of keys.session) {
        try {
            return openSsoSecret(key, sealed)
        } catch {
            // try the next candidate
        }
    }
    for (const key of keys.legacy) {
        try {
            return openLegacySsoSecret(key, sealed)
        } catch {
            // try the next candidate
        }
    }
    throw new SsoSecretUnreadable('cannot open with available keys')
}

/**
 * Read the enabled SSO/OIDC providers for the auth runtime (`SEC-080`).
 *
 * Better Auth resolves `socialProviders` while initializing, before a request can query the database, so this runs in the
 * async module factory that builds the instance. A row whose sealed secret cannot be opened is SKIPPED and logged: one
 * rotated-away provider must not take password/passkey sign-in down with it.
 */
export async function loadSsoProviders(
    database: AuthDatabase,
    keys: SsoSecretKeys
): Promise<SsoProviderConfig[]> {
    let rows: (typeof ssoProviders.$inferSelect)[]
    try {
        rows = await database
            .select()
            .from(ssoProviders)
            .where(eq(ssoProviders.enabled, true))
    } catch {
        // The table may not exist yet (an install upgrading from before 0103, or a setup run that has not migrated):
        // SSO is an optional door, so an unreadable catalogue must not stop password/passkey sign-in from starting.
        logger.warn(
            'SSO providers could not be read; continuing without SSO (has migration 0103 been applied?)'
        )
        return []
    }

    const providers: SsoProviderConfig[] = []
    for (const row of rows) {
        try {
            providers.push({
                providerId: row.providerId,
                name: row.name,
                ...(row.discoveryUrl === null
                    ? {}
                    : { discoveryUrl: row.discoveryUrl }),
                ...(row.authorizationUrl === null
                    ? {}
                    : { authorizationUrl: row.authorizationUrl }),
                ...(row.tokenUrl === null ? {} : { tokenUrl: row.tokenUrl }),
                ...(row.userInfoUrl === null
                    ? {}
                    : { userInfoUrl: row.userInfoUrl }),
                clientId: row.clientId,
                clientSecret: openSsoSecretWithKeys(
                    row.clientSecretSealed,
                    keys
                ),
                scopes: row.scopes,
                emailDomains: row.emailDomains,
                groupClaim: row.groupClaim,
                roleMappings: row.roleMappings,
                ...(row.defaultRole === null
                    ? {}
                    : { defaultRole: row.defaultRole }),
                jitProvisioning: row.jitProvisioning,
            })
        } catch {
            logger.warn(
                `SSO provider "${row.providerId}" was skipped: its sealed client secret cannot be opened with available keys`
            )
        }
    }
    return providers
}
