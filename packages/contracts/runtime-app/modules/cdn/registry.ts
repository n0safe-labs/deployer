/** Feature and scope vocabulary owned by H04 CDN purge self-service. */
export const CDN_FEATURE = 'cdn' as const
export const CDN_READ_SCOPE = 'cdn.read' as const
export const CDN_WRITE_SCOPE = 'cdn.write' as const
export const CDN_FEATURE_SCOPES = {
    [CDN_FEATURE]: [CDN_READ_SCOPE, CDN_WRITE_SCOPE],
} as const

/** Registry additions H04 contributes to the shared runtime protocol. */
export const CDN_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'cdn.purges.create',
        method: 'POST',
        path: '/v1/cdn/purges',
        action: 'cdn.purges.create',
        feature: CDN_FEATURE,
        scope: CDN_WRITE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'cdn.purges.list',
        method: 'GET',
        path: '/v1/cdn/purges',
        action: 'cdn.purges.list',
        feature: CDN_FEATURE,
        scope: CDN_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'cdn.purges.get',
        method: 'GET',
        path: '/v1/cdn/purges/{purgeId}',
        action: 'cdn.purges.get',
        feature: CDN_FEATURE,
        scope: CDN_READ_SCOPE,
        servedBy: 'runtime',
    },
] as const
