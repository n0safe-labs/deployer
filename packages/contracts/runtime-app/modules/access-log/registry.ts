export const ACCESS_LOG_FEATURE = 'access_log' as const
export const ACCESS_LOG_READ_SCOPE = 'access_log.read' as const
export const ACCESS_LOG_FEATURE_SCOPES = {
    [ACCESS_LOG_FEATURE]: [ACCESS_LOG_READ_SCOPE],
} as const

export const ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'accessLog.query',
        method: 'GET',
        path: '/v1/access-log',
        action: 'accessLog.query',
        feature: ACCESS_LOG_FEATURE,
        scope: ACCESS_LOG_READ_SCOPE,
        servedBy: 'agent',
    },
    {
        id: 'accessLog.sources',
        method: 'GET',
        path: '/v1/access-log/sources',
        action: 'accessLog.sources',
        feature: ACCESS_LOG_FEATURE,
        scope: ACCESS_LOG_READ_SCOPE,
        servedBy: 'runtime',
    },
] as const
