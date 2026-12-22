/** Feature and scope vocabulary owned by H04 dynamic sidecars. */
export const SIDECARS_FEATURE = 'sidecars' as const
export const SIDECARS_READ_SCOPE = 'sidecars.read' as const
export const SIDECARS_MANAGE_SCOPE = 'sidecars.manage' as const
export const SIDECARS_FEATURE_SCOPES = {
    [SIDECARS_FEATURE]: [SIDECARS_READ_SCOPE, SIDECARS_MANAGE_SCOPE],
} as const

/** Registry additions H04 contributes to the shared runtime protocol. */
export const SIDECARS_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'sidecars.list',
        method: 'GET',
        path: '/v1/sidecars',
        action: 'sidecars.list',
        feature: SIDECARS_FEATURE,
        scope: SIDECARS_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'sidecars.create',
        method: 'POST',
        path: '/v1/sidecars',
        action: 'sidecars.create',
        feature: SIDECARS_FEATURE,
        scope: SIDECARS_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'sidecars.get',
        method: 'GET',
        path: '/v1/sidecars/{sidecarId}',
        action: 'sidecars.get',
        feature: SIDECARS_FEATURE,
        scope: SIDECARS_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'sidecars.start',
        method: 'POST',
        path: '/v1/sidecars/{sidecarId}/start',
        action: 'sidecars.start',
        feature: SIDECARS_FEATURE,
        scope: SIDECARS_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'sidecars.stop',
        method: 'POST',
        path: '/v1/sidecars/{sidecarId}/stop',
        action: 'sidecars.stop',
        feature: SIDECARS_FEATURE,
        scope: SIDECARS_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'sidecars.logs',
        method: 'GET',
        path: '/v1/sidecars/{sidecarId}/logs',
        action: 'sidecars.logs',
        feature: SIDECARS_FEATURE,
        scope: SIDECARS_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'sidecars.remove',
        method: 'DELETE',
        path: '/v1/sidecars/{sidecarId}',
        action: 'sidecars.remove',
        feature: SIDECARS_FEATURE,
        scope: SIDECARS_MANAGE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
] as const
