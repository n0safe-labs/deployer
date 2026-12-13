import { resolveManagedGlobalDbUrl, type ManagedGlobalDbEnv } from './index'

/**
 * Database-per-service: how a service finds ITS database.
 *
 * ── THE MODEL ───────────────────────────────────────────────────────────────
 * One Postgres server hosts one database and one role per service
 * (`identity_db`/`identity`, `project_db`/`project`, …). A service connects only with
 * its own role, so it physically cannot read another service's rows.
 *
 * ── ONE PLACE DECIDES THE URL ───────────────────────────────────────────────
 * Same rule as `resolveManagedGlobalDbUrl`: every consumer (the service's pool, the
 * migrator, the data-move script) calls `resolveServiceDbUrl` so the URL is derived once.
 *
 * Precedence for service `S` (upper-cased in the variable names):
 *   1. `SERVICE_DB_S_URL`                          explicit URL, wins
 *   2. shared mode: the global URL, so a service not yet moved keeps working unchanged.
 *      Split is selected by the per-service `SERVICE_DB_S_MODE` (orchestrator rollout) or,
 *      when that is absent, the generic `SERVICE_DB_MODE` (the service's own container).
 *   3. split mode: the global server's host/port + `S` role + `SERVICE_DB_S_PASSWORD` + database `s_db`.
 *
 * ── REPLICAS ────────────────────────────────────────────────────────────────
 * `SERVICE_DB_S_REPLICA_URLS` (comma separated) lists read replicas. The URL list is only
 * the BOOT default: the replica policy (count, lag/CPU/connection thresholds) is edited in the
 * web app and persisted in platform config, which the orchestrator reconciles.
 */

export const DB_SERVICES = [
    'identity',
    'project',
    'runtime',
    'fleet',
    'health',
] as const
export type DbService = (typeof DB_SERVICES)[number]

export type ServiceDbMode = 'shared' | 'split'

type Env = Readonly<Record<string, string | undefined>>

const key = (service: DbService, suffix: string): string =>
    `SERVICE_DB_${service.toUpperCase()}_${suffix}`

/** `shared` unless the operator opted into `split`: an unset or unknown value never changes behaviour. */
export function serviceDbMode(env: Env): ServiceDbMode {
    return env.SERVICE_DB_MODE === 'split' ? 'split' : 'shared'
}

/** The database name a service owns on the shared server. */
export function serviceDbName(service: DbService): string {
    return `${service}_db`
}

/**
 * Mode the ORCHESTRATOR uses to decide whether `service` is being split.
 *
 * It creates and migrates only the databases of the services actually being split, and only
 * health has a baseline today; a global `SERVICE_DB_MODE=split` must not mean "all five".
 * `resolveServiceDbUrl` uses the same selector, so the orchestrator's rollout and the
 * service's own container agree on the database. There is no comma-list variable by design.
 */
export function serviceDbModeFor(
    service: DbService,
    env: Env
): ServiceDbMode {
    const perService = env[key(service, 'MODE')]
    if (perService !== undefined) {
        return perService === 'split' ? 'split' : 'shared'
    }
    return serviceDbMode(env)
}

/** Services the orchestrator should split, in `DB_SERVICES` order. */
export function splitServiceNames(env: Env): readonly DbService[] {
    return DB_SERVICES.filter(
        (service) => serviceDbModeFor(service, env) === 'split'
    )
}

/**
 * The connection URL for `service`'s own database.
 *
 * Shared vs split is chosen by `serviceDbModeFor`: an explicit `SERVICE_DB_<SVC>_MODE`
 * (orchestrator rollout) wins, otherwise the generic `SERVICE_DB_MODE` applies.
 *
 * @param global the global server's parts, used for host/port and for the `shared` fallback.
 * @throws when split mode needs a password that was not provided (SEC-020: no default password).
 */
export function resolveServiceDbUrl(
    service: DbService,
    env: Env,
    global: ManagedGlobalDbEnv
): string {
    const explicit = env[key(service, 'URL')]
    if (explicit !== undefined && explicit !== '') return explicit

    if (serviceDbModeFor(service, env) === 'shared')
        return resolveManagedGlobalDbUrl(global)

    const password = env[key(service, 'PASSWORD')]
    if (password === undefined || password === '') {
        throw new Error(
            `${key(service, 'PASSWORD')} is required to build ${service}'s database URL (or set ${key(service, 'URL')})`
        )
    }
    const host = global.host ?? 'global-db'
    const port = global.port ?? 5432
    return `postgresql://${encodeURIComponent(service)}:${encodeURIComponent(password)}@${host}:${port}/${serviceDbName(service)}`
}

/** Read-replica URLs for `service` (boot default; the web-app policy takes over once persisted). */
export function resolveServiceReplicaUrls(
    service: DbService,
    env: Env
): readonly string[] {
    const raw = env[key(service, 'REPLICA_URLS')]
    if (raw === undefined) return []
    return raw
        .split(',')
        .map((url) => url.trim())
        .filter((url) => url !== '')
}
