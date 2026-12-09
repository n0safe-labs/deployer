/**
 * The default scope for a newly minted API key.
 *
 * Least privilege first: an environment key is narrower than a project key, which is narrower
 * than a platform key. The screen starts from the narrowest scope the person can actually choose,
 * so a hurried mint does not default to the whole account.
 */

export type KeyScopeType = 'platform' | 'project' | 'environment'

export type KeyScopeDefault =
    | { readonly type: 'platform'; readonly projectId: null }
    | { readonly type: 'project'; readonly projectId: string }
    | { readonly type: 'environment'; readonly projectId: string }

export interface KeyScopeProject {
    readonly id: string
    /** How many environments the project has, as the project list reports it. */
    readonly environments: number
}

/**
 * `environment` when some project has an environment to bind to, otherwise `project` when any
 * project exists, otherwise `platform`. No catalogue or name is invented.
 */
export function defaultKeyScope(
    projects: readonly KeyScopeProject[]
): KeyScopeDefault {
    const withEnvironment = projects.find((project) => project.environments > 0)
    if (withEnvironment !== undefined) {
        return { type: 'environment', projectId: withEnvironment.id }
    }
    const first = projects[0]
    if (first !== undefined) {
        return { type: 'project', projectId: first.id }
    }
    return { type: 'platform', projectId: null }
}

/** A short label for a scope when the read supplied no name; never a guessed name. */
export function scopeIdLabel(
    kind: 'project' | 'environment',
    id: string | null
): string {
    if (id === null || id === '') {
        return kind === 'project' ? 'Project' : 'Environment'
    }
    return `${kind === 'project' ? 'Project' : 'Environment'} ${id.slice(0, 8)}`
}
