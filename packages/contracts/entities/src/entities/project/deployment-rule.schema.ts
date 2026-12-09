import z from 'zod/v4'

import { githubDeploymentStrategySchema } from '@deployer/contracts-common'

/**
 * A project's deployment rule: which webhook events deploy, preview or skip.
 *
 * The table behind it is `github_deployment_rules` (it predates the provider
 * abstraction and also carries GitLab-shaped rows); the contract keeps the
 * provider-neutral name the UI uses.
 *
 * ── WHAT WAS MISSING ────────────────────────────────────────────────────────
 * The rule already had a `tagPattern` column, but nothing ever matched a tag:
 * the providers dropped tag deliveries and the evaluator only compared the
 * event name. The contract now carries every trigger shape the sources can
 * emit — `push`, `tag`, `release` and `schedule` — plus the durable trigger
 * state (what last matched and which deployment it started). A rule is the
 * description; the state is the evidence.
 */

export const deploymentRuleEventSchema = z.enum([
    'push',
    'pull_request',
    'tag',
    /** A GitHub release / GitLab release, identified by its tag. */
    'release',
    /** A wall-clock schedule (a deploy, not a one-shot workload). */
    'schedule',
    /** A person pressed deploy. */
    'manual',
])

export const deploymentRuleActionSchema = z.enum(['deploy', 'preview', 'skip'])

export const deploymentRulePathConditionsSchema = z.object({
    include: z.array(z.string().min(1)).default([]),
    exclude: z.array(z.string().min(1)).default([]),
    requireAll: z.boolean().default(false),
})

/**
 * A scheduled DEPLOY (`schedule` rule event).
 *
 * This is deliberately not `service_schedules`: that table runs a one-shot
 * workload in a container. A scheduled deploy starts the normal release of the
 * service, so it is a trigger with a cron and a catch-up policy, and it shares
 * the rule list's action/strategy fields.
 */
export const deploymentScheduleTriggerSchema = z
    .object({
        kind: z.literal('deploy').default('deploy'),
        /** Five-field cron expression. */
        cron: z.string().min(1).max(200),
        timezone: z.string().min(1).max(100).default('UTC'),
        /** A missed occurrence runs once at the next tick, or waits for the next slot. */
        catchUp: z.enum(['skip', 'runOnce']).default('skip'),
    })
    .strict()
export type DeploymentScheduleTrigger = z.infer<
    typeof deploymentScheduleTriggerSchema
>

/** What the trigger path last saw for this rule. Written by the evaluator. */
export const deploymentTriggerStateSchema = z
    .object({
        /** ISO instant of the last event that matched the rule. */
        lastMatchedAt: z.string().nullable().default(null),
        /** The ref that matched: a branch, a tag or a schedule slot. */
        lastMatchedRef: z.string().nullable().default(null),
        /** The deployment the rule started, when it started one. */
        lastDeploymentId: z.uuid().nullable().default(null),
        lastOutcome: z
            .enum(['deployed', 'skipped', 'failed'])
            .nullable()
            .default(null),
    })
    .strict()
export type DeploymentTriggerState = z.infer<
    typeof deploymentTriggerStateSchema
>

export const deploymentRuleSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string().min(1),
    description: z.string().nullable(),
    priority: z.number().int(),
    isActive: z.boolean(),
    event: deploymentRuleEventSchema,
    branchPattern: z.string().nullable(),
    tagPattern: z.string().nullable(),
    /** For a `release` event: a glob over the release name (`stable-*`). */
    releasePattern: z.string().nullable(),
    pathConditions: deploymentRulePathConditionsSchema.nullable(),
    customCondition: z.string().nullable(),
    action: deploymentRuleActionSchema,
    deploymentStrategy: githubDeploymentStrategySchema.nullable(),
    customStrategyScript: z.string().nullable(),
    bypassCache: z.boolean(),
    /** Present for a `schedule` rule; null for every other event. */
    schedule: deploymentScheduleTriggerSchema.nullable(),
    /** Evidence of the last match. Read-only; the evaluator writes it. */
    triggerState: deploymentTriggerStateSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type DeploymentRule = z.infer<typeof deploymentRuleSchema>

const deploymentRuleWriteShape = {
    name: z.string().min(1).max(200),
    description: z.string().nullable().optional(),
    priority: z.number().int().min(0).optional(),
    isActive: z.boolean().optional(),
    event: deploymentRuleEventSchema,
    branchPattern: z.string().min(1).nullable().optional(),
    tagPattern: z.string().min(1).nullable().optional(),
    releasePattern: z.string().min(1).nullable().optional(),
    pathConditions: deploymentRulePathConditionsSchema.nullable().optional(),
    customCondition: z.string().nullable().optional(),
    action: deploymentRuleActionSchema,
    deploymentStrategy: githubDeploymentStrategySchema.nullable().optional(),
    customStrategyScript: z.string().nullable().optional(),
    bypassCache: z.boolean().optional(),
    schedule: deploymentScheduleTriggerSchema.nullable().optional(),
} as const

export const deploymentRuleCreateSchema = z.object(deploymentRuleWriteShape)

export const deploymentRuleUpdateSchema = z
    .object(deploymentRuleWriteShape)
    .partial()

export type DeploymentRuleCreateInput = z.infer<
    typeof deploymentRuleCreateSchema
>
export type DeploymentRuleUpdateInput = z.infer<
    typeof deploymentRuleUpdateSchema
>

/**
 * Whether a tag matches a rule's tag glob.
 *
 * The same reading the branch matcher uses: `*` is any run of characters
 * (including `/`, so `release/*` covers `release/2026/12`), `?` is one
 * character, everything else is literal. A `regex:` prefix is accepted for the
 * rules that already stored one.
 */
export function tagPatternMatches(pattern: string, tag: string): boolean {
    const normalized = pattern.trim()
    if (normalized === '') return true
    if (normalized === '*' || normalized === '**') return true
    if (normalized.startsWith('regex:')) {
        try {
            return new RegExp(normalized.slice('regex:'.length)).test(tag)
        } catch {
            return false
        }
    }
    const source = normalized
        .split('*')
        .map((part) =>
            part
                .split('?')
                .map((piece) => piece.replace(/[.+^${}()|[\]\\]/g, '\\$&'))
                .join('.')
        )
        .join('.*')
    return new RegExp(`^${source}$`).test(tag)
}

/**
 * A release event's tag and name against the rule's patterns. A release has no
 * branch, so a branch-pattern rule never matches it; a tag-pattern rule must
 * match the release's tag, and a release-pattern rule its name.
 */
export function releaseRuleMatches(input: {
    readonly branchPattern?: string | null
    readonly tagPattern?: string | null
    readonly releasePattern?: string | null
    readonly tag: string
    readonly releaseName?: string | null
}): boolean {
    if (input.branchPattern) return false
    if (input.tagPattern && !tagPatternMatches(input.tagPattern, input.tag))
        return false
    if (input.releasePattern) {
        const name = input.releaseName ?? input.tag
        if (!tagPatternMatches(input.releasePattern, name)) return false
    }
    return true
}
