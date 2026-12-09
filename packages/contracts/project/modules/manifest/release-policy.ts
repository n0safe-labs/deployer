import z from 'zod/v4'

/**
 * RELEASE POLICY — how a release of one service starts, and what surrounds it.
 *
 * The dashboard used to own this shape in the browser only
 * (`apps/dashboard/src/domains/source/rules.ts`): the wizard edited it, the
 * manifest could not print it, and no server ever stored it. This module is the
 * server contract:
 *
 *   - `manifestServiceSchema.release` embeds it, so `deployer.yaml` describes
 *     WHEN as well as WHAT;
 *   - `service_release_policies` persists it (migration 0111);
 *   - `manifest.releasePolicy.read/write` is the wizard's read/write path;
 *   - the runtime's pre/post deploy hooks are written from its `scripts`, so the
 *     fields the execution workflow reads finally have a writer.
 *
 * ── ONE SHAPE, NOT TWO ──────────────────────────────────────────────────────
 * The trigger is part of the policy. A "tag" release and a "push" release differ
 * only in the mode and its pattern: they do not get two tables or two mutation
 * endpoints. The rules list is the general form; a single push-to-main is the
 * shortest list of one.
 *
 * ── SECRETS ─────────────────────────────────────────────────────────────────
 * An inbound webhook carries a shared secret. The stored policy owns it; the
 * VIEW (`releasePolicyViewSchema`) replaces it with `secretSet`, so a screen
 * can show that a hook is configured without being able to read the secret
 * back. `manifestServiceSchema.release` uses the redacted shape for the same
 * reason.
 */

export const RELEASE_MODES = [
    'manual',
    'push',
    'tag',
    'image',
    'rules',
    'webhook',
    'schedule',
] as const
export const releaseModeSchema = z.enum(RELEASE_MODES)
export type ReleaseMode = z.infer<typeof releaseModeSchema>

export const RELEASE_RULE_EVENTS = [
    'push',
    'tag',
    'release',
    'pull_request',
    'image',
    'webhook',
    'schedule',
    'manual',
] as const
export const releaseRuleEventSchema = z.enum(RELEASE_RULE_EVENTS)
export type ReleaseRuleEvent = z.infer<typeof releaseRuleEventSchema>

export const RELEASE_RULE_ACTIONS = ['deploy', 'preview', 'skip'] as const
export const releaseRuleActionSchema = z.enum(RELEASE_RULE_ACTIONS)
export type ReleaseRuleAction = z.infer<typeof releaseRuleActionSchema>

export const RELEASE_STRATEGIES = [
    'standard',
    'rolling',
    'blue-green',
    'canary',
    'custom',
] as const
export const releaseStrategySchema = z.enum(RELEASE_STRATEGIES)
export type ReleaseStrategy = z.infer<typeof releaseStrategySchema>

export const RELEASE_CONCURRENCIES = ['allow', 'queue', 'cancel'] as const
export const releaseConcurrencySchema = z.enum(RELEASE_CONCURRENCIES)
export type ReleaseConcurrency = z.infer<typeof releaseConcurrencySchema>

export const RELEASE_ROLLBACK_STRATEGIES = [
    'previous-image',
    'previous-release',
    'manual',
] as const
export const releaseRollbackStrategySchema = z.enum(RELEASE_ROLLBACK_STRATEGIES)
export type ReleaseRollbackStrategy = z.infer<
    typeof releaseRollbackStrategySchema
>

/** A glob over branch or tag names. `*` is any run of characters, including `/`. */
export const releasePatternSchema = z
    .string()
    .min(1)
    .max(500)
    .refine((pattern) => !/\s/.test(pattern) && !pattern.includes('\u0000'), {
        message: 'a pattern cannot contain whitespace or a null byte',
    })
    .refine((pattern) => !pattern.includes('..'), {
        message: 'a pattern cannot contain ..',
    })

export const releaseRuleSchema = z
    .object({
        id: z.string().min(1).max(100),
        name: z.string().min(1).max(200),
        enabled: z.boolean().default(true),
        event: releaseRuleEventSchema,
        /** Glob. Empty means every branch. */
        branch: z.string().max(500).default(''),
        /** Glob. Empty means every tag. */
        tag: z.string().max(500).default(''),
        /** For a pull request: the branch it targets. Empty means any. */
        baseBranch: z.string().max(500).default(''),
        /** For a pull request: every label must be present. */
        labels: z.array(z.string().min(1).max(100)).max(50).default([]),
        includeDrafts: z.boolean().default(false),
        /** For a webhook event: which declared webhook must call in. */
        hookId: z.string().min(1).max(100).nullable().default(null),
        /** Changed paths that make the rule match. Empty means every change. */
        paths: z.array(z.string().min(1).max(500)).max(200).default([]),
        /** Changed paths that never match, even when `paths` does. */
        excludePaths: z.array(z.string().min(1).max(500)).max(200).default([]),
        requireAllPaths: z.boolean().default(false),
        action: releaseRuleActionSchema,
        /** A label the release is recorded under, such as `production`. */
        environment: z.string().max(100).default(''),
        strategy: releaseStrategySchema.default('standard'),
        bypassCache: z.boolean().default(false),
        requireApproval: z.boolean().default(false),
        /** A shell command run for this rule, before the release. */
        script: z.string().max(4000).default(''),
    })
    .strict()
export type ReleaseRule = z.infer<typeof releaseRuleSchema>

/** A recurring window during which releases are blocked or queued. */
export const releaseFreezeWindowSchema = z
    .object({
        id: z.string().min(1).max(100),
        name: z.string().min(1).max(200),
        /** 0 is Sunday. Empty means every day. */
        days: z.array(z.int().min(0).max(6)).max(7).default([]),
        /** `HH:MM`, inclusive. */
        from: z
            .string()
            .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a window starts at HH:MM'),
        /** `HH:MM`, exclusive. `00:00` to `00:00` means the whole day. */
        to: z
            .string()
            .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a window ends at HH:MM'),
        timezone: z.string().min(1).max(100),
        action: z.enum(['block', 'queue']).default('block'),
        enabled: z.boolean().default(true),
    })
    .strict()
export type ReleaseFreezeWindow = z.infer<typeof releaseFreezeWindowSchema>

export const releaseInboundWebhookSchema = z
    .object({
        id: z.string().min(1).max(100),
        name: z.string().min(1).max(200),
        /** The shared secret the caller presents; never returned by the view. */
        secret: z.string().min(8).max(500).optional(),
        /** Which payload events start a release. Empty means every event. */
        events: z.array(releaseRuleEventSchema).max(8).default([]),
        /** A glob the payload's ref must match, such as `refs/heads/main`. */
        ref: z.string().max(500).default(''),
        enabled: z.boolean().default(true),
    })
    .strict()
export type ReleaseInboundWebhook = z.infer<typeof releaseInboundWebhookSchema>

/** The scripts the execution workflow runs around a release. */
export const releaseScriptsSchema = z
    .object({
        /** Runs before the image is built. A failure stops the release. */
        before: z.string().max(4000).default(''),
        /** Runs after the new copies are healthy. */
        after: z.string().max(4000).default(''),
        /** Runs when the release fails. */
        onFailure: z.string().max(4000).default(''),
    })
    .strict()
export type ReleaseScripts = z.infer<typeof releaseScriptsSchema>

/** The rollback half of the policy: what a failed or requested rollback restores. */
export const releaseRollbackSchema = z
    .object({
        enabled: z.boolean().default(true),
        strategy: releaseRollbackStrategySchema.default('previous-release'),
        /** Automatic rollback after a failed health gate. */
        automatic: z.boolean().default(false),
        /** Attempts before the automatic rollback gives up and pages a person. */
        maxAttempts: z.int().min(1).max(5).default(1),
    })
    .strict()
export type ReleaseRollback = z.infer<typeof releaseRollbackSchema>

/**
 * The stored policy. `branch`, `tag`, `schedule` and the rule list are all
 * present whatever the mode: switching mode must not discard the others, or a
 * tag→push→tag round trip would silently lose the tag pattern.
 */
export const releasePolicySchema = z
    .object({
        mode: releaseModeSchema.default('manual'),
        /** For `push`: the branch glob. */
        branch: z.string().max(500).default(''),
        /** For `tag` and `release`: the tag glob. */
        tag: z.string().max(500).default(''),
        /** For `schedule`: a five-field cron expression. */
        schedule: z.string().max(200).default('0 3 * * *'),
        timezone: z.string().min(1).max(100).default('UTC'),
        /** For `schedule`: run a missed release once, or skip to the next time. */
        catchUp: z.enum(['skip', 'runOnce']).default('skip'),
        rules: z.array(releaseRuleSchema).max(50).default([]),
        /** What happens when no enabled rule matches, in rules mode. */
        fallback: z.enum(['deploy', 'skip']).default('skip'),
        webhooks: z.array(releaseInboundWebhookSchema).max(20).default([]),
        scripts: releaseScriptsSchema.default({
            before: '',
            after: '',
            onFailure: '',
        }),
        /** Releases are blocked or queued inside these windows. */
        windows: z.array(releaseFreezeWindowSchema).max(20).default([]),
        concurrency: releaseConcurrencySchema.default('queue'),
        /** How many distinct people must approve when approval is required. */
        approvalsRequired: z.int().min(1).max(10).default(1),
        requireApproval: z.boolean().default(false),
        rollback: releaseRollbackSchema.default({
            enabled: true,
            strategy: 'previous-release',
            automatic: false,
            maxAttempts: 1,
        }),
    })
    .strict()
export type ReleasePolicy = z.infer<typeof releasePolicySchema>

/** The policy as a screen may read it: the webhook secret becomes a flag. */
export const releasePolicyViewSchema = releasePolicySchema.extend({
    webhooks: z.array(
        releaseInboundWebhookSchema.omit({ secret: true }).extend({
            secretSet: z.boolean(),
        })
    ),
})
export type ReleasePolicyView = z.infer<typeof releasePolicyViewSchema>

/**
 * The policy as a FILE may carry it: no secret, no server-only flag. A manifest
 * that needs a webhook declares its name/events/ref; the secret is a server
 * setting and never round-trips through git.
 */
export const manifestReleasePolicySchema = releasePolicySchema.extend({
    webhooks: z
        .array(releaseInboundWebhookSchema.omit({ secret: true }))
        .default([]),
})
export type ManifestReleasePolicy = z.infer<typeof manifestReleasePolicySchema>

/** Everything persisted beside the policy, for optimistic concurrency. */
export const releasePolicyRecordSchema = z.object({
    policy: releasePolicyViewSchema,
    /** Monotonic per service; the write must send the one it read. */
    version: z.int().nonnegative(),
    updatedAt: z.string().nullable(),
    updatedBy: z.string().nullable(),
    /** Validation findings a legacy/edited value still has. Empty is healthy. */
    problems: z.array(z.string()),
})
export type ReleasePolicyRecord = z.infer<typeof releasePolicyRecordSchema>

export const releasePolicyWriteSchema = releasePolicySchema.extend({
    /** The version the editor read; a mismatch is a conflict, not a last-write-wins. */
    expectedVersion: z.int().nonnegative().optional(),
})
export type ReleasePolicyWriteInput = z.infer<typeof releasePolicyWriteSchema>

/** The policy a service that never saved one starts from. */
export function defaultReleasePolicy(
    input: {
        readonly branch?: string | null
        readonly tag?: string | null
        readonly trigger?: string | null
    } = {}
): ReleasePolicy {
    const trigger = input.trigger ?? 'manual'
    const mode: ReleaseMode =
        trigger === 'push'
            ? 'push'
            : trigger === 'tag'
              ? 'tag'
              : trigger === 'new-image'
                ? 'image'
                : 'manual'
    const branch =
        input.branch !== undefined &&
        input.branch !== null &&
        input.branch !== ''
            ? input.branch
            : mode === 'push'
              ? 'main'
              : ''
    const tag =
        input.tag !== undefined && input.tag !== null && input.tag !== ''
            ? input.tag
            : mode === 'tag'
              ? 'v*'
              : ''
    return releasePolicySchema.parse({
        mode,
        branch,
        tag,
        rules:
            mode === 'manual'
                ? []
                : [
                      {
                          id: 'rule_default',
                          name:
                              mode === 'tag'
                                  ? 'Deploy a tagged release'
                                  : mode === 'image'
                                    ? 'Deploy the newest image'
                                    : 'Deploy from the main branch',
                          event:
                              mode === 'tag'
                                  ? 'tag'
                                  : mode === 'image'
                                    ? 'image'
                                    : 'push',
                          branch: mode === 'push' ? branch : '',
                          tag: mode === 'tag' ? tag : '',
                          action: 'deploy',
                      },
                  ],
    })
}

/**
 * Normalise a stored value against the current shape.
 *
 * A row written by an older build may miss the fields added since; parsing it
 * through the schema fills the defaults. A row that does not parse at all is
 * NOT silently replaced: the caller gets the problems and decides. This
 * function only normalises what parses.
 */
export function normalizeReleasePolicy(value: unknown): ReleasePolicy | null {
    const parsed = releasePolicySchema.safeParse(value)
    return parsed.success ? parsed.data : null
}

/** Drop every webhook secret from a policy before it leaves the server. */
export function toReleasePolicyView(policy: ReleasePolicy): ReleasePolicyView {
    return releasePolicyViewSchema.parse({
        ...policy,
        webhooks: policy.webhooks.map(({ secret, ...hook }) => ({
            ...hook,
            secretSet: typeof secret === 'string' && secret.length > 0,
        })),
    })
}

/** The file-safe form: same policy, webhook secrets removed entirely. */
export function toReleasePolicyManifest(
    policy: ReleasePolicy
): ManifestReleasePolicy {
    return manifestReleasePolicySchema.parse({
        ...policy,
        webhooks: policy.webhooks.map(({ secret: _secret, ...hook }) => hook),
    })
}

// ─── validation ────────────────────────────────────────────────────────────

const MONTH_NAMES = [
    'JAN',
    'FEB',
    'MAR',
    'APR',
    'MAY',
    'JUN',
    'JUL',
    'AUG',
    'SEP',
    'OCT',
    'NOV',
    'DEC',
]
const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

const CRON_FIELDS = [
    { label: 'minute', min: 0, max: 59, names: undefined },
    { label: 'hour', min: 0, max: 23, names: undefined },
    { label: 'day of month', min: 1, max: 31, names: undefined },
    { label: 'month', min: 1, max: 12, names: MONTH_NAMES },
    { label: 'weekday', min: 0, max: 7, names: DAY_NAMES },
] as const

function cronValue(text: string, names: readonly string[] | undefined): number {
    if (names !== undefined) {
        const named = names.indexOf(text.toUpperCase())
        if (named >= 0) return names === MONTH_NAMES ? named + 1 : named
    }
    return /^\d+$/.test(text) ? Number(text) : Number.NaN
}

function cronItemProblem(
    item: string,
    field: (typeof CRON_FIELDS)[number]
): string | null {
    if (item === '') return `the ${field.label} has an empty item`
    const [range, step, extra] = item.split('/')
    if (extra !== undefined || range === undefined)
        return `"${item}" is not a ${field.label} value`
    if (step !== undefined) {
        if (!/^\d+$/.test(step))
            return `"${item}" has a step that is not a number`
        if (Number(step) === 0) return `"${item}" has a step of zero`
    }
    if (range === '*') return null
    const [first, last, third] = range.split('-')
    if (third !== undefined || first === undefined)
        return `"${item}" is not a ${field.label} value`
    const start = cronValue(first, field.names)
    if (!Number.isFinite(start) || start < field.min || start > field.max)
        return `"${first}" is not a ${field.label} value`
    if (last !== undefined) {
        const end = cronValue(last, field.names)
        if (!Number.isFinite(end) || end < field.min || end > field.max)
            return `"${last}" is not a ${field.label} value`
        if (start > end)
            return `the ${field.label} range "${range}" runs backwards`
    }
    return null
}

/** The reason a five-field cron expression is not usable, or null. */
export function releaseCronProblem(expression: string): string | null {
    const trimmed = expression.trim()
    if (trimmed === '') return 'the schedule is empty'
    const fields = trimmed.split(/\s+/)
    if (fields.length !== 5)
        return 'a schedule has five fields (minute, hour, day, month, weekday)'
    for (const [index, text] of fields.entries()) {
        const field = CRON_FIELDS[index]
        if (field === undefined) continue
        for (const item of text.split(',')) {
            const problem = cronItemProblem(item, field)
            if (problem !== null) return problem
        }
    }
    return null
}

function knownTimeZone(timezone: string): boolean {
    try {
        Intl.DateTimeFormat('en-US', { timeZone: timezone })
        return true
    } catch {
        return false
    }
}

/**
 * Everything wrong with a policy, written for the person who has to fix it.
 *
 * Pure: the save path and the manifest's plan both call it, so a manifest
 * cannot describe a release the save endpoint would refuse.
 */
export function releasePolicyProblems(policy: ReleasePolicy): string[] {
    const problems: string[] = []
    const who = 'The release policy'

    if (policy.mode === 'push' && policy.branch.trim() === '')
        problems.push(`${who}: a push deployment needs the branch to watch.`)
    if (policy.mode === 'tag' && policy.tag.trim() === '')
        problems.push(
            `${who}: a tag deployment needs the tag pattern to watch.`
        )
    if (
        policy.mode === 'schedule' ||
        policy.rules.some((rule) => rule.enabled && rule.event === 'schedule')
    ) {
        const problem = releaseCronProblem(policy.schedule)
        if (problem !== null) problems.push(`${who}: ${problem}.`)
    }
    if (policy.mode === 'webhook' && policy.webhooks.length === 0)
        problems.push(
            `${who}: a webhook deployment needs at least one webhook.`
        )
    if (
        policy.mode === 'rules' &&
        policy.rules.filter((rule) => rule.enabled).length === 0
    )
        problems.push(
            `${who}: a rules deployment needs at least one active rule.`
        )

    if (!knownTimeZone(policy.timezone))
        problems.push(
            `${who}: "${policy.timezone}" is not a time zone this server knows.`
        )

    const hookIds = new Set(policy.webhooks.map((hook) => hook.id))
    const ruleNames = new Set<string>()
    for (const rule of policy.rules) {
        const label = rule.name.trim() === '' ? 'A rule' : `"${rule.name}"`
        if (rule.name.trim() === '')
            problems.push(`${who}: every rule needs a name.`)
        else if (ruleNames.has(rule.name.trim().toLowerCase()))
            problems.push(`${who}: two rules are called "${rule.name}".`)
        ruleNames.add(rule.name.trim().toLowerCase())

        if (
            (rule.event === 'push' || rule.event === 'pull_request') &&
            rule.branch.trim() === ''
        )
            problems.push(`${who}: ${label} needs a branch pattern.`)
        if (
            (rule.event === 'tag' || rule.event === 'release') &&
            rule.tag.trim() === ''
        )
            problems.push(`${who}: ${label} needs a tag pattern.`)
        if (
            rule.event === 'webhook' &&
            (rule.hookId === null || !hookIds.has(rule.hookId))
        )
            problems.push(
                `${who}: ${label} must name the webhook it listens for.`
            )
        if (rule.action === 'preview' && rule.event !== 'pull_request')
            problems.push(
                `${who}: ${label} asks for a preview, which only a pull request can start.`
            )
        if (rule.action === 'preview' && rule.environment.trim() === '')
            problems.push(
                `${who}: ${label} needs the preview environment it creates.`
            )
        if (rule.labels.some((text) => text.trim() === ''))
            problems.push(`${who}: ${label} has an empty pull-request label.`)
    }

    const hookNames = new Set<string>()
    for (const hook of policy.webhooks) {
        const name = hook.name.trim() === '' ? 'unnamed' : hook.name.trim()
        if (hook.name.trim() === '')
            problems.push(`${who}: every webhook needs a name.`)
        if (hook.secret === undefined || hook.secret.trim().length < 8)
            problems.push(
                `${who}: the webhook "${name}" needs a secret of at least 8 characters.`
            )
        if (hook.events.length === 0)
            problems.push(
                `${who}: the webhook "${name}" subscribes to no event.`
            )
        if (hookNames.has(name.toLowerCase()))
            problems.push(`${who}: two webhooks are called "${name}".`)
        hookNames.add(name.toLowerCase())
    }

    const windowNames = new Set<string>()
    for (const window of policy.windows) {
        if (windowNames.has(window.name.trim().toLowerCase()))
            problems.push(
                `${who}: two deployment windows are called "${window.name}".`
            )
        windowNames.add(window.name.trim().toLowerCase())
        if (!knownTimeZone(window.timezone))
            problems.push(
                `${who}: the window "${window.name}" uses "${window.timezone}", which is not a known time zone.`
            )
        const from = window.from.split(':').map(Number)
        const to = window.to.split(':').map(Number)
        const fromMinutes = (from[0] ?? 0) * 60 + (from[1] ?? 0)
        const toMinutes = (to[0] ?? 0) * 60 + (to[1] ?? 0)
        if (
            window.days.length > 0 &&
            fromMinutes === toMinutes &&
            window.from !== window.to
        )
            problems.push(
                `${who}: the window "${window.name}" starts and ends at the same minute.`
            )
    }

    return problems
}

/**
 * The scripts the execution workflow consumes for the pre/post deploy hooks.
 *
 * `before` is the pre-deploy command (it runs after the build, before the
 * routed release), `after` is the post-deploy command (it runs once the new
 * copies pass their health gate). The runtime already reads those two fields
 * from the service's builder config; the save path writes them from here, so
 * the policy is the single author instead of a second, unwritten copy.
 */
export function releaseLifecycleCommands(policy: ReleasePolicy): {
    preDeployCommand: string | null
    postDeployCommand: string | null
} {
    const before = policy.scripts.before.trim()
    const after = policy.scripts.after.trim()
    return {
        preDeployCommand: before === '' ? null : before,
        postDeployCommand: after === '' ? null : after,
    }
}
