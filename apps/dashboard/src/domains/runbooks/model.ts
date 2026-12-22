/**
 * Runbooks: the pure parts of the screens.
 *
 * Status words, tones, approval gating/expiry, redacted config/outcome display and the
 * editor form serialization/validation. Nothing here decides access or invents a run
 * outcome; the runtime is authoritative for every rule and every status.
 */

import type {
    Runbook,
    RunbookAction,
    RunbookActionInput,
    RunbookActionKind,
    RunbookActionRun,
    RunbookActionRunStatus,
    RunbookApproval,
    RunbookApprovalStatus,
    RunbookCreateBody,
    RunbookRun,
    RunbookRunDetail,
    RunbookRunStatus,
    RunbookTriggerKind,
    RunbookUpdateBody,
} from '@deployer/bff-contracts/modules/runbooks/runbooks'
import type { Tone } from '@deployer/ui/dashboard'

import { copy } from './copy'

export const REDACTED = copy.model.redacted

// ─── Status words and tones ───────────────────────────────────────────────

export const RUN_STATUS: Record<
    RunbookRunStatus,
    { readonly tone: Tone; readonly word: string }
> = {
    pending_approval: {
        tone: 'idle',
        word: copy.status.run.pending_approval,
    },
    queued: { tone: 'motion', word: copy.status.run.queued },
    running: { tone: 'motion', word: copy.status.run.running },
    succeeded: { tone: 'live', word: copy.status.run.succeeded },
    partial: { tone: 'fault', word: copy.status.run.partial },
    failed: { tone: 'fault', word: copy.status.run.failed },
    cancelled: { tone: 'idle', word: copy.status.run.cancelled },
    dry_run: { tone: 'idle', word: copy.status.run.dry_run },
}

export const ACTION_RUN_STATUS: Record<
    RunbookActionRunStatus,
    { readonly tone: Tone; readonly word: string }
> = {
    pending: { tone: 'idle', word: copy.status.action.pending },
    running: { tone: 'motion', word: copy.status.action.running },
    succeeded: { tone: 'live', word: copy.status.action.succeeded },
    failed: { tone: 'fault', word: copy.status.action.failed },
    skipped: { tone: 'idle', word: copy.status.action.skipped },
    dry_run: { tone: 'idle', word: copy.status.action.dry_run },
    unsupported: { tone: 'fault', word: copy.status.action.unsupported },
}

export const APPROVAL_STATUS: Record<
    RunbookApprovalStatus,
    { readonly tone: Tone; readonly word: string }
> = {
    pending: { tone: 'idle', word: copy.status.approval.pending },
    approved: { tone: 'live', word: copy.status.approval.approved },
    rejected: { tone: 'fault', word: copy.status.approval.rejected },
    expired: { tone: 'fault', word: copy.status.approval.expired },
}

export const TRIGGER_KINDS: readonly RunbookTriggerKind[] = [
    'manual',
    'alert',
    'incident',
    'schedule',
    'webhook',
]

export const ACTION_KINDS: readonly RunbookActionKind[] = [
    'restart',
    'redeploy',
    'scale',
    'rollback',
    'run_command',
    'webhook',
    'approval',
    'wait',
]

export const TRIGGER_OPTIONS = TRIGGER_KINDS.map((value) => ({
    value,
    label: copy.trigger[value],
}))

export const ACTION_KIND_OPTIONS = ACTION_KINDS.map((value) => ({
    value,
    label: copy.actionKind[value],
}))

export function runbookState(runbook: Pick<Runbook, 'enabled'>): {
    readonly tone: Tone
    readonly word: string
} {
    return runbook.enabled
        ? { tone: 'live', word: copy.status.runbook.enabled }
        : { tone: 'idle', word: copy.status.runbook.disabled }
}

export function triggerLabel(kind: RunbookTriggerKind): string {
    return copy.trigger[kind]
}

export function actionKindLabel(kind: RunbookActionKind): string {
    return copy.actionKind[kind]
}

/**
 * The status an action run is shown with. A contradictory row (claimed success while
 * its own outcome says unsupported) renders as unsupported, never as green success.
 */
export function actionRunStatusModel(
    actionRun: Pick<RunbookActionRun, 'status' | 'outcome'>
): { readonly tone: Tone; readonly word: string } {
    const outcomeStatus =
        actionRun.outcome !== null &&
        typeof actionRun.outcome === 'object' &&
        typeof (actionRun.outcome as Record<string, unknown>).status ===
            'string'
            ? (actionRun.outcome as Record<string, unknown>).status
            : null
    const status: RunbookActionRunStatus =
        actionRun.status === 'succeeded' && outcomeStatus === 'unsupported'
            ? 'unsupported'
            : actionRun.status
    return ACTION_RUN_STATUS[status]
}

// ─── Approval gating and expiry ───────────────────────────────────────────

function formatRemaining(milliseconds: number): string {
    const seconds = Math.max(0, Math.ceil(milliseconds / 1000))
    if (seconds < 60) return `${String(seconds)}s`
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return `${String(minutes)}m`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${String(hours)}h`
    return `${String(Math.floor(hours / 24))}d`
}

/** Pending and not past its expiry; the server remains the authority on who may decide. */
export function approvalIsActionable(
    approval: Pick<RunbookApproval, 'status' | 'expiresAt'> | null,
    now: number
): boolean {
    if (approval === null || approval.status !== 'pending') return false
    if (approval.expiresAt === null) return true
    const expires = Date.parse(approval.expiresAt)
    return Number.isFinite(expires) && expires > now
}

export type ApprovalExpiryModel = {
    readonly tone: Tone
    readonly word: string
    readonly actionable: boolean
    readonly expired: boolean
}

export function approvalExpiryModel(
    approval: Pick<RunbookApproval, 'status' | 'expiresAt'> | null,
    now: number
): ApprovalExpiryModel {
    if (approval === null) {
        return {
            tone: 'idle',
            word: copy.approval.noApproval,
            actionable: false,
            expired: false,
        }
    }
    if (approval.status !== 'pending') {
        const status = APPROVAL_STATUS[approval.status]
        return {
            tone: status.tone,
            word: status.word,
            actionable: false,
            expired: approval.status === 'expired',
        }
    }
    if (approval.expiresAt === null) {
        return {
            tone: 'idle',
            word: copy.approval.noExpiry,
            actionable: true,
            expired: false,
        }
    }
    const expires = Date.parse(approval.expiresAt)
    if (!Number.isFinite(expires)) {
        return {
            tone: 'fault',
            word: copy.approval.expiryUnknown,
            actionable: false,
            expired: false,
        }
    }
    const remaining = expires - now
    if (remaining <= 0) {
        return {
            tone: 'fault',
            word: copy.approval.expiredAgo(formatRemaining(-remaining)),
            actionable: false,
            expired: true,
        }
    }
    return {
        tone: 'idle',
        word: copy.approval.expiresIn(formatRemaining(remaining)),
        actionable: true,
        expired: false,
    }
}

/** Pending approval, queued, or running runs may be cancelled; settled ones may not. */
export function runIsActive(
    run: Pick<RunbookRun, 'status'> | null | undefined
): boolean {
    if (run === null || run === undefined) return false
    return (
        run.status === 'pending_approval' ||
        run.status === 'queued' ||
        run.status === 'running'
    )
}

// ─── Redaction and config display ─────────────────────────────────────────

const SENSITIVE_KEYS: ReadonlySet<string> = new Set([
    'authorization',
    'body',
    'command',
    'cookie',
    'credentials',
    'env',
    'environment',
    'headers',
    'log',
    'logs',
    'output',
    'password',
    'passwd',
    'response',
    'responsebody',
    'responsepreview',
    'stderr',
    'stdout',
    'token',
])

const SENSITIVE_KEY_PATTERN =
    /secret|token|password|passwd|authorization|cookie|credential|api[-_]?key|private[-_]?key/i

export function isSensitiveConfigKey(key: string): boolean {
    const normalized = key.toLowerCase().replace(/\s+/g, '')
    return (
        SENSITIVE_KEYS.has(normalized) || SENSITIVE_KEY_PATTERN.test(normalized)
    )
}

/**
 * Defense-in-depth text redaction for displayed config/output. The runtime already
 * redacts on writes/reads; the screen never assumes it received a safe value.
 */
export function redactDisplayText(value: string): string {
    return value
        .replace(/(\/\/)[^/@\s]+@/g, '$1[redacted]@')
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
        .replace(
            /\b(--)?(password|passwd|secret|token|api[_-]?key|authorization)(\s*(?:[=:]\s*|\s+))[^\s,;"']+/gi,
            '$1$2$3[redacted]'
        )
        .slice(0, 1_000)
}

function safePrimitive(value: unknown): string {
    if (value === null) return copy.common.placeholder
    if (typeof value === 'string') return redactDisplayText(value)
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    try {
        return redactDisplayText(JSON.stringify(value) ?? String(value))
    } catch {
        return copy.model.redacted
    }
}

function sanitizeConfigValue(key: string, value: unknown): unknown {
    if (key !== '' && isSensitiveConfigKey(key)) return REDACTED
    if (typeof value === 'string') return redactDisplayText(value)
    if (Array.isArray(value)) {
        return value.map((entry) => sanitizeConfigValue('', entry))
    }
    if (typeof value === 'object' && value !== null) {
        const out: Record<string, unknown> = {}
        for (const [childKey, childValue] of Object.entries(value)) {
            out[childKey] = sanitizeConfigValue(childKey, childValue)
        }
        return out
    }
    return value
}

export type ConfigEntry = {
    readonly key: string
    readonly value: string
}

function displayValue(value: unknown): string {
    if (typeof value === 'string')
        return value === '' ? copy.common.placeholder : value
    if (value === null || value === undefined) return copy.common.placeholder
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    try {
        return JSON.stringify(value) ?? copy.common.placeholder
    } catch {
        return copy.model.redacted
    }
}

/** Display rows for a config/outcome object with sensitive keys hidden and text redacted. */
export function configEntries(
    config: Readonly<Record<string, unknown>> | null | undefined
): ConfigEntry[] {
    if (config === null || config === undefined) return []
    return Object.entries(config).map(([key, value]) => ({
        key,
        value: displayValue(sanitizeConfigValue(key, value)),
    }))
}

export type OutcomeView = {
    readonly summary: string | null
    readonly error: string | null
    readonly timedOut: boolean
    readonly durationMs: number | null
    readonly attemptCount: number | null
    readonly details: readonly ConfigEntry[]
}

export function actionOutcomeView(
    actionRun: Pick<RunbookActionRun, 'outcome' | 'error' | 'attempts'>
): OutcomeView {
    const outcome =
        actionRun.outcome !== null &&
        typeof actionRun.outcome === 'object' &&
        !Array.isArray(actionRun.outcome)
            ? (actionRun.outcome as Record<string, unknown>)
            : null
    const summary =
        typeof outcome?.summary === 'string'
            ? redactDisplayText(outcome.summary)
            : null
    const outcomeError =
        typeof outcome?.error === 'string' ? outcome.error : null
    const rawError = actionRun.error ?? outcomeError
    const error = rawError === null ? null : redactDisplayText(rawError)
    const durationMs =
        typeof outcome?.durationMs === 'number' &&
        Number.isFinite(outcome.durationMs)
            ? outcome.durationMs
            : null
    const attemptCount = Array.isArray(outcome?.attempts)
        ? outcome.attempts.length
        : actionRun.attempts
    const details =
        outcome !== null &&
        typeof outcome.details === 'object' &&
        outcome.details !== null &&
        !Array.isArray(outcome.details)
            ? configEntries(outcome.details as Record<string, unknown>)
            : []
    return {
        summary,
        error,
        timedOut: outcome?.timedOut === true,
        durationMs,
        attemptCount,
        details,
    }
}

/** Safe actor line from the run's actor object; only known fields, values redacted. */
export function actorWord(actor: Record<string, unknown> | null): string {
    if (actor === null) return copy.model.actorUnknown
    const user =
        typeof actor.userId === 'string' && actor.userId.trim() !== ''
            ? actor.userId
            : null
    const system =
        typeof actor.systemActor === 'string' && actor.systemActor.trim() !== ''
            ? actor.systemActor
            : null
    const source =
        typeof actor.source === 'string' && actor.source.trim() !== ''
            ? actor.source
            : null
    const base = user ?? system
    if (base === null) return copy.model.actorUnknown
    return redactDisplayText(source === null ? base : `${base} (${source})`)
}

const SUMMARY_COUNT_KEYS = [
    'total',
    'succeeded',
    'failed',
    'skipped',
    'unsupported',
    'dryRun',
] as const

export function runSummaryCounts(
    summary: Readonly<Record<string, unknown>>
): { readonly key: string; readonly value: number }[] {
    const counts: { readonly key: string; readonly value: number }[] = []
    for (const key of SUMMARY_COUNT_KEYS) {
        const value = summary[key]
        if (typeof value === 'number' && Number.isFinite(value))
            counts.push({ key, value })
    }
    return counts
}

export function eventDetailEntries(
    detail: Readonly<Record<string, unknown>>
): ConfigEntry[] {
    return configEntries(detail)
}

// ─── List filters ─────────────────────────────────────────────────────────

export type TriggerFilter = 'all' | RunbookTriggerKind

export const TRIGGER_FILTER_OPTIONS = [
    { value: 'all', label: copy.catalogue.filterTriggerAll },
    ...TRIGGER_OPTIONS,
]

export const LIST_LIMIT_OPTIONS = [25, 50, 100, 200].map((count) => ({
    value: String(count),
    label: copy.catalogue.limitOption(count),
}))

export function listQueryOf(
    triggerFilter: TriggerFilter,
    limit: number
): {
    readonly triggerKind?: RunbookTriggerKind
    readonly limit: number
} {
    return {
        ...(triggerFilter === 'all' ? {} : { triggerKind: triggerFilter }),
        limit: Number.isInteger(limit) && limit >= 1 ? limit : 50,
    }
}

// ─── Editor form ──────────────────────────────────────────────────────────

export type RunbookActionDraft = {
    readonly kind: RunbookActionKind
    readonly configJson: string
    readonly continueOnFailure: boolean
    readonly retries: string
    readonly timeoutSeconds: string
}

export type RunbookEditorForm = {
    readonly name: string
    readonly description: string
    readonly projectId: string
    readonly serviceId: string
    readonly enabled: boolean
    readonly triggerKind: RunbookTriggerKind
    readonly scheduleExpression: string
    readonly scheduleTimezone: string
    readonly dedupeKey: string
    readonly approvalTtlSeconds: string
    readonly approvalRequired: boolean
    readonly approverUserIds: string
    readonly dryRunDefault: boolean
    readonly retryLimit: string
    readonly timeoutSeconds: string
    readonly actions: readonly RunbookActionDraft[]
    /** False until the operator edits an action, so redacted configs are not sent back unchanged. */
    readonly actionsDirty: boolean
}

/** Starter config JSON for the new kinds, used when the editor switches kind. */
export function defaultActionConfigJson(kind: RunbookActionKind): string {
    if (kind === 'approval') {
        return JSON.stringify(
            { approverUserIds: [], ttlSeconds: 3600 },
            null,
            2
        )
    }
    if (kind === 'wait') {
        return JSON.stringify({ seconds: 60 }, null, 2)
    }
    return '{}'
}

export function emptyActionDraft(
    kind: RunbookActionKind = 'restart'
): RunbookActionDraft {
    return {
        kind,
        configJson: defaultActionConfigJson(kind),
        continueOnFailure: false,
        retries: '0',
        timeoutSeconds: '',
    }
}

export function emptyRunbookForm(): RunbookEditorForm {
    return {
        name: '',
        description: '',
        projectId: '',
        serviceId: '',
        enabled: true,
        triggerKind: 'manual',
        scheduleExpression: '',
        scheduleTimezone: 'UTC',
        dedupeKey: '',
        approvalTtlSeconds: '',
        approvalRequired: false,
        approverUserIds: '',
        dryRunDefault: false,
        retryLimit: '0',
        timeoutSeconds: '300',
        actions: [],
        actionsDirty: false,
    }
}

function stringOf(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

function numberOf(value: unknown): string {
    return typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : ''
}

export function runbookToForm(runbook: Runbook): RunbookEditorForm {
    const config = runbook.triggerConfig
    return {
        name: runbook.name,
        description: runbook.description,
        projectId: runbook.projectId ?? '',
        serviceId: runbook.serviceId ?? '',
        enabled: runbook.enabled,
        triggerKind: runbook.triggerKind,
        scheduleExpression: stringOf(config.expression),
        scheduleTimezone: stringOf(config.timezone) || 'UTC',
        dedupeKey: stringOf(config.dedupeKey),
        approvalTtlSeconds: numberOf(config.approvalTtlSeconds),
        approvalRequired: runbook.approvalRequired,
        approverUserIds: runbook.approverUserIds.join(', '),
        dryRunDefault: runbook.dryRunDefault,
        retryLimit: String(runbook.retryLimit),
        timeoutSeconds: String(runbook.timeoutSeconds),
        actions: runbook.actions.map((action) => ({
            kind: action.kind,
            configJson: JSON.stringify(action.config, null, 2) ?? '{}',
            continueOnFailure: action.continueOnFailure,
            retries: String(action.retries),
            timeoutSeconds:
                action.timeoutSeconds === null
                    ? ''
                    : String(action.timeoutSeconds),
        })),
        actionsDirty: false,
    }
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const RUNBOOK_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]*$/

export function parseIntField(value: string, fallback: number): number {
    const trimmed = value.trim()
    if (trimmed === '') return fallback
    const parsed = Number(trimmed)
    return Number.isInteger(parsed) ? parsed : Number.NaN
}

function parseOptionalPositiveInt(value: string): number | null | 'invalid' {
    const trimmed = value.trim()
    if (trimmed === '') return null
    const parsed = Number(trimmed)
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 86_400
        ? parsed
        : 'invalid'
}

export function approverIdsOf(value: string): string[] {
    return value
        .split(/[,\n]+/)
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
}

function parseConfigJson(value: string): Record<string, unknown> | null {
    try {
        const parsed: unknown = JSON.parse(value)
        if (
            typeof parsed === 'object' &&
            parsed !== null &&
            !Array.isArray(parsed)
        ) {
            return parsed as Record<string, unknown>
        }
        return null
    } catch {
        return null
    }
}

export function triggerConfigOf(
    form: RunbookEditorForm
): Record<string, unknown> {
    switch (form.triggerKind) {
        case 'schedule':
            return {
                expression: form.scheduleExpression.trim(),
                timezone: form.scheduleTimezone.trim() || 'UTC',
            }
        case 'alert':
        case 'incident':
        case 'webhook': {
            const dedupeKey = form.dedupeKey.trim()
            const ttl = parseOptionalPositiveInt(form.approvalTtlSeconds)
            return {
                ...(dedupeKey === '' ? {} : { dedupeKey }),
                ...(ttl === null || ttl === 'invalid'
                    ? {}
                    : { approvalTtlSeconds: ttl }),
            }
        }
        case 'manual':
            return {}
    }
}

export function formErrors(form: RunbookEditorForm): string[] {
    const errors: string[] = []
    const name = form.name.trim()
    if (
        name.length < 1 ||
        name.length > 120 ||
        !RUNBOOK_NAME_PATTERN.test(name)
    ) {
        errors.push(copy.editor.errors.name)
    }
    if (form.description.length > 4_000)
        errors.push(copy.editor.errors.description)
    if (form.projectId.trim().length > 64)
        errors.push(copy.editor.errors.projectId)
    if (
        form.serviceId.trim() !== '' &&
        !UUID_PATTERN.test(form.serviceId.trim())
    ) {
        errors.push(copy.editor.errors.serviceId)
    }
    if (
        form.triggerKind === 'schedule' &&
        form.scheduleExpression.trim() === ''
    ) {
        errors.push(copy.editor.errors.scheduleExpression)
    }
    if (
        form.triggerKind === 'schedule' &&
        form.scheduleTimezone.trim() === ''
    ) {
        errors.push(copy.editor.errors.scheduleTimezone)
    }
    if (
        (form.triggerKind === 'alert' ||
            form.triggerKind === 'incident' ||
            form.triggerKind === 'webhook') &&
        form.dedupeKey.trim().length > 200
    ) {
        errors.push(copy.editor.errors.dedupeKey)
    }
    if (
        (form.triggerKind === 'alert' ||
            form.triggerKind === 'incident' ||
            form.triggerKind === 'webhook') &&
        parseOptionalPositiveInt(form.approvalTtlSeconds) === 'invalid'
    ) {
        errors.push(copy.editor.errors.approvalTtlSeconds)
    }
    const approvers = approverIdsOf(form.approverUserIds)
    if (approvers.length > 50 || approvers.some((id) => id.length > 128)) {
        errors.push(copy.editor.errors.approverUserIds)
    }
    const retryLimit = parseIntField(form.retryLimit, 0)
    if (!Number.isInteger(retryLimit) || retryLimit < 0 || retryLimit > 20) {
        errors.push(copy.editor.errors.retryLimit)
    }
    const timeoutSeconds = parseIntField(form.timeoutSeconds, 300)
    if (
        !Number.isInteger(timeoutSeconds) ||
        timeoutSeconds < 1 ||
        timeoutSeconds > 86_400
    ) {
        errors.push(copy.editor.errors.timeoutSeconds)
    }
    if (form.actions.length > 50) errors.push(copy.editor.errors.actionLimit)
    form.actions.forEach((action, index) => {
        if (parseConfigJson(action.configJson) === null)
            errors.push(copy.editor.errors.actionConfig(index))
        const retries = parseIntField(action.retries, 0)
        if (!Number.isInteger(retries) || retries < 0 || retries > 20)
            errors.push(copy.editor.errors.actionRetries(index))
        if (parseOptionalPositiveInt(action.timeoutSeconds) === 'invalid')
            errors.push(copy.editor.errors.actionTimeout(index))
    })
    return errors
}

export function isValidRowVersion(value: number): boolean {
    return Number.isInteger(value) && value >= 1
}

/** A stale optimistic-lock refusal, in the shapes oRPC carries it. */
export function isConflictError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        _tag?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    if (
        candidate.code === 'CONFLICT' ||
        candidate.status === 409 ||
        candidate.data?.status === 409 ||
        candidate.data?.code === 'CONFLICT' ||
        candidate._tag === 'RuntimeConflict'
    ) {
        return true
    }
    return false
}

export function updateFormErrors(
    form: RunbookEditorForm,
    expectedRowVersion: number
): string[] {
    const errors = [...formErrors(form)]
    if (!isValidRowVersion(expectedRowVersion))
        errors.push(copy.editor.errors.rowVersion)
    return errors
}

export function actionDraftToInput(
    draft: RunbookActionDraft
): RunbookActionInput {
    const config = parseConfigJson(draft.configJson)
    if (config === null) throw new Error(copy.editor.errors.actionConfig(0))
    const retries = parseIntField(draft.retries, 0)
    const timeout = parseOptionalPositiveInt(draft.timeoutSeconds)
    return {
        kind: draft.kind,
        config,
        continueOnFailure: draft.continueOnFailure,
        retries: Number.isInteger(retries) && retries >= 0 ? retries : 0,
        timeoutSeconds:
            timeout === null ? null : timeout === 'invalid' ? null : timeout,
    }
}

export function formToCreateInput(form: RunbookEditorForm): RunbookCreateBody {
    const projectId = form.projectId.trim()
    const serviceId = form.serviceId.trim()
    return {
        name: form.name.trim(),
        description: form.description,
        ...(projectId === '' ? {} : { projectId }),
        ...(serviceId === '' ? {} : { serviceId }),
        enabled: form.enabled,
        triggerKind: form.triggerKind,
        triggerConfig: triggerConfigOf(form),
        approvalRequired: form.approvalRequired,
        approverUserIds: approverIdsOf(form.approverUserIds),
        dryRunDefault: form.dryRunDefault,
        retryLimit: parseIntField(form.retryLimit, 0),
        timeoutSeconds: parseIntField(form.timeoutSeconds, 300),
        actions: form.actions.map(actionDraftToInput),
    }
}

export function formToUpdateInput(
    form: RunbookEditorForm,
    expectedRowVersion: number
): RunbookUpdateBody {
    if (!isValidRowVersion(expectedRowVersion))
        throw new Error(copy.editor.errors.rowVersion)
    return {
        name: form.name.trim(),
        description: form.description,
        enabled: form.enabled,
        triggerKind: form.triggerKind,
        triggerConfig: triggerConfigOf(form),
        approvalRequired: form.approvalRequired,
        approverUserIds: approverIdsOf(form.approverUserIds),
        dryRunDefault: form.dryRunDefault,
        retryLimit: parseIntField(form.retryLimit, 0),
        timeoutSeconds: parseIntField(form.timeoutSeconds, 300),
        ...(form.actionsDirty
            ? { actions: form.actions.map(actionDraftToInput) }
            : {}),
        expectedRowVersion,
    }
}

export function addActionDraft(
    actions: readonly RunbookActionDraft[]
): readonly RunbookActionDraft[] {
    return [...actions, emptyActionDraft()]
}

export function removeActionDraft(
    actions: readonly RunbookActionDraft[],
    index: number
): readonly RunbookActionDraft[] {
    return actions.filter((_, position) => position !== index)
}

export function moveActionDraft(
    actions: readonly RunbookActionDraft[],
    index: number,
    delta: -1 | 1
): readonly RunbookActionDraft[] {
    const target = index + delta
    if (
        index < 0 ||
        index >= actions.length ||
        target < 0 ||
        target >= actions.length
    ) {
        return actions
    }
    const next = [...actions]
    const current = next[index]
    const other = next[target]
    if (current === undefined || other === undefined) return actions
    next[index] = other
    next[target] = current
    return next
}

export function updateActionDraft(
    actions: readonly RunbookActionDraft[],
    index: number,
    patch: Partial<RunbookActionDraft>
): readonly RunbookActionDraft[] {
    return actions.map((action, position) =>
        position === index ? { ...action, ...patch } : action
    )
}

// ─── Run display helpers ──────────────────────────────────────────────────

export function runActionsInOrder(
    detail: RunbookRunDetail | undefined
): RunbookActionRun[] {
    if (detail === undefined) return []
    return [...detail.actions].sort((a, b) => a.position - b.position)
}

export function runbookActionsInOrder(
    actions: readonly RunbookAction[]
): RunbookAction[] {
    return [...actions].sort((a, b) => a.position - b.position)
}

export function runbookTriggerSummary(runbook: Runbook): string {
    const entries = configEntries(runbook.triggerConfig)
    if (entries.length === 0) return copy.common.none
    return entries.map((entry) => `${entry.key}: ${entry.value}`).join(' · ')
}
