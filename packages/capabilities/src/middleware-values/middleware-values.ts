import { mergeMiddlewareConfig } from '../middleware/middleware'

/**
 * `middleware_values` → one effective config for a definition in a scope.
 *
 * The table stores a DELTA per scope (`global` / `group` / `service`) and env kind, with an
 * `enforced` flag. This resolver is the only place that decides how those rows combine, so the
 * compiler, the preview, the impact diff and the console all apply the same ladder:
 *
 * - global → group → service; at the same scope, env-specific beats unscoped;
 * - objects merge key by key, arrays replace, `null` removes a key;
 * - a key set by an `enforced` row can no longer be changed by a MORE specific row. The
 *   blocked write is reported instead of silently winning.
 */
export type MiddlewareValueScopeKind = 'global' | 'group' | 'service'

export type MiddlewareValueView = {
    readonly id: string
    readonly definitionId: string
    readonly scopeKind: MiddlewareValueScopeKind
    readonly groupId?: string | null
    readonly serviceId?: string | null
    /** `production` | `staging` | `development` | `custom`; null = every environment. */
    readonly envKind?: string | null
    readonly config: Record<string, unknown>
    readonly enforced: boolean
}

export type MiddlewareResolutionScope = {
    readonly groupId?: string | null
    readonly serviceId?: string | null
    readonly envKind?: string | null
}

export type SuppressedMiddlewareKey = {
    readonly key: string
    /** The more specific row that tried to set it. */
    readonly valueId: string
    /** The enforced row that owns it. */
    readonly by: string
}

export type ResolvedMiddlewareValue = {
    readonly config: Record<string, unknown>
    /** Top-level key → the row that last set it (provenance for `explain`). */
    readonly sources: Record<string, string>
    /** Top-level keys held by an enforced row. */
    readonly enforced: readonly string[]
    /** Writes that lost to enforcement, named so the console can explain the refusal. */
    readonly suppressed: readonly SuppressedMiddlewareKey[]
}

const SCOPE_RANK: Record<MiddlewareValueScopeKind, number> = {
    global: 0,
    group: 1,
    service: 2,
}

function appliesTo(
    value: MiddlewareValueView,
    scope: MiddlewareResolutionScope
): boolean {
    if (value.scopeKind === 'global') {
        return value.groupId == null && value.serviceId == null
    }
    if (value.scopeKind === 'group') {
        return scope.groupId != null && value.groupId === scope.groupId
    }
    return scope.serviceId != null && value.serviceId === scope.serviceId
}

/**
 * 0 = applies to every environment, 1 = applies to this one, -1 = another environment.
 * An env-specific row outranks an unscoped row AT THE SAME SCOPE, never across scopes.
 */
function envRank(
    value: MiddlewareValueView,
    scope: MiddlewareResolutionScope
): number {
    if (value.envKind == null) return 0
    return scope.envKind != null && value.envKind === scope.envKind ? 1 : -1
}

export function resolveMiddlewareValue(
    definitionId: string,
    base: Record<string, unknown>,
    values: readonly MiddlewareValueView[],
    scope: MiddlewareResolutionScope = {}
): ResolvedMiddlewareValue {
    const ordered = values
        .filter(
            (value) =>
                value.definitionId === definitionId &&
                appliesTo(value, scope) &&
                envRank(value, scope) >= 0
        )
        .sort((left, right) => {
            const byScope =
                SCOPE_RANK[left.scopeKind] - SCOPE_RANK[right.scopeKind]
            if (byScope !== 0) return byScope
            const byEnv = envRank(left, scope) - envRank(right, scope)
            if (byEnv !== 0) return byEnv
            return left.id.localeCompare(right.id)
        })

    let config: Record<string, unknown> = { ...base }
    const sources: Record<string, string> = {}
    const lockedBy = new Map<string, string>()
    const suppressed: SuppressedMiddlewareKey[] = []

    for (const value of ordered) {
        const delta: Record<string, unknown> = {}

        for (const [key, next] of Object.entries(value.config)) {
            const owner = lockedBy.get(key)
            if (owner !== undefined) {
                suppressed.push({ key, valueId: value.id, by: owner })
                continue
            }
            delta[key] = next
            if (next === null) Reflect.deleteProperty(sources, key)
            else sources[key] = value.id
        }

        config = mergeMiddlewareConfig(config, delta)
        if (value.enforced) {
            for (const key of Object.keys(delta)) {
                // A row that removes a key does not own it afterwards.
                if (delta[key] !== null) lockedBy.set(key, value.id)
            }
        }
    }

    return {
        config,
        sources,
        enforced: [...lockedBy.keys()].sort(),
        suppressed,
    }
}
