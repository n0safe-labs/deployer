import type {
    ServiceSchedule,
    ServiceScheduleCreateInput,
    ServiceScheduleKind,
    ServiceScheduleMissedRunPolicy,
    ServiceScheduleOverlap,
    ServiceSchedulePlacement,
    ServiceSchedulePlacementProvider,
    ServiceScheduleStep,
    ServiceScheduleUpdateInput,
    ServiceScheduleValidateInput,
    ServiceScheduleValidation,
} from '@deployer/bff-contracts'

/**
 * The form's own shape, and the one place it is serialized onto the wire.
 *
 * Numbers are strings while the operator types (a number input still reports `''`); the
 * serializer is what turns them back into the contract's integers, with the server's defaults
 * filled in. Cron/interval validation is the runtime's: the form never second-guesses an
 * expression, it only refuses to send an empty one.
 */

export type ScheduleMode = 'command' | 'steps'

export interface ScheduleStepForm {
    name: string
    /** Empty runs the service's deployed image. */
    image: string
    command: string
    /** Empty falls back to the schedule's timeout. */
    timeoutSeconds: string
}

export interface ScheduleForm {
    name: string
    kind: ServiceScheduleKind
    expression: string
    timezone: string
    overlap: ServiceScheduleOverlap
    /** What a clock-missed occurrence does; `catch_up` is deliberately not offered. */
    missedRunPolicy: ServiceScheduleMissedRunPolicy
    mode: ScheduleMode
    command: string
    steps: ScheduleStepForm[]
    retries: string
    retryBackoffSeconds: string
    timeoutSeconds: string
    ttlSeconds: string
    enabled: boolean
    placementProvider: ServiceSchedulePlacementProvider
    placementClusterId: string
    placementNamespace: string
    placementDatacenter: string
    placementJobName: string
}

const DEFAULT_RETRIES = 0
const DEFAULT_MISSED_RUN_POLICY: ServiceScheduleMissedRunPolicy = 'run_once'
const DEFAULT_RETRY_BACKOFF_SECONDS = 0
const DEFAULT_TIMEOUT_SECONDS = 600
const DEFAULT_TTL_SECONDS = 3600

export function emptyStep(): ScheduleStepForm {
    return { name: '', image: '', command: '', timeoutSeconds: '' }
}

export function emptyScheduleForm(): ScheduleForm {
    return {
        name: '',
        kind: 'cron',
        expression: '',
        timezone: 'UTC',
        overlap: 'skip',
        missedRunPolicy: DEFAULT_MISSED_RUN_POLICY,
        mode: 'command',
        command: '',
        steps: [emptyStep()],
        retries: String(DEFAULT_RETRIES),
        retryBackoffSeconds: String(DEFAULT_RETRY_BACKOFF_SECONDS),
        timeoutSeconds: String(DEFAULT_TIMEOUT_SECONDS),
        ttlSeconds: String(DEFAULT_TTL_SECONDS),
        enabled: true,
        placementProvider: 'docker',
        placementClusterId: '',
        placementNamespace: '',
        placementDatacenter: '',
        placementJobName: '',
    }
}

export function scheduleToForm(schedule: ServiceSchedule): ScheduleForm {
    const stepList = schedule.steps ?? []
    const placement: ServiceSchedulePlacement = schedule.placement ?? {
        provider: 'docker',
    }
    return {
        name: schedule.name,
        kind: schedule.kind,
        expression: schedule.expression,
        timezone: schedule.timezone,
        overlap: schedule.overlap,
        missedRunPolicy: schedule.missedRunPolicy,
        mode: stepList.length > 0 ? 'steps' : 'command',
        command: schedule.command ?? '',
        steps:
            stepList.length > 0
                ? stepList.map((step) => ({
                      name: step.name,
                      image: step.image ?? '',
                      command: step.command ?? '',
                      timeoutSeconds:
                          step.timeoutSeconds === null ||
                          step.timeoutSeconds === undefined
                              ? ''
                              : String(step.timeoutSeconds),
                  }))
                : [emptyStep()],
        retries: String(schedule.retries),
        retryBackoffSeconds: String(schedule.retryBackoffSeconds),
        timeoutSeconds: String(schedule.timeoutSeconds),
        ttlSeconds: String(schedule.ttlSeconds),
        enabled: schedule.enabled,
        placementProvider: placement.provider,
        placementClusterId:
            placement.provider === 'docker' ? '' : (placement.clusterId ?? ''),
        placementNamespace:
            placement.provider === 'docker' ? '' : (placement.namespace ?? ''),
        placementDatacenter:
            placement.provider === 'nomad' ? (placement.datacenter ?? '') : '',
        placementJobName:
            placement.provider === 'docker' ? '' : (placement.jobName ?? ''),
    }
}

/** The placement wire shape; empty optional fields are omitted, never sent blank. */
export function placementOf(form: ScheduleForm): ServiceSchedulePlacement {
    if (form.placementProvider === 'kubernetes') {
        const clusterId = form.placementClusterId.trim()
        const namespace = form.placementNamespace.trim()
        const jobName = form.placementJobName.trim()
        return {
            provider: 'kubernetes',
            ...(clusterId === '' ? {} : { clusterId }),
            ...(namespace === '' ? {} : { namespace }),
            ...(jobName === '' ? {} : { jobName }),
        }
    }
    if (form.placementProvider === 'nomad') {
        const clusterId = form.placementClusterId.trim()
        const namespace = form.placementNamespace.trim()
        const datacenter = form.placementDatacenter.trim()
        const jobName = form.placementJobName.trim()
        return {
            provider: 'nomad',
            ...(clusterId === '' ? {} : { clusterId }),
            ...(namespace === '' ? {} : { namespace }),
            ...(datacenter === '' ? {} : { datacenter }),
            ...(jobName === '' ? {} : { jobName }),
        }
    }
    return { provider: 'docker' }
}

/** A positive integer, or the default when the field is empty or not a number. */
export function intOr(value: string, fallback: number): number {
    const parsed = Number.parseInt(value.trim(), 10)
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback
}

/** A positive integer or null: used for a step's optional timeout. */
export function positiveIntOrNull(value: string): number | null {
    const parsed = Number.parseInt(value.trim(), 10)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

export function stepToWire(step: ScheduleStepForm): ServiceScheduleStep {
    const image = step.image.trim()
    const command = step.command.trim()
    return {
        name: step.name.trim(),
        image: image === '' ? null : image,
        command: command === '' ? null : command,
        timeoutSeconds: positiveIntOrNull(step.timeoutSeconds),
    }
}

const STEP_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const SCHEDULE_NAME = /^[a-z0-9][a-z0-9_-]*$/

export function stepIsValid(step: ScheduleStepForm): boolean {
    return (
        STEP_NAME.test(step.name.trim()) &&
        (step.timeoutSeconds.trim() === '' ||
            positiveIntOrNull(step.timeoutSeconds) !== null)
    )
}

export function formIsValid(form: ScheduleForm): boolean {
    if (
        !SCHEDULE_NAME.test(form.name.trim()) ||
        form.expression.trim() === '' ||
        form.timezone.trim() === ''
    ) {
        return false
    }
    if (form.mode === 'command') return form.command.trim() !== ''
    if (form.steps.length === 0) return false
    const names = form.steps.map((step) => step.name.trim())
    return form.steps.every(stepIsValid) && new Set(names).size === names.length
}

function sharedInput(form: ScheduleForm) {
    return {
        name: form.name.trim(),
        kind: form.kind,
        expression: form.expression.trim(),
        timezone: form.timezone.trim() === '' ? 'UTC' : form.timezone.trim(),
        overlap: form.overlap,
        missedRunPolicy: form.missedRunPolicy,
        retries: intOr(form.retries, DEFAULT_RETRIES),
        retryBackoffSeconds: intOr(
            form.retryBackoffSeconds,
            DEFAULT_RETRY_BACKOFF_SECONDS
        ),
        timeoutSeconds: intOr(form.timeoutSeconds, DEFAULT_TIMEOUT_SECONDS),
        ttlSeconds: intOr(form.ttlSeconds, DEFAULT_TTL_SECONDS),
        enabled: form.enabled,
        placement: placementOf(form),
    }
}

export function formToCreateInput(
    form: ScheduleForm
): ServiceScheduleCreateInput {
    const shared = sharedInput(form)
    if (form.mode === 'command') {
        return { ...shared, command: form.command.trim() }
    }
    return { ...shared, steps: form.steps.map(stepToWire) }
}

export function formToUpdateInput(
    form: ScheduleForm,
    expectedRowVersion: number
): ServiceScheduleUpdateInput {
    const shared = sharedInput(form)
    if (form.mode === 'command') {
        // A command replaces any stored steps: sending both would be refused by the contract.
        return {
            ...shared,
            command: form.command.trim(),
            expectedRowVersion,
        }
    }
    return {
        ...shared,
        steps: form.steps.map(stepToWire),
        expectedRowVersion,
    }
}

export function expressionHint(kind: ServiceScheduleKind): string {
    return kind === 'cron'
        ? 'Five fields: minute hour day-of-month month day-of-week (0 3 * * *).'
        : 'A duration: 30s, 15m, 6h or 1d.'
}

/** The exact body the runtime's validate procedure expects. */
export function validateInputOf(
    form: Pick<ScheduleForm, 'kind' | 'expression' | 'timezone'>
): ServiceScheduleValidateInput {
    return {
        kind: form.kind,
        expression: form.expression.trim(),
        timezone: form.timezone.trim() === '' ? 'UTC' : form.timezone.trim(),
    }
}

export type ScheduleValidationPreview = {
    readonly status: 'idle' | 'valid' | 'invalid' | 'error'
    readonly valid: boolean | null
    readonly reason: string | null
    readonly nextRuns: readonly string[]
    readonly error: string | null
}

export function emptyValidationPreview(): ScheduleValidationPreview {
    return {
        status: 'idle',
        valid: null,
        reason: null,
        nextRuns: [],
        error: null,
    }
}

/** Server answer → the exact refusal sentence and up to five next occurrences. */
export function validationPreviewOf(
    result: ServiceScheduleValidation
): ScheduleValidationPreview {
    return {
        status: result.valid ? 'valid' : 'invalid',
        valid: result.valid,
        reason: result.reason,
        nextRuns: result.nextRuns.slice(0, 5),
        error: null,
    }
}

export function validationErrorPreviewOf(
    error: unknown
): ScheduleValidationPreview {
    return {
        status: 'error',
        valid: null,
        reason: null,
        nextRuns: [],
        error:
            error instanceof Error && error.message.length > 0
                ? error.message
                : 'The schedule validation request failed',
    }
}
