/**
 * The deployments a rollback may restore, newest first.
 *
 * DEPLOY-076: the rollback contract needs an explicit `targetDeploymentId`. The operator may want
 * the release from two runs ago, not only the immediately previous one, so the dialog offers every
 * earlier SUCCESSFUL run of the same service. The first entry is the same default the old picker
 * chose, so the request is unchanged when there is only one candidate.
 */
export interface RollbackCandidate {
    id: string
    serviceId: string
    status: string
    createdAt: string | Date
}

function at(value: string | Date): number | null {
    const time = new Date(value).getTime()
    return Number.isNaN(time) ? null : time
}

export function rollbackCandidatesFor<T extends RollbackCandidate>(
    deployments: readonly T[],
    currentId: string | null
): T[] {
    if (currentId === null) return []
    const current = deployments.find(
        (deployment) => deployment.id === currentId
    )
    if (current === undefined) return []

    const currentAt = at(current.createdAt)
    if (currentAt === null) return []

    return deployments
        .filter((deployment) => {
            if (
                deployment.id === current.id ||
                deployment.serviceId !== current.serviceId ||
                deployment.status !== 'success'
            ) {
                return false
            }
            const time = at(deployment.createdAt)
            return time !== null && time < currentAt
        })
        .sort((a, b) => (at(b.createdAt) ?? 0) - (at(a.createdAt) ?? 0))
}
