/**
 * Which runtime settings on a service are actually enforced by a consumer in
 * `apps/api`, and which are only stored. Drives the "Not enforced yet" badges so
 * the UI cannot claim a limit/health check is applied when nothing reads it.
 *
 * Evidence (2026-11-15):
 * - `resourceLimits` is persisted and validated against project limits, but
 *   `deployment.service.ts` never copies it onto the deployment, and the
 *   docker/swarm runners only apply `cpuShares`/`memoryLimitBytes` that a source
 *   provider or runner result supplied. No container is limited from this field.
 * - `resourceLimits.storage` has no size consumer: storage policies mount
 *   bind/mount paths only.
 * - `healthCheckPath` is exposed as the `~##healthCheckPath##~` Traefik variable,
 *   but no default route template uses it and no probe runs it.
 * - `healthCheckInterval/Timeout/Retries` have no consumer at all.
 *
 * The service contract has no restart-policy field (the docker HostConfig
 * `RestartPolicy` is read-only inspect data), so no restart controls are
 * rendered. Add an id here only when a reader appears in `apps/api`.
 */

export type RuntimeFieldId =
    | 'memory'
    | 'cpu'
    | 'storage'
    | 'healthCheckPath'
    | 'healthCheckInterval'
    | 'healthCheckTimeout'
    | 'healthCheckRetries'

export interface RuntimeFieldRow {
    id: RuntimeFieldId
    label: string
    enforced: boolean
    /** What reads the field, or why nothing does. */
    reason: string
}

export const NOT_ENFORCED_LABEL = 'Not enforced yet'

/** Empty on purpose — see the module comment. */
export const ENFORCED_RUNTIME_FIELDS: readonly RuntimeFieldId[] = []

const FIELD_ORDER: readonly RuntimeFieldId[] = [
    'memory',
    'cpu',
    'storage',
    'healthCheckPath',
    'healthCheckInterval',
    'healthCheckTimeout',
    'healthCheckRetries',
]

const FIELD_LABELS: Record<RuntimeFieldId, string> = {
    memory: 'Memory',
    cpu: 'CPU',
    storage: 'Storage',
    healthCheckPath: 'Path',
    healthCheckInterval: 'Interval',
    healthCheckTimeout: 'Timeout',
    healthCheckRetries: 'Retries',
}

const FIELD_REASONS: Record<RuntimeFieldId, string> = {
    memory: 'Stored but never copied onto the deployment, so no container memory limit is set from it.',
    cpu: 'Stored but never copied onto the deployment, so no container CPU limit is set from it.',
    storage:
        'Stored only; storage policies mount paths and enforce no size quota.',
    healthCheckPath:
        'Available as the ~##healthCheckPath##~ Traefik variable, but no route template uses it and no probe runs it.',
    healthCheckInterval: 'No consumer in apps/api.',
    healthCheckTimeout: 'No consumer in apps/api.',
    healthCheckRetries: 'No consumer in apps/api.',
}

export function isRuntimeFieldEnforced(
    field: RuntimeFieldId,
    enforced: readonly RuntimeFieldId[] = ENFORCED_RUNTIME_FIELDS
): boolean {
    return enforced.includes(field)
}

export function runtimeFieldRow(
    id: RuntimeFieldId,
    enforced: readonly RuntimeFieldId[] = ENFORCED_RUNTIME_FIELDS
): RuntimeFieldRow {
    return {
        id,
        label: FIELD_LABELS[id],
        enforced: isRuntimeFieldEnforced(id, enforced),
        reason: FIELD_REASONS[id],
    }
}

export function runtimeFieldRows(
    enforced: readonly RuntimeFieldId[] = ENFORCED_RUNTIME_FIELDS
): RuntimeFieldRow[] {
    return FIELD_ORDER.map((id) => runtimeFieldRow(id, enforced))
}
