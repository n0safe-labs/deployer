import { providerKind, type SourceDecl, type Trigger } from '../model'

import type {
    ReleasePolicyRecord,
    ReleasePolicyWriteInput,
} from '@deployer/bff-contracts'

/**
 * How a release starts: the release policy of one component.
 *
 * The source describes WHAT to deploy; this describes WHEN. They are separate on
 * purpose — moving a repository from a branch to a tag must not require re-asking
 * who may approve a production release.
 *
 * Six modes cover the ways a team actually ships:
 *
 *   manual    nothing runs until someone presses Release
 *   push      every push to a branch (or to the paths that matter)
 *   tag       every tag or GitHub/GitLab release matching a pattern
 *   image     a registry tag whose digest changed (for a prebuilt image)
 *   rules     an ordered list of conditions decides deploy / preview / skip
 *   webhook   an incoming call (CI, another system) starts a release
 *   schedule  a cron expression starts a release
 *
 * The rules are the general form; a single push-to-main is just the shortest one.
 * Pure data and functions: the form edits it, the manifest prints it, and a backend
 * receives the same shape.
 */

export type ReleaseMode =
    'manual' | 'push' | 'tag' | 'image' | 'rules' | 'webhook' | 'schedule'

export type RuleEvent =
    | 'push'
    | 'tag'
    | 'pull_request'
    | 'release'
    | 'image'
    | 'webhook'
    | 'schedule'
    | 'manual'

export type RuleAction = 'deploy' | 'preview' | 'skip'

export type DeployStrategy =
    'standard' | 'rolling' | 'blue-green' | 'canary' | 'custom'

export type ReleaseConcurrency = 'allow' | 'queue' | 'cancel'

export interface DeployRule {
    id: string
    name: string
    enabled: boolean
    event: RuleEvent
    /** Glob. Empty means every branch. */
    branch: string
    /** Glob. Empty means every tag. */
    tag: string
    /** For a pull request: the branch it targets. Empty means any. */
    baseBranch: string
    /** For a pull request: every label must be present. */
    labels: string[]
    /** For a pull request: include drafts. */
    includeDrafts: boolean
    /** For a webhook event: which declared webhook must call in. */
    hookId: string | null
    /** Changed paths that make the rule match. Empty means every change. */
    paths: string[]
    /** Changed paths that never match, even when `paths` does. */
    excludePaths: string[]
    /** Every include glob must match (instead of any one of them). */
    requireAllPaths: boolean
    action: RuleAction
    /** A label the release is recorded under, such as `production`. */
    environment: string
    strategy: DeployStrategy
    bypassCache: boolean
    requireApproval: boolean
    /** A shell command run before the release (or after, per the scripts below). */
    script: string
}

/** A recurring window during which releases are blocked or queued: a freeze, a change window. */
export interface FreezeWindow {
    id: string
    name: string
    /** 0 is Sunday. Empty means every day. */
    days: number[]
    /** `HH:MM`, inclusive. */
    from: string
    /** `HH:MM`, exclusive. `00:00` to `00:00` means the whole day. */
    to: string
    timezone: string
    action: 'block' | 'queue'
    /** Off keeps the window in the list, but it never applies to a release. */
    enabled: boolean
}

export interface InboundWebhook {
    id: string
    name: string
    /** The shared secret the caller must present; stored, never shown again. */
    secret: string
    /** Which payload events start a release. Empty means every event. */
    events: RuleEvent[]
    /** A glob the payload's ref must match, such as `refs/heads/main`. */
    ref: string
    enabled: boolean
}

export interface ReleaseScripts {
    /** Runs before the image is built. A failure stops the release. */
    before: string
    /** Runs after the new copies are healthy. */
    after: string
    /** Runs when the release fails. */
    onFailure: string
}

/** What a failed or requested rollback restores. */
export interface ReleaseRollback {
    enabled: boolean
    strategy: 'previous-image' | 'previous-release' | 'manual'
    /** Roll back automatically after a failed health gate. */
    automatic: boolean
    /** Attempts before the automatic rollback gives up and pages a person. */
    maxAttempts: number
}

export interface ReleasePolicy {
    mode: ReleaseMode
    /** For `push`: the branch glob. */
    branch: string
    /** For `tag`: the tag glob. */
    tag: string
    /** For `schedule`: a five-field cron expression. */
    schedule: string
    timezone: string
    /** For `schedule`: run a missed release once, or skip it until the next time. */
    catchUp: 'skip' | 'runOnce'
    rules: DeployRule[]
    /** What happens when no enabled rule matches, in rules mode. */
    fallback: 'deploy' | 'skip'
    webhooks: InboundWebhook[]
    scripts: ReleaseScripts
    /** Releases are blocked or queued inside these windows. */
    windows: FreezeWindow[]
    concurrency: ReleaseConcurrency
    /** How many distinct people must approve when approval is required. */
    approvalsRequired: number
    requireApproval: boolean
    /** The rollback half of the policy; the server stores the same shape. */
    rollback: ReleaseRollback
}

/** The group-setting keys the release policy persists to. */
export const RELEASE_APPROVALS_SETTING = 'releases.approvals'
export const RELEASE_APPROVERS_SETTING = 'releases.approvers'
export const RELEASE_FREEZE_WINDOWS_SETTING = 'releases.freezeWindows'

/** Enough approvers for a small team; the number control mirrors this. */
export const MAX_RELEASE_APPROVERS = 10

/** Enough recurring windows for a year of holidays; more means the setting is misused. */
export const MAX_FREEZE_WINDOWS = 20

export const RELEASE_MODES: readonly {
    value: ReleaseMode
    label: string
    hint: string
}[] = [
    {
        value: 'manual',
        label: 'Only when I start it',
        hint: 'Nothing runs until someone presses Deploy.',
    },
    {
        value: 'push',
        label: 'Every push to a branch',
        hint: 'The platform builds and deploys on each commit that changes the watched paths.',
    },
    {
        value: 'tag',
        label: 'Every new tag or release',
        hint: 'A tag (or a GitHub/GitLab release) matching the pattern starts a deployment.',
    },
    {
        value: 'image',
        label: 'When the image tag changes',
        hint: 'The platform watches the tag and deploys when its digest changes.',
    },
    {
        value: 'rules',
        label: 'When one of my rules matches',
        hint: 'An ordered list of conditions decides deploy, preview or skip.',
    },
    {
        value: 'webhook',
        label: 'When a webhook calls in',
        hint: 'CI or another system starts a deployment with an authenticated request.',
    },
    {
        value: 'schedule',
        label: 'On a schedule',
        hint: 'A cron expression starts a deployment at fixed times.',
    },
]

export const RULE_EVENTS: readonly {
    value: RuleEvent
    label: string
    hint: string
}[] = [
    {
        value: 'push',
        label: 'A branch is pushed',
        hint: 'Matches a branch glob and optional changed paths.',
    },
    {
        value: 'pull_request',
        label: 'A pull request is opened or updated',
        hint: 'Useful for previews. Matches the source and target branch.',
    },
    {
        value: 'tag',
        label: 'A tag is pushed',
        hint: 'Matches a tag glob, such as v*.',
    },
    {
        value: 'release',
        label: 'A release is published',
        hint: 'A GitHub or GitLab release, including its tag.',
    },
    {
        value: 'image',
        label: 'An image tag changes',
        hint: 'The digest behind the tag moved.',
    },
    {
        value: 'webhook',
        label: 'An inbound webhook calls in',
        hint: 'A named caller presents its secret.',
    },
    {
        value: 'schedule',
        label: 'The schedule fires',
        hint: 'A cron expression matched.',
    },
    {
        value: 'manual',
        label: 'Someone starts it',
        hint: 'Always matches when a person asks.',
    },
]

export const RULE_ACTIONS: readonly {
    value: RuleAction
    label: string
    hint: string
}[] = [
    {
        value: 'deploy',
        label: 'Deploy to the environment',
        hint: 'Build and replace the running copies.',
    },
    {
        value: 'preview',
        label: 'Create a preview',
        hint: 'A temporary copy on its own hostname, torn down when the branch closes.',
    },
    {
        value: 'skip',
        label: 'Skip',
        hint: 'Matches, but deliberately does nothing. Stops later rules from running.',
    },
]

export const DEPLOY_STRATEGIES: readonly {
    value: DeployStrategy
    label: string
    hint: string
}[] = [
    {
        value: 'standard',
        label: 'Standard',
        hint: 'The project’s default rollout.',
    },
    {
        value: 'rolling',
        label: 'Rolling',
        hint: 'Replace copies one at a time; old and new overlap briefly.',
    },
    {
        value: 'blue-green',
        label: 'Blue-green',
        hint: 'Start the new version beside the old, then switch traffic at once.',
    },
    {
        value: 'canary',
        label: 'Canary',
        hint: 'Send a small share of traffic first, then all of it.',
    },
    {
        value: 'custom',
        label: 'Custom',
        hint: 'A strategy your platform extension provides.',
    },
]

export const CONCURRENCIES: readonly {
    value: ReleaseConcurrency
    label: string
    hint: string
}[] = [
    {
        value: 'allow',
        label: 'Allow overlapping deployments',
        hint: 'The newest deployment starts even if the last is still running.',
    },
    {
        value: 'queue',
        label: 'Queue them',
        hint: 'One at a time, in the order they arrived.',
    },
    {
        value: 'cancel',
        label: 'Cancel the running one',
        hint: 'The newest deployment wins; the previous one is stopped.',
    },
]

export const TIMEZONES: readonly { value: string; label: string }[] = [
    { value: 'UTC', label: 'UTC' },
    { value: 'Europe/Paris', label: 'Europe/Paris' },
    { value: 'Europe/London', label: 'Europe/London' },
    { value: 'America/New_York', label: 'America/New_York' },
    { value: 'America/Los_Angeles', label: 'America/Los_Angeles' },
    { value: 'Asia/Tokyo', label: 'Asia/Tokyo' },
]

/** Stable, collision-free even after a reload: the old module counter restarted at 1. */
function id(prefix: string): string {
    const random =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    return `${prefix}_${random}`
}

function triggerToMode(trigger: Trigger): ReleaseMode {
    switch (trigger) {
        case 'push':
            return 'push'
        case 'tag':
            return 'tag'
        case 'new-image':
            return 'image'
        default:
            return 'manual'
    }
}

/** The modes that mean something for this source. A registry has no branch to push. */
export function releaseModesFor(
    source: SourceDecl
): readonly (typeof RELEASE_MODES)[number][] {
    const family = providerKind(source.provider).family
    if (family === 'git' || family === 'archive') {
        return RELEASE_MODES.filter((entry) => entry.value !== 'image')
    }
    if (family === 'registry') {
        return RELEASE_MODES.filter(
            (entry) => entry.value !== 'push' && entry.value !== 'tag'
        )
    }
    if (family === 'platform') {
        return RELEASE_MODES.filter(
            (entry) => entry.value === 'manual' || entry.value === 'rules'
        )
    }
    return RELEASE_MODES.filter(
        (entry) => entry.value === 'manual' || entry.value === 'rules'
    )
}

/** The events a rule can use, given the source family. */
export function ruleEventsFor(
    source: SourceDecl
): readonly (typeof RULE_EVENTS)[number][] {
    const family = providerKind(source.provider).family
    if (family === 'registry') {
        return RULE_EVENTS.filter(
            (entry) =>
                entry.value !== 'push' &&
                entry.value !== 'tag' &&
                entry.value !== 'pull_request'
        )
    }
    if (family === 'platform') {
        return RULE_EVENTS.filter(
            (entry) => entry.value === 'manual' || entry.value === 'image'
        )
    }
    return RULE_EVENTS
}

/** A release policy that describes what the source already says, when none was set. */
export function defaultReleasePolicy(source: SourceDecl): ReleasePolicy {
    const mode = triggerToMode(source.trigger)
    return {
        mode,
        branch:
            source.refType === 'branch'
                ? source.ref
                : mode === 'push'
                  ? 'main'
                  : '',
        tag: source.refType === 'tag' ? source.ref : mode === 'tag' ? 'v*' : '',
        schedule: '0 3 * * *',
        timezone: 'UTC',
        catchUp: 'skip',
        rules: [defaultRule(source)],
        fallback: 'skip',
        webhooks: [],
        scripts: { before: '', after: '', onFailure: '' },
        windows: [],
        concurrency: 'queue',
        approvalsRequired: 1,
        requireApproval: false,
        rollback: {
            enabled: true,
            strategy: 'previous-release',
            automatic: false,
            maxAttempts: 1,
        },
    }
}

/** The one rule a new policy starts with: push/PR/tag, matching the source. */
export function defaultRule(source: SourceDecl): DeployRule {
    const family = providerKind(source.provider).family
    const event: RuleEvent =
        family === 'registry'
            ? 'image'
            : source.refType === 'tag'
              ? 'tag'
              : 'push'
    return {
        id: id('rule'),
        name:
            event === 'push'
                ? 'Deploy from the main branch'
                : event === 'tag'
                  ? 'Deploy a tagged release'
                  : 'Deploy the newest image',
        enabled: true,
        event,
        branch:
            event === 'push'
                ? source.refType === 'branch'
                    ? source.ref
                    : 'main'
                : '',
        tag:
            event === 'tag'
                ? source.refType === 'tag'
                    ? source.ref
                    : 'v*'
                : '',
        baseBranch: '',
        labels: [],
        includeDrafts: false,
        hookId: null,
        paths: [],
        excludePaths: [],
        requireAllPaths: false,
        action: 'deploy',
        environment: '',
        strategy: 'standard',
        bypassCache: false,
        requireApproval: false,
        script: '',
    }
}

export function newWindow(): FreezeWindow {
    return {
        id: id('win'),
        name: 'Change freeze',
        days: [],
        from: '17:00',
        to: '09:00',
        timezone: 'UTC',
        action: 'block',
        enabled: true,
    }
}

export function newRule(source: SourceDecl): DeployRule {
    const base = defaultRule(source)
    return {
        ...base,
        id: id('rule'),
        name: '',
        enabled: true,
        paths: [],
    }
}

export function newWebhook(): InboundWebhook {
    return {
        id: id('hook'),
        name: '',
        secret: '',
        events: ['push'],
        ref: '',
        enabled: true,
    }
}

/** The policy stored on the source, normalised against the current shape. */
export function releasePolicyOf(source: SourceDecl): ReleasePolicy {
    if (source.release === undefined) return defaultReleasePolicy(source)
    const base = defaultReleasePolicy(source)
    const policy = source.release
    return {
        ...base,
        ...policy,
        catchUp: policy.catchUp,
        fallback: policy.fallback,
        windows: policy.windows.map((window) => ({
            ...window,
            enabled: window.enabled,
        })),
        approvalsRequired: policy.approvalsRequired,
        webhooks: policy.webhooks.map((hook) => ({
            ...hook,
            events: hook.events,
            enabled: hook.enabled,
        })),
        rules: policy.rules.map((rule) => ({
            ...defaultRule(source),
            ...rule,
            baseBranch: rule.baseBranch,
            labels: rule.labels,
            includeDrafts: rule.includeDrafts,
            hookId: rule.hookId,
            paths: rule.paths,
            excludePaths: rule.excludePaths,
        })),
    }
}

/** Map the policy's mode back onto the source's `trigger`, which older code still reads. */
export function triggerForMode(mode: ReleaseMode): Trigger {
    switch (mode) {
        case 'push':
            return 'push'
        case 'tag':
            return 'tag'
        case 'image':
            return 'new-image'
        default:
            return 'manual'
    }
}

/** Apply a policy to a source, keeping its trigger in step. */
export function withReleasePolicy(
    source: SourceDecl,
    release: ReleasePolicy
): SourceDecl {
    return { ...source, release, trigger: triggerForMode(release.mode) }
}

/**
 * Read a policy the server stored into the wizard's draft shape.
 *
 * The stored view never returns a webhook secret (`secretSet` replaces it), so the draft
 * carries an empty secret: saving it unchanged keeps the stored one for the same hook id.
 * Everything else — including `schedule`, `timezone` and `catchUp` — is the same shape the
 * editor and `withReleasePolicy` already use.
 */
export function releasePolicyFrom(
    record: Pick<ReleasePolicyRecord, 'policy'>,
    source: SourceDecl
): ReleasePolicy {
    const policy = record.policy
    return {
        ...defaultReleasePolicy(source),
        ...policy,
        scripts: { ...policy.scripts },
        rollback: { ...policy.rollback },
        windows: policy.windows.map((window) => ({
            ...window,
            days: [...window.days],
        })),
        webhooks: policy.webhooks.map((hook) => ({
            id: hook.id,
            name: hook.name,
            secret: '',
            events: [...hook.events],
            ref: hook.ref,
            enabled: hook.enabled,
        })),
        rules: policy.rules.map((rule) => ({
            ...defaultRule(source),
            ...rule,
            labels: [...rule.labels],
            paths: [...rule.paths],
            excludePaths: [...rule.excludePaths],
        })),
    }
}

/**
 * The server write body for the draft policy.
 *
 * The persisted view has no way to tell "keep the stored webhook secret" from "clear it",
 * so an empty draft secret is omitted and the server preserves the existing secret for that
 * hook id. `expectedVersion` is the `version` the read returned; omit it for the first save.
 */
export function releasePolicyWriteOf(
    policy: ReleasePolicy,
    expectedVersion?: number
): ReleasePolicyWriteInput {
    return {
        ...policy,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
        webhooks: policy.webhooks.map((hook) => {
            const secret = hook.secret.trim()
            return {
                id: hook.id,
                name: hook.name,
                events: [...hook.events],
                ref: hook.ref,
                enabled: hook.enabled,
                ...(secret === '' ? {} : { secret }),
            }
        }),
    }
}

/**
 * The first-save body for a draft policy, for the create flow.
 *
 * Exported under this name because the service row (and therefore the project/service ids)
 * exists only after create: the caller builds the draft first, creates, then writes this
 * body. `expectedVersion` is deliberately absent — a first save has no version to guard.
 */
export function toReleasePolicyWrite(
    policy: ReleasePolicy
): ReleasePolicyWriteInput {
    return releasePolicyWriteOf(policy)
}

/**
 * The watched ref changed: rewrite every rule and field that named the old one.
 * A rule that targeted `main` follows the operator to the new branch; a rule with its
 * own pattern is left alone.
 */
export function rewritePolicyRef(
    policy: ReleasePolicy,
    from: string,
    to: string
): ReleasePolicy {
    if (from === '' || from === to) return policy
    return {
        ...policy,
        branch: policy.branch === from ? to : policy.branch,
        tag: policy.tag === from ? to : policy.tag,
        rules: policy.rules.map((rule) => ({
            ...rule,
            branch: rule.branch === from ? to : rule.branch,
            tag: rule.tag === from ? to : rule.tag,
        })),
    }
}

/** Changing the kind of ref a source follows keeps a policy that cannot apply from lingering. */
export function policyForRefType(
    policy: ReleasePolicy,
    refType: SourceDecl['refType'],
    ref: string
): ReleasePolicy {
    if (
        policy.mode === 'rules' ||
        policy.mode === 'webhook' ||
        policy.mode === 'schedule' ||
        policy.mode === 'manual'
    )
        return policy
    if (refType === 'branch')
        return {
            ...policy,
            mode: 'push',
            branch:
                ref !== ''
                    ? ref
                    : policy.branch === ''
                      ? 'main'
                      : policy.branch,
        }
    if (refType === 'tag')
        return {
            ...policy,
            mode: 'tag',
            tag: ref !== '' ? ref : policy.tag === '' ? 'v*' : policy.tag,
        }
    if (refType === 'version' || refType === 'pattern' || refType === 'digest')
        return { ...policy, mode: 'image' }
    return { ...policy, mode: 'manual' }
}

/** Five fields, numbers, `*`, ranges, lists, steps and month/week names. Enough for cron. */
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

const CRON_FIELDS: readonly {
    label: string
    min: number
    max: number
    names?: readonly string[]
}[] = [
    { label: 'minute', min: 0, max: 59 },
    { label: 'hour', min: 0, max: 23 },
    { label: 'day of month', min: 1, max: 31 },
    { label: 'month', min: 1, max: 12, names: MONTH_NAMES },
    { label: 'weekday', min: 0, max: 7, names: DAY_NAMES },
]

function cronValue(text: string, names: readonly string[] | undefined): number {
    if (names !== undefined) {
        const named = names.indexOf(text.toUpperCase())
        if (named >= 0) return names === MONTH_NAMES ? named + 1 : named
    }
    return /^\d+$/.test(text) ? Number(text) : Number.NaN
}

/** One item of a cron field: every value, a number, a range, or any of those with a step. */
function cronItemProblem(
    item: string,
    field: (typeof CRON_FIELDS)[number]
): string | null {
    if (item === '') return `the ${field.label} has an empty item`
    const [range, step, extra] = item.split('/')
    if (extra !== undefined || range === undefined)
        return `“${item}” is not a ${field.label} value`
    if (step !== undefined) {
        if (!/^\d+$/.test(step))
            return `“${item}” has a step that is not a number`
        if (Number(step) === 0) return `“${item}” has a step of zero`
    }
    if (range === '*') return null
    const [first, last, third] = range.split('-')
    if (third !== undefined || first === undefined)
        return `“${item}” is not a ${field.label} value`
    const start = cronValue(first, field.names)
    if (!Number.isFinite(start) || start < field.min || start > field.max)
        return `“${first}” is not a ${field.label} value`
    if (last !== undefined) {
        const end = cronValue(last, field.names)
        if (!Number.isFinite(end) || end < field.min || end > field.max)
            return `“${last}” is not a ${field.label} value`
        if (start > end)
            return `the ${field.label} range “${range}” runs backwards`
    }
    return null
}

export function cronProblem(expression: string): string | null {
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

export interface ReleasePolicyCheckOptions {
    who?: string
    /** The environments the service is actually placed in. */
    environments?: readonly string[]
    /** The chosen runner kind, to keep a schedule rule honest. */
    runnerKind?: string
    /** A stateful component cannot use blue-green or canary. */
    stateful?: boolean
}

function patternProblem(pattern: string): string | null {
    if (pattern === '') return null
    if (/\s/.test(pattern)) return 'a pattern cannot contain spaces'
    if (pattern.includes('\0')) return 'a pattern cannot contain a null byte'
    if (pattern.includes('..')) return 'a pattern cannot contain ..'
    return null
}

function windowProblem(window: FreezeWindow): string | null {
    if (window.name.trim() === '') return 'a window needs a name'
    if (window.days.some((day) => !Number.isInteger(day) || day < 0 || day > 6))
        return 'a window day is 0 (Sunday) to 6 (Saturday)'
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(window.from))
        return 'a window starts at HH:MM'
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(window.to))
        return 'a window ends at HH:MM'
    if (window.timezone.trim() === '') return 'a window needs a time zone'
    if (!['block', 'queue'].includes(window.action))
        return 'a window blocks or queues the deployment'
    if (typeof window.enabled !== 'boolean')
        return 'a window is either on or off'
    return null
}

/** Everything wrong with a policy, written for the person who has to fix it. */
export function releasePolicyProblems(
    policy: ReleasePolicy,
    source: SourceDecl,
    options: string | ReleasePolicyCheckOptions = 'The deployment rules'
): string[] {
    const check: ReleasePolicyCheckOptions =
        typeof options === 'string' ? { who: options } : options
    const who = check.who ?? 'The deployment rules'
    const problems: string[] = []
    const family = providerKind(source.provider).family

    if (policy.mode === 'push') {
        if (policy.branch.trim() === '')
            problems.push(
                `${who}: a push deployment needs the branch to watch.`
            )
        else {
            const problem = patternProblem(policy.branch)
            if (problem !== null) problems.push(`${who}: ${problem}.`)
        }
    }
    if (policy.mode === 'tag') {
        if (policy.tag.trim() === '')
            problems.push(
                `${who}: a tag deployment needs the tag pattern to watch.`
            )
        else {
            const problem = patternProblem(policy.tag)
            if (problem !== null) problems.push(`${who}: ${problem}.`)
        }
    }
    if (
        policy.mode === 'schedule' ||
        policy.rules.some((rule) => rule.event === 'schedule')
    ) {
        const problem = cronProblem(policy.schedule)
        if (problem !== null) problems.push(`${who}: ${problem}.`)
        if (!isKnownTimeZone(policy.timezone))
            problems.push(
                `${who}: “${policy.timezone}” is not a time zone this browser knows.`
            )
    }
    if (policy.mode === 'webhook' && policy.webhooks.length === 0) {
        problems.push(
            `${who}: a webhook deployment needs at least one webhook.`
        )
    }
    if (
        policy.mode === 'rules' &&
        policy.rules.filter((rule) => rule.enabled).length === 0
    ) {
        problems.push(
            `${who}: a rules deployment needs at least one active rule.`
        )
    }
    if (policy.rules.length > 50) problems.push(`${who}: at most 50 rules.`)
    if (policy.webhooks.length > 20)
        problems.push(`${who}: at most 20 webhooks.`)
    if (policy.windows.length > MAX_FREEZE_WINDOWS)
        problems.push(
            `${who}: at most ${String(MAX_FREEZE_WINDOWS)} deployment windows.`
        )
    if (
        policy.requireApproval &&
        (!Number.isInteger(policy.approvalsRequired) ||
            policy.approvalsRequired < 1 ||
            policy.approvalsRequired > MAX_RELEASE_APPROVERS)
    ) {
        problems.push(
            `${who}: approvals required is a whole number from 1 to ${String(MAX_RELEASE_APPROVERS)}.`
        )
    }
    if (policy.rollback.automatic && !policy.rollback.enabled) {
        problems.push(
            `${who}: automatic rollback needs rollback to be enabled.`
        )
    }
    if (
        !Number.isInteger(policy.rollback.maxAttempts) ||
        policy.rollback.maxAttempts < 1 ||
        policy.rollback.maxAttempts > 5
    ) {
        problems.push(
            `${who}: rollback attempts is a whole number from 1 to 5.`
        )
    }

    const hookIds = new Set(policy.webhooks.map((hook) => hook.id))
    const ruleNames = new Set<string>()
    for (const rule of policy.rules) {
        const label =
            rule.name.trim() === '' ? 'A rule' : `“${rule.name.trim()}”`
        if (rule.name.trim() === '')
            problems.push(`${who}: every rule needs a name.`)
        else if (ruleNames.has(rule.name.trim().toLowerCase()))
            problems.push(`${who}: two rules are called “${rule.name.trim()}”.`)
        ruleNames.add(rule.name.trim().toLowerCase())
        if (rule.event === 'push' || rule.event === 'pull_request') {
            if (rule.branch.trim() === '')
                problems.push(`${who}: ${label} needs a branch pattern.`)
            else {
                const problem = patternProblem(rule.branch)
                if (problem !== null)
                    problems.push(`${who}: ${label}: ${problem}.`)
            }
        }
        if (rule.event === 'tag' || rule.event === 'release') {
            if (rule.tag.trim() === '')
                problems.push(`${who}: ${label} needs a tag pattern.`)
            else {
                const problem = patternProblem(rule.tag)
                if (problem !== null)
                    problems.push(`${who}: ${label}: ${problem}.`)
            }
        }
        if (rule.event === 'webhook') {
            if (rule.hookId === null || !hookIds.has(rule.hookId))
                problems.push(
                    `${who}: ${label} must name the webhook it listens for.`
                )
        }
        if (rule.action === 'preview' && rule.event !== 'pull_request') {
            problems.push(
                `${who}: ${label} asks for a preview, which only a pull request can start.`
            )
        }
        if (rule.action === 'preview' && family !== 'git') {
            problems.push(
                `${who}: ${label} asks for a preview, which needs a git source.`
            )
        }
        if (rule.action === 'preview' && rule.environment.trim() === '') {
            problems.push(
                `${who}: ${label} needs the preview environment it creates.`
            )
        }
        if (
            (rule.strategy === 'blue-green' || rule.strategy === 'canary') &&
            check.stateful === true
        ) {
            problems.push(
                `${who}: ${label} cannot use ${rule.strategy} on a component that keeps data.`
            )
        }
        if (
            rule.environment.trim() !== '' &&
            check.environments !== undefined &&
            check.environments.length > 0 &&
            !check.environments.includes(rule.environment.trim())
        ) {
            problems.push(
                `${who}: ${label} targets “${rule.environment.trim()}”, which this service is not placed in.`
            )
        }
        for (const path of [...rule.paths, ...rule.excludePaths]) {
            const problem = patternProblem(path)
            if (problem !== null) problems.push(`${who}: ${label}: ${problem}.`)
        }
        if (rule.labels.some((labelText) => labelText.trim() === ''))
            problems.push(`${who}: ${label} has an empty pull-request label.`)
    }

    for (const hook of policy.webhooks) {
        const name = hook.name.trim() === '' ? 'unnamed' : hook.name.trim()
        if (hook.name.trim() === '')
            problems.push(`${who}: every webhook needs a name.`)
        if (hook.secret.trim() === '')
            problems.push(`${who}: the webhook “${name}” needs a secret.`)
        if (
            hook.enabled &&
            hook.secret.trim() !== '' &&
            hook.secret.trim().length < 8
        )
            problems.push(
                `${who}: the webhook “${name}” secret is at least 8 characters.`
            )
        if (hook.events.length === 0)
            problems.push(
                `${who}: the webhook “${name}” subscribes to no event.`
            )
        const pattern = patternProblem(hook.ref)
        if (pattern !== null)
            problems.push(`${who}: the webhook “${name}”: ${pattern}.`)
    }
    const hookNames = new Set<string>()
    for (const hook of policy.webhooks) {
        const name = hook.name.trim().toLowerCase()
        if (name === '') continue
        if (hookNames.has(name))
            problems.push(
                `${who}: two webhooks are called “${hook.name.trim()}”.`
            )
        hookNames.add(name)
    }

    for (const window of policy.windows) {
        const problem = windowProblem(window)
        if (problem !== null) problems.push(`${who}: ${problem}.`)
    }
    return problems
}

const MODE_WORD: Record<ReleaseMode, string> = {
    manual: 'only when started by hand',
    push: 'on every push',
    tag: 'on every matching tag or release',
    image: 'when the image tag changes',
    rules: 'when a rule matches',
    webhook: 'when a webhook calls in',
    schedule: 'on a schedule',
}

export function describeEnvironment(rule: DeployRule): string {
    return rule.environment.trim() === ''
        ? 'the default environment'
        : rule.environment.trim()
}

export function describeRule(rule: DeployRule): string {
    const event =
        RULE_EVENTS.find((entry) => entry.value === rule.event)?.label ??
        rule.event
    const action =
        RULE_ACTIONS.find((entry) => entry.value === rule.action)?.label ??
        rule.action
    const filter =
        rule.event === 'push'
            ? rule.branch.trim() === ''
                ? 'any branch'
                : `branch ${rule.branch.trim()}`
            : rule.event === 'pull_request'
              ? `a pull request from ${rule.branch.trim() === '' ? 'any branch' : rule.branch.trim()} into ${rule.baseBranch.trim() === '' ? 'any target' : rule.baseBranch.trim()}${rule.includeDrafts ? ', drafts included' : ''}${rule.labels.length === 0 ? '' : `, labelled ${rule.labels.join(' + ')}`}`
              : rule.event === 'tag' || rule.event === 'release'
                ? rule.tag.trim() === ''
                    ? 'any tag'
                    : `tag ${rule.tag.trim()}`
                : rule.event === 'webhook'
                  ? rule.hookId === null
                      ? 'an unnamed webhook'
                      : 'its webhook'
                  : ''
    const paths =
        rule.paths.length === 0
            ? ''
            : `, when ${rule.paths.join(rule.requireAllPaths ? ' and ' : ' or ')} changed`
    const excluded =
        rule.excludePaths.length === 0
            ? ''
            : `, never for ${rule.excludePaths.join(', ')}`
    return `${event}${filter === '' ? '' : ` on ${filter}`}${paths}${excluded}: ${action.toLowerCase()} to ${describeEnvironment(rule)}${rule.requireApproval ? ', after approval' : ''}`
}

/** One sentence for the manifest and the section summary. */
export function describeReleasePolicy(
    policy: ReleasePolicy,
    source: SourceDecl
): string {
    const mode = MODE_WORD[policy.mode]
    const activeWindows = policy.windows.filter(
        (window) => window.enabled
    ).length
    const windows =
        activeWindows === 0
            ? ''
            : `, ${String(activeWindows)} deployment window${activeWindows === 1 ? '' : 's'}`
    if (policy.mode === 'push' && policy.branch.trim() !== '') {
        return `On every push to ${policy.branch.trim()}${policy.requireApproval ? ', after approval' : ''}${windows}`
    }
    if (policy.mode === 'tag' && policy.tag.trim() !== '') {
        return `On every tag matching ${policy.tag.trim()}${policy.requireApproval ? ', after approval' : ''}${windows}`
    }
    if (policy.mode === 'schedule') {
        return `On the schedule ${policy.schedule.trim()} (${policy.timezone})${policy.catchUp === 'runOnce' ? ', one catch-up run' : ''}${windows}`
    }
    if (policy.mode === 'rules') {
        const active = policy.rules.filter((rule) => rule.enabled).length
        return `When one of ${String(active)} rule${active === 1 ? '' : 's'} ${active === 1 ? 'matches' : 'match'}${policy.requireApproval ? ', after approval' : ''}, otherwise ${policy.fallback}${windows}`
    }
    if (policy.mode === 'webhook') {
        return `When ${String(policy.webhooks.length)} webhook${policy.webhooks.length === 1 ? '' : 's'} call${policy.webhooks.length === 1 ? 's' : ''} in${windows}`
    }
    const image =
        providerKind(source.provider).family === 'registry'
            ? ' when the tag gets a new image'
            : ''
    return `${mode.charAt(0).toUpperCase()}${mode.slice(1)}${image}${windows}`
}

/*
 * The group settings boundary.
 *
 * A release policy is edited per service, but approvals and freeze windows are saved on the
 * group, where every service below inherits them. The three keys are a boolean, a count and a
 * JSON STRING (the settings endpoint stores raw JSON per key), so the pure functions below
 * translate in both directions and validate only what the group actually saved.
 */

type JsonRecord = Record<string, unknown>

const SAVED_RELEASE_PREFIX = 'The saved release settings'

/** A clock value the draft edits, `HH:MM`. Persisted values may also carry seconds. */
const SAVED_CLOCK_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/

interface StoredWindowEntry {
    /** The record key the window came from, when the value was keyed by id. */
    readonly fallbackId: string
    readonly raw: unknown
    /** 1-based place in the list, used when the window has no usable name. */
    readonly position: number
}

function isJsonRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

function parseJsonText(text: string): unknown {
    try {
        return JSON.parse(text) as unknown
    } catch {
        return undefined
    }
}

/** Whether `Intl` accepts the zone; the backend runs the same check when it saves a window. */
function isKnownTimeZone(timezone: string): boolean {
    try {
        Intl.DateTimeFormat('en-US', { timeZone: timezone })
        return true
    } catch {
        return false
    }
}

/** A saved time as the draft edits it, `HH:MM`; seconds become zero when they are present. */
function clockOf(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    if (!SAVED_CLOCK_PATTERN.test(trimmed)) return null
    return trimmed.slice(0, 5)
}

/** Days are 0 (Sunday) to 6 (Saturday), unique. Absent means every day. */
function daysOf(value: unknown): number[] | null {
    if (value === undefined) return []
    if (!Array.isArray(value)) return null
    const days: number[] = []
    for (const day of value) {
        if (
            typeof day !== 'number' ||
            !Number.isInteger(day) ||
            day < 0 ||
            day > 6 ||
            days.includes(day)
        )
            return null
        days.push(day)
    }
    return days
}

/** The windows behind a saved value: JSON text, an array, or a record keyed by id. */
function storedWindowEntries(value: unknown): StoredWindowEntry[] | null {
    let setting = value
    if (typeof setting === 'string') {
        setting = parseJsonText(setting)
        if (setting === undefined) return null
    }
    if (Array.isArray(setting)) {
        return (setting as unknown[]).map((raw, index) => ({
            fallbackId: `win_${String(index + 1)}`,
            raw,
            position: index + 1,
        }))
    }
    if (isJsonRecord(setting)) {
        return Object.entries(setting).map(([key, raw], index) => ({
            fallbackId:
                key.trim() === '' ? `win_${String(index + 1)}` : key.trim(),
            raw,
            position: index + 1,
        }))
    }
    return null
}

function storedWindowRecord(entry: StoredWindowEntry): JsonRecord | null {
    let raw = entry.raw
    if (typeof raw === 'string') {
        raw = parseJsonText(raw)
        if (raw === undefined) return null
    }
    return isJsonRecord(raw) ? raw : null
}

/** One saved window in the draft shape, or null when it is not usable as saved. */
function storedFreezeWindow(entry: StoredWindowEntry): FreezeWindow | null {
    const record = storedWindowRecord(entry)
    if (record === null) return null
    const name = textOf(record.name)
    const days = daysOf(record.days)
    const from = clockOf(record.from)
    const to = clockOf(record.to)
    const timezone = textOf(record.timezone)
    const enabled = record.enabled
    if (
        name === '' ||
        days === null ||
        from === null ||
        to === null ||
        timezone === '' ||
        !isKnownTimeZone(timezone)
    )
        return null
    let action: FreezeWindow['action'] = 'block'
    if (record.action === 'queue') action = 'queue'
    else if (record.action !== 'block') return null
    if (enabled !== undefined && typeof enabled !== 'boolean') return null
    const windowId = textOf(record.id)
    return {
        id: windowId === '' ? entry.fallbackId : windowId,
        name,
        days,
        from,
        to,
        timezone,
        action,
        enabled: typeof enabled === 'boolean' ? enabled : true,
    }
}

function storedFreezeWindows(value: unknown): FreezeWindow[] | null {
    const entries = storedWindowEntries(value)
    if (entries === null) return null
    const windows: FreezeWindow[] = []
    const ids = new Set<string>()
    for (const entry of entries.slice(0, MAX_FREEZE_WINDOWS)) {
        const window = storedFreezeWindow(entry)
        if (window === null || ids.has(window.id)) continue
        ids.add(window.id)
        windows.push(window)
    }
    return windows
}

/** The integer an approvers value names, ignoring its range; null when it is not a whole number. */
function approverInteger(value: unknown): number | null {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value.trim())
              : Number.NaN
    return Number.isInteger(parsed) ? parsed : null
}

function clampedApprovers(value: number): number {
    if (!Number.isFinite(value)) return 1
    return Math.min(MAX_RELEASE_APPROVERS, Math.max(1, Math.trunc(value)))
}

/** The approver count as saved, when it is a whole number the setting accepts. */
function savedApproversOf(value: unknown): number | null {
    const integer = approverInteger(value)
    return integer !== null && integer >= 1 && integer <= MAX_RELEASE_APPROVERS
        ? integer
        : null
}

/**
 * The three values to write to the group, in the shape the settings endpoint takes.
 *
 * Approvers are clamped to 1..10 so a stale draft cannot store a number the endpoint refuses;
 * the windows are stored as the JSON string the key expects, with only the saved fields.
 */
export function releaseSettingsFromPolicy(
    policy: ReleasePolicy
): Record<string, unknown> {
    return {
        [RELEASE_APPROVALS_SETTING]: policy.requireApproval,
        [RELEASE_APPROVERS_SETTING]: clampedApprovers(policy.approvalsRequired),
        [RELEASE_FREEZE_WINDOWS_SETTING]: JSON.stringify(
            policy.windows.map((window) => ({
                id: window.id,
                name: window.name,
                days: [...window.days],
                from: window.from,
                to: window.to,
                timezone: window.timezone,
                action: window.action,
                enabled: window.enabled,
            }))
        ),
    }
}

/**
 * Read the group's saved release settings over a policy.
 *
 * Only the three keys are read. A value that is not usable leaves the policy field alone; the
 * editor shows why through `releaseSettingsProblems`. An absent approver count means the
 * default of one. Every call returns a new policy, even when it changes nothing.
 */
export function releaseSettingsIntoPolicy(
    policy: ReleasePolicy,
    settings: Readonly<Record<string, unknown>>
): ReleasePolicy {
    const approvals = settings[RELEASE_APPROVALS_SETTING]
    const approvers = settings[RELEASE_APPROVERS_SETTING]
    const freezeWindows = settings[RELEASE_FREEZE_WINDOWS_SETTING]

    const savedApprovers =
        approvers === undefined || approvers === null
            ? 1
            : savedApproversOf(approvers)
    const savedWindows =
        freezeWindows === undefined || freezeWindows === null
            ? null
            : storedFreezeWindows(freezeWindows)

    return {
        ...policy,
        requireApproval:
            typeof approvals === 'boolean' ? approvals : policy.requireApproval,
        approvalsRequired: savedApprovers ?? policy.approvalsRequired,
        windows: savedWindows ?? policy.windows,
    }
}

/** A neutral policy, so the saved summary can be read without a source to default from. */
function emptyReleasePolicy(): ReleasePolicy {
    return {
        mode: 'manual',
        branch: '',
        tag: '',
        schedule: '0 3 * * *',
        timezone: 'UTC',
        catchUp: 'skip',
        rules: [],
        fallback: 'skip',
        webhooks: [],
        scripts: { before: '', after: '', onFailure: '' },
        windows: [],
        concurrency: 'queue',
        approvalsRequired: 1,
        requireApproval: false,
        rollback: {
            enabled: true,
            strategy: 'previous-release',
            automatic: false,
            maxAttempts: 1,
        },
    }
}

function savedWindowProblems(
    entry: StoredWindowEntry,
    ids: Set<string>
): string[] {
    const fallback = `window ${String(entry.position)}`
    const record = storedWindowRecord(entry)
    if (record === null)
        return [
            `${SAVED_RELEASE_PREFIX}: ${fallback} is not a deployment window.`,
        ]

    const problems: string[] = []
    const name = textOf(record.name)
    const label = name === '' ? fallback : `“${name}”`

    if (name === '')
        problems.push(`${SAVED_RELEASE_PREFIX}: ${fallback} needs a name.`)

    const rawDays = record.days
    if (rawDays !== undefined) {
        if (!Array.isArray(rawDays)) {
            problems.push(
                `${SAVED_RELEASE_PREFIX}: ${label} days are whole numbers from 0 (Sunday) to 6 (Saturday).`
            )
        } else {
            const seen = new Set<number>()
            for (const day of rawDays) {
                if (
                    typeof day !== 'number' ||
                    !Number.isInteger(day) ||
                    day < 0 ||
                    day > 6
                ) {
                    problems.push(
                        `${SAVED_RELEASE_PREFIX}: ${label} has a day that is not 0 (Sunday) to 6 (Saturday).`
                    )
                    break
                }
                if (seen.has(day)) {
                    problems.push(
                        `${SAVED_RELEASE_PREFIX}: ${label} lists day ${String(day)} twice.`
                    )
                    break
                }
                seen.add(day)
            }
        }
    }

    if (clockOf(record.from) === null)
        problems.push(`${SAVED_RELEASE_PREFIX}: ${label} starts at HH:MM.`)
    if (clockOf(record.to) === null)
        problems.push(`${SAVED_RELEASE_PREFIX}: ${label} ends at HH:MM.`)

    const timezone = textOf(record.timezone)
    if (timezone === '')
        problems.push(`${SAVED_RELEASE_PREFIX}: ${label} needs a time zone.`)
    else if (!isKnownTimeZone(timezone))
        problems.push(
            `${SAVED_RELEASE_PREFIX}: ${label} uses “${timezone}”, which is not a time zone this browser knows.`
        )

    if (record.action !== 'block' && record.action !== 'queue')
        problems.push(
            `${SAVED_RELEASE_PREFIX}: ${label} is either blocked or queued inside the window.`
        )
    if (record.enabled !== undefined && typeof record.enabled !== 'boolean')
        problems.push(`${SAVED_RELEASE_PREFIX}: ${label} is either on or off.`)

    const windowId = textOf(record.id)
    if (windowId === '') return problems
    if (ids.has(windowId))
        problems.push(
            `${SAVED_RELEASE_PREFIX}: the window id “${windowId}” is used more than once.`
        )
    else if (problems.length === 0) ids.add(windowId)

    return problems
}

/**
 * Everything wrong with the three saved release keys, written for the person who has to fix
 * them. A key that is absent is a default, not a problem; windows are validated one by one so
 * a single bad window does not hide the rest.
 */
export function releaseSettingsProblems(
    settings: Readonly<Record<string, unknown>>
): string[] {
    const problems: string[] = []

    const approvals = settings[RELEASE_APPROVALS_SETTING]
    if (approvals !== undefined && typeof approvals !== 'boolean')
        problems.push(`${SAVED_RELEASE_PREFIX}: approvals is either on or off.`)

    const approvers = settings[RELEASE_APPROVERS_SETTING]
    if (approvers !== undefined && approvers !== null) {
        const integer = approverInteger(approvers)
        if (integer === null)
            problems.push(
                `${SAVED_RELEASE_PREFIX}: approvers is a whole number.`
            )
        else if (integer < 1 || integer > MAX_RELEASE_APPROVERS)
            problems.push(
                `${SAVED_RELEASE_PREFIX}: approvers is a whole number from 1 to ${String(MAX_RELEASE_APPROVERS)}.`
            )
    }

    const freezeWindows = settings[RELEASE_FREEZE_WINDOWS_SETTING]
    if (freezeWindows !== undefined && freezeWindows !== null) {
        const entries = storedWindowEntries(freezeWindows)
        if (entries === null) {
            problems.push(
                `${SAVED_RELEASE_PREFIX}: the deployment windows are not a list or valid JSON.`
            )
        } else {
            if (entries.length > MAX_FREEZE_WINDOWS)
                problems.push(
                    `${SAVED_RELEASE_PREFIX}: at most ${String(MAX_FREEZE_WINDOWS)} deployment windows.`
                )
            const ids = new Set<string>()
            for (const entry of entries) {
                problems.push(...savedWindowProblems(entry, ids))
            }
        }
    }

    return problems
}

export interface SavedReleaseSettings {
    approvals: boolean
    approvers: number
    windows: FreezeWindow[]
    problems: string[]
}

/** What the group already saved, in the shape the editor displays beside the draft. */
export function savedReleaseSettingsOf(
    settings: Readonly<Record<string, unknown>>
): SavedReleaseSettings {
    const policy = releaseSettingsIntoPolicy(emptyReleasePolicy(), settings)
    return {
        approvals: policy.requireApproval,
        approvers: policy.approvalsRequired,
        windows: policy.windows,
        problems: releaseSettingsProblems(settings),
    }
}
