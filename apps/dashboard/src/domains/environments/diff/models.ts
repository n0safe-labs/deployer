import type {
    EnvironmentDiff,
    EnvironmentDiffGroup,
    EnvironmentDiffGroupKind,
} from '@deployer/bff-contracts/modules/environments-diff'

export type {
    EnvironmentDiff,
    EnvironmentDiffGroup,
    EnvironmentDiffGroupKind,
    EnvironmentDiffItem,
    EnvironmentDiffSummary,
    EnvironmentDiffUnavailable,
} from '@deployer/bff-contracts/modules/environments-diff'

/** How each diff group reads as a panel heading. */
export const ENVIRONMENT_DIFF_GROUP_LABELS: Record<
    EnvironmentDiffGroupKind,
    string
> = {
    config: 'Configuration',
    variables: 'Variables',
    secrets: 'Secrets',
    services: 'Services',
    links: 'Service links',
}

/** A missing side of a diff item reads as an em dash, never as an empty value. */
export function formatDiffValue(value: string | null): string {
    return value ?? '—'
}

/**
 * The groups in display order: the server's fixed group order, with the
 * counts the server counted. A group the server omitted was not read —
 * it appears in `unavailable`, never here as an empty claim.
 */
export function diffGroups(
    diff: Pick<EnvironmentDiff, 'groups'>
): EnvironmentDiffGroup[] {
    return diff.groups
}

/** One "not read" line per unavailable section, with the server's reason. */
export function unavailableLines(
    diff: Pick<EnvironmentDiff, 'unavailable'>
): string[] {
    return diff.unavailable.map(
        (section) => `${section.section}: not read (${section.reason})`
    )
}

/** The total number of differing items across every read group. */
export function totalDifferences(
    diff: Pick<EnvironmentDiff, 'groups'>
): number {
    return diff.groups.reduce((total, group) => total + group.count, 0)
}
