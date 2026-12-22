/** Feature and scope vocabulary owned by H05 flags durability. */
export const FLAGS_FEATURE = 'flags' as const
export const FLAGS_READ_SCOPE = 'flags.read' as const
export const FLAGS_FEATURE_SCOPES = {
    [FLAGS_FEATURE]: [FLAGS_READ_SCOPE],
} as const

/** Registry additions H05 contributes to the shared runtime protocol. */
export const FLAGS_H05_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'flags.history',
        method: 'GET',
        path: '/v1/flags/history',
        action: 'flags.history',
        feature: FLAGS_FEATURE,
        scope: FLAGS_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'flags.watchPoll',
        method: 'GET',
        path: '/v1/flags/watch/poll',
        action: 'flags.watchPoll',
        feature: FLAGS_FEATURE,
        scope: FLAGS_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'flags.evaluateBatch',
        method: 'POST',
        path: '/v1/flags/evaluate-batch',
        action: 'flags.evaluateBatch',
        feature: FLAGS_FEATURE,
        scope: FLAGS_READ_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
] as const

export type FlagsH05ProcedureRegistryAddition =
    (typeof FLAGS_H05_PROCEDURE_REGISTRY_ADDITIONS)[number]
