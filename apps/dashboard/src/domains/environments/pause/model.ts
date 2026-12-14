import type { EnvironmentPauseState } from '@deployer/bff-contracts/modules/environments-pause'

export type { EnvironmentPauseState }

/**
 * The consequence a pause states BEFORE it is applied — in the panel's
 * confirm dialog, on the panel itself, and (server-side) in the activity
 * detail. One sentence everywhere, so the screen and the audit agree.
 */
export const ENVIRONMENT_PAUSE_CONSEQUENCE =
    'Running services keep serving. New deployments and replica scale changes are refused until this environment is resumed.'

/** What resume states before it is applied. */
export const ENVIRONMENT_RESUME_CONSEQUENCE =
    'New deployments and replica scale changes will be allowed again. Running services are not restarted.'

/**
 * One environment row as the service-environments read (`active`) and the
 * project read (`isActive`) shape it. Both spellings are accepted so the
 * panel reads whichever surface handed it the row.
 */
export interface ServiceEnvironmentRow {
    readonly id: string
    readonly name: string
    readonly active?: boolean
    readonly isActive?: boolean
    readonly status?: string
}

export type EnvironmentPauseStateLabel = 'paused' | 'running'

/** The panel's view of one environment: paused or running, in the screen's words. */
export interface EnvironmentPauseView {
    readonly environmentId: string
    readonly name: string
    readonly paused: boolean
    readonly state: EnvironmentPauseStateLabel
    /** `Paused` / `Running` — the StatusMark word. */
    readonly statusLabel: 'Paused' | 'Running'
    readonly status?: string
}

/** A row is paused when its active flag was read as false; an unread flag is not a pause. */
export function isEnvironmentPaused(row: ServiceEnvironmentRow): boolean {
    const active = row.isActive ?? row.active
    return active === false
}

/** One row → its panel view. Order is the caller's; nothing is filtered out — paused rows stay visible. */
export function toEnvironmentPauseView(
    row: ServiceEnvironmentRow
): EnvironmentPauseView {
    const paused = isEnvironmentPaused(row)
    return {
        environmentId: row.id,
        name: row.name,
        paused,
        state: paused ? 'paused' : 'running',
        statusLabel: paused ? 'Paused' : 'Running',
        status: row.status,
    }
}

/** Every row → its view, in read order. Paused environments are labelled, never hidden. */
export function toEnvironmentPauseViews(
    rows: readonly ServiceEnvironmentRow[]
): EnvironmentPauseView[] {
    return rows.map(toEnvironmentPauseView)
}

/** The pause-state read → the same view the list rows use. */
export function pauseViewFromState(
    state: EnvironmentPauseState
): EnvironmentPauseView {
    const paused = !state.isActive
    return {
        environmentId: state.environmentId,
        name: state.name,
        paused,
        state: paused ? 'paused' : 'running',
        statusLabel: paused ? 'Paused' : 'Running',
        status: state.status,
    }
}

export function canPauseEnvironment(view: EnvironmentPauseView): boolean {
    return !view.paused
}

export function canResumeEnvironment(view: EnvironmentPauseView): boolean {
    return view.paused
}

export interface PauseConfirmationCopy {
    readonly title: string
    readonly consequence: string
    readonly confirmLabel: string
}

/** The confirm dialog copy for pausing: the consequence is the contract sentence. */
export function pauseConfirmation(name: string): PauseConfirmationCopy {
    return {
        title: `Pause ${name}?`,
        consequence: ENVIRONMENT_PAUSE_CONSEQUENCE,
        confirmLabel: `Pause ${name}`,
    }
}

/** The confirm dialog copy for resuming. */
export function resumeConfirmation(name: string): PauseConfirmationCopy {
    return {
        title: `Resume ${name}?`,
        consequence: ENVIRONMENT_RESUME_CONSEQUENCE,
        confirmLabel: `Resume ${name}`,
    }
}
