import type { Condition } from './condition'

/** The seams an extension (or core) can contribute to (`23-plugin-platform.md` §6). */
export type ContributionKind =
    | 'builder'
    | 'runner'
    | 'deploy-hook'
    | 'channel'
    | 'middleware'
    | 'setting-field'
    | 'source-provider'
    | 'panel'
    | 'cli-command'

/**
 * What a registry needs to accept a kind. `schema` is carried as data (a zod schema in practice)
 * so this package stays dependency-free; the owning registry narrows it.
 */
export type KindDescriptor = {
    readonly kind: ContributionKind
    readonly id: string
    readonly version: string
    readonly schema?: unknown
    /** Refuses the kind when the service cannot honour it (same DSL as settings). */
    readonly requirements?: Condition
    /** Present only for kinds that render something (ingress middleware). */
    readonly render?: string
}

/** `from` names the owner so a shadowed contribution and its failure can be attributed. */
export type Contribution = {
    readonly kind: ContributionKind
    readonly id: string
    readonly from:
        | 'core'
        | { readonly extensionId: string; readonly version: string }
    readonly descriptor: KindDescriptor
}

/**
 * Core wins. A duplicate id from an extension is reported as shadowed rather than silently
 * replacing a core behaviour (`24-extensibility-program.md` §24.1, point 4).
 */
export type ContributionResolution<T extends Contribution = Contribution> = {
    readonly winner: T | null
    readonly shadowed: readonly T[]
}

export function resolveContribution<T extends Contribution>(
    contributions: readonly T[],
    id: string
): ContributionResolution<T> {
    const matching = contributions.filter((entry) => entry.id === id)
    const core = matching.filter((entry) => entry.from === 'core')
    if (core.length > 0) {
        return {
            winner: core[0] ?? null,
            shadowed: matching.filter((entry) => entry.from !== 'core'),
        }
    }
    const [winner = null, ...rest] = matching
    return { winner, shadowed: rest }
}
