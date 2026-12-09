import { isRecord } from '@n0safe-labs/type-guards'

import { matchesWatchPath } from '@deployer/contracts-entities'

/**
 * The saved release policy, read off the service's mirrored provider config.
 *
 * The runtime never reads `service_release_policies`. The project tier mirrors
 * the policy onto `providerConfig.releaseMode` / `releaseBranch` / `releaseTag` /
 * `releaseRules` / `releaseFallback`, and this module is the ONE place the
 * trigger sources ask whether a git event may deploy.
 *
 * Pure and defensive: the mirrored config is JSONB, so every field is read as
 * `unknown`. A missing `releaseMode` is a LEGACY service (saved before the
 * mirror existed): tagPattern/releasePattern keep their historical meaning and
 * a push is not newly refused.
 */

export type ReleasePolicyGateCode =
    | 'release_mode_manual'
    | 'release_mode_unknown'
    | 'release_event_not_watched'
    | 'release_branch_mismatch'
    | 'release_tag_mismatch'
    | 'release_rule_skip'
    | 'release_no_rule_matched'
    | 'release_preview_not_mapped'

export type ReleasePolicyGateAllow = {
    readonly allowed: true
    readonly action: 'deploy'
    /** A rule's environment override, or null for the service's own. */
    readonly environment: string | null
    /** The rule that allowed the event, or null for a mode selector. */
    readonly ruleId: string | null
}

export type ReleasePolicyGateRefusal = {
    readonly allowed: false
    readonly code: ReleasePolicyGateCode
    readonly reason: string
}

export type ReleasePolicyGateDecision =
    | ReleasePolicyGateAllow
    | ReleasePolicyGateRefusal

export type ReleaseRuleEvent = 'push' | 'tag' | 'release'

type NormalizedRule = {
    readonly id: string
    readonly name: string
    readonly event: string
    readonly branch: string
    readonly tag: string
    readonly paths: readonly string[]
    readonly excludePaths: readonly string[]
    readonly requireAllPaths: boolean
    readonly action: 'deploy' | 'preview' | 'skip'
    readonly environment: string
}

type ModeRead =
    | { readonly kind: 'legacy' }
    | { readonly kind: 'unknown'; readonly value: string }
    | { readonly kind: 'mode'; readonly mode: string }

function recordOf(value: unknown): Record<string, unknown> | null {
    return isRecord(value) ? value : null
}

function stringOf(record: Record<string, unknown>, key: string): string {
    const value = record[key]
    return typeof value === 'string' ? value.trim() : ''
}

function stringListOf(record: Record<string, unknown>, key: string): string[] {
    const value = record[key]
    if (!Array.isArray(value)) return []
    return value.filter(
        (entry): entry is string =>
            typeof entry === 'string' && entry.trim() !== ''
    )
}

function readMode(
    providerConfig: Record<string, unknown> | null | undefined
): ModeRead {
    const value = providerConfig?.releaseMode
    if (value === undefined || value === null) return { kind: 'legacy' }
    if (typeof value !== 'string' || value.trim() === '') {
        return {
            kind: 'unknown',
            value:
                typeof value === 'object'
                    ? JSON.stringify(value)
                    : typeof value === 'number' || typeof value === 'boolean'
                      ? String(value)
                      : '<unserializable>',
        }
    }
    const mode = value.trim()
    if (
        mode === 'manual' ||
        mode === 'push' ||
        mode === 'tag' ||
        mode === 'image' ||
        mode === 'rules' ||
        mode === 'webhook' ||
        mode === 'schedule'
    ) {
        return { kind: 'mode', mode }
    }
    return { kind: 'unknown', value: mode }
}

/** Enabled rules whose event is the incoming git event, in array order. */
function rulesFor(
    providerConfig: Record<string, unknown> | null | undefined,
    event: ReleaseRuleEvent
): NormalizedRule[] {
    const raw = providerConfig?.releaseRules
    if (!Array.isArray(raw)) return []
    const rules: NormalizedRule[] = []
    for (const entry of raw) {
        const rule = recordOf(entry)
        if (rule === null) continue
        if (rule.enabled === false) continue
        const ruleEvent = stringOf(rule, 'event')
        if (ruleEvent !== event) continue
        const action = rule.action
        if (action !== 'deploy' && action !== 'skip' && action !== 'preview') {
            continue
        }
        const id = stringOf(rule, 'id')
        const name = stringOf(rule, 'name')
        rules.push({
            id,
            name: name === '' ? id : name,
            event: ruleEvent,
            branch: stringOf(rule, 'branch'),
            tag: stringOf(rule, 'tag'),
            paths: stringListOf(rule, 'paths'),
            excludePaths: stringListOf(rule, 'excludePaths'),
            requireAllPaths: rule.requireAllPaths === true,
            action,
            environment: stringOf(rule, 'environment'),
        })
    }
    return rules
}

/**
 * A branch/tag/release glob. Empty is "every value" by the caller's decision.
 *
 * `*` spans `/` (the contract says so), `?` is one character and a `regex:`
 * prefix is accepted for stored patterns — the same reading the release sources
 * have always used.
 */
export function releasePatternMatches(
    pattern: string,
    value: string
): boolean {
    const normalized = pattern.trim()
    if (normalized === '') return true
    if (normalized === '*' || normalized === '**') return true
    if (normalized.startsWith('regex:')) {
        try {
            return new RegExp(normalized.slice('regex:'.length)).test(value)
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
    return new RegExp(`^${source}$`).test(value)
}

function pathsMatch(
    rule: NormalizedRule,
    changedFiles: readonly string[] | null | undefined
): boolean {
    if (rule.paths.length === 0 && rule.excludePaths.length === 0) return true
    // The event does not carry a file list (or the trigger is not a push):
    // "we cannot prove this is unrelated" must not silently drop it.
    if (changedFiles === null || changedFiles === undefined) return true
    if (changedFiles.length === 0) return true

    if (
        rule.excludePaths.some((pattern) =>
            changedFiles.some((file) => matchesWatchPath(pattern, file))
        )
    ) {
        return false
    }
    if (rule.paths.length === 0) return true
    const matched = rule.paths.filter((pattern) =>
        changedFiles.some((file) => matchesWatchPath(pattern, file))
    )
    return rule.requireAllPaths
        ? matched.length === rule.paths.length
        : matched.length > 0
}

function ruleSelectorsMatch(
    rule: NormalizedRule,
    input: {
        readonly event: ReleaseRuleEvent
        readonly branch: string | null
        readonly tag: string | null
        readonly changedFiles: readonly string[] | null | undefined
    }
): boolean {
    if (input.event === 'push') {
        if (
            input.branch !== null &&
            !releasePatternMatches(rule.branch, input.branch)
        ) {
            return false
        }
    } else if (
        input.tag !== null &&
        !releasePatternMatches(rule.tag, input.tag)
    ) {
        return false
    }
    return pathsMatch(rule, input.changedFiles)
}

function ruleDecision(
    rule: NormalizedRule,
    event: ReleaseRuleEvent
): ReleasePolicyGateDecision {
    if (rule.action === 'skip') {
        return {
            allowed: false,
            code: 'release_rule_skip',
            reason: `Release rule '${rule.name}' skips this ${event}.`,
        }
    }
    if (rule.action === 'preview') {
        return {
            allowed: false,
            code: 'release_preview_not_mapped',
            reason: `Release rule '${rule.name}' asks for a preview environment, which a ${event} event does not create here.`,
        }
    }
    return {
        allowed: true,
        action: 'deploy',
        environment: rule.environment === '' ? null : rule.environment,
        ruleId: rule.id === '' ? null : rule.id,
    }
}

function deployDecision(): ReleasePolicyGateAllow {
    return { allowed: true, action: 'deploy', environment: null, ruleId: null }
}

function refused(
    code: ReleasePolicyGateCode,
    reason: string
): ReleasePolicyGateRefusal {
    return { allowed: false, code, reason }
}

function modeRefusal(
    mode: ModeRead,
    eventLabel: string
): ReleasePolicyGateRefusal | null {
    if (mode.kind === 'legacy') return null
    if (mode.kind === 'unknown') {
        return refused(
            'release_mode_unknown',
            `The saved release mode '${mode.value}' is not known; automatic ${eventLabel} events do not deploy this service.`
        )
    }
    if (mode.mode === 'manual') {
        return refused(
            'release_mode_manual',
            `The release policy is manual: automatic ${eventLabel} events do not deploy this service.`
        )
    }
    return null
}

function notWatched(
    mode: string,
    reason: string
): ReleasePolicyGateRefusal {
    return refused(
        'release_event_not_watched',
        `The release policy is '${mode}': ${reason}`
    )
}

/**
 * The shared rule evaluator. The first enabled rule, in array order, whose
 * event and selectors match wins; `fallback` decides when none match.
 *
 * Exported so a trigger that already knows the event can apply the same rules
 * without re-reading the mode (the tag/push evaluators use it too).
 */
export function evaluateReleaseRules(input: {
    readonly providerConfig: Record<string, unknown> | null | undefined
    readonly event: ReleaseRuleEvent
    readonly branch?: string | null
    readonly tag?: string | null
    readonly changedFiles?: readonly string[] | null
}): ReleasePolicyGateDecision {
    const rules = rulesFor(input.providerConfig, input.event)
    const selectors = {
        event: input.event,
        branch: input.branch ?? null,
        tag: input.tag ?? null,
        changedFiles: input.changedFiles,
    }
    for (const rule of rules) {
        if (ruleSelectorsMatch(rule, selectors)) {
            return ruleDecision(rule, input.event)
        }
    }
    const fallback = input.providerConfig?.releaseFallback
    if (fallback === 'deploy') return deployDecision()
    return refused(
        'release_no_rule_matched',
        `No enabled release rule matched this ${input.event}.`
    )
}

/**
 * The deploy path's gate for an ALREADY-RESOLVED attempt.
 *
 * The trigger sources enforce branch/tag/rules before they create a system
 * deployment, so this does not re-evaluate a selector. It enforces the
 * mode-level invariant the service itself must never lose: a manual policy
 * never deploys automatically, and a non-git mode is not reached by a git
 * event. A person's manual deploy is allowed in every mode — `manual` describes
 * what may START a release, not what a person may do.
 *
 * `settings` is the resolved service settings; `releases.mode` is the fallback
 * when the provider config has not been mirrored yet.
 */
export function evaluateDeploymentAttemptPolicy(input: {
    readonly origin: 'manual' | 'event' | 'auto-update'
    readonly providerConfig: Record<string, unknown> | null | undefined
    readonly settings?: Readonly<Record<string, unknown>> | null
    /**
     * The trigger source that dispatched this attempt, when the caller knows
     * it (`schedule`, `github-push`, …). The schedule mode keys off this: the
     * scheduler dispatches as a system actor with origin `event`.
     */
    readonly sourceId?: string | null
}): ReleasePolicyGateDecision {
    if (input.origin === 'manual') return deployDecision()

    const mirroredMode = input.providerConfig?.releaseMode
    const providerConfig =
        mirroredMode === undefined || mirroredMode === null
            ? {
                  ...(input.providerConfig ?? {}),
                  releaseMode: input.settings?.['releases.mode'],
              }
            : input.providerConfig
    const mode = readMode(providerConfig)
    if (mode.kind === 'legacy') return deployDecision()
    const refusedByMode = modeRefusal(mode, 'system')
    if (refusedByMode !== null) return refusedByMode
    if (mode.kind !== 'mode') return deployDecision()

    // A system deployment in image mode is the image auto-updater, not a git
    // event. The git modes were already selector-checked by their source.
    if (mode.mode === 'image') {
        return input.origin === 'auto-update'
            ? deployDecision()
            : notWatched(mode.mode, 'a git event does not deploy it.')
    }
    if (
        mode.mode === 'push' ||
        mode.mode === 'tag' ||
        mode.mode === 'rules'
    ) {
        return deployDecision()
    }
    // The scheduler dispatches through `triggerDeploymentAsSystem` with origin
    // `event`; schedule mode is allowed for that source and nothing else.
    if (mode.mode === 'schedule') {
        return input.sourceId === 'schedule'
            ? deployDecision()
            : notWatched(
                  mode.mode,
                  'a system deployment is not started by this mode.'
              )
    }
    return notWatched(
        mode.mode,
        'a system deployment is not started by this mode.'
    )
}

/**
 * Whether a branch push may deploy.
 *
 * `push` mode matches `releaseBranch` (empty means every branch) and lets
 * matching rules narrow the outcome (a rule can name an environment or skip).
 * In `rules` mode the first matching push rule wins and `releaseFallback`
 * decides when none do. Every other non-legacy mode refuses a push.
 */
export function evaluatePushPolicy(input: {
    readonly providerConfig: Record<string, unknown> | null | undefined
    readonly branch: string
    readonly changedFiles?: readonly string[] | null
}): ReleasePolicyGateDecision {
    const mode = readMode(input.providerConfig)
    if (mode.kind === 'legacy') return deployDecision()
    const refusedByMode = modeRefusal(mode, 'branch push')
    if (refusedByMode !== null) return refusedByMode
    if (mode.kind !== 'mode') return deployDecision()

    if (mode.mode === 'rules') {
        return evaluateReleaseRules({
            providerConfig: input.providerConfig,
            event: 'push',
            branch: input.branch,
            changedFiles: input.changedFiles,
        })
    }
    if (mode.mode !== 'push') {
        return notWatched(mode.mode, 'a branch push does not deploy it.')
    }

    const branchPattern = stringOf(
        input.providerConfig ?? {},
        'releaseBranch'
    )
    if (!releasePatternMatches(branchPattern, input.branch)) {
        return refused(
            'release_branch_mismatch',
            `Branch '${input.branch}' does not match the saved release branch '${branchPattern}'.`
        )
    }

    // In push mode the branch glob is the selector; rules can only narrow it
    // (a matched deploy rule may name an environment, a skip/preview refuses).
    const rules = rulesFor(input.providerConfig, 'push')
    for (const rule of rules) {
        if (
            ruleSelectorsMatch(rule, {
                event: 'push',
                branch: input.branch,
                tag: null,
                changedFiles: input.changedFiles,
            })
        ) {
            return ruleDecision(rule, 'push')
        }
    }
    return deployDecision()
}

/**
 * Whether a tag publication may deploy.
 *
 * A GitHub tag push is event `tag`; a provider RELEASE publication is event
 * `release`. Legacy services keep the historical tagPattern/releasePattern
 * reading (releasePattern only gates a release name). `tag` mode matches
 * `releaseTag` (empty means every tag). `rules` mode is first-match with the
 * saved fallback. Every other non-legacy mode refuses.
 */
export function evaluateTagPolicy(input: {
    readonly providerConfig: Record<string, unknown> | null | undefined
    readonly tag: string
    readonly releaseName: string
    readonly event?: 'tag' | 'release'
}): ReleasePolicyGateDecision {
    const event = input.event ?? 'tag'
    const mode = readMode(input.providerConfig)
    if (mode.kind === 'legacy') {
        const tagPattern = stringOf(
            input.providerConfig ?? {},
            'tagPattern'
        )
        if (!releasePatternMatches(tagPattern, input.tag)) {
            return refused(
                'release_tag_mismatch',
                `Tag '${input.tag}' does not match the saved tag pattern '${tagPattern}'.`
            )
        }
        if (event === 'release') {
            const releasePattern = stringOf(
                input.providerConfig ?? {},
                'releasePattern'
            )
            if (!releasePatternMatches(releasePattern, input.releaseName)) {
                return refused(
                    'release_tag_mismatch',
                    `Release '${input.releaseName}' does not match the saved release pattern '${releasePattern}'.`
                )
            }
        }
        return deployDecision()
    }
    const refusedByMode = modeRefusal(mode, 'tag and release')
    if (refusedByMode !== null) return refusedByMode
    if (mode.kind !== 'mode') return deployDecision()

    if (mode.mode === 'rules') {
        return evaluateReleaseRules({
            providerConfig: input.providerConfig,
            event,
            tag: input.tag,
            changedFiles: null,
        })
    }
    if (mode.mode !== 'tag') {
        return notWatched(mode.mode, 'a tag or release event does not deploy it.')
    }

    const tagPattern = stringOf(input.providerConfig ?? {}, 'releaseTag')
    if (!releasePatternMatches(tagPattern, input.tag)) {
        return refused(
            'release_tag_mismatch',
            `Tag '${input.tag}' does not match the saved release tag '${tagPattern}'.`
        )
    }

    const rules = rulesFor(input.providerConfig, event)
    for (const rule of rules) {
        if (
            ruleSelectorsMatch(rule, {
                event,
                branch: null,
                tag: input.tag,
                changedFiles: null,
            })
        ) {
            return ruleDecision(rule, event)
        }
    }
    return deployDecision()
}
