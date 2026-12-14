import { platformRoleRank } from '../hierarchy/hierarchy'

import {
    credentialScopeCovers,
    type Ceiling,
    type CredentialConstraint,
    type CredentialScope,
} from '../actor/actor'

import { isPermission, type Permission } from '../definition'
import type { Scope } from '../types'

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

/** The scope recorded in `apikey.metadata.credentialScope`, or the platform when absent (a pre-scope row). */
export function credentialScopeOfMetadata(metadata: unknown): CredentialScope {
    if (typeof metadata !== 'object' || metadata === null) {
        return { type: 'platform' }
    }
    if (!('credentialScope' in metadata)) return { type: 'platform' }
    const raw = metadata.credentialScope
    if (typeof raw !== 'object' || raw === null) return { type: 'platform' }
    const scope = raw as Record<string, unknown>
    const type =
        scope.type === 'project' || scope.type === 'environment'
            ? scope.type
            : 'platform'
    const projectId =
        typeof scope.projectId === 'string' && scope.projectId.length > 0
            ? scope.projectId
            : null
    const environmentId =
        typeof scope.environmentId === 'string' &&
        scope.environmentId.length > 0
            ? scope.environmentId
            : null
    if (type === 'project' && projectId !== null) {
        return { type, projectId }
    }
    if (
        type === 'environment' &&
        projectId !== null &&
        environmentId !== null
    ) {
        return { type, projectId, environmentId }
    }
    // A malformed label is a platform key: the shape cannot narrow anything it cannot name.
    return { type: 'platform' }
}

/** The ceiling role recorded in `apikey.metadata.credentialRole`, or null for a legacy row. */
export function credentialRoleOfMetadata(metadata: unknown): string | null {
    if (typeof metadata !== 'object' || metadata === null) return null
    if (!('credentialRole' in metadata)) return null
    const role = metadata.credentialRole
    return typeof role === 'string' && role.length > 0 ? role : null
}

/**
 * The flat catalogue strings a stored Better Auth statement map stands for (`{ project: ['read'] }` ->
 * `['project:read']`).
 *
 * The `apikey.permissions` column stores the statement map, so every reader of the key's recorded set has to flatten it
 * the same way. One function is what keeps the session resolver and the identity list from disagreeing.
 */
export function permissionsOfStatement(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.filter(
            (permission): permission is string => typeof permission === 'string'
        )
    }
    if (typeof value !== 'object' || value === null) return []
    const permissions: string[] = []
    for (const [resource, actions] of Object.entries(
        value as Record<string, unknown>
    )) {
        if (!Array.isArray(actions)) continue
        for (const action of actions) {
            if (typeof action === 'string') {
                permissions.push(`${resource}:${action}`)
            }
        }
    }
    return permissions
}

/**
 * The credential a key row carries: its role ceiling, its resource scope and the permission set it RECORDED.
 *
 * `permissions` are the catalogue strings the identity service wrote from the role at mint time. Unknown strings are
 * dropped so a stale or hand-edited row can only narrow the set; `isPermission` is the same predicate the gate uses.
 */
export function apiKeyCredential(input: {
    readonly metadata: unknown
    readonly permissions: readonly string[]
}): CredentialConstraint {
    const permissions: Permission[] = input.permissions.filter(
        (permission): permission is Permission => isPermission(permission)
    )
    return {
        role: credentialRoleOfMetadata(input.metadata),
        scope: credentialScopeOfMetadata(input.metadata),
        permissions,
    }
}

/**
 * The same credential as a `Ceiling`, for the verifier path (`AUTH-061`).
 *
 * The scope half is expressed as the allowed `Scope`s: a project key is allowed at its project, an environment key at
 * its environment, and a platform key anywhere. The exact matching (including environment ids a bare `Scope` cannot
 * name) stays in `credentialScopeCovers`, which the access-policy seam calls.
 */
export function credentialCeilingOf(credential: CredentialConstraint): Ceiling {
    return {
        kind: 'scoped',
        permissions: credential.permissions,
        ...(credential.scope.type === 'platform'
            ? {}
            : credential.scope.type === 'project'
              ? {
                    scopes: [
                        { kind: 'project', id: credential.scope.projectId },
                    ],
                }
              : {
                    scopes: [
                        {
                            kind: 'environment',
                            id: credential.scope.environmentId,
                        },
                    ],
                }),
    }
}

/**
 * Whether a request may rely on the credential at this scope and permission.
 *
 * Kept as one function so the token verifier, the session middleware and the policy store answer the same question the
 * same way: scope first, then the recorded permission set.
 */
export function credentialAllows(input: {
    readonly credential: CredentialConstraint
    readonly permission: Permission
    readonly scope: Scope
}): boolean {
    if (!credentialScopeCovers(input.credential.scope, input.scope)) {
        return false
    }
    return (
        input.credential.permissions === undefined ||
        input.credential.permissions.includes(input.permission)
    )
}
