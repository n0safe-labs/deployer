import { ENV_NAMES, type EnvName } from '@deployer/contracts-common'

/** The subset of a `service_environments` link row the Config link needs. */
export interface ServiceEnvironmentLink {
    serviceId: string
    environmentName: string
    environmentId: string
    isEnabled?: boolean
}

/**
 * Environment name -> environment UUID for one service's link rows.
 *
 * The environment detail route takes a UUID (`useProjectEnvironment` refuses
 * anything else), so callers must never hand it the display name from
 * `ENV_NAMES`. A name missing from this map has no environment row to link to.
 */
export function environmentIdsForService(
    links: readonly ServiceEnvironmentLink[] | null | undefined,
    serviceId: string
): Map<EnvName, string> {
    const map = new Map<EnvName, string>()
    for (const link of links ?? []) {
        if (link.serviceId !== serviceId) continue
        if ((ENV_NAMES as readonly string[]).includes(link.environmentName)) {
            map.set(link.environmentName as EnvName, link.environmentId)
        }
    }
    return map
}

/**
 * serviceId -> environment names, built from the real `service_environments`
 * links. Disabled links are not membership; a service with no link for an
 * environment must not be rendered in that environment at all.
 */
export function enabledEnvironmentNamesByService(
    links: readonly ServiceEnvironmentLink[] | null | undefined
): Record<string, string[]> {
    const map: Record<string, string[]> = {}
    for (const link of links ?? []) {
        if (link.isEnabled === false) continue
        const names = map[link.serviceId] ?? []
        if (!names.includes(link.environmentName)) {
            names.push(link.environmentName)
        }
        map[link.serviceId] = names
    }
    return map
}
