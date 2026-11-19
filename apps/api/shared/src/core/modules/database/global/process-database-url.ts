import {
    resolveManagedGlobalDbUrl,
    resolveServiceDbUrl,
    type DbService,
    type ManagedGlobalDbEnv,
    type ServiceDbMode,
} from '@deployer/env'

/** Where the pool's URL came from, so the boot log can say which database this process is on. */
export type ProcessDatabaseUrlOrigin = 'service' | 'managed' | 'snapshot'

export type ProcessDatabaseUrlInput = {
    /** `SERVICE_DB_MODE`: `shared` keeps every process on one database, `split` gives this one its own. */
    readonly mode: ServiceDbMode
    /** `DB_SERVICE`: which service this process IS. Required in `split` mode. */
    readonly service: DbService | undefined
    /** `SERVICE_DB_URL`: this process's own database URL, when it is given explicitly. */
    readonly url: string | undefined
    /** `SERVICE_DB_PASSWORD`: the password of this process's OWN role. A container never holds another service's. */
    readonly password: string | undefined
    /** The compose/operator-managed global server's parts (host and port are reused in `split` mode). */
    readonly managed: ManagedGlobalDbEnv
    /** The URL persisted in `node_config` by onboarding, or `''` before it. */
    readonly snapshotUrl: string
}

export type ProcessDatabaseUrl = {
    readonly url: string
    readonly origin: ProcessDatabaseUrlOrigin
}

/**
 * The database URL this process connects with (database-per-service).
 *
 * Precedence, `split` mode first so a service that has its own database never silently falls back to the shared one:
 *   1. `SERVICE_DB_MODE=split`  -> THIS service's own database (`resolveServiceDbUrl`);
 *   2. compose-managed global DB -> `MANAGED_GLOBAL_DB_*`;
 *   3. otherwise                  -> the URL onboarding persisted in `node_config`.
 *
 * In `shared` mode (the default) steps 2 and 3 are exactly what the pool did before this existed.
 *
 * The process-relative names (`DB_SERVICE`, `SERVICE_DB_URL`, `SERVICE_DB_PASSWORD`) are adapted onto the per-service keys
 * `resolveServiceDbUrl` reads. That keeps a container holding only ITS credentials, while the resolver stays the single
 * place that derives a service's role and database name.
 *
 * @throws in `split` mode when the service is not named or has no credentials: a misconfiguration must stop the boot,
 * not connect to the wrong database.
 */
export function resolveProcessDatabaseUrl(
    input: ProcessDatabaseUrlInput
): ProcessDatabaseUrl {
    if (input.mode === 'split') {
        if (input.service === undefined) {
            throw new Error(
                'SERVICE_DB_MODE=split needs DB_SERVICE: which service this process is (identity | project | runtime | fleet | health)'
            )
        }
        const prefix = `SERVICE_DB_${input.service.toUpperCase()}`
        return {
            origin: 'service',
            url: resolveServiceDbUrl(
                input.service,
                {
                    SERVICE_DB_MODE: 'split',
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
