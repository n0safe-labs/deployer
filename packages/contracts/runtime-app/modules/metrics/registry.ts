/** Feature and scope vocabulary owned by H05 app metrics emit/stream/scrape-config. */
export const METRICS_H05_FEATURE = 'metrics' as const
export const METRICS_H05_READ_SCOPE = 'metrics.read' as const
/** New H05 scope: must be added to `RUNTIME_SCOPE_CATALOGUE` by the protocol integration worker. */
export const METRICS_H05_WRITE_SCOPE = 'metrics.write' as const
export const METRICS_H05_FEATURE_SCOPES = {
    [METRICS_H05_FEATURE]: [METRICS_H05_READ_SCOPE, METRICS_H05_WRITE_SCOPE],
} as const
/** Required new scope vocabulary addition for the shared protocol. */
export const METRICS_H05_REQUIRED_SCOPE_ADDITIONS = [
    METRICS_H05_WRITE_SCOPE,
] as const

/** Registry additions H05 contributes to the shared runtime protocol. */
export const METRICS_H05_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'metrics.emit',
        method: 'POST',
        path: '/v1/metrics/emit',
        action: 'metrics.emit',
        feature: METRICS_H05_FEATURE,
        scope: METRICS_H05_WRITE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'metrics.stream',
        method: 'GET',
        path: '/v1/metrics/stream',
        action: 'metrics.stream',
        feature: METRICS_H05_FEATURE,
        scope: METRICS_H05_READ_SCOPE,
        servedBy: 'runtime',
        stream: true,
    },
    {
        id: 'metrics.scrapeConfig.get',
        method: 'GET',
        path: '/v1/metrics/scrape-config',
        action: 'metrics.scrapeConfig.get',
        feature: METRICS_H05_FEATURE,
        scope: METRICS_H05_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'metrics.scrapeConfig.set',
        method: 'POST',
        path: '/v1/metrics/scrape-config',
        action: 'metrics.scrapeConfig.set',
        feature: METRICS_H05_FEATURE,
        scope: METRICS_H05_WRITE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
    {
        id: 'metrics.scrapeConfig.delete',
        method: 'DELETE',
        path: '/v1/metrics/scrape-config',
        action: 'metrics.scrapeConfig.delete',
        feature: METRICS_H05_FEATURE,
        scope: METRICS_H05_WRITE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
] as const
