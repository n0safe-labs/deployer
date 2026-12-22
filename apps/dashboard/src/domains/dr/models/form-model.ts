import type {
    CreateFailoverDrillInput,
    CreateFailoverExecutionInput,
    FailoverDrill,
    FailoverExecution,
    FailoverExecutionMode,
} from '@deployer/bff-contracts/modules/failover-execution/schemas'

import { copy } from '../copy'
import type { FailoverExecutionView } from '../failover-execution-model'

/**
 * Pure form validation, payload builders and action eligibility for the
 * failover execution / game-day drill screen. Local checks only obvious shape
 * and bounds errors; the fleet service stays the authority on refusals and
 * persisted-state conflicts.
 */

export const FAILOVER_LIMITS = {
    idempotencyKey: 200,
    region: 120,
    maxReplicationLagSeconds: 86_400,
    scenario: 500,
    checklistItems: 50,
    checklistItem: 200,
    notes: 4000,
} as const

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface FailoverRegionFields {
    readonly fromRegion: string
    readonly toRegion: string
}

export type FailoverExecutionFormErrors = Partial<
    Record<
        | 'fromRegion'
        | 'toRegion'
        | 'environmentId'
        | 'projectId'
        | 'maxReplicationLagSeconds',
        string
    >
>

export type FailoverDrillFormErrors = Partial<
    Record<
        | 'scenario'
        | 'fromRegion'
        | 'toRegion'
        | 'environmentId'
        | 'projectId'
        | 'checklistText'
        | 'notes',
        string
    >
>

export interface FailoverExecutionForm extends FailoverRegionFields {
    readonly mode: FailoverExecutionMode
    readonly environmentId: string
    readonly projectId: string
    readonly maxReplicationLagSeconds: string
}

export interface FailoverDrillForm extends FailoverRegionFields {
    readonly scenario: string
    readonly environmentId: string
    readonly projectId: string
    readonly checklistText: string
    readonly notes: string
}

export function emptyExecutionForm(): FailoverExecutionForm {
    return {
        mode: 'live',
        environmentId: '',
        projectId: '',
        fromRegion: '',
        toRegion: '',
        maxReplicationLagSeconds: '',
    }
}

export function emptyDrillForm(): FailoverDrillForm {
    return {
        scenario: '',
        environmentId: '',
        projectId: '',
        fromRegion: '',
        toRegion: '',
        checklistText: '',
        notes: '',
    }
}

let fallbackKeyCounter = 0

/** A fresh idempotency key for one submission or retry; never reused across attempts. */
export function newIdempotencyKey(): string {
    const source = globalThis.crypto as
        { readonly randomUUID?: () => string } | undefined
    if (source !== undefined && typeof source.randomUUID === 'function') {
        const id = source.randomUUID()
        if (id.trim() !== '') {
            return id.slice(0, FAILOVER_LIMITS.idempotencyKey)
        }
    }
    fallbackKeyCounter += 1
    const randomPart = Math.random().toString(36).slice(2)
    return `fo-${Date.now().toString(36)}-${fallbackKeyCounter.toString(36)}-${randomPart}`.slice(
        0,
        FAILOVER_LIMITS.idempotencyKey
    )
}

function regionErrors(
    fields: FailoverRegionFields
): Pick<FailoverExecutionFormErrors, 'fromRegion' | 'toRegion'> {
    const from = fields.fromRegion.trim()
    const to = fields.toRegion.trim()
    const fromError =
        from === ''
            ? copy.validation.regionRequired
            : from.length > FAILOVER_LIMITS.region
              ? copy.validation.regionTooLong
              : undefined
    const toError =
        to === ''
            ? copy.validation.regionRequired
            : to.length > FAILOVER_LIMITS.region
              ? copy.validation.regionTooLong
              : from !== '' && from === to
                ? copy.validation.regionsSame
                : undefined
    return {
        ...(fromError === undefined ? {} : { fromRegion: fromError }),
        ...(toError === undefined ? {} : { toRegion: toError }),
    }
}

function optionalUuidError(value: string, label: string): string | undefined {
    const trimmed = value.trim()
    if (trimmed === '') return undefined
    return UUID_PATTERN.test(trimmed)
        ? undefined
        : copy.validation.uuidInvalid(label)
}

export function executionFormErrors(
    form: FailoverExecutionForm
): FailoverExecutionFormErrors {
    const lag = form.maxReplicationLagSeconds.trim()
    const lagValid =
        lag === '' ||
        (/^\d+$/.test(lag) &&
            Number.isSafeInteger(Number(lag)) &&
            Number(lag) <= FAILOVER_LIMITS.maxReplicationLagSeconds)
    const environmentError = optionalUuidError(
        form.environmentId,
        copy.executionForm.environmentIdLabel
    )
    const projectError = optionalUuidError(
        form.projectId,
        copy.executionForm.projectIdLabel
    )
    return {
        ...regionErrors(form),
        ...(environmentError === undefined
            ? {}
            : { environmentId: environmentError }),
        ...(projectError === undefined ? {} : { projectId: projectError }),
        ...(lagValid
            ? {}
            : { maxReplicationLagSeconds: copy.validation.maxLagInvalid }),
    }
}

export function drillFormErrors(
    form: FailoverDrillForm
): FailoverDrillFormErrors {
    const scenario = form.scenario.trim()
    const checklist = parseChecklist(form.checklistText)
    const checklistError =
        checklist.length > FAILOVER_LIMITS.checklistItems
            ? copy.validation.checklistTooMany
            : checklist.some(
                    (item) => item.length > FAILOVER_LIMITS.checklistItem
                )
              ? copy.validation.checklistItemTooLong
              : undefined
    const scenarioError =
        scenario === ''
            ? copy.validation.scenarioRequired
            : scenario.length > FAILOVER_LIMITS.scenario
              ? copy.validation.scenarioTooLong
              : undefined
    const notesError =
        form.notes.length > FAILOVER_LIMITS.notes
            ? copy.validation.notesTooLong
            : undefined
    const environmentError = optionalUuidError(
        form.environmentId,
        copy.executionForm.environmentIdLabel
    )
    const projectError = optionalUuidError(
        form.projectId,
        copy.executionForm.projectIdLabel
    )
    return {
        ...regionErrors(form),
        ...(scenarioError === undefined ? {} : { scenario: scenarioError }),
        ...(environmentError === undefined
            ? {}
            : { environmentId: environmentError }),
        ...(projectError === undefined ? {} : { projectId: projectError }),
        ...(checklistError === undefined
            ? {}
            : { checklistText: checklistError }),
        ...(notesError === undefined ? {} : { notes: notesError }),
    }
}

export function hasExecutionFormErrors(
    errors: FailoverExecutionFormErrors
): boolean {
    return Object.values(errors).some((message) => message !== undefined)
}

export function hasDrillFormErrors(errors: FailoverDrillFormErrors): boolean {
    return Object.values(errors).some((message) => message !== undefined)
}

/** One checklist item per line; blank lines are dropped. */
export function parseChecklist(text: string): string[] {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '')
}

function nullableId(value: string): string | null {
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

export function buildCreateExecutionInput(
    form: FailoverExecutionForm,
    idempotencyKey: string
): CreateFailoverExecutionInput {
    const lag = form.maxReplicationLagSeconds.trim()
    const hasLag = /^\d+$/.test(lag)
    return {
        environmentId: nullableId(form.environmentId),
        projectId: nullableId(form.projectId),
        fromRegion: form.fromRegion.trim(),
        toRegion: form.toRegion.trim(),
        mode: form.mode,
        ...(hasLag ? { maxReplicationLagSeconds: Number(lag) } : {}),
        idempotencyKey: idempotencyKey
            .trim()
            .slice(0, FAILOVER_LIMITS.idempotencyKey),
    }
}

export function buildCreateDrillInput(
    form: FailoverDrillForm,
    idempotencyKey: string
): CreateFailoverDrillInput {
    const checklist = parseChecklist(form.checklistText)
    const notes = form.notes.trim()
    return {
        environmentId: nullableId(form.environmentId),
        projectId: nullableId(form.projectId),
        scenario: form.scenario.trim(),
        fromRegion: form.fromRegion.trim(),
        toRegion: form.toRegion.trim(),
        ...(checklist.length === 0 ? {} : { checklist }),
        ...(notes === '' ? {} : { notes }),
        idempotencyKey: idempotencyKey
            .trim()
            .slice(0, FAILOVER_LIMITS.idempotencyKey),
    }
}

export type FailoverExecutionAction = 'start' | 'resume' | 'rollback'

/**
 * Which action verbs the operator may invoke for a persisted execution view.
 * The model's canStart/canResume/canRollback already encode service state
 * rules; the capability gate additionally requires cluster:operate.
 */
export function allowedExecutionActions(
    view: FailoverExecutionView,
    canOperate: boolean
): readonly FailoverExecutionAction[] {
    if (!canOperate) return []
    const actions: FailoverExecutionAction[] = []
    if (view.canStart) actions.push('start')
    if (view.canResume) actions.push('resume')
    if (view.canRollback) actions.push('rollback')
    return actions
}

export function executionActionLabel(
    action: FailoverExecutionAction,
    simulation: boolean
): string {
    if (action === 'start') {
        return simulation
            ? copy.executionDetail.actions.startDrill
            : copy.executionDetail.actions.start
    }
    if (action === 'resume') {
        return simulation
            ? copy.executionDetail.actions.resumeDrill
            : copy.executionDetail.actions.resume
    }
    return simulation
        ? copy.executionDetail.actions.rollbackDrill
        : copy.executionDetail.actions.rollback
}

/** Only planned drills can run (the service refuses any other status). */
export function canRunDrill(
    drill: Pick<FailoverDrill, 'status'>,
    canOperate: boolean
): boolean {
    return canOperate && drill.status === 'planned'
}

/** A resolved start/resume is clean only when the persisted execution succeeded. */
export function executionOutcomeIsClean(
    execution: Pick<FailoverExecution, 'status'>,
    action: FailoverExecutionAction
): boolean {
    return action === 'rollback'
        ? execution.status === 'rolled_back'
        : execution.status === 'succeeded'
}

/** A resolved drill run is clean only when the drill actually completed. */
export function drillOutcomeIsClean(
    drill: Pick<FailoverDrill, 'status'>
): boolean {
    return drill.status === 'completed'
}
