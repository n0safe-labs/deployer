import { ENV_NAMES, type EnvName } from '@deployer/contracts-common'

/** The subset of a `service_environments` link row the Config link needs. */
export interface ServiceEnvironmentLink {
    serviceId: string
    environmentName: string
    environmentId: string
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
