/** The target ids a mutating capability acts on; part of the plan hash and the plan summary. */
export type CapabilityTarget = Readonly<
    Record<string, string | readonly string[]>
>

const TARGET_ID_KEYS = [
    'projectId',
    'serviceId',
    'environmentId',
    'deploymentId',
    'targetDeploymentId',
    'databaseId',
    'releaseSetId',
    'backupId',
] as const

export function targetIdsOf(
    args: Readonly<Record<string, unknown>> | undefined
): CapabilityTarget {
    if (args === undefined) return {}
    const target: Record<string, string | readonly string[]> = {}
    for (const key of TARGET_ID_KEYS) {
        const value = args[key]
        if (typeof value === 'string' && value.trim() !== '') {
            target[key] = value
        }
    }
    const serviceIds = args.serviceIds
    if (
        Array.isArray(serviceIds) &&
        serviceIds.length > 0 &&
        serviceIds.every(
            (serviceId): serviceId is string =>
                typeof serviceId === 'string' && serviceId.trim() !== ''
        )
    ) {
        target.serviceIds = [...serviceIds]
    }
    return target
}
