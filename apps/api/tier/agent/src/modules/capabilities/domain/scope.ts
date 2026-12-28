import type { CapabilityScope } from '@deployer/agent-contracts'
import type { Scope } from '@deployer/auth/authz'

function nonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * The exact scope the agent boundary checks.
 *
 * A project hint always binds the scope to that project; otherwise the
 * capability's declared scope is used with the matching id from the arguments
 * when one is present. It never widens a project to the platform.
 */
export function effectiveScope(
    declared: CapabilityScope,
    args: Readonly<Record<string, unknown>> | undefined
): Scope {
    const projectId = nonEmptyString(args?.projectId)
    if (projectId !== undefined) return { kind: 'project', id: projectId }

    switch (declared) {
        case 'platform':
            return { kind: 'platform' }
        case 'project':
            return { kind: 'project' }
        case 'service': {
            const serviceId = nonEmptyString(args?.serviceId)
            return serviceId === undefined
                ? { kind: 'service' }
                : { kind: 'service', id: serviceId }
        }
        case 'environment': {
            const environmentId = nonEmptyString(args?.environmentId)
            return environmentId === undefined
                ? { kind: 'environment' }
                : { kind: 'environment', id: environmentId }
        }
    }
}
