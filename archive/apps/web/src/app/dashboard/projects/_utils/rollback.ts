/**
 * The deployment a rollback restores.
 *
 * The rollback contract needs an EXPLICIT `targetDeploymentId`; the row the operator
 * clicked is the thing being replaced, not the target. Resolving the target here (the
 * newest SUCCESSFUL run of the same service AND environment, older than the row) is
 * the difference between a valid rollback and a 409 — or, worse, replacing staging
 * with a production build.
 */
export interface RollbackCandidate {
    id: string
    serviceId: string
    status: string
    environment: string | null
    createdAt: string | Date
}

/** Milliseconds, or `null` for a missing/invalid date: an unparseable row must not win by reading as epoch 0. */
function at(value: string | Date): number | null {
    const time = new Date(value).getTime()
    return Number.isNaN(time) ? null : time
}

/**
 * The newest successful deployment of `currentId`'s service in the SAME
 * environment that started BEFORE it.
 *
 * `null` means there is nothing safe to restore: the row is unknown, its
 * environment was not recorded, it is the first successful run, or every earlier
 * run in that environment failed. The dialog says so instead of letting the API
 * answer with a misleading success.
 */
export function resolveRollbackTarget<T extends RollbackCandidate>(
    deployments: readonly T[],
    currentId: string | null
): T | null {
    if (currentId === null) return null
    const current = deployments.find(
        (deployment) => deployment.id === currentId
    )
    if (current === undefined) return null

    const environment = current.environment?.trim()
    if (!environment) return null

    const currentAt = at(current.createdAt)
    if (currentAt === null) return null
    let target: T | null = null
    let targetAt = Number.NEGATIVE_INFINITY

    for (const deployment of deployments) {
        if (
            deployment.id === current.id ||
            deployment.serviceId !== current.serviceId ||
            deployment.environment !== environment ||
            deployment.status !== 'success'
        )
            continue
        const time = at(deployment.createdAt)
        if (time === null || time >= currentAt) continue
        if (time > targetAt) {
            target = deployment
            targetAt = time
        }
    }

    return target
}
