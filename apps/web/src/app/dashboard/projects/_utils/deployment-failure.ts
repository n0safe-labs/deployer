/**
 * Failure copy for one deployment run (WEB-111).
 *
 * Everything here comes from data the page already holds: the deployment row
 * (`status`, `errorMessage`) and, when its logs query is loaded, its lines.
 * A stage is named only when a log line recorded one — a bare `errorMessage`
 * is shown verbatim instead of guessing what failed.
 */
import { isInProgress } from './workload'

/** How many trailing log lines the failure card keeps inline. */
export const FAILURE_EXCERPT_LINES = 20

const RETRYABLE_STATUSES = new Set(['failed', 'cancelled'])

/** Matches the API: only failed or cancelled runs can be retried. */
export function isDeploymentRetryable(status: string): boolean {
    return RETRYABLE_STATUSES.has(status.trim().toLowerCase())
}

/** Phase/stage/step identifiers → a phrase that reads after "failed ". */
const STAGE_PHRASES: Record<string, string> = {
    queued: 'while waiting in the queue',
    pulling_source: 'while fetching the source',
    source: 'while fetching the source',
    building: 'while building the image',
    build: 'while building the image',
    copying_files: 'while copying files',
    creating_symlinks: 'while creating symlinks',
    artifact: 'while preparing the build artifact',
    updating_routes: 'while updating routes',
    route: 'while updating routes',
    health_check: 'while checking the container health',
    health: 'while checking the container health',
    deploy: 'while deploying the container',
    verify: 'while verifying the release',
    active: 'while activating the release',
}

function stagePhrase(raw: string): string {
    const key = raw.trim().toLowerCase()
    return STAGE_PHRASES[key] ?? `during the "${raw.trim()}" step`
}

export interface FailureLogLine {
    level: string
    message: string
    phase?: string | null
    stage?: string | null
    step?: string | null
}

export interface DeploymentFailureInput {
    status: string
    errorMessage?: string | null
    /** Only pass lines that are already loaded; this never triggers a query. */
    logs?: readonly FailureLogLine[]
}

export interface DeploymentFailure {
    retryable: boolean
    /** Null when no log line recorded a stage: never invented. */
    stage: string | null
    /** Never empty: the message, the last error line, or an explicit admission. */
    cause: string
    /** True when the run recorded a message but no stage. */
    bareMessage: boolean
    /** Last {@link FAILURE_EXCERPT_LINES} lines of the run, oldest first. */
    excerpt: FailureLogLine[]
}

/** Null unless the run actually failed; cancelled runs have their own copy. */
export function deploymentFailure(
    input: DeploymentFailureInput
): DeploymentFailure | null {
    const status = input.status.trim().toLowerCase()
    if (status !== 'failed') return null

    const logs = input.logs ?? []
    let stageRaw: string | null = null
    for (let index = logs.length - 1; index >= 0; index -= 1) {
        const line = logs[index]
        const candidate = [line?.phase, line?.stage, line?.step]
            .map((value) => value?.trim())
            .find((value) => value !== undefined && value !== '')
        if (candidate) {
            stageRaw = candidate
            break
        }
    }

    const message = input.errorMessage?.trim() ?? ''
    let lastErrorMessage = ''
    for (let index = logs.length - 1; index >= 0; index -= 1) {
        const line = logs[index]
        if (line?.level.toLowerCase() === 'error' && line.message.trim()) {
            lastErrorMessage = line.message.trim()
            break
        }
    }

    return {
        retryable: isDeploymentRetryable(status),
        stage: stageRaw === null ? null : stagePhrase(stageRaw),
        cause:
            message ||
            lastErrorMessage ||
            'The run failed without recording an error message.',
        bareMessage: stageRaw === null,
        excerpt: logs.slice(-FAILURE_EXCERPT_LINES),
    }
}

/**
 * One line for a run that is still going, so a first deploy says what the
 * current step is instead of showing an empty log pane. Null when the run is
 * not in progress or no stage is known yet.
 */
export function deploymentProgressCopy(input: {
    status: string
    logs?: readonly FailureLogLine[]
}): string | null {
    if (!isInProgress(input.status)) return null
    const logs = input.logs ?? []
    for (let index = logs.length - 1; index >= 0; index -= 1) {
        const line = logs[index]
        const candidate = [line?.phase, line?.stage, line?.step]
            .map((value) => value?.trim())
            .find((value) => value !== undefined && value !== '')
        if (candidate) {
            return `Still running — ${stagePhrase(candidate).replace(/^while /, '')}.`
        }
    }
    return null
}
