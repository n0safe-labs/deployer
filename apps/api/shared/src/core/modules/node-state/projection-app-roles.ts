import type { PurposeName } from './purpose-keys'

/** The main platform apps that receive a bounded per-app projection v3 file. */
export const PROJECTION_APP_ROLES = [
    'health',
    'identity',
    'project',
    'bff',
    'fleet',
    'runtime',
    'jobs',
    'agent',
] as const

export type ProjectionAppRole = (typeof PROJECTION_APP_ROLES)[number]

/** The exact purposes each app role may read from its per-app projection. */
export const PROJECTION_APP_PURPOSES: Readonly<
    Record<ProjectionAppRole, readonly PurposeName[]>
> = {
    health: ['session', 'column', 'claim'],
    identity: ['session', 'column', 'claim', 'sso', 'sso-legacy'],
    project: ['session', 'column', 'claim', 'workload'],
    bff: ['session', 'column', 'claim', 'sso', 'sso-legacy', 'ingress'],
    fleet: ['session', 'column', 'claim'],
    runtime: ['session', 'column', 'claim', 'workload', 'backup'],
    jobs: ['session', 'column', 'claim'],
    agent: ['session', 'column', 'claim'],
}

export const isProjectionAppRole = (
    value: unknown
): value is ProjectionAppRole =>
    typeof value === 'string' &&
    (PROJECTION_APP_ROLES as readonly string[]).includes(value)

export const projectionAppPurposes = (
    app: ProjectionAppRole
): readonly PurposeName[] => PROJECTION_APP_PURPOSES[app]

/**
 * Resolves the app role from the environment: explicit `NODE_CONFIG_PROJECTION_APP` first,
 * then the service name variables with a leading `svc-` stripped. An unknown explicit value
 * answers null (the module fails boot closed); an unknown service name is skipped.
 */
export const projectionAppRoleFromEnv = (
    env: Record<string, string | undefined>
): ProjectionAppRole | null => {
    const explicit = env.NODE_CONFIG_PROJECTION_APP?.trim()
    if (explicit !== undefined && explicit.length > 0) {
        return isProjectionAppRole(explicit) ? explicit : null
    }
    for (const key of ['SERVICE_NAME', 'OTEL_SERVICE_NAME'] as const) {
        const raw = env[key]?.trim()
        if (raw === undefined || raw.length === 0) continue
        const normalized = raw.startsWith('svc-') ? raw.slice(4) : raw
        if (isProjectionAppRole(normalized)) return normalized
    }
    return null
}
