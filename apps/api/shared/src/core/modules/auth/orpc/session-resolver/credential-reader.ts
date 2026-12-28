import { eq } from 'drizzle-orm'

import { apiKeyCredential, permissionsOfStatement } from '@deployer/auth/authz'
import {
    apikey,
    passkey,
    session as sessionTable,
} from '@deployer/schema/global/identity/index'

import type { AuthDatabase } from '../../../../../config/auth/database'
import type { SessionCredentialReader } from './session-resolver'
import type { SessionCredentialFacts } from '@deployer/auth/server'

/**
 * The credential reader for a host that owns the `apikey` and `passkey` tables.
 *
 * It answers the two facts the session itself cannot: the key row's recorded
 * role ceiling/scope/permissions (`AUTH-056`) and the account's ENROLLED second
 * factors (`AUTH-064`). A host with no such tables passes no reader at all and
 * the resolver falls back to Better Auth's own `twoFactorEnabled` column.
 */
const ORGANIZATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

function normalizedOrganizationId(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return ORGANIZATION_ID.test(trimmed) ? trimmed : null
}

export function createDbSessionCredentialReader(
    database: AuthDatabase
): SessionCredentialReader {
    return async ({ keyId, sessionId, userId, twoFactorEnabled }) => {
        // The ceiling the identity service recorded when the key was minted. A key
        // without one is legacy: `cappedApiKeyRole` caps it at the default role.
        const [keyRow] = await (keyId === null
            ? Promise.resolve([])
            : database
                  .select({
                      metadata: apikey.metadata,
                      permissions: apikey.permissions,
                      organizationId: apikey.organizationId,
                  })
                  .from(apikey)
                  .where(eq(apikey.id, keyId))
                  .limit(1))
        const browserSessionId =
            keyId === null &&
            typeof sessionId === 'string' &&
            sessionId.length > 0
                ? sessionId
                : null
        const [sessionRow] = await (browserSessionId === null
            ? Promise.resolve([])
            : database
                  .select({
                      activeOrganizationId: sessionTable.activeOrganizationId,
                  })
                  .from(sessionTable)
                  .where(eq(sessionTable.id, browserSessionId))
                  .limit(1))
        const [enrolledPasskey] = await database
            .select({ id: passkey.id })
            .from(passkey)
            .where(eq(passkey.userId, userId))
            .limit(1)

        const parse = (raw: unknown): unknown => {
            if (typeof raw !== 'string') return raw
            try {
                return JSON.parse(raw) as unknown
            } catch {
                return null
            }
        }

        const organizationId =
            keyId !== null
                ? normalizedOrganizationId(keyRow?.organizationId)
                : sessionId === undefined || sessionId === null
                  ? undefined
                  : normalizedOrganizationId(sessionRow?.activeOrganizationId)

        return {
            ...(keyRow === undefined
                ? {}
                : {
                      apiKey: apiKeyCredential({
                          metadata: parse(keyRow.metadata),
                          permissions: permissionsOfStatement(
                              parse(keyRow.permissions)
                          ),
                      }),
                  }),
            ...(organizationId === undefined ? {} : { organizationId }),
            mfa: {
                totp: twoFactorEnabled,
                passkey: enrolledPasskey !== undefined,
            },
        } satisfies SessionCredentialFacts
    }
}
