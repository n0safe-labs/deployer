import { visibleEnvironments } from '../../environments/environments'
import {
    ENV_KINDS,
    tierOf,
    type EnvKind,
    type EnvTier,
    type TreeState,
} from '../../core/types'

import { differingKinds } from './spec-model'

import type { SettingSpec } from '../../schema/types'

/**
 * The environment lens: which environments the whole page reads and writes. It is one choice for the
 * page, kept in the URL as `?env=`, not one per row.
 *
 *   Everywhere        the unscoped value
 *   Production        every production-tier environment
 *   Other             every other-tier environment
 *   a named one       one environment, by its free name
 *
 * There is no lens at all when a node sees a single environment: there is nothing to tell apart.
 */
export type Lens =
    | { type: 'all' }
    | { type: 'tier'; tier: EnvTier }
    | { type: 'env'; name: string }

export const EVERYWHERE: Lens = { type: 'all' }

export interface LensChoice {
    /** The `?env=` value: `all`, `production`, `other` or `name:<environment>`. */
    id: string
    lens: Lens
    label: string
}

export function lensId(lens: Lens): string {
    if (lens.type === 'all') return 'all'
    return lens.type === 'tier' ? lens.tier : `name:${lens.name}`
}

/** What the pill can offer on this node. Empty when the node sees at most one environment. */
export function lensChoices(state: TreeState, nodeId: string): LensChoice[] {
    const envs = visibleEnvironments(state, nodeId)
    if (envs.length < 2) return []
    const choices: LensChoice[] = [
        { id: 'all', lens: EVERYWHERE, label: 'Everywhere' },
    ]
    if (envs.some((env) => tierOf(env.kind) === 'production'))
        choices.push({
            id: 'production',
            lens: { type: 'tier', tier: 'production' },
            label: 'Production',
        })
    if (envs.some((env) => tierOf(env.kind) === 'other'))
        choices.push({
            id: 'other',
            lens: { type: 'tier', tier: 'other' },
            label: 'Other',
        })
    for (const env of envs) {
        // An environment literally called "production" is what the Production choice already means.
        if (env.name === 'production') continue
        choices.push({
            id: `name:${env.name}`,
            lens: { type: 'env', name: env.name },
            label: env.name,
        })
    }
    return choices
}

/** The lens named by `?env=`; anything this node cannot offer is Everywhere. */
export function parseLens(
    raw: string | null | undefined,
    choices: readonly LensChoice[]
): Lens {
    if (raw === null || raw === undefined) return EVERYWHERE
    return choices.find((choice) => choice.id === raw)?.lens ?? EVERYWHERE
}

export function lensLabel(lens: Lens, choices: readonly LensChoice[]): string {
    return (
        choices.find((choice) => choice.id === lensId(lens))?.label ??
        'Everywhere'
    )
}

/**
 * The one place a lens becomes a scope the settings layer understands. Today settings are scoped by
 * environment kind, so a tier or a name is mapped to the kind of an environment it covers. When
 * `settings.ts` scopes by tier or by name, change this function and nothing else on the page.
 */
export function scopeOf(
    lens: Lens,
    state: TreeState,
    nodeId: string
): EnvKind | null {
    if (lens.type === 'all') return null
    const envs = visibleEnvironments(state, nodeId)
    if (lens.type === 'env')
        return envs.find((env) => env.name === lens.name)?.kind ?? null
    if (lens.tier === 'production') return 'production'
    // The first kind of the tier in catalogue order, not in promotion order: reordering the
    // environments must not move where "Other" reads and writes.
    return (
        ENV_KINDS.find(
            (kind) =>
                tierOf(kind) === 'other' &&
                envs.some((env) => env.kind === kind)
        ) ?? 'custom'
    )
}

/** Whether a setting may differ by environment. The schema may say no; absent means yes. */
export function envScopable(spec: SettingSpec): boolean {
    return (spec as { envScopable?: boolean }).envScopable !== false
}

/** Settings of the given specs whose value differs by environment, for "N differ by environment". */
export function differingSettings(
    state: TreeState,
    nodeId: string,
    specs: readonly SettingSpec[]
): SettingSpec[] {
    return specs.filter(
        (spec) => differingKinds(state, nodeId, spec.key).length > 0
    )
}
