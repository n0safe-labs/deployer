import { parse as parseYaml, YAMLParseError } from 'yaml'

import type {
    DeclarativeDrift,
    DeclarativeEnvironmentCloneChange,
    DeclarativeEnvironmentCloneInput,
    DeclarativeEnvironmentRow,
    DeclarativeHistoryEntry,
    DeclarativePlan,
    DeclarativeSecretBinding,
    DeclarativeSecretCreateInput,
    MatrixCell,
    MatrixChange,
    MatrixCopyResult,
    MatrixEnvironment,
    MatrixPreview,
    MatrixRowInput,
    MatrixRowView,
    MatrixScope,
    MatrixValueType,
    MatrixView,
} from '@deployer/bff-contracts/modules/declarative'

import type { Tone } from '@deployer/ui/dashboard'

/**
 * Pure helpers for the declarative screens (Settings → Environments).
 *
 * This module is deliberately dependency-free: no `node:crypto` (the contracts
 * model hashes server-side), no React, no fetching. The one hard rule it
 * encodes is the secret boundary — a masked cell is rendered from its hash
 * only, and a read value is never copied into an editable secret draft, even
 * if a payload wrongly carried one.
 */

// ─── Hashes and masked display ──────────────────────────────────────────────

/** First 8 chars of a hash ("a1b2c3d4…"), or "—" when there is none. */
export function shortHash(hash: string | null | undefined): string {
    if (hash === null || hash === undefined || hash === '') return '—'
    return hash.length > 8 ? `${hash.slice(0, 8)}…` : hash
}

/**
 * What a cell may show. A masked (secret) cell shows its hash and nothing
 * else: `cell.value` is ignored on purpose, so a serialisation slip on the
 * server cannot leak a secret into this screen. A non-secret cell shows its
 * value, which the contract does return.
 */
export function maskedCellDisplay(cell: MatrixCell): string {
    if (cell.masked) {
        return cell.hash === null
            ? 'Secret — no value shown'
            : `•••• ${shortHash(cell.hash)}`
    }
    return cell.value ?? '—'
}

/** A secret row is masked, secret-typed or bound to `secret://…`. */
export function isSecretCell(cell: MatrixCell): boolean {
    return cell.masked || cell.secretRef !== null
}

// ─── Cell state ─────────────────────────────────────────────────────────────

export type CellStateKind =
    'ok' | 'missing' | 'required' | 'invalid' | 'secret-masked'

export interface CellState {
    kind: CellStateKind
    tone: Tone
    word: string
    masked: boolean
    display: string
    problems: readonly string[]
}

/**
 * The word + tone for one matrix cell. Priority is deliberate: a validation
 * problem outranks everything, then the masked-secret fact, then a required
 * gap, then a plain absence. A secret cell that is present is "Masked
 * secret", never "OK", so the grid never implies its value was read.
 */
export function cellState(cell: MatrixCell): CellState {
    const problems = cell.problems
    if (problems.length > 0) {
        return {
            kind: 'invalid',
            tone: 'fault',
            word: 'Invalid',
            masked: cell.masked,
            display: maskedCellDisplay(cell),
            problems,
        }
    }
    if (cell.masked) {
        return {
            kind: 'secret-masked',
            tone: 'idle',
            word: 'Masked secret',
            masked: true,
            display: maskedCellDisplay(cell),
            problems,
        }
    }
    if (cell.required && !cell.hasValue) {
        return {
            kind: 'required',
            tone: 'fault',
            word: 'Required',
            masked: false,
            display: maskedCellDisplay(cell),
            problems,
        }
    }
    if (!cell.present || !cell.hasValue) {
        return {
            kind: 'missing',
            tone: 'idle',
            word: 'Missing',
            masked: false,
            display: maskedCellDisplay(cell),
            problems,
        }
    }
    return {
        kind: 'ok',
        tone: 'live',
        word: 'Set',
        masked: false,
        display: maskedCellDisplay(cell),
        problems,
    }
}

/** The meta line under a variable key: scope, type, required, secret ref. */
export function rowMeta(row: MatrixRowView, environmentId: string): string {
    const cell =
        row.cells.find((entry) => entry.environmentId === environmentId) ??
        row.cells[0]
    if (cell === undefined) return row.key
    const parts: string[] = [
        cell.scope,
        cell.valueType,
        ...(cell.required ? ['required'] : []),
        ...(cell.secretRef !== null ? [cell.secretRef] : []),
    ]
    return parts.join(' · ')
}

/** Allowed values as one line, or "" when the row is free-form. */
export function allowedValuesLabel(cell: MatrixCell): string {
    return cell.allowedValues.join(', ')
}

// ─── Editable rows (local drafts for one environment) ───────────────────────

export interface EditableMatrixRow {
    key: string
    scope: MatrixScope
    required: boolean
    valueType: MatrixValueType
    /** Comma-separated in the draft; parsed back when the rows are sent. */
    allowedValuesText: string
    secretRef: string | null
    isSecret: boolean
    description: string | null
    /**
     * Write-only draft value. For a secret row this starts null (the read
     * never seeds it) and only holds what the operator types into a password
     * field just before a preview/save.
     */
    value: string | null
}

/** A blank draft row for one new variable key. */
export function blankEditableRow(key: string): EditableMatrixRow {
    return {
        key,
        scope: 'runtime',
        required: false,
        valueType: 'string',
        allowedValuesText: '',
        secretRef: null,
        isSecret: false,
        description: null,
        value: null,
    }
}

/**
 * Drafts for one environment, from a matrix read. A secret cell's draft
 * value is always null — the seeded `value` is dropped for masked cells even
 * if one arrived — and the hash stays on the server's read, not in the draft.
 */
export function editableRowsFromView(
    view: MatrixView,
    environmentId: string
): EditableMatrixRow[] {
    return view.rows.flatMap((row) => {
        const cell = row.cells.find(
            (entry) => entry.environmentId === environmentId
        )
        const fallback = row.cells[0]
        const source = cell ?? fallback
        if (source === undefined) return []
        const secret = isSecretCell(source)
        return [
            {
                key: row.key,
                scope: source.scope,
                required: source.required,
                valueType: source.valueType,
                allowedValuesText: source.allowedValues.join(', '),
                secretRef: source.secretRef,
                isSecret: secret,
                description: null,
                value: secret ? null : source.value,
            },
        ]
    })
}

/** "a, b ,c" → ["a", "b", "c"]; blanks and duplicates are dropped. */
export function parseAllowedValues(text: string): string[] {
    const seen = new Set<string>()
    for (const part of text.split(',')) {
        const value = part.trim()
        if (value !== '') seen.add(value)
    }
    return [...seen]
}

/** The wire rows for a preview/save. An empty secret draft sends no value. */
export function toMatrixRowInputs(
    rows: readonly EditableMatrixRow[]
): MatrixRowInput[] {
    return rows.map((row) => ({
        key: row.key.trim(),
        scope: row.scope,
        required: row.required,
        valueType: row.valueType,
        allowedValues: parseAllowedValues(row.allowedValuesText),
        secretRef:
            row.secretRef === null || row.secretRef.trim() === ''
                ? null
                : row.secretRef.trim(),
        value: row.value === null || row.value === '' ? null : row.value,
        isSecret: row.isSecret,
        description:
            row.description === null || row.description.trim() === ''
                ? null
                : row.description.trim(),
    }))
}

/** Stable JSON for a draft, so "changed since preview" is a string compare. */
export function draftFingerprint(rows: readonly EditableMatrixRow[]): string {
    return JSON.stringify(toMatrixRowInputs(rows))
}

const MATRIX_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** The env-var name grammar, mirrored from the contract (no import of zod here). */
export function matrixKeyProblem(key: string): string | undefined {
    const trimmed = key.trim()
    if (trimmed === '') return 'Enter a variable name'
    if (trimmed.length > 256) return 'Variable names are at most 256 characters'
    if (!MATRIX_KEY_PATTERN.test(trimmed))
        return 'Use letters, digits and underscores, starting with a letter or underscore'
    return undefined
}

/** The problem with adding `key` to the draft, if any. */
export function newRowProblem(
    key: string,
    existingKeys: readonly string[]
): string | undefined {
    const problem = matrixKeyProblem(key)
    if (problem !== undefined) return problem
    return existingKeys.includes(key.trim())
        ? `${key.trim()} is already in the matrix`
        : undefined
}

// ─── Preview / copy summaries (names, counts and hashes only) ───────────────

export interface MatrixChangeSummary {
    create: number
    update: number
    unchanged: number
    deleteCandidate: number
    total: number
}

export function summarizeMatrixChanges(
    changes: readonly MatrixChange[]
): MatrixChangeSummary {
    const summary: MatrixChangeSummary = {
        create: 0,
        update: 0,
        unchanged: 0,
        deleteCandidate: 0,
        total: changes.length,
    }
    for (const change of changes) {
        if (change.action === 'create') summary.create += 1
        else if (change.action === 'update') summary.update += 1
        else if (change.action === 'delete-candidate')
            summary.deleteCandidate += 1
        else summary.unchanged += 1
    }
    return summary
}

/** "2 creates · 1 update · 3 unchanged" — counts only, never a value. */
export function matrixChangeSummaryText(summary: MatrixChangeSummary): string {
    const parts: string[] = []
    if (summary.create > 0)
        parts.push(
            summary.create === 1
                ? '1 create'
                : `${String(summary.create)} creates`
        )
    if (summary.update > 0)
        parts.push(
            `${String(summary.update)} update${summary.update === 1 ? '' : 's'}`
        )
    if (summary.deleteCandidate > 0)
        parts.push(`${String(summary.deleteCandidate)} to check before removal`)
    if (summary.unchanged > 0)
        parts.push(`${String(summary.unchanged)} unchanged`)
    return parts.length === 0 ? 'No changes' : parts.join(' · ')
}

export interface CopyPreviewSummary {
    copied: number
    hash: string
    shortHash: string
    text: string
    changes: MatrixChangeSummary
}

/** The bulk-copy preview line: how many, the diff counts, the target hash. */
export function copyPreviewSummary(
    result: MatrixCopyResult
): CopyPreviewSummary {
    const changes = summarizeMatrixChanges(result.changes)
    return {
        copied: result.copied,
        hash: result.hash,
        shortHash: shortHash(result.hash),
        text: `${String(result.copied)} copied · ${matrixChangeSummaryText(changes)}`,
        changes,
    }
}

export interface PreviewSummary {
    hash: string
    shortHash: string
    text: string
    changes: MatrixChangeSummary
}

export function previewSummary(preview: MatrixPreview): PreviewSummary {
    const changes = summarizeMatrixChanges(preview.changes)
    return {
        hash: preview.hash,
        shortHash: shortHash(preview.hash),
        text: matrixChangeSummaryText(changes),
        changes,
    }
}

// ─── Environments: paused, clone, promote ───────────────────────────────────

/** A matrix environment is paused when its own `paused` flag says so. */
export function matrixEnvironmentPaused(
    environment: MatrixEnvironment
): boolean {
    return environment.paused
}

/** A list row is paused when it is not active (`active` is its `isActive`). */
export function environmentRowPaused(row: DeclarativeEnvironmentRow): boolean {
    return !row.active
}

/** The badge word for an environment in a list, paused or not. */
export function environmentStateWord(paused: boolean): string {
    return paused ? 'Paused' : 'Active'
}

/** The pause/resume body. `confirm` is a literal true the server requires. */
export function pauseInput(paused: boolean): {
    paused: boolean
    confirm: true
} {
    return { paused, confirm: true }
}

/** The confirm-dialog consequence for pausing or resuming `name`. */
export function pauseConsequence(name: string, paused: boolean): string {
    return paused
        ? `${name} stops accepting new deployments. Workloads already running keep serving and nothing is deleted.`
        : `${name} accepts new deployments again. Nothing is redeployed by resuming it.`
}

export interface CloneFormState {
    mode: 'new' | 'existing'
    /** Required when mode is "new". */
    name: string
    /** '' = the server defaults to the source environment's kind. */
    kind: string
    /** Required when mode is "existing". */
    existingEnvironmentId: string
    copyServices: boolean
    copyVariables: boolean
    copyResources: boolean
}

/** A clone starts as a preview of a new environment, copying everything. */
export function defaultCloneForm(): CloneFormState {
    return {
        mode: 'new',
        name: '',
        kind: '',
        existingEnvironmentId: '',
        copyServices: true,
        copyVariables: true,
        copyResources: true,
    }
}

const ENVIRONMENT_KINDS = ['stable', 'preview', 'ephemeral'] as const

/**
 * Field errors for the clone form, or {} when it may be previewed. A new name
 * is trimmed and capped at the contract's 100 chars; an existing target must
 * be a different environment from the source being cloned.
 */
export function cloneFormErrors(
    form: CloneFormState,
    sourceEnvironmentId: string,
    knownEnvironmentIds: readonly string[]
): Partial<Record<'name' | 'kind' | 'existingEnvironmentId', string>> {
    const errors: Partial<
        Record<'name' | 'kind' | 'existingEnvironmentId', string>
    > = {}
    if (form.mode === 'new') {
        const name = form.name.trim()
        if (name === '') errors.name = 'Name the new environment'
        else if (name.length > 100)
            errors.name = 'Environment names are at most 100 characters'
        if (
            form.kind !== '' &&
            !(ENVIRONMENT_KINDS as readonly string[]).includes(form.kind)
        )
            errors.kind = 'Choose a kind, or leave it to match the source'
    } else {
        const target = form.existingEnvironmentId.trim()
        if (target === '')
            errors.existingEnvironmentId = 'Choose the environment to fill'
        else if (target === sourceEnvironmentId)
            errors.existingEnvironmentId =
                'Choose an environment other than the source'
        else if (!knownEnvironmentIds.includes(target))
            errors.existingEnvironmentId =
                'That environment is not in this project'
    }
    return errors
}

/** The clone body for a validated form. `dryRun` defaults to a preview. */
export function toCloneInput(
    form: CloneFormState,
    dryRun: boolean
): DeclarativeEnvironmentCloneInput {
    return {
        target:
            form.mode === 'new'
                ? {
                      mode: 'new',
                      name: form.name.trim(),
                      ...(form.kind === ''
                          ? {}
                          : {
                                kind: form.kind as
                                    'stable' | 'preview' | 'ephemeral',
                            }),
                  }
                : {
                      mode: 'existing',
                      environmentId: form.existingEnvironmentId.trim(),
                  },
        copy: {
            services: form.copyServices,
            variables: form.copyVariables,
            resources: form.copyResources,
        },
        dryRun,
    }
}

export interface CloneChangeSummary {
    total: number
    create: number
    update: number
    unchanged: number
    /** One line per change: entity, name, action and field NAMES only. */
    lines: string[]
}

/** Names, counts and field names from a clone diff — variable values never appear. */
export function summarizeCloneChanges(
    changes: readonly DeclarativeEnvironmentCloneChange[]
): CloneChangeSummary {
    const summary: CloneChangeSummary = {
        total: changes.length,
        create: 0,
        update: 0,
        unchanged: 0,
        lines: [],
    }
    for (const change of changes) {
        if (change.action === 'create') summary.create += 1
        else if (change.action === 'update') summary.update += 1
        else summary.unchanged += 1
        const fields =
            change.fields.length > 0 ? ` (${change.fields.join(', ')})` : ''
        summary.lines.push(
            `${change.entity} ${change.name} — ${change.action}${fields}`
        )
    }
    return summary
}

/** "3 creates · 1 update" for a clone diff. */
export function cloneChangeSummaryText(summary: CloneChangeSummary): string {
    const parts: string[] = []
    if (summary.create > 0)
        parts.push(
            summary.create === 1
                ? '1 create'
                : `${String(summary.create)} creates`
        )
    if (summary.update > 0)
        parts.push(
            `${String(summary.update)} update${summary.update === 1 ? '' : 's'}`
        )
    if (summary.unchanged > 0)
        parts.push(`${String(summary.unchanged)} unchanged`)
    return parts.length === 0 ? 'No changes' : parts.join(' · ')
}

/** True when a promote answer is parked for approval by the runtime. */
export function promoteAwaitingApproval(status: string): boolean {
    return status === 'awaiting_approval'
}

/** The promote result line: the runtime's message, plus the approval state. */
export function promoteResultText(result: {
    status: string
    message: string
}): string {
    return promoteAwaitingApproval(result.status)
        ? `${result.message} It is awaiting approval before it deploys.`
        : result.message
}

// ─── Secret bindings (pointers, never values) ───────────────────────────────

export const SECRET_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** Why a secret name cannot be bound, following the contract's grammar. */
export function secretNameProblem(name: string): string | undefined {
    const trimmed = name.trim()
    if (trimmed === '') return 'Enter a secret name'
    if (!SECRET_NAME_PATTERN.test(trimmed))
        return 'Use lowercase letters, digits, dots, dashes and underscores (max 64)'
    return undefined
}

export interface SecretBindingForm {
    name: string
    environmentId: string
    variableId: string
    description: string
}

export function defaultSecretBindingForm(): SecretBindingForm {
    return { name: '', environmentId: '', variableId: '', description: '' }
}

/**
 * Field errors for binding a name to an existing variable. There is no value
 * field by design: the contract binds a pointer, and the value is written
 * through the variables surface.
 */
export function secretBindingErrors(
    form: SecretBindingForm
): Partial<
    Record<'name' | 'environmentId' | 'variableId' | 'description', string>
> {
    const errors: Partial<
        Record<'name' | 'environmentId' | 'variableId' | 'description', string>
    > = {}
    const nameProblem = secretNameProblem(form.name)
    if (nameProblem !== undefined) errors.name = nameProblem
    if (form.environmentId.trim() === '')
        errors.environmentId = 'Choose the environment the variable lives in'
    if (form.variableId.trim() === '')
        errors.variableId = 'Name the existing variable to bind'
    if (form.description.trim().length > 500)
        errors.description = 'Descriptions are at most 500 characters'
    return errors
}

/** The create body for a validated binding form. Pointer only — no value. */
export function toSecretCreateInput(
    form: SecretBindingForm
): DeclarativeSecretCreateInput {
    const description = form.description.trim()
    return {
        name: form.name.trim(),
        environmentId: form.environmentId.trim(),
        variableId: form.variableId.trim(),
        ...(description === '' ? {} : { description }),
    }
}

/** The registry line for one binding: `secret://name` and where it points. */
export function secretBindingLabel(binding: DeclarativeSecretBinding): string {
    return `${binding.ref} → ${binding.key}`
}

// ─── History and drift (ref + hash only) ────────────────────────────────────

export interface PlanSecretRefSummary {
    name: string
    ref: string
    shortHash: string
    present: boolean
}

/**
 * A plan's secret references as the screen may show them: name, `secret://`
 * ref, short hash and presence. A value is not a field of this shape at all.
 */
export function planSecretRefs(
    plan: Pick<DeclarativePlan, 'secretReferences'>
): PlanSecretRefSummary[] {
    return plan.secretReferences.map((reference) => ({
        name: reference.name,
        ref: reference.ref,
        shortHash: shortHash(reference.hash),
        present: reference.present,
    }))
}

export interface HistoryEntrySummary {
    actor: string
    operation: string
    status: string
    /** Changed resources by entity name + action (names only). */
    changedResources: string[]
    secretRefs: PlanSecretRefSummary[]
    planHash: string
    shortPlanHash: string
    manifestHash: string
    shortManifestHash: string
}

/** One history row as the screen may show it. Secret refs carry no values. */
export function historyEntrySummary(
    entry: DeclarativeHistoryEntry
): HistoryEntrySummary {
    return {
        actor: entry.actorName ?? entry.actorId ?? 'Unknown actor',
        operation: entry.operation,
        status: entry.status,
        changedResources: entry.changes.map(
            (change) => `${change.entity} ${change.name} — ${change.action}`
        ),
        secretRefs: entry.secretReferences.map((reference) => ({
            name: reference.name,
            ref: reference.ref,
            shortHash: shortHash(reference.hash),
            present: reference.present,
        })),
        planHash: entry.planHash,
        shortPlanHash: shortHash(entry.planHash),
        manifestHash: entry.manifestHash,
        shortManifestHash: shortHash(entry.manifestHash),
    }
}

export interface DriftSummary {
    drifted: boolean
    managed: boolean
    word: string
    tone: Tone
    appliedAt: string | null
    shortManifestHash: string
    changes: string[]
    changedSecrets: number
}

/** The drift badge facts. Read-only: a summary, never an apply action. */
export function driftSummary(drift: DeclarativeDrift): DriftSummary {
    return {
        drifted: drift.drifted,
        managed: drift.managed,
        word: drift.drifted ? 'Drifted' : 'In sync',
        tone: drift.drifted ? 'fault' : 'live',
        appliedAt: drift.appliedAt,
        shortManifestHash: shortHash(drift.manifestHash),
        changes: drift.changes.map(
            (change) =>
                `${change.entity} ${change.name} — ${change.action}${
                    change.fields.length > 0
                        ? ` (${change.fields.join(', ')})`
                        : ''
                }`
        ),
        changedSecrets: drift.secretDrift.filter((entry) => entry.changed)
            .length,
    }
}

// ─── Typed refusals ─────────────────────────────────────────────────────────

/**
 * The machine code carried by a failed call, wherever the transport put it:
 * oRPC `code`, `data.code`, or a domain `data` block naming the refusal.
 */
export function errorCodeOf(error: unknown): string | null {
    if (typeof error !== 'object' || error === null) return null
    const candidate = error as {
        code?: unknown
        message?: unknown
        data?: { code?: unknown; detail?: unknown } | null
    }
    if (typeof candidate.code === 'string' && candidate.code !== '')
        return candidate.code
    if (typeof candidate.data?.code === 'string' && candidate.data.code !== '')
        return candidate.data.code
    const detail =
        typeof candidate.data?.detail === 'string'
            ? candidate.data.detail
            : typeof candidate.message === 'string'
              ? candidate.message
              : ''
    if (detail.includes('environment_paused')) return 'environment_paused'
    return null
}

function errorText(error: unknown): string {
    if (typeof error !== 'object' || error === null) return ''
    const candidate = error as {
        message?: unknown
        data?: { detail?: unknown; reason?: unknown } | null
    }
    const parts = [
        typeof candidate.message === 'string' ? candidate.message : '',
        typeof candidate.data?.detail === 'string' ? candidate.data.detail : '',
        typeof candidate.data?.reason === 'string' ? candidate.data.reason : '',
    ]
    return parts.join(' ')
}

/** The target environment is paused: resume it, then try the write again. */
export function isEnvironmentPausedError(error: unknown): boolean {
    return (
        errorCodeOf(error) === 'environment_paused' ||
        errorText(error).includes('environment_paused')
    )
}

/**
 * The grid moved between preview and save. The server refuses with an
 * expectedHash mismatch; the screen must re-preview, never retry blindly.
 */
export function isStaleHashError(error: unknown): boolean {
    const code = errorCodeOf(error)
    if (code !== null && /hash/i.test(code)) return true
    return /expectedHash|hash mismatch|changed since it was previewed|stale/i.test(
        errorText(error)
    )
}

export type DeclarativeErrorKind =
    'environment_paused' | 'stale_hash' | 'unknown'

// ─── Declarative plan / apply (names, hashes and counts only) ───────────────

export const PLAN_ENVIRONMENT_NONE = '__all__'

/**
 * Parse a deployer.yaml or JSON document without throwing. Mirrors the
 * deployer-config parser's diagnostics (`yaml_syntax`, `empty_document`) so a
 * malformed edit is answered inline before anything is sent to plan.
 */
export function parseDeclarativeSource(source: string): {
    value: unknown
    diagnostics: PlanDiagnostic[]
} {
    if (source.trim() === '') {
        return {
            value: null,
            diagnostics: [
                {
                    path: '$',
                    code: 'empty_document',
                    message:
                        'the file is empty; expected a deployer.yaml document',
                    severity: 'error',
                },
            ],
        }
    }
    let value: unknown
    try {
        value = parseYaml(source, { prettyErrors: true, strict: true })
    } catch (error: unknown) {
        return {
            value: null,
            diagnostics: [
                {
                    path: '$',
                    code: 'yaml_syntax',
                    message:
                        error instanceof YAMLParseError
                            ? error.message
                            : error instanceof Error
                              ? error.message
                              : 'the file is not valid YAML',
                    severity: 'error',
                },
            ],
        }
    }
    if (value === null || value === undefined) {
        return {
            value: null,
            diagnostics: [
                {
                    path: '$',
                    code: 'empty_document',
                    message:
                        'the file is empty; expected a deployer.yaml document',
                    severity: 'error',
                },
            ],
        }
    }
    return { value, diagnostics: [] }
}

export interface PlanRequestBody {
    document: unknown
    environment?: string
}

export function planRequestBody(
    document: unknown,
    environment?: string
): PlanRequestBody {
    const trimmed = environment?.trim() ?? ''
    return trimmed === '' ? { document } : { document, environment: trimmed }
}

export function applyRequestBody(
    document: unknown,
    expectedPlanHash: string,
    environment?: string
): PlanRequestBody & { expectedPlanHash: string } {
    return {
        ...planRequestBody(document, environment),
        expectedPlanHash,
    }
}

/** Editor text + chosen environment: a plan is stale as soon as either changes. */
export function planFingerprint(
    source: string,
    environment?: string | null
): string {
    return `${environment ?? ''}\u0000${source}`
}

export interface PlanChangeView {
    entity: string
    name: string
    action: string
    /** Field NAMES only: from/to values never cross this boundary. */
    fields: string[]
}

export interface PlanDiagnostic {
    path: string
    code: string
    message: string
    severity: 'error' | 'warning' | 'info'
}

export interface PlanReport {
    planHash: string
    shortPlanHash: string
    manifestHash: string
    shortManifestHash: string
    noop: boolean
    summaryText: string
    changes: PlanChangeView[]
    changeLines: string[]
    issues: { path: string; message: string; severity: string }[]
    diagnostics: PlanDiagnostic[]
    secretRefs: PlanSecretRefSummary[]
    /** Why apply is disabled for this plan, or null when it may be confirmed. */
    applyBlockedReason: string | null
}

/** One line per change: entity, name, action and field NAMES only. */
export function planChangeLines(changes: DeclarativePlan['changes']): string[] {
    return changes.map((change) => {
        const fields = change.fields.map((entry) => entry.field)
        return `${change.entity} ${change.name} — ${change.action}${
            fields.length > 0 ? ` (${fields.join(', ')})` : ''
        }`
    })
}

function pluralCount(count: number, word: string): string {
    return `${String(count)} ${word}${count === 1 ? '' : 's'}`
}

/** "2 creates · 1 update · 3 unchanged" — counts only, never a value. */
export function planSummaryText(
    plan: Pick<DeclarativePlan, 'summary'>
): string {
    const parts: string[] = []
    const { create, update, unchanged, remove, manual, errors } = plan.summary
    if (create > 0) parts.push(pluralCount(create, 'create'))
    if (update > 0) parts.push(pluralCount(update, 'update'))
    if (remove > 0) parts.push(pluralCount(remove, 'remove'))
    if (manual > 0) parts.push(pluralCount(manual, 'manual'))
    if (unchanged > 0) parts.push(`${String(unchanged)} unchanged`)
    if (errors > 0) parts.push(pluralCount(errors, 'error'))
    return parts.length === 0 ? 'No changes' : parts.join(' · ')
}

/** Why applying this plan is refused before any request is made, or null. */
export function planApplyBlockedReason(
    plan: Pick<DeclarativePlan, 'noop' | 'summary' | 'issues' | 'diagnostics'>
): string | null {
    if (plan.diagnostics.some((entry) => entry.severity === 'error'))
        return 'Fix the plan diagnostics before applying.'
    if (plan.summary.errors > 0)
        return 'The plan reported errors; fix them and plan again.'
    if (plan.issues.length > 0)
        return 'Resolve the plan issues before applying.'
    if (plan.noop) return 'Nothing to apply: this plan is a no-op.'
    return null
}

/**
 * The safe view of a plan for the screen: summary, change names/fields,
 * diagnostics, issues, secret reference names/presence and hashes. Resolved
 * config, preview values and change from/to values are never read here.
 */
export function planReport(plan: DeclarativePlan): PlanReport {
    const changes: PlanChangeView[] = plan.changes.map((change) => ({
        entity: change.entity,
        name: change.name,
        action: change.action,
        fields: change.fields.map((entry) => entry.field),
    }))
    return {
        planHash: plan.planHash,
        shortPlanHash: shortHash(plan.planHash),
        manifestHash: plan.manifestHash,
        shortManifestHash: shortHash(plan.manifestHash),
        noop: plan.noop,
        summaryText: planSummaryText(plan),
        changes,
        changeLines: planChangeLines(plan.changes),
        issues: plan.issues.map((issue) => ({
            path: issue.path,
            message: issue.message,
            severity: issue.severity,
        })),
        diagnostics: plan.diagnostics,
        secretRefs: planSecretRefs(plan),
        applyBlockedReason: planApplyBlockedReason(plan),
    }
}

/**
 * A stale plan is the server's typed refusal when live state moved between
 * plan and apply: the screen must require a fresh plan, never retry this hash.
 */
export function isStalePlanHashError(error: unknown): boolean {
    const code = errorCodeOf(error)
    if (code !== null && /plan/i.test(code) && /hash|stale/i.test(code))
        return true
    return /plan changed since it was approved|expectedPlanHash|approved plan|re-run plan/i.test(
        errorText(error)
    )
}

export function declarativeErrorMessage(
    error: unknown,
    fallback: string
): string {
    if (error instanceof Error && error.message.trim() !== '')
        return error.message
    if (typeof error === 'object' && error !== null) {
        const candidate = error as {
            data?: { message?: unknown } | null
            message?: unknown
        }
        if (typeof candidate.data?.message === 'string')
            return candidate.data.message
        if (typeof candidate.message === 'string' && candidate.message !== '')
            return candidate.message
    }
    return fallback
}

/** Which refusal this was, so the panel can answer each one differently. */
export function declarativeErrorKind(error: unknown): DeclarativeErrorKind {
    if (isStaleHashError(error)) return 'stale_hash'
    if (isEnvironmentPausedError(error)) return 'environment_paused'
    return 'unknown'
}
