/** Feature and scope vocabulary owned by H03 platform-secret bindings. */
export const PLATFORM_SECRET_BINDING_FEATURE = 'secrets' as const
export const PLATFORM_SECRET_BINDING_METADATA_SCOPE =
    'secrets.metadata' as const
export const PLATFORM_SECRET_BINDING_READ_SCOPE = 'secrets.read' as const

export const PLATFORM_SECRET_BINDING_FEATURE_SCOPES = {
    [PLATFORM_SECRET_BINDING_FEATURE]: [
        PLATFORM_SECRET_BINDING_METADATA_SCOPE,
        PLATFORM_SECRET_BINDING_READ_SCOPE,
    ],
} as const

/** Registry additions H03 contributes to the shared runtime protocol. */
export const PLATFORM_SECRET_BINDING_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'secretBindings.list',
        method: 'GET',
        path: '/v1/secret-bindings',
        action: 'secretBindings.list',
        feature: PLATFORM_SECRET_BINDING_FEATURE,
        scope: PLATFORM_SECRET_BINDING_METADATA_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'secretBindings.resolve',
        method: 'POST',
        path: '/v1/secret-bindings/resolve',
        action: 'secretBindings.resolve',
        feature: PLATFORM_SECRET_BINDING_FEATURE,
        scope: PLATFORM_SECRET_BINDING_READ_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'stepUp.issue',
        method: 'POST',
        path: '/v1/secrets/step-up',
        action: 'stepUp.issue',
        feature: PLATFORM_SECRET_BINDING_FEATURE,
        scope: PLATFORM_SECRET_BINDING_READ_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
] as const
