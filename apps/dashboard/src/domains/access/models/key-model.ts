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

/** The scope a create-key payload carries, as the BFF contract discriminates it. */
export type CreateKeyScope =
    | { readonly type: 'platform' }
    | { readonly type: 'project'; readonly projectId: string }
    | {
          readonly type: 'environment'
          readonly projectId: string
          readonly environmentId: string
      }

/** What minting a key sends: the name, the role ceiling, the lifetime, the scope and any IP allowlist. */
export interface CreateKeyPayload {
    readonly name: string
    readonly role: string
    readonly expiresInDays: number
    readonly scope: CreateKeyScope
    readonly ipAllowlist: string[]
}

/** The most entries the identity allowlist accepts; the server still validates each address. */
export const MAX_KEY_ALLOWLIST_ENTRIES = 64

/**
 * Split an operator's allowlist text into entries: commas, whitespace and newlines separate values.
 * Empty chunks and duplicate entries are dropped, and the server's 64-entry cap is applied here so
 * a long paste does not fail as one opaque validation error. Canonicalization stays with identity.
 */
export function parseAllowlistInput(value: string): string[] {
    const entries = value
        .split(/[\s,]+/u)
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
    return [...new Set(entries)].slice(0, MAX_KEY_ALLOWLIST_ENTRIES)
}

/** The fields a rotate request sends; absent allowlist preserves the old key's list. */
export interface RotateKeyPayload {
    readonly expiresInDays?: number
    readonly overlapHours?: number
    readonly ipAllowlist?: string[]
}

/** Build a rotate body from the sheet's optional override text. */
export function buildRotateKeyPayload(input: {
    readonly allowlistInput: string
    readonly expiresInDays?: number
    readonly overlapHours?: number
}): RotateKeyPayload {
    return {
        ...(input.expiresInDays === undefined
            ? {}
            : { expiresInDays: input.expiresInDays }),
        ...(input.overlapHours === undefined
            ? {}
            : { overlapHours: input.overlapHours }),
        ipAllowlist: parseAllowlistInput(input.allowlistInput),
    }
}

/**
 * The payload the create-key sheet submits, built in one pure place so the
 * contract is testable without rendering the sheet. Behaviour is verbatim
 * what the sheet used to build inline: the name is trimmed, an unchosen
 * role falls back to the lowest-ranked offer, an unresolvable expiry preset
 * falls back to the service cap, and the scope is the explicit choice.
 */
export function buildCreateKeyPayload(input: {
    readonly name: string
    readonly role: string
    readonly defaultRole: string
    /** Days from the chosen expiry preset; `undefined` when none resolved. */
    readonly expiryDays: number | undefined
    readonly maxExpiryDays: number
    readonly scopeType: KeyScopeType
    readonly projectId: string
    readonly environmentId: string
    /** Parsed or raw allowlist entries; absent means no IP restriction. */
    readonly ipAllowlist?: readonly string[] | undefined
}): CreateKeyPayload {
    return {
        name: input.name.trim(),
        role: input.role || input.defaultRole,
        expiresInDays: input.expiryDays ?? input.maxExpiryDays,
        scope:
            input.scopeType === 'platform'
                ? { type: 'platform' }
                : input.scopeType === 'project'
                  ? { type: 'project', projectId: input.projectId }
                  : {
                        type: 'environment',
                        projectId: input.projectId,
                        environmentId: input.environmentId,
                    },
        ipAllowlist: [...(input.ipAllowlist ?? [])],
    }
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
