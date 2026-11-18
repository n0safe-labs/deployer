import type {
    EnvironmentTrigger,
    EnvironmentTriggerSource,
} from '@deployer/contracts-entities'

/**
 * PROJ-072: which project environment an automatic event deploys to.
 *
 * `environments.trigger` is the operator's mapping from an external event to an
 * environment (`branch` + `sourceBranch`, or a `pull-request` target). It is
 * persisted typed and validated on write; this is the ONE reader, so the push
 * and PR sources cannot disagree about what a trigger means.
 *
 * Pure: the caller supplies the project's triggered environments, so the rule is
 * testable without a database. A trigger on an inactive environment still wins
 * here — the deployment-trigger policy refuses it with a stated reason, which is
 * better than silently ignoring the mapping.
 */

export type TriggeredEnvironment = {
    readonly name: string
    readonly kind: string
    readonly trigger: EnvironmentTrigger
}

export type TriggerSelector =
    | { readonly source: 'branch'; readonly branch: string }
    | { readonly source: Exclude<EnvironmentTriggerSource, 'branch'> }

function escapeRegExp(value: string): string {
    return value.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * A branch pattern (`feat/*`) as a regex. `*` matches any run of characters,
 * including `/`, which is the coarsest honest reading for a single-segment
 * branch config; `feat/**` therefore behaves the same way.
 */
export function branchPatternMatches(pattern: string, branch: string): boolean {
    const trimmed = pattern.trim()
    if (trimmed.length === 0) return false
    if (!trimmed.includes('*')) return trimmed === branch
    const source = trimmed
        .split('*')
        .map((part) => escapeRegExp(part))
        .join('.*')
    return new RegExp(`^${source}$`).test(branch)
}

/** Exact patterns beat wildcards; a longer wildcard beats a shorter one. */
function specificity(pattern: string): number {
    return pattern.includes('*')
        ? pattern.length
        : 1_000_000 + pattern.length
}

export function resolveTriggeredEnvironment(
    environments: readonly TriggeredEnvironment[],
    selector: TriggerSelector
): string | null {
    // `manual` is a person naming an environment; it is never resolved from a trigger.
    if (selector.source === 'manual') return null

    const candidates = environments.filter(
        (environment) => environment.trigger.source === selector.source
    )

    if (selector.source === 'branch') {
        const matched = candidates
            .map((environment) => ({
                environment,
                pattern: environment.trigger.sourceBranch?.trim() ?? '',
            }))
            .filter(({ pattern }) =>
                branchPatternMatches(pattern, selector.branch)
            )
            .sort(
                (a, b) =>
                    specificity(b.pattern) - specificity(a.pattern) ||
                    a.environment.name.localeCompare(b.environment.name)
            )
        return matched[0]?.environment.name ?? null
    }

    return (
        [...candidates].sort((a, b) => a.name.localeCompare(b.name))[0]?.name ??
        null
    )
}
