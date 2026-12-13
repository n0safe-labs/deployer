import { chainOfNode, groupById, pathOfNode, serviceById } from '../core/path'
import {
    tierOf,
    type EnvDeclaration,
    type EnvKind,
    type EnvTier,
    type TreeState,
} from '../core/types'

/**
 * Environments are declared on groups and inherited. The same name down the tree is the same
 * environment; its TIER (production or other) is what policies and findings read. The stored
 * `kind` is kept only for compatibility with the API: new code reads the tier via `tierOf`.
 *
 * A company starts with one environment, `production`. A service opts into environments and gets
 * one instance for each. A service that opted into none runs in the one environment a group sees,
 * or, when the group sees several, in one shared instance.
 */

export interface VisibleEnvironment {
    name: string
    /** Stored for compatibility. Read `tier`. */
    kind: EnvKind
    tier: EnvTier
    order: number
    enforced: boolean
    /** The group that declared it first (nearest the root). */
    declaredBy: string
    /** The ids of every declaration with this name, root first. */
    declarationIds: string[]
}

/** The environments a node sees: declarations on its ancestors, merged by name, in promotion order. */
export function visibleEnvironments(
    state: TreeState,
    nodeId: string
): VisibleEnvironment[] {
    const chain = chainOfNode(state, nodeId)
    const byName = new Map<string, VisibleEnvironment>()
    for (const group of chain) {
        for (const decl of state.environments.filter(
            (entry) => entry.nodeId === group.id
        )) {
            const known = byName.get(decl.name)
            if (known === undefined) {
                byName.set(decl.name, {
                    name: decl.name,
                    kind: decl.kind,
                    tier: tierOf(decl.kind),
                    order: decl.order,
                    enforced: decl.enforced,
                    declaredBy: group.id,
                    declarationIds: [decl.id],
                })
            } else {
                // The first declaration fixes the tier and order; later ones only add overrides.
                known.enforced = known.enforced || decl.enforced
                known.declarationIds.push(decl.id)
            }
        }
    }
    return [...byName.values()].sort(
        (a, b) => a.order - b.order || a.name.localeCompare(b.name)
    )
}

/**
 * Whether to show environment words (the `@production` suffix, the instance matrix, the promotion
 * pipeline) for a node: only when it sees two or more environments. Instance ids never change;
 * only what is displayed does.
 */
export function showsEnvironmentUi(state: TreeState, nodeId: string): boolean {
    return visibleEnvironments(state, nodeId).length >= 2
}

export interface Instance {
    id: string
    serviceId: string
    /** Null for the single shared instance. */
    environment: string | null
    /** Stored kind, for compatibility. Read `tier`. */
    kind: EnvKind | null
    tier: EnvTier | null
}

/** `northwind/storefront/shop@production`, or the plain path for a shared instance. */
export function instanceId(path: string, environment: string | null): string {
    return environment === null ? path : `${path}@${environment}`
}

/**
 * The instances of a service: one per environment it opted into. With no choice it runs in the
 * one environment its group sees; when the group sees several it has one shared instance.
 */
export function instancesOf(state: TreeState, serviceId: string): Instance[] {
    const service = serviceById(state, serviceId)
    if (service === undefined) return []
    const path = pathOfNode(state, serviceId)
    const visible = visibleEnvironments(state, serviceId)
    const chosen = state.serviceEnvironments[serviceId] ?? []
    const picked = visible.filter((env) =>
        env.declarationIds.some((id) => chosen.includes(id))
    )
    const only = visible.length === 1 ? visible[0] : undefined
    if (picked.length === 0 && only !== undefined)
        return [
            {
                id: instanceId(path, only.name),
                serviceId,
                environment: only.name,
                kind: only.kind,
                tier: only.tier,
            },
        ]
    if (picked.length === 0)
        return [
            {
                id: instanceId(path, null),
                serviceId,
                environment: null,
                kind: null,
                tier: null,
            },
        ]
    return picked.map((env) => ({
        id: instanceId(path, env.name),
        serviceId,
        environment: env.name,
        kind: env.kind,
        tier: env.tier,
    }))
}

export interface EnvironmentDraft {
    name: string
    /** Stored for compatibility. When `tier` is set it wins. */
    kind: EnvKind
    tier?: EnvTier
    order?: number
    enforced?: boolean
}

/** Names that would collide with a preview's reference (`pr-142`, `preview`). */
export function isReservedEnvironmentName(name: string): boolean {
    return name.startsWith('pr-') || name.startsWith('preview')
}

export const ENVIRONMENT_NAME_MAX = 32

export function environmentProblem(
    state: TreeState,
    nodeId: string,
    draft: EnvironmentDraft,
    ignoreId?: string
): string | null {
    if (groupById(state, nodeId) === undefined)
        return 'Environments are declared on groups.'
    const name = draft.name.trim()
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(name))
        return 'Use lowercase letters, digits and dashes.'
    if (name.length > ENVIRONMENT_NAME_MAX)
        return `Use ${String(ENVIRONMENT_NAME_MAX)} characters or fewer.`
    if (isReservedEnvironmentName(name))
        return 'Names starting with "pr-" or "preview" are kept for previews, which are not environments.'
    const here = state.environments.some(
        (entry) =>
            entry.nodeId === nodeId &&
            entry.name === name &&
            entry.id !== ignoreId
    )
    if (here)
        return 'This group already declares an environment with this name.'
    // The nearest-to-root declaration fixes the tier; a descendant may not say otherwise.
    const tier = draft.tier ?? tierOf(draft.kind)
    const chain = chainOfNode(state, nodeId)
    for (const group of chain) {
        if (group.id === nodeId) break
        const above = state.environments.find(
            (entry) => entry.nodeId === group.id && entry.name === name
        )
        if (above !== undefined) {
            if (tierOf(above.kind) !== tier)
                return `An ancestor already declares "${name}" as ${tierOf(above.kind) === 'production' ? 'production' : 'not production'}.`
            break
        }
    }
    return null
}

/** Whether an environment declaration may be removed or renamed from this group. */
export function canEditDeclaration(
    state: TreeState,
    decl: EnvDeclaration,
    fromNodeId: string
): boolean {
    if (decl.nodeId !== fromNodeId) return false
    // Enforced by an ancestor with the same name: this one only adds overrides and cannot be renamed.
    const chain = chainOfNode(state, fromNodeId).map((entry) => entry.id)
    const above = chain.slice(0, chain.indexOf(fromNodeId))
    return !state.environments.some(
        (entry) =>
            entry.name === decl.name &&
            entry.enforced &&
            above.includes(entry.nodeId)
    )
}

/** Services in or under a group that run in this environment name, counting the implicit single one. */
export function servicesInEnvironment(
    state: TreeState,
    name: string
): string[] {
    return state.services
        .filter((service) =>
            instancesOf(state, service.id).some(
                (instance) => instance.environment === name
            )
        )
        .map((service) => service.id)
}
