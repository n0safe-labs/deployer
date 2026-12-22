/**
 * H05 metric-history / Kubernetes / Nomad collector vocabulary.
 *
 * Scope note for integration: the two procedures below require
 * `metrics.read` (list) and `metrics.write` (manual run). `metrics.write` is a
 * NEW scope that the shared protocol catalogue (`meta/protocol.ts`, owned by
 * integration) must add to `RUNTIME_SCOPE_CATALOGUE` and the registry must
 * include `COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS`. The feature remains
 * `metrics`, already present in `runtimeFeatureSchema` and served by `runtime`.
 */
export const COLLECTORS_H05_FEATURE = 'metrics' as const
export const COLLECTORS_H05_READ_SCOPE = 'metrics.read' as const
export const COLLECTORS_H05_WRITE_SCOPE = 'metrics.write' as const
export const COLLECTORS_H05_FEATURE_SCOPES = {
    [COLLECTORS_H05_FEATURE]: [
        COLLECTORS_H05_READ_SCOPE,
        COLLECTORS_H05_WRITE_SCOPE,
    ],
} as const

/** Registry additions H05 contributes to the shared runtime protocol. */
export const COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'metrics.collectors.list',
        method: 'GET',
        path: '/v1/metrics/collectors',
        action: 'metrics.collectors.list',
        feature: COLLECTORS_H05_FEATURE,
        scope: COLLECTORS_H05_READ_SCOPE,
        servedBy: 'runtime',
    },
    {
        id: 'metrics.collectors.run',
        method: 'POST',
        path: '/v1/metrics/collectors/{collectorId}/run',
        action: 'metrics.collectors.run',
        feature: COLLECTORS_H05_FEATURE,
        scope: COLLECTORS_H05_WRITE_SCOPE,
        servedBy: 'runtime',
        mutation: true,
    },
] as const

export type CollectorsH05ProcedureRegistryAddition =
    (typeof COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS)[number]
