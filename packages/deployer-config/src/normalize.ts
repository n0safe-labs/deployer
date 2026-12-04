import type { ConfigGroup, DeployerConfig } from './schema'

/**
 * Put groups in parent-first order while preserving the file's order among
 * siblings. Plan and apply both consume this order, so a child never appears
 * before the parent it needs.
 */
export function orderGroups(groups: readonly ConfigGroup[]): ConfigGroup[] {
    const byName = new Map(groups.map((group) => [group.name, group]))
    const ordered: ConfigGroup[] = []
    const visiting = new Set<string>()
    const done = new Set<string>()

    const visit = (group: ConfigGroup): void => {
        if (done.has(group.name)) return
        if (visiting.has(group.name)) return
        visiting.add(group.name)
        const parent =
            group.parent === undefined || group.parent === null
                ? undefined
                : byName.get(group.parent)
        if (parent !== undefined) visit(parent)
        visiting.delete(group.name)
        if (!done.has(group.name)) {
            done.add(group.name)
            ordered.push(group)
        }
    }

    for (const group of groups) visit(group)
    return ordered
}

/**
 * Normalize a validated file for deterministic planning and applying:
 * groups are parent-first, and each service's environment variables keep the
 * file's order (duplicates were already rejected by the schema).
 *
 * No values are resolved here; normalization never contacts the platform.
 */
export function normalizeConfig(config: DeployerConfig): DeployerConfig {
    return {
        ...config,
        projects: config.projects.map((project) => ({
            ...project,
            groups: orderGroups(project.groups).map((group) => ({
                ...group,
                services: group.services.map((service) => ({
                    ...service,
                    ...(service.environmentVariables === undefined
                        ? {}
                        : {
                              environmentVariables:
                                  service.environmentVariables.map(
                                      (variable) => ({ ...variable })
                                  ),
                          }),
                })),
            })),
        })),
    }
}
