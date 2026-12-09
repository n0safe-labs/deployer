import {
    credentialRoleOfMetadata,
    credentialScopeOfMetadata,
    permissionsOfStatement,
} from '@deployer/auth/authz'

/** Turn a catalogue permission list (`"service:deploy"`) into Better Auth's statement map (`{ service: ['deploy'] }`). */
export function statementOfScopes(
    scopes: readonly string[]
): Record<string, string[]> {
    const statement: Record<string, string[]> = {}
    for (const scope of scopes) {
        const separator = scope.indexOf(':')
        if (separator <= 0) continue
        const resource = scope.slice(0, separator)
        const action = scope.slice(separator + 1)
        if (action === '') continue
        const actions = statement[resource] ?? []
        if (!actions.includes(action)) actions.push(action)
        statement[resource] = actions
    }
    return statement
}

/** The flat catalogue strings a stored statement map stands for. */
export function scopesOfStatement(value: unknown): string[] {
    return permissionsOfStatement(value)
}

/**
 * The capability ceiling stored on the key, or null for a row minted before ceilings existed.
 *
 * The reader lives in `@deployer/auth/authz` so the session resolver, the claim and the identity service cannot drift on
 * what the metadata means; this is the identity-side name for the same fact.
 */
export function credentialRoleOf(metadata: unknown): string | null {
    return credentialRoleOfMetadata(metadata)
}

/**
 * The resource label a credential was minted for.
 *
 * The `apikey` COLUMNS are the source of truth once they exist; this reader is
 * for the metadata copy written at mint time and for a row created before the
 * columns were added, which reads as a platform key.
 */
export function credentialScopeOf(metadata: unknown): {
    type: 'platform' | 'project' | 'environment'
    projectId: string | null
    environmentId: string | null
} {
    const scope = credentialScopeOfMetadata(metadata)
    return scope.type === 'platform'
        ? { type: 'platform', projectId: null, environmentId: null }
        : scope.type === 'project'
          ? { type: 'project', projectId: scope.projectId, environmentId: null }
          : {
                type: 'environment',
                projectId: scope.projectId,
                environmentId: scope.environmentId,
            }
}
