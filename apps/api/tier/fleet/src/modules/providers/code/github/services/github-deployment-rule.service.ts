import { Context, Effect } from 'effect'

import { GithubDeploymentRules } from '@/core/ports/github-deployment-rules.port'

/**
 * Minimal glob matcher supporting `*` (within a path segment), `**` (any
 * number of segments) and literal text. Kept dependency-free by design.
 */
export function globMatch(pattern: string, value: string): boolean {
    const tokens = pattern.split('/')
    const parts = value.split('/')
    let p = 0
    let v = 0
    let starP = -1
    let starV = -1
    while (v < parts.length) {
        if (p < tokens.length && (tokens[p] === '**' || tokens[p] === '*')) {
            starP = p
            starV = v
            p += 1
        } else if (p < tokens.length) {
            // `v < parts.length` is the loop condition, so both lookups are in range here.
            const token = tokens[p]
            const part = parts[v]
            if (
                token === part ||
                (token !== undefined &&
                    token.includes('*') &&
                    part !== undefined &&
                    segmentMatch(token, part))
            ) {
                p += 1
                v += 1
                continue
            }
            if (starP !== -1) {
                p = starP + 1
                starV += 1
                v = starV
                continue
            }
            return false
        } else if (starP !== -1) {
            p = starP + 1
            starV += 1
            v = starV
        } else {
            return false
        }
    }
    while (p < tokens.length && tokens[p] === '**') {
        p += 1
    }
    return p === tokens.length
}

function segmentMatch(pattern: string, segment: string): boolean {
    const regex = new RegExp(
        `^${pattern.split('*').map(escapeRegex).join('.*')}$`
    )
    return regex.test(segment)
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export type GithubRuleAction = 'deploy' | 'preview' | 'skip'

export type GithubRuleEvaluationInput = {
    /** The project scope the event belongs to. */
    projectId: string
    /** The raw GitHub event type, e.g. "push" | "pull_request" | "tag" | "release" | "schedule". */
    event: string
    branch?: string | null
    tag?: string | null
    /** For a `release` event: the release name (defaults to the tag). */
    releaseName?: string | null
    /** For a `schedule` event: the slot that fired, for the trigger-state record. */
    scheduleRef?: string | null
    /** Changed file paths (used to evaluate pathConditions). */
    changedFiles?: string[]
}

export type GithubRuleEvaluationResult = {
    /** The resolved action, defaulting to deployment when no rule matched. */
    action: GithubRuleAction
    /** The rule that matched, when one did. */
    rule?: {
        id: string
        name: string
        bypassCache: boolean
        deploymentStrategy?: string | null
    }
    /** Human-readable reason for traceability / lifecycle events. */
    reason: string
}

type GithubDeploymentRuleRecord = {
    id: string
    name: string
    priority: number
    isActive: boolean
    event: string
    branchPattern?: string | null
    tagPattern?: string | null
    releasePattern?: string | null
    schedule?: {
        kind: 'deploy'
        cron: string
        timezone: string
        catchUp: 'skip' | 'runOnce'
    } | null
    pathConditions?: {
        include?: string[]
        exclude?: string[]
        requireAll?: boolean
    } | null
    customCondition?: string | null
    action: string
    deploymentStrategy?: string | null
    bypassCache: boolean
}

/**
 * Evaluates the `github_deployment_rules` table against an incoming GitHub webhook event to decide
 * `deploy | preview | skip`.
 *
 * Rules are matched in priority order; the first matching active rule for the project + event wins.
 * This wires the rules table into the webhook decision flow so per-project, per-branch Github events
 * can gate/route deployments.
 */
export type GithubDeploymentRuleServiceShape = {
    /**
     * Resolve the action for an event by evaluating the project's active rules in priority order.
     * Answers the default `deploy` when no rule matches.
     */
    readonly resolveAction: (
        input: GithubRuleEvaluationInput
    ) => Effect.Effect<
        GithubRuleEvaluationResult,
        unknown,
        GithubDeploymentRules
    >
}

function matchesPathConditions(
    conditions: {
        include?: string[]
        exclude?: string[]
        requireAll?: boolean
    },
    changedFiles: string[]
): boolean {
    const { include = [], exclude = [], requireAll = false } = conditions
    // `exclude` names the WATCHED code: the rule applies only when no changed file is
    // inside it. A change confined to docs (nothing watched changed) skips; a change
    // inside the watched paths — or a mix — means the code changed, so the rule does
    // not apply. `include` is the opposite gate: a relevant change must exist (all
    // patterns must match with `requireAll`).
    if (
        exclude.length > 0 &&
        changedFiles.some((file) => exclude.some((p) => globMatch(p, file)))
    ) {
        return false
    }
    if (include.length === 0) {
        return true
    }
    const matched = changedFiles.filter((file) =>
        include.some((p) => globMatch(p, file))
    )
    return requireAll ? matched.length === include.length : matched.length > 0
}

function matchesEvent(
    rule: GithubDeploymentRuleRecord,
    input: GithubRuleEvaluationInput
): boolean {
    if (rule.event !== input.event) {
        return false
    }
    // A schedule rule is matched by the scheduler naming its slot; a rule
    // without a schedule cannot be fired by the clock.
    if (input.event === 'schedule' && !rule.schedule) {
        return false
    }
    // A rule that names a branch does not apply to an event that has no branch. The old
    // behaviour skipped the check, so a push rule matched every tag and every webhook.
    if (rule.branchPattern) {
        if (!input.branch || !branchMatches(rule.branchPattern, input.branch)) {
            return false
        }
    }
    if (rule.tagPattern) {
        if (!input.tag || !globMatch(rule.tagPattern, input.tag)) {
            return false
        }
    }
    // A release is identified by its tag AND its name; `releasePattern` filters
    // the name without forcing a tag pattern.
    if (rule.releasePattern) {
        const name = input.releaseName ?? input.tag
        if (!name || !globMatch(rule.releasePattern, name)) {
            return false
        }
    }
    if (rule.pathConditions && input.changedFiles) {
        if (!matchesPathConditions(rule.pathConditions, input.changedFiles)) {
            return false
        }
    }
    return true
}

function toAction(raw: string): GithubRuleAction {
    if (raw === 'preview') return 'preview'
    if (raw === 'skip') return 'skip'
    return 'deploy'
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class GithubDeploymentRuleService extends Context.Service<
    GithubDeploymentRuleService,
    GithubDeploymentRuleServiceShape
>()('fleet/GithubDeploymentRuleService') {
    static readonly live = class GithubDeploymentRuleServiceImpl implements GithubDeploymentRuleServiceShape {
        resolveAction(
            input: GithubRuleEvaluationInput
        ): ReturnType<GithubDeploymentRuleServiceShape['resolveAction']> {
            return Effect.gen(function* () {
                const rules = yield* GithubDeploymentRules
                const active = yield* rules.findActiveByProjectId(
                    input.projectId
                )

                for (const rule of active) {
                    if (!matchesEvent(rule, input)) {
                        continue
                    }
                    const action = toAction(rule.action)
                    yield* Effect.logInfo(
                        `github_deployment_rule "${rule.name}" matched event=${input.event} ` +
                            `branch=${input.branch ?? '-'} -> action=${action}`
                    )
                    // The contract exposes `triggerState`; this is its writer, so
                    // the settings screen can show what last matched instead of
                    // an empty evidence block.
                    yield* rules.recordTriggerState(rule.id, {
                        lastMatchedAt: new Date().toISOString(),
                        lastMatchedRef:
                            input.tag ??
                            input.branch ??
                            input.scheduleRef ??
                            null,
                        lastDeploymentId: null,
                        lastOutcome: action === 'skip' ? 'skipped' : 'deployed',
                    })
                    return {
                        action,
                        rule: {
                            id: rule.id,
                            name: rule.name,
                            bypassCache: rule.bypassCache,
                            deploymentStrategy: rule.deploymentStrategy,
                        },
                        reason: `rule:${rule.name}`,
                    } satisfies GithubRuleEvaluationResult
                }

                return {
                    // No rules at all: nothing gates deployment, so the project deploys as it
                    // always did. But once a project HAS rules, an event no rule matched is a
                    // deliberate skip — otherwise "deploy main only" deployed every branch.
                    action: active.length === 0 ? 'deploy' : 'skip',
                    reason:
                        active.length === 0 ? 'no_rules' : 'no_rule_matched',
                } satisfies GithubRuleEvaluationResult
            })
        }
    }
}

function branchMatches(pattern: string, branch: string): boolean {
    const normalized = pattern.trim()
    if (normalized === '*' || normalized === '**') {
        return true
    }
    if (normalized.startsWith('regex:')) {
        try {
            return new RegExp(normalized.slice('regex:'.length)).test(branch)
        } catch {
            return false
        }
    }
    return globMatch(normalized, branch)
}
