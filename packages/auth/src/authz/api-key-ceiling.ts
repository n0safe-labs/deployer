import { platformRoleRank } from './hierarchy'

/**
 * The role an API-key session may hold (`AUTH-056`).
 *
 * Better Auth's api-key plugin turns a key into a session for the key's OWNER, so role checks would see the owner's
 * role: a key minted as `viewer` by a `superAdmin` used to authenticate as `superAdmin`. The key row records its
 * ceiling (`metadata.credentialRole`, written by the identity service), so the session's user is downgraded to that
 * role when it ranks below the owner's.
 *
 * A key with no recorded ceiling (a row minted before ceilings existed) is capped at the default role, never the
 * owner's: the direction that cannot widen authority.
 *
 * `null` means "leave the owner's role", which is the only case where the cap cannot lower it.
 */
export function cappedApiKeyRole(
    ownerRole: string | null,
    keyRole: string | null
): string | null {
    const cap = keyRole ?? 'user'
    return platformRoleRank(cap) < platformRoleRank(ownerRole) ? cap : null
}
