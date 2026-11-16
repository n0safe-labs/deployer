/**
 * FEAT-052 — the pure half of orphan reconciliation: which managed resources no
 * deployment row claims.
 *
 * Scoped deliberately to resources the DEPLOYMENT service owns
 * (`deployer.managed_reason === 'deployment_execution'`), so compose stacks,
 * previews with their own lifecycle and unrelated containers are never touched.
 */

export type ManagedResource = {
    /** Container id/name or swarm service id/name. */
    name: string
    deploymentId: string | null
}

export function toManagedResource(input: {
    name: string
    labels: Record<string, string> | undefined
}): ManagedResource | null {
    const labels = input.labels
    if (
        !labels ||
        labels['deployer.managed'] !== 'true' ||
        labels['deployer.managed_reason'] !== 'deployment_execution'
    ) {
        return null
    }
    const deploymentId = labels['deployer.deployment_id']
    return deploymentId ? { name: input.name, deploymentId } : null
}

/** Candidates whose deployment id is not among the rows that still exist. */
export function selectOrphans(
    resources: readonly ManagedResource[],
    knownDeploymentIds: readonly string[]
): ManagedResource[] {
    const known = new Set(knownDeploymentIds)
    return resources.filter(
        (resource) =>
            resource.deploymentId !== null &&
            !known.has(resource.deploymentId)
    )
}
