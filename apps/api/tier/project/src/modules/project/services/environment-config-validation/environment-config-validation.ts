import {
    environmentRulesSchema,
    serviceEnvironmentExecutionOverrideSchema,
    type EnvironmentRules,
} from '@deployer/contracts-entities'

/**
 * PROJ-061: the environment's `rules` and a service link's `overrides` are what
 * the deploy path actually reads (DEPLOY-008). A write that stores one that
 * cannot be honoured is a deploy that silently does something else, so the
 * save/update path refuses it and names the field.
 *
 * The entity schemas stay unrefined on purpose: the environment read mapper
 * parses stored rows through `environmentRulesSchema`, so a refinement there
 * would turn a row written before this rule into a 500 on every read. Reads keep
 * tolerating legacy rows; writes are strict.
 */

export type EnvironmentConfigIssues = { field: string; issues: string[] }

function zodIssues(error: {
    issues: { path: PropertyKey[]; message: string }[]
}): string[] {
    return error.issues.map((issue) => {
        const path = issue.path.map((segment) => String(segment)).join('.')
        return path.length > 0 ? `${path}: ${issue.message}` : issue.message
    })
}

/** Invariants the typed rule schema cannot state. */
function ruleIssues(rules: EnvironmentRules): string[] {
    const issues: string[] = []
    if (rules.replicas.max < rules.replicas.min) {
        issues.push(
            'replicas.max must be greater than or equal to replicas.min'
        )
    }
    const errorRate = rules.trafficPolicy.maxErrorRatePercent
    if (errorRate < 0 || errorRate > 100) {
        issues.push(
            'trafficPolicy.maxErrorRatePercent must be between 0 and 100'
        )
    }
    return issues
}

/**
 * `undefined`/`null` means "no rules in this write". Rules the deploy path can
 * never honour are refused instead of persisted: a row whose replica range or
 * error-rate budget contradicts itself is unreachable config.
 */
export function environmentRulesIssues(
    rules: unknown
): EnvironmentConfigIssues[] {
    if (rules === undefined || rules === null) return []
    const parsed = environmentRulesSchema.safeParse(rules)
    if (!parsed.success) {
        return [{ field: 'rules', issues: zodIssues(parsed.error) }]
    }
    const incoherent = ruleIssues(parsed.data)
    return incoherent.length > 0 ? [{ field: 'rules', issues: incoherent }] : []
}

/**
 * A link is enabled membership plus per-environment overrides. `isEnabled` and
 * `overrides.disabled` are two switches for the same thing: storing them
 * disagreeing leaves a service that looks enabled and never deploys.
 */
export function serviceEnvironmentLinkIssues(input: {
    isEnabled: boolean
    overrides?: unknown
}): EnvironmentConfigIssues[] {
    if (input.overrides === undefined || input.overrides === null) return []
    const parsed = serviceEnvironmentExecutionOverrideSchema.safeParse(
        input.overrides
    )
    if (!parsed.success) {
        return [{ field: 'overrides', issues: zodIssues(parsed.error) }]
    }
    if (input.isEnabled && parsed.data.disabled === true) {
        return [
            {
                field: 'overrides',
                issues: [
                    'overrides.disabled cannot be true while the link is enabled; set isEnabled to false instead',
                ],
            },
        ]
    }
    return []
}

/** Human-readable refusal reason: names the field and every issue. */
export function describeEnvironmentConfigIssues(
    issues: readonly EnvironmentConfigIssues[]
): string {
    return issues
        .map(
            (entry) => `${entry.field} is invalid (${entry.issues.join('; ')})`
        )
        .join(' | ')
}
