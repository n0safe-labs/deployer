import { instancesOf, visibleEnvironments } from './environments'
import { groupById, servicesBelow } from '../core/path'
import { declareEnvironment, setServiceEnvironments } from '../core/state'
import {
    tierOf,
    type EnvKind,
    type EnvTier,
    type TreeState,
} from '../core/types'

/**
 * The one-environment default and the helpers around it. A company starts with `production` and
 * nothing else; every other environment is added by hand and named by the person. These helpers
 * sit beside the reducers in `state.ts` rather than inside it.
 */

export const PRODUCTION_NAME = 'production'

/** Suggested names for a second environment. Text only: they are not kinds. */
export const SUGGESTED_NAMES: readonly string[] = ['staging', 'qa', 'dev']

/** The kind stored for a tier, for compatibility with the API: production, else custom. */
export function kindForTier(tier: EnvTier): EnvKind {
    return tier === 'production' ? 'production' : 'custom'
}

/**
 * The company root always has an environment: when the root sees none, declare `production` on it
 * (order 0, not enforced). When it already sees any environment, nothing changes, so existing
 * trees keep their staging and development as they are.
 */
export function ensureProduction(state: TreeState, rootId: string): TreeState {
    if (groupById(state, rootId) === undefined) return state
    if (visibleEnvironments(state, rootId).length > 0) return state
    return declareEnvironment(state, rootId, {
        name: PRODUCTION_NAME,
        kind: 'production',
        tier: 'production',
        order: 0,
    })
}

/** Names worth suggesting: only when the group sees exactly one environment, and not already taken. */
export function suggestedEnvironmentNames(
    state: TreeState,
    nodeId: string
): string[] {
    const visible = visibleEnvironments(state, nodeId)
    if (visible.length !== 1) return []
    const taken = new Set(visible.map((entry) => entry.name))
    return SUGGESTED_NAMES.filter((name) => !taken.has(name))
}

/**
 * Make the implicit single environment explicit for every service below a group, so adding a second
 * environment never changes any existing instance (a service with no choice would otherwise turn
 * shared the moment the group sees two).
 */
export function pinImplicitChoices(
    state: TreeState,
    nodeId: string
): TreeState {
    let next = state
    const visible = visibleEnvironments(state, nodeId)
    const only = visible.length === 1 ? visible[0] : undefined
    if (only === undefined) return state
    for (const service of servicesBelow(state, nodeId)) {
        const chosen = next.serviceEnvironments[service.id] ?? []
        const explicit = only.declarationIds.some((id) => chosen.includes(id))
        const seesOnlyThis = visibleEnvironments(next, service.id).length === 1
        if (!explicit && seesOnlyThis && chosen.length === 0)
            next = setServiceEnvironments(next, service.id, only.declarationIds)
    }
    return next
}

export type RunIn = 'none' | 'all' | readonly string[]

export interface NewEnvironment {
    name: string
    /** The "Is this production?" answer. */
    production: boolean
    enforced?: boolean
    /** Which services run there: none by default, every service below, or the listed service ids. */
    runIn?: RunIn
}

/**
 * Declare an environment from the add form. A non-production environment is placed before the
 * production ones declared on the same group. Existing instances stay as they are; only the
 * services asked for opt in. "Start from production" copies nothing in v1.
 */
export function addEnvironment(
    state: TreeState,
    nodeId: string,
    draft: NewEnvironment
): TreeState {
    const tier: EnvTier = draft.production ? 'production' : 'other'
    const pinned = pinImplicitChoices(state, nodeId)
    const declared = declareEnvironment(pinned, nodeId, {
        name: draft.name,
        kind: kindForTier(tier),
        tier,
        enforced: draft.enforced ?? false,
    })
    if (declared === pinned) return state
    const name = draft.name.trim()
    const made = declared.environments.find(
        (entry) => entry.nodeId === nodeId && entry.name === name
    )
    if (made === undefined) return state

    let next = declared
    if (tier === 'other') {
        const others = declared.environments
            .filter((entry) => entry.nodeId === nodeId && entry.id !== made.id)
            .sort((a, b) => a.order - b.order)
        const firstProduction = others.findIndex(
            (entry) => tierOf(entry.kind) === 'production'
        )
        if (firstProduction !== -1) {
            const list = [...others]
            list.splice(firstProduction, 0, made)
            const ids = list.map((entry) => entry.id)
            next = {
                ...declared,
                environments: declared.environments.map((entry) =>
                    ids.includes(entry.id)
                        ? { ...entry, order: ids.indexOf(entry.id) }
                        : entry
                ),
            }
        }
    }

    const runIn = draft.runIn ?? 'none'
    if (runIn === 'none') return next
    const wanted =
        runIn === 'all'
            ? servicesBelow(next, nodeId).map((service) => service.id)
            : runIn
    for (const serviceId of wanted) {
        const now = next.serviceEnvironments[serviceId] ?? []
        next = setServiceEnvironments(next, serviceId, [
            ...new Set([...now, made.id]),
        ])
    }
    return next
}

/**
 * Why an environment declaration should not be removed, or null. The last production environment a
 * group sees stays while services run under it.
 */
export function removeEnvironmentProblem(
    state: TreeState,
    declarationId: string
): string | null {
    const decl = state.environments.find((entry) => entry.id === declarationId)
    if (decl === undefined) return 'Unknown environment.'
    if (tierOf(decl.kind) !== 'production') return null
    const remaining = visibleEnvironments(
        {
            ...state,
            environments: state.environments.filter(
                (entry) => entry.id !== declarationId
            ),
        },
        decl.nodeId
    ).filter((entry) => entry.tier === 'production')
    if (remaining.length > 0) return null
    const services = servicesBelow(state, decl.nodeId).length
    if (services === 0) return null
    return `${String(services)} ${services === 1 ? 'service runs' : 'services run'} here. Keep a production environment, or add another one first.`
}

/** True when this service has an explicit choice or sits where it runs in the one environment. */
export function runsInOneEnvironment(
    state: TreeState,
    serviceId: string
): boolean {
    const instances = instancesOf(state, serviceId)
    return instances.length === 1 && instances[0]?.environment !== null
}
