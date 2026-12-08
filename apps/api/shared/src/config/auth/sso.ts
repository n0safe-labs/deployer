import { Logger } from '@nestjs/common'
import { eq } from 'drizzle-orm'

import { openSsoSecret, type SsoProviderConfig } from '@deployer/auth/server'
import { ssoProviders } from '@deployer/nest-schema/global/identity/sso'

import type { AnyRelations } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

const logger = new Logger('SsoProviders')

/**
 * Read the enabled SSO/OIDC providers for the auth runtime (`SEC-080`).
 *
 * Better Auth resolves `socialProviders` while initializing, before a request can query the database, so this runs in the
 * async module factory that builds the instance. A row whose sealed secret cannot be opened is SKIPPED and logged: one
 * rotated-away provider must not take password/passkey sign-in down with it.
 */
export async function loadSsoProviders<TSchema extends AnyRelations>(
    database: NodePgDatabase<TSchema>,
    platformSecret: string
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
                clientSecret: openSsoSecret(
                    platformSecret,
                    row.clientSecretSealed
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
                `SSO provider "${row.providerId}" was skipped: its sealed client secret cannot be opened with this node's platform secret`
            )
        }
    }
    return providers
}
