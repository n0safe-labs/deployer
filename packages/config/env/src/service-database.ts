import type { ManagedGlobalDbEnv } from './index'

/**
 * Database-per-service: how a database service finds ITS database.
 *
 * ── THE MODEL ───────────────────────────────────────────────────────────────
 * One Postgres server hosts one database and one role per database service
 * (`identity_db`/`identity`, `project_db`/`project`, …, `platform_db`/`platform`).
 * The five database services are identity, project, runtime, fleet, and health.
 * The BFF is stateless: no `DB_SERVICE`, no database, and no DB credentials.
 * Split topology is MANDATORY: every database service connects only with its own
 * role, so it physically cannot read another service's rows. There is no
 * shared-database mode and no fallback to the global URL.
 *
 * ── ONE PLACE DECIDES THE URL ───────────────────────────────────────────────
 * Every consumer (the service's pool, the migrator, the data-move script) calls
 * `resolveServiceDbUrl` so the URL is derived once.
 *
 * Precedence for service `S` (upper-cased in the variable names):
 *   1. `SERVICE_DB_S_URL`       explicit non-empty URL, wins
 *   2. host/port from the global server + `S` role + `SERVICE_DB_S_PASSWORD` + database `s_db`.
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

/**
 * Services whose OWN database can run today.
 *
 * The five database services each have a committed database baseline. The BFF
 * is stateless: it has no `DB_SERVICE`, no database, and no DB credentials.
 * Cross-service reads of shared tables use SELECT-only peer contracts; there is
 * no platform FDW opt-in gate. Platform-owned tables live in the dedicated
 * `platform_db` (role `platform`), and services reach platform data through
 * signed system-actor internal contracts. Identity's split expects its peers to
 * use remote auth, since its user/session tables live in its own database.
 */
export const SPLIT_READY_SERVICES = DB_SERVICES
export type SplitReadyService = (typeof SPLIT_READY_SERVICES)[number]

export const isSplitReady = (service: DbService): service is SplitReadyService =>
    (SPLIT_READY_SERVICES as readonly string[]).includes(service)

type Env = Readonly<Record<string, string | undefined>>

const key = (service: DbService, suffix: string): string =>
    `SERVICE_DB_${service.toUpperCase()}_${suffix}`

/** The database name a service owns. */
export function serviceDbName(service: DbService): string {
    return `${service}_db`
}

/** Platform is separate from `DB_SERVICES`; its own database is mandatory. */
export const platformDbName = (): string => 'platform_db'

/**
 * The connection URL for the platform-owned database.
 *
 * Precedence: a non-empty `PLATFORM_DB_URL` wins; otherwise the URL is derived
 * for role `platform` on the global server with `PLATFORM_DB_PASSWORD` and
 * database `platform_db`. There is no shared-database fallback.
 *
 * @throws when `PLATFORM_DB_PASSWORD` is missing or empty (SEC-020: no default password).
 */
export function resolvePlatformDbUrl(
    env: Env,
    global: ManagedGlobalDbEnv
): string {
    const explicit = env.PLATFORM_DB_URL
    if (explicit !== undefined && explicit !== '') return explicit

    const password = env.PLATFORM_DB_PASSWORD
    if (password === undefined || password === '') {
        throw new Error(
            `PLATFORM_DB_PASSWORD is required to build platform's database URL (or set PLATFORM_DB_URL)`
        )
    }
    return `postgresql://platform:${encodeURIComponent(password)}@${global.host}:${String(global.port)}/${platformDbName()}`
}

/**
 * The connection URL for `service`'s own database.
 *
 * An explicit non-empty `SERVICE_DB_<SVC>_URL` wins; otherwise the URL is
 * derived from the global server's host/port, the service's own role and
 * password (`SERVICE_DB_<SVC>_PASSWORD`) and database `<service>_db`. There is
 * no shared-database fallback.
 *
 * @param global the global server's parts, used for host/port.
 * @throws when the password is missing or empty (SEC-020: no default password).
 */
export function resolveServiceDbUrl(
    service: DbService,
    env: Env,
    global: ManagedGlobalDbEnv
): string {
    const explicit = env[key(service, 'URL')]
    if (explicit !== undefined && explicit !== '') return explicit

    const password = env[key(service, 'PASSWORD')]
    if (password === undefined || password === '') {
        throw new Error(
            `${key(service, 'PASSWORD')} is required to build ${service}'s database URL (or set ${key(service, 'URL')})`
        )
    }
    const host = global.host
    const port = global.port
    return `postgresql://${encodeURIComponent(service)}:${encodeURIComponent(password)}@${host}:${String(port)}/${serviceDbName(service)}`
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
