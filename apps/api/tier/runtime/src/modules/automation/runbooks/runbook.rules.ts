import { nextRunAt } from '@deployer/capabilities'
import type {
    RunbookActionKind,
    RunbookRunStatus,
    RunbookRunSummary,
    RunbookTriggerConfig,
} from '@deployer/schema/global/runtime/runbook'

/**
 * The runbook rules that need no collaborators.
 *
 * Everything here takes values and returns a value, so the executor, the
 * service and the clock cannot disagree about a status, an attempt count, a
 * redaction or an approval gate. The side effects live in the executor.
 */

function textOf(value: unknown, fallback: string): string {
    return typeof value === 'number' || typeof value === 'string'
        ? String(value)
        : fallback
}

export const RUNBOOK_READ_ROLES = [
    'owner',
    'maintainer',
    'deployer',
    'member',
] as const
export const RUNBOOK_WRITE_ROLES = ['owner', 'maintainer', 'deployer'] as const
export const RUNBOOK_PLATFORM_ROLES = [
    'superAdmin',
    'admin',
    'operator',
] as const

/** A run that stops on one failed action still reports why the rest did not run. */
export const SKIPPED_AFTER_FAILURE = 'a previous action failed'

/** A schedule slot is one occurrence; the run summary carries it for dedupe. */
const DEFAULT_APPROVAL_TTL_SECONDS = 3_600

const SECRET_HEADER =
    /(authorization|proxy-authorization|cookie|set-cookie|token|secret|api[-_]?key|password|private[-_]?key)/i

const SECRET_ASSIGNMENT =
    /((?:password|passwd|secret|token|api[_-]?key|apikey|private[_-]?key|credential|authorization)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi

const SECRET_FLAG =
    /(--?(?:password|passwd|token|secret|api[-_]?key|apikey|auth)\s+)([^\s]+)/gi

const URL_CREDENTIALS = /(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi

const AUTH_SCHEME =
    /((?:proxy-)?authorization\s*[:=]\s*)(?:bearer|basic|token)\s+[^\s,;]+/gi

/** Bound what a run stores: a command tail explains a failure, a log store does not. */
export const MAX_STORED_TEXT = 2_048

export function boundedText(value: string, max = MAX_STORED_TEXT): string {
    if (value.length <= max) return value
    return `${value.slice(0, max)}\n… [truncated ${String(value.length - max)} chars]`
}

/** Mask a secret that a command line or an error message carried. */
export function redactText(value: string): string {
    return value
        .replace(URL_CREDENTIALS, '$1[redacted]@')
        .replace(AUTH_SCHEME, '$1[redacted]')
        .replace(SECRET_ASSIGNMENT, '$1[redacted]')
        .replace(SECRET_FLAG, '$1[redacted]')
}

/** Stored header values: a secret-bearing name is masked, every value is bounded. */
export function redactHeaders(
    headers: Readonly<Record<string, string>>
): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [name, value] of Object.entries(headers)) {
        out[name] = SECRET_HEADER.test(name)
            ? '[redacted]'
            : boundedText(redactText(value), 256)
    }
    return out
}

/** `run_command` and `webhook` may store secrets; a read never returns them raw. */
export function redactActionConfig(
    kind: RunbookActionKind,
    config: Readonly<Record<string, unknown>>
): Record<string, unknown> {
    if (kind === 'run_command') {
        const command =
            typeof config.command === 'string'
                ? redactText(config.command)
                : config.command
        return {
            ...config,
            command:
                typeof command === 'string'
                    ? boundedText(command, 512)
                    : command,
        }
    }
    if (kind === 'webhook') {
        const headers = isRecord(config.headers)
            ? redactHeaders(stringRecord(config.headers))
            : {}
        return {
            url:
                typeof config.url === 'string'
                    ? boundedText(redactText(config.url), 512)
                    : config.url,
            method: config.method,
            headers,
            ...(config.body === undefined
                ? {}
                : {
                      body:
                          typeof config.body === 'string'
                              ? boundedText(redactText(config.body), 512)
                              : `[structured body: ${String(
                                    JSON.stringify(config.body).length
                                )} chars]`,
                  }),
            timeoutSeconds: config.timeoutSeconds,
        }
    }
    if (kind === 'approval' && typeof config.message === 'string') {
        return {
            ...config,
            message: boundedText(redactText(config.message), 500),
        }
    }
    return { ...config }
}

/**
 * Retries AFTER the first attempt. The action may ask for fewer than the
 * runbook cap; it can never ask for more.
 */
export function effectiveRetries(
    actionRetries: number,
    runbookRetryLimit: number
): number {
    const requested = Number.isFinite(actionRetries)
        ? Math.max(0, Math.floor(actionRetries))
        : 0
    const cap = Number.isFinite(runbookRetryLimit)
        ? Math.max(0, Math.floor(runbookRetryLimit))
        : 0
    return Math.min(requested, cap)
}

/** One action's wall clock; the action override wins inside the runbook range. */
export function effectiveTimeoutSeconds(
    actionTimeoutSeconds: number | null | undefined,
    runbookTimeoutSeconds: number
): number {
    const fallback =
        Number.isFinite(runbookTimeoutSeconds) && runbookTimeoutSeconds > 0
            ? Math.floor(runbookTimeoutSeconds)
            : 300
    if (
        actionTimeoutSeconds === null ||
        actionTimeoutSeconds === undefined ||
        !Number.isFinite(actionTimeoutSeconds) ||
        actionTimeoutSeconds < 1
    ) {
        return fallback
    }
    return Math.floor(actionTimeoutSeconds)
}

export type RunbookActionStatus =
    'succeeded' | 'failed' | 'skipped' | 'unsupported' | 'dry_run'

/**
 * The aggregate is derived ONLY from the action rows.
 *
 * - every action succeeded → `succeeded`
 * - every action was planned → `dry_run`
 * - a cancelled run stays `cancelled`
 * - a failure with at least one success → `partial`
 * - no success at all (or no actions) → `failed`
 *
 * A `skipped` row is never a success: it means the run stopped before trying.
 */
export function aggregateRunStatus(input: {
    readonly dryRun: boolean
    readonly cancelled?: boolean
    readonly actionStatuses: readonly RunbookActionStatus[]
}): RunbookRunStatus {
    if (input.cancelled === true) return 'cancelled'
    if (input.dryRun) return 'dry_run'
    if (input.actionStatuses.length === 0) return 'failed'
    if (input.actionStatuses.every((status) => status === 'succeeded')) {
        return 'succeeded'
    }
    if (input.actionStatuses.every((status) => status === 'dry_run')) {
        return 'dry_run'
    }
    if (input.actionStatuses.some((status) => status === 'succeeded')) {
        return 'partial'
    }
    return 'failed'
}

export function buildRunSummary(input: {
    readonly actionStatuses: readonly RunbookActionStatus[]
    readonly scheduledFor?: string
    readonly dedupeKey?: string
}): RunbookRunSummary {
    const count = (status: RunbookActionStatus) =>
        input.actionStatuses.filter((candidate) => candidate === status).length
    return {
        total: input.actionStatuses.length,
        succeeded: count('succeeded'),
        failed: count('failed'),
        skipped: count('skipped'),
        unsupported: count('unsupported'),
        dryRun: count('dry_run'),
        ...(input.scheduledFor === undefined
            ? {}
            : { scheduledFor: input.scheduledFor }),
        ...(input.dedupeKey === undefined
            ? {}
            : { dedupeKey: input.dedupeKey }),
    }
}

/** Only a failure is retried; an unsupported action would fail identically again. */
export function isRetryable(status: RunbookActionStatus): boolean {
    return status === 'failed'
}

export type RunbookApprovalGate =
    | { readonly kind: 'execute' }
    | { readonly kind: 'request_approval'; readonly expiresAt: Date }
    | { readonly kind: 'unavailable'; readonly reason: string }

/**
 * The approval gate. A dry run plans only, so it needs no approval; a run that
 * would act needs one. An empty approver list can never be satisfied — the
 * caller persists `approval_unavailable` instead of parking forever.
 */
export function approvalGate(input: {
    readonly approvalRequired: boolean
    readonly approvers: readonly string[]
    readonly dryRun: boolean
    readonly now: Date
    readonly ttlSeconds?: number | undefined
}): RunbookApprovalGate {
    if (input.dryRun || !input.approvalRequired) return { kind: 'execute' }
    if (input.approvers.length === 0) {
        return {
            kind: 'unavailable',
            reason: 'approval_unavailable: approval_required is set but approver_user_ids is empty; the run cannot be approved and was not executed',
        }
    }
    const ttl =
        input.ttlSeconds !== undefined &&
        Number.isFinite(input.ttlSeconds) &&
        input.ttlSeconds > 0
            ? Math.floor(input.ttlSeconds)
            : DEFAULT_APPROVAL_TTL_SECONDS
    return {
        kind: 'request_approval',
        expiresAt: new Date(input.now.getTime() + ttl * 1_000),
    }
}

export type RunbookApprovalDecision =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code: 'not_pending' | 'not_approver' | 'expired'
          readonly reason: string
      }

/** A pending, unexpired approval decided by someone on the list. */
export function canDecideApproval(input: {
    readonly status: 'pending' | 'approved' | 'rejected' | 'expired'
    readonly approvers: readonly string[]
    readonly expiresAt: Date | null
    readonly userId: string
    readonly now: Date
}): RunbookApprovalDecision {
    if (input.status !== 'pending') {
        return {
            ok: false,
            code: 'not_pending',
            reason: `The approval is already ${input.status}`,
        }
    }
    if (
        input.expiresAt !== null &&
        input.expiresAt.getTime() <= input.now.getTime()
    ) {
        return {
            ok: false,
            code: 'expired',
            reason: 'The approval expired before it was decided',
        }
    }
    if (input.approvers.length === 0) {
        return {
            ok: false,
            code: 'not_approver',
            reason: 'The approval has no approvers',
        }
    }
    if (!input.approvers.includes(input.userId)) {
        return {
            ok: false,
            code: 'not_approver',
            reason: 'You are not an approver of this run',
        }
    }
    return { ok: true }
}

export function isApprovalExpired(expiresAt: Date | null, now: Date): boolean {
    return expiresAt !== null && expiresAt.getTime() <= now.getTime()
}

type ScheduleSpec = {
    readonly expression: string
    readonly timezone: string
}

export type RunbookScheduleValidation =
    | ({ readonly ok: true } & ScheduleSpec)
    | { readonly ok: false; readonly reason: string }

/** A schedule trigger is only runnable when a five-field cron + zone can be placed. */
export function validateScheduleTrigger(
    config: RunbookTriggerConfig
): RunbookScheduleValidation {
    const expression =
        typeof config.expression === 'string' ? config.expression.trim() : ''
    const timezone =
        typeof config.timezone === 'string' && config.timezone.trim().length > 0
            ? config.timezone.trim()
            : 'UTC'
    if (expression.length === 0) {
        return {
            ok: false,
            reason: 'a schedule trigger requires triggerConfig.expression (5-field cron)',
        }
    }
    const next = nextRunAt({ kind: 'cron', expression, timezone }, new Date())
    if (!next.ok) return { ok: false, reason: next.reason }
    return { ok: true, expression, timezone }
}

export type RunbookWebhookTriggerValidation =
    | { readonly ok: true; readonly dedupeKey: string | null }
    | { readonly ok: false; readonly reason: string }

/** A webhook trigger accepts an optional dedupe key (exact or bounded glob). */
export function validateWebhookTrigger(
    config: RunbookTriggerConfig
): RunbookWebhookTriggerValidation {
    const raw: unknown = config.dedupeKey
    if (raw === undefined || raw === null) {
        return { ok: true, dedupeKey: null }
    }
    if (typeof raw !== 'string') {
        return {
            ok: false,
            reason: 'a webhook trigger dedupeKey must be a string when provided',
        }
    }
    const key = raw.trim()
    if (key.length === 0 || key.length > 200) {
        return {
            ok: false,
            reason: 'a webhook trigger dedupeKey must be 1–200 characters when provided',
        }
    }
    return { ok: true, dedupeKey: key }
}

/** The first occurrence strictly after `after`, or null when unparseable. */
export function nextScheduleSlot(
    config: RunbookTriggerConfig,
    after: Date
): Date | null {
    const validated = validateScheduleTrigger(config)
    if (!validated.ok) return null
    const next = nextRunAt(
        {
            kind: 'cron',
            expression: validated.expression,
            timezone: validated.timezone,
        },
        after
    )
    return next.ok ? next.at : null
}

export type RunbookScheduleInput = {
    readonly runbook: {
        readonly id: string
        readonly enabled: boolean
        readonly triggerKind: string
        readonly triggerConfig: RunbookTriggerConfig
        readonly createdAt: Date
    }
    readonly lastRunAt: Date | null
}

export type RunbookScheduleTick = {
    /** One due slot per runbook. Catch-up is deliberately not replayed. */
    readonly decisions: readonly {
        readonly runbookId: string
        readonly scheduledFor: Date
    }[]
    /** When the clock should look again; null when nothing is schedulable. */
    readonly nextWakeAt: Date | null
}

/**
 * One clock decision. A due runbook fires ONCE for the first missed slot; the
 * caller records that slot and the next anchor moves past it, so a long outage
 * does not replay days of remediation.
 */
export function planRunbookScheduleTick(input: {
    readonly now: Date
    readonly inputs: readonly RunbookScheduleInput[]
}): RunbookScheduleTick {
    const decisions: RunbookScheduleTick['decisions'][number][] = []
    let nextWakeAt: Date | null = null
    const wake = (at: Date | null) => {
        if (at === null) return
        if (nextWakeAt === null || at.getTime() < nextWakeAt.getTime()) {
            nextWakeAt = at
        }
    }

    for (const entry of input.inputs) {
        if (!entry.runbook.enabled) continue
        if (entry.runbook.triggerKind !== 'schedule') continue

        const anchor = entry.lastRunAt ?? entry.runbook.createdAt
        const slot = nextScheduleSlot(entry.runbook.triggerConfig, anchor)
        if (slot === null) continue

        if (slot.getTime() <= input.now.getTime()) {
            decisions.push({
                runbookId: entry.runbook.id,
                scheduledFor: slot,
            })
            // Wake after the slot we just consumed, not at the past occurrence.
            wake(nextScheduleSlot(entry.runbook.triggerConfig, slot))
            continue
        }
        wake(slot)
    }

    return { decisions, nextWakeAt }
}

/**
 * Safe glob match for configured runbook dedupe keys: `*` matches any run
 * sequence, every other character is literal. Linear-time two-pointer
 * backtracking (no regex compilation, no catastrophic backtracking); exact
 * keys are just a glob without `*`. Empty/missing configured keys match
 * nothing — an unconfigured runbook is not a wildcard catch-all.
 */
export function matchesRunbookDedupeKey(
    pattern: string | null | undefined,
    incoming: string
): boolean {
    if (typeof pattern !== 'string' || pattern.length === 0) return false
    if (incoming.length === 0) return false
    if (pattern.length > 200 || incoming.length > 200) return false
    let p = 0
    let v = 0
    let star = -1
    let starMatch = 0
    while (v < incoming.length) {
        if (p < pattern.length && pattern[p] === incoming[v]) {
            p += 1
            v += 1
        } else if (p < pattern.length && pattern[p] === '*') {
            star = p
            p += 1
            starMatch = v
        } else if (star !== -1) {
            p = star + 1
            starMatch += 1
            v = starMatch
        } else {
            return false
        }
    }
    while (p < pattern.length && pattern[p] === '*') p += 1
    return p === pattern.length
}

export function configuredDedupeKeyMatches(
    config: RunbookTriggerConfig,
    incoming: string
): boolean {
    return matchesRunbookDedupeKey(config.dedupeKey, incoming)
}

export type RunbookWebhookMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const WEBHOOK_METHODS: readonly RunbookWebhookMethod[] = [
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
]

export type NormalizedActionConfig =
    | { readonly ok: true; readonly config: Record<string, unknown> }
    | { readonly ok: false; readonly reason: string }

/**
 * Validate and NORMALISE an action's config before it is stored. Unknown keys
 * are dropped, so a typo cannot silently become a different action later.
 */
export function normalizeActionConfig(
    kind: RunbookActionKind,
    raw: Readonly<Record<string, unknown>>
): NormalizedActionConfig {
    switch (kind) {
        case 'restart':
            return { ok: true, config: {} }
        case 'redeploy': {
            const environment = optionalString(raw.environment, 128)
            const environmentId = optionalString(raw.environmentId, 64)
            if (environment === null) {
                return {
                    ok: false,
                    reason: 'redeploy.environment must be a string when provided',
                }
            }
            if (environmentId === null) {
                return {
                    ok: false,
                    reason: 'redeploy.environmentId must be a string when provided',
                }
            }
            return {
                ok: true,
                config: {
                    ...(environment === undefined ? {} : { environment }),
                    ...(environmentId === undefined ? {} : { environmentId }),
                },
            }
        }
        case 'scale': {
            if (
                typeof raw.replicas !== 'number' ||
                !Number.isInteger(raw.replicas) ||
                raw.replicas < 0 ||
                raw.replicas > 500
            ) {
                return {
                    ok: false,
                    reason: 'scale.replicas must be an integer between 0 and 500',
                }
            }
            return { ok: true, config: { replicas: raw.replicas } }
        }
        case 'rollback': {
            const targetDeploymentId = optionalString(
                raw.targetDeploymentId,
                64
            )
            if (targetDeploymentId === null) {
                return {
                    ok: false,
                    reason: 'rollback.targetDeploymentId must be a string when provided',
                }
            }
            return {
                ok: true,
                config:
                    targetDeploymentId === undefined
                        ? {}
                        : { targetDeploymentId },
            }
        }
        case 'run_command': {
            const command =
                typeof raw.command === 'string' ? raw.command.trim() : ''
            if (command.length === 0) {
                return {
                    ok: false,
                    reason: 'run_command.command is required',
                }
            }
            if (command.length > 4_096) {
                return {
                    ok: false,
                    reason: 'run_command.command is longer than 4096 characters',
                }
            }
            const containerId = optionalString(raw.containerId, 256)
            if (containerId === null) {
                return {
                    ok: false,
                    reason: 'run_command.containerId must be a string when provided',
                }
            }
            const timeoutSeconds = optionalNumber(raw.timeoutSeconds, 1, 86_400)
            if (timeoutSeconds === null) {
                return {
                    ok: false,
                    reason: 'run_command.timeoutSeconds must be between 1 and 86400',
                }
            }
            return {
                ok: true,
                config: {
                    command,
                    ...(containerId === undefined ? {} : { containerId }),
                    ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
                },
            }
        }
        case 'webhook': {
            const url = typeof raw.url === 'string' ? raw.url.trim() : ''
            let parsed: URL
            try {
                parsed = new URL(url)
            } catch {
                return { ok: false, reason: 'webhook.url is not a valid URL' }
            }
            if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
                return {
                    ok: false,
                    reason: 'webhook.url must use http or https',
                }
            }
            if (parsed.username !== '' || parsed.password !== '') {
                return {
                    ok: false,
                    reason: 'webhook.url must not carry credentials; use headers',
                }
            }
            const methodRaw =
                typeof raw.method === 'string'
                    ? raw.method.toUpperCase()
                    : 'POST'
            const method = WEBHOOK_METHODS.find(
                (candidate) => candidate === methodRaw
            )
            if (method === undefined) {
                return {
                    ok: false,
                    reason: `webhook.method must be one of ${WEBHOOK_METHODS.join(', ')}`,
                }
            }
            let headers: Record<string, string> = {}
            if (raw.headers !== undefined) {
                if (!isRecord(raw.headers)) {
                    return {
                        ok: false,
                        reason: 'webhook.headers must be an object of strings',
                    }
                }
                const entries = Object.entries(raw.headers)
                if (entries.length > 50) {
                    return { ok: false, reason: 'webhook.headers is too large' }
                }
                headers = {}
                for (const [name, value] of entries) {
                    if (typeof value !== 'string' || value.length > 8_192) {
                        return {
                            ok: false,
                            reason: `webhook.headers.${name} must be a string of at most 8192 characters`,
                        }
                    }
                    headers[name] = value
                }
            }
            const body = normalizeWebhookBody(raw.body)
            if (body === null) {
                return {
                    ok: false,
                    reason: 'webhook.body must be a string or a JSON object',
                }
            }
            const timeoutSeconds = optionalNumber(raw.timeoutSeconds, 1, 3_600)
            if (timeoutSeconds === null) {
                return {
                    ok: false,
                    reason: 'webhook.timeoutSeconds must be between 1 and 3600',
                }
            }
            return {
                ok: true,
                config: {
                    url: parsed.toString(),
                    method,
                    headers,
                    ...(body === undefined ? {} : { body }),
                    ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
                },
            }
        }
        case 'approval': {
            const rawApprovers = raw.approverUserIds
            if (!Array.isArray(rawApprovers)) {
                return {
                    ok: false,
                    reason: 'approval.approverUserIds must list at least one approver; an approval action cannot be auto-approved',
                }
            }
            if (rawApprovers.length === 0) {
                return {
                    ok: false,
                    reason: 'approval_unavailable: approval.approverUserIds must list at least one approver; an approval action cannot be auto-approved',
                }
            }
            if (
                rawApprovers.length > 50 ||
                rawApprovers.some(
                    (entry) =>
                        typeof entry !== 'string' ||
                        entry.trim().length === 0 ||
                        entry.length > 128
                )
            ) {
                return {
                    ok: false,
                    reason: 'approval.approverUserIds must be an array of 1–50 non-empty approver ids (at most 128 characters each)',
                }
            }
            const approverUserIds = rawApprovers.map((entry) =>
                (entry as string).trim()
            )
            const ttlSeconds = optionalNumber(raw.ttlSeconds, 1, 86_400)
            if (ttlSeconds === null) {
                return {
                    ok: false,
                    reason: 'approval.ttlSeconds must be an integer between 1 and 86400',
                }
            }
            let message: string | undefined
            if (raw.message !== undefined && raw.message !== null) {
                if (
                    typeof raw.message !== 'string' ||
                    raw.message.length > 500
                ) {
                    return {
                        ok: false,
                        reason: 'approval.message must be a string of at most 500 characters',
                    }
                }
                message = raw.message
            }
            return {
                ok: true,
                config: {
                    approverUserIds,
                    ...(ttlSeconds === undefined ? {} : { ttlSeconds }),
                    ...(message === undefined ? {} : { message }),
                },
            }
        }
        case 'wait': {
            const seconds = optionalNumber(raw.seconds, 1, 3_600)
            if (seconds === undefined || seconds === null) {
                return {
                    ok: false,
                    reason: 'wait.seconds must be an integer between 1 and 3600',
                }
            }
            return { ok: true, config: { seconds } }
        }
        default:
            return {
                ok: false,
                reason: `unknown action kind '${String(kind)}'`,
            }
    }
}

function normalizeWebhookBody(value: unknown): string | undefined | null {
    if (value === undefined || value === null) return undefined
    if (typeof value === 'string') {
        return value.length > 65_536 ? null : value
    }
    if (!isRecord(value)) return null
    try {
        return JSON.stringify(value)
    } catch {
        return null
    }
}

function optionalString(
    value: unknown,
    max: number
): string | undefined | null {
    if (value === undefined || value === null || value === '') return undefined
    if (typeof value !== 'string' || value.length > max) return null
    return value
}

function optionalNumber(
    value: unknown,
    min: number,
    max: number
): number | undefined | null {
    if (value === undefined || value === null) return undefined
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < min ||
        value > max
    ) {
        return null
    }
    return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringRecord(
    value: Readonly<Record<string, unknown>>
): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [key, entry] of Object.entries(value)) {
        if (typeof entry === 'string') out[key] = entry
    }
    return out
}

export type RunbookDryRunTarget = {
    readonly deploymentId?: string | null
    readonly environment?: string | null
    readonly containers?: readonly {
        readonly id: string
        readonly name: string
        readonly status: string
    }[]
    readonly swarmServiceName?: string | null
    readonly currentReplicas?: number | null
    readonly targetDeploymentId?: string | null
    readonly containerId?: string | null
    readonly webhook?: {
        readonly url: string
        readonly method: string
        readonly headers: Record<string, string>
    } | null
}

export type RunbookDryRunPlan = {
    readonly status: 'dry_run'
    readonly summary: string
    readonly details: Record<string, unknown>
    readonly warning: string | null
}

/**
 * A dry run resolves read-only targets and reports what WOULD happen. It never
 * claims the action would succeed: `warning` names what is missing, and the
 * row's status is `dry_run`, not `succeeded`.
 */
export function planDryRun(
    kind: RunbookActionKind,
    config: Readonly<Record<string, unknown>>,
    target: RunbookDryRunTarget
): RunbookDryRunPlan {
    switch (kind) {
        case 'restart': {
            const running = (target.containers ?? []).filter(
                (container) => container.status === 'running'
            )
            return {
                status: 'dry_run',
                summary:
                    running.length === 0
                        ? 'No running container to restart'
                        : `Would restart ${String(running.length)} running container(s)`,
                details: {
                    deploymentId: target.deploymentId ?? null,
                    containers: running.map((container) => ({
                        id: container.id,
                        name: container.name,
                    })),
                },
                warning:
                    running.length === 0
                        ? 'the latest successful deployment has no running containers; the live run would fail'
                        : null,
            }
        }
        case 'redeploy':
            return {
                status: 'dry_run',
                summary:
                    target.environment === null ||
                    target.environment === undefined
                        ? 'Would queue a deployment with no resolved environment'
                        : `Would queue a deployment for environment '${target.environment}'`,
                details: {
                    deploymentId: target.deploymentId ?? null,
                    environment: target.environment ?? null,
                },
                warning:
                    target.environment === null ||
                    target.environment === undefined
                        ? 'no environment could be resolved; the live run would fail'
                        : null,
            }
        case 'scale':
            return {
                status: 'dry_run',
                summary:
                    target.swarmServiceName === null ||
                    target.swarmServiceName === undefined
                        ? 'Would scale, but the latest deployment is not a swarm service'
                        : `Would scale '${target.swarmServiceName}' from ${
                              target.currentReplicas == null
                                  ? 'unknown'
                                  : String(target.currentReplicas)
                          } to ${textOf(config.replicas, '?')} replica(s)`,
                details: {
                    swarmServiceName: target.swarmServiceName ?? null,
                    from: target.currentReplicas ?? null,
                    to: config.replicas ?? null,
                },
                warning:
                    target.swarmServiceName === null ||
                    target.swarmServiceName === undefined
                        ? 'only swarm services can be scaled; the live run would be unsupported'
                        : null,
            }
        case 'rollback':
            return {
                status: 'dry_run',
                summary:
                    target.targetDeploymentId === null ||
                    target.targetDeploymentId === undefined
                        ? 'Would roll back, but no target deployment was resolved'
                        : `Would roll back to deployment '${target.targetDeploymentId}'`,
                details: {
                    fromDeploymentId: target.deploymentId ?? null,
                    targetDeploymentId: target.targetDeploymentId ?? null,
                },
                warning:
                    target.targetDeploymentId === null ||
                    target.targetDeploymentId === undefined
                        ? 'no rollback target resolved; the live run would fail'
                        : null,
            }
        case 'run_command': {
            const command =
                typeof config.command === 'string'
                    ? boundedText(redactText(config.command), 512)
                    : ''
            return {
                status: 'dry_run',
                summary:
                    target.containerId === null ||
                    target.containerId === undefined
                        ? 'Would run a command, but no running container was resolved'
                        : `Would run a command in container '${target.containerId}'`,
                details: {
                    containerId: target.containerId ?? null,
                    command,
                },
                warning:
                    target.containerId === null ||
                    target.containerId === undefined
                        ? 'no running container resolved; the live run would fail'
                        : null,
            }
        }
        case 'approval': {
            const rawApprovers = Array.isArray(config.approverUserIds)
                ? config.approverUserIds.filter(
                      (entry): entry is string => typeof entry === 'string'
                  )
                : []
            const ttlSeconds =
                typeof config.ttlSeconds === 'number' &&
                Number.isFinite(config.ttlSeconds)
                    ? config.ttlSeconds
                    : 3_600
            return {
                status: 'dry_run',
                summary:
                    rawApprovers.length === 0
                        ? 'Would wait for approval, but no approvers are configured'
                        : `Would wait for approval from ${String(rawApprovers.length)} approver(s) before continuing`,
                details: {
                    approverUserIds: rawApprovers,
                    ttlSeconds,
                    ...(typeof config.message === 'string'
                        ? { message: config.message }
                        : {}),
                },
                warning:
                    rawApprovers.length === 0
                        ? 'approval has no approvers; the live run would fail as approval_unavailable'
                        : null,
            }
        }
        case 'wait': {
            const seconds =
                typeof config.seconds === 'number' &&
                Number.isFinite(config.seconds)
                    ? config.seconds
                    : null
            return {
                status: 'dry_run',
                summary:
                    seconds === null
                        ? 'Would wait, but no duration is configured'
                        : `Would wait ${String(seconds)} second(s) before continuing`,
                details: { seconds },
                warning:
                    seconds === null || seconds < 1
                        ? 'no positive wait duration; the live run would fail'
                        : null,
            }
        }
        case 'webhook': {
            const webhook = target.webhook ?? null
            const redactedUrl =
                webhook === null
                    ? typeof config.url === 'string'
                        ? redactText(config.url)
                        : null
                    : redactText(webhook.url)
            return {
                status: 'dry_run',
                summary:
                    webhook === null
                        ? 'Would call a webhook'
                        : `Would ${webhook.method} ${redactedUrl ?? webhook.url}`,
                details:
                    webhook === null
                        ? {
                              url: redactedUrl,
                              method: config.method ?? null,
                          }
                        : {
                              url: redactedUrl,
                              method: webhook.method,
                              headers: redactHeaders(webhook.headers),
                          },
                warning: null,
            }
        }
    }
}

/** The runbook-level warning a management read shows, or null when runnable. */
export function runbookWarning(input: {
    readonly approvalRequired: boolean
    readonly approverUserIds: readonly string[]
    readonly triggerKind: string
    readonly triggerConfig: RunbookTriggerConfig
}): string | null {
    if (input.approvalRequired && input.approverUserIds.length === 0) {
        return 'approval_required is set with no approvers: a triggered run will be recorded as failed (approval_unavailable) and will not execute'
    }
    if (input.triggerKind === 'schedule') {
        const validated = validateScheduleTrigger(input.triggerConfig)
        if (!validated.ok) return validated.reason
    }
    if (input.triggerKind === 'webhook') {
        const validated = validateWebhookTrigger(input.triggerConfig)
        if (!validated.ok) return validated.reason
    }
    return null
}
