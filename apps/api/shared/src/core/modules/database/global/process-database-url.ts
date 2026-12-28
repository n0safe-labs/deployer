import {
    resolveManagedGlobalDbUrl,
    resolveServiceDbUrl,
    type DbService,
    type ManagedGlobalDbEnv,
} from '@deployer/env'

/** Where the pool's URL came from, so the boot log can say which database this process is on. */
export type ProcessDatabaseUrlOrigin = 'service' | 'managed' | 'snapshot'

export type ProcessDatabaseUrlInput = {
    /** `DB_SERVICE`: which service this process IS (`identity`, `project`, `runtime`, `fleet`, `health`). */
    readonly service: DbService | undefined
    /** `SERVICE_DB_URL`: this process's own database URL, when it is given explicitly. */
    readonly url: string | undefined
    /** `SERVICE_DB_PASSWORD`: the password of this process's OWN role. A container never holds another service's. */
    readonly password: string | undefined
    /** The compose/operator-managed global server's parts (host and port are reused for the service URL). */
    readonly managed: ManagedGlobalDbEnv
    /** The URL persisted in `node_config` by onboarding, or `''` before it. */
    readonly snapshotUrl: string
}

export type ProcessDatabaseUrl = {
    readonly url: string
    readonly origin: ProcessDatabaseUrlOrigin
}

/**
 * The database URL this process connects with (database-per-service is mandatory).
 *
 * ── SERVICE PROCESS (`DB_SERVICE` defined) ─────────────────────────────────
 * THIS service's own database (`resolveServiceDbUrl`): an explicit
 * `SERVICE_DB_<SVC>_URL` wins, otherwise the URL is derived from the service's
 * own `SERVICE_DB_<SVC>_PASSWORD`. It NEVER falls back to the global database.
 *
 * The process-relative names (`DB_SERVICE`, `SERVICE_DB_URL`, `SERVICE_DB_PASSWORD`) are adapted onto the per-service keys
 * `resolveServiceDbUrl` reads. That keeps a container holding only ITS credentials, while the resolver stays the single
 * place that derives a service's role and database name.
 *
 * ── PLATFORM-GLOBAL PROCESS (`DB_SERVICE` undefined) ───────────────────────
 * Orchestrator control plane/admin and jobs queue processes have no service
 * database: they use the compose-managed global database when enabled,
 * otherwise the URL onboarding persisted in `node_config`. This global database
 * is ONLY the platform-global ops scope (jobs queue tables and orchestrator
 * control-plane advisory locks/restart ops); it never holds service or platform
 * application data.
 *
 * @throws for a service process without own credentials: a misconfiguration must stop the boot,
 * not connect to the wrong database.
 */
export function resolveProcessDatabaseUrl(
    input: ProcessDatabaseUrlInput
): ProcessDatabaseUrl {
    if (input.service !== undefined) {
        const prefix = `SERVICE_DB_${input.service.toUpperCase()}`
        return {
            origin: 'service',
            url: resolveServiceDbUrl(
                input.service,
                {
                    [`${prefix}_URL`]: input.url,
                    [`${prefix}_PASSWORD`]: input.password,
                },
                input.managed
            ),
        }
    }

    if (input.managed.enabled) {
        return {
            origin: 'managed',
            url: resolveManagedGlobalDbUrl(input.managed),
        }
    }

    return { origin: 'snapshot', url: input.snapshotUrl }
}
