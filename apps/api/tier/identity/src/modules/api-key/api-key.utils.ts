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
    if (value === null || typeof value !== 'object') return []
    const scopes: string[] = []
    for (const [resource, actions] of Object.entries(
        value as Record<string, unknown>
    )) {
        if (!Array.isArray(actions)) continue
        for (const action of actions) {
            if (typeof action === 'string') scopes.push(`${resource}:${action}`)
        }
    }
    return scopes
}

/** The capability ceiling stored on the key, or null for a row minted before ceilings existed. */
export function credentialRoleOf(metadata: unknown): string | null {
    if (typeof metadata !== 'object' || metadata === null) return null
    if (!('credentialRole' in metadata)) return null
    const role = metadata.credentialRole
    return typeof role === 'string' && role.length > 0 ? role : null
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
    if (typeof metadata !== 'object' || metadata === null) {
        return { type: 'platform', projectId: null, environmentId: null }
    }
    if (!('credentialScope' in metadata)) {
        return { type: 'platform', projectId: null, environmentId: null }
    }
    const raw = metadata.credentialScope
    if (typeof raw !== 'object' || raw === null) {
        return { type: 'platform', projectId: null, environmentId: null }
    }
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
    if (type === 'project' && projectId === null) {
        return { type: 'platform', projectId: null, environmentId: null }
    }
    if (type === 'environment' && environmentId === null) {
        return { type: 'platform', projectId: null, environmentId: null }
    }
    return { type, projectId, environmentId }
}
