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

/**
 * Runs kept by the policy, or `null` when the service explicitly opted out.
 * `null` is "off", not "keep 0": the sweep skips the service entirely.
 *
 * `autoCleanup` unset (or the whole policy absent) is NOT off — it is the
 * documented default, keep the newest 5 successful runs.
 */
export function retentionLimit(
    config: DeploymentRetentionConfig | null | undefined
): number | null {
    if (config?.autoCleanup === false) return null
    const configured = config?.maxSuccessfulDeployments ?? 5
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
