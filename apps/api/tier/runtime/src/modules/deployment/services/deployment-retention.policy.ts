/**
 * FEAT-050 retention policy — the pure decision, separated from the sweep that
 * deletes rows and images.
 *
 * Semantics: keep the newest `maxSuccessfulDeployments` SUCCESSFUL deployments;
 * every older terminal run (success, failed, cancelled) is prunable. A run that
 * is still live is never pruned, whatever its age, because a worker may yet
 * settle it.
 */

export type DeploymentRetentionConfig = {
    maxSuccessfulDeployments?: number
    keepArtifacts?: boolean
    autoCleanup?: boolean
}

export type RetentionCandidate = {
    id: string
    status: string
    createdAt: Date
    containerImage: string | null
}

const TERMINAL = new Set(['success', 'failed', 'cancelled'])

/** Logs older than this go when the project did not configure `autoCleanupDays`. */
export const DEFAULT_LOG_RETENTION_DAYS = 30

/**
 * DEPLOY-055: the age cutoff for deployment LOGS.
 *
 * Logs are not a deployment: keeping a successful run for rollback and audit (FEAT-050) does not
 * mean keeping every line it ever printed. `autoCleanupDays` is the project's one retention knob,
 * so the same number bounds previews and log history; an unset or unusable value falls back to 30
 * days rather than to "keep forever".
 */
export function logRetentionCutoff(
    projectSettings: { readonly autoCleanupDays?: unknown } | null | undefined,
    now: Date = new Date()
): Date {
    const configured = projectSettings?.autoCleanupDays
    const days =
        typeof configured === 'number' &&
        Number.isFinite(configured) &&
        configured > 0
            ? Math.floor(configured)
            : DEFAULT_LOG_RETENTION_DAYS
    return new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
}

/** Runs kept by the policy, or 0 when the service opted out / configured nothing usable. */
export function retentionLimit(
    config: DeploymentRetentionConfig | null | undefined
): number {
    if (!config || config.autoCleanup === false) return 0
    const configured = config.maxSuccessfulDeployments ?? 5
    if (!Number.isFinite(configured)) return 0
    return Math.max(0, Math.floor(configured))
}

/**
 * The rows to delete. `candidates` must be newest-first. Returns empty when
 * fewer than `limit` successful runs exist: nothing is older than the cutoff.
 */
export function selectDeploymentsToPrune(
    candidates: readonly RetentionCandidate[],
    limit: number
): RetentionCandidate[] {
    if (limit <= 0) return []
    const successes = candidates.filter(
        (candidate) => candidate.status === 'success'
    )
    const oldestKeptSuccess = successes[limit - 1]
    if (!oldestKeptSuccess) return []
    const cutoff = oldestKeptSuccess.createdAt.getTime()
    return candidates.filter(
        (candidate) =>
            TERMINAL.has(candidate.status) &&
            candidate.createdAt.getTime() < cutoff
    )
}
