/** Feature and scope vocabulary owned by H05 config durability. */
export const CONFIG_FEATURE = 'config' as const
export const CONFIG_READ_SCOPE = 'config.read' as const
export const CONFIG_FEATURE_SCOPES = {
    [CONFIG_FEATURE]: [CONFIG_READ_SCOPE],
} as const

/** Registry additions H05 contributes to the shared runtime protocol. */
export const CONFIG_H05_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'config.history',
        method: 'GET',
        path: '/v1/config/history',
        action: 'config.history',
        feature: CONFIG_FEATURE,
        scope: CONFIG_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'config.watchPoll',
        method: 'GET',
        path: '/v1/config/watch/poll',
        action: 'config.watchPoll',
        feature: CONFIG_FEATURE,
        scope: CONFIG_READ_SCOPE,
        servedBy: 'runtime',
    },
] as const

export type ConfigH05ProcedureRegistryAddition =
    (typeof CONFIG_H05_PROCEDURE_REGISTRY_ADDITIONS)[number]
