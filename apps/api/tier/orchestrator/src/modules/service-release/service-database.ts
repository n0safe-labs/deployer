import { Context, Effect } from 'effect'

import {
    DB_SERVICES,
    SPLIT_READY_SERVICES,
    isSplitReady,
    resolveManagedGlobalDbUrl,
    resolvePlatformDbUrl,
    resolveServiceDbUrl,
} from '@deployer/env'
import type { DbService, ManagedGlobalDbEnv } from '@deployer/env'
import type { NodeConfigRow } from '@deployer/node-state'
import {
    PLATFORM_SERVICE_CATALOG,
    type PlatformServiceName,
} from '@deployer/release'
import { GLOBAL_MIGRATIONS_DIR, hasServiceMigrations } from '@deployer/schema'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import {
    DynamicDatabaseClient,
    POOL_SIZING,
} from '@deployer/shared/core/modules/database/global/global-database-clients'
import {
    applyGlobalMigrations,
    MigrationFailedError,
    sqlStateOf,
} from '@deployer/shared/core/modules/database/migrations/global-migrations'
import {
    applyServiceMigrations,
    ServiceMigrationsMissingError,
} from '@deployer/shared/core/modules/database/migrations/service-migrations'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

/**
 * Mandatory database-per-service setup: create a service's role and database on
 * the global server, then apply that service's own migrations; `platform_db`
 * (role `platform`) is provisioned the same way. Every service database and
 * `platform_db` are split; there is no shared fallback and no global platform
 * prune.
 *
 * The SQL planning is pure and exported, so the quoting, the statements and the
 * bootstrap refusal are testable without a server. `ensure` uses a scoped Effect
 * `PgClient`; migrations use the same client shape. Neither logs a connection
 * string or a password.
 */

export class ServiceReleaseError extends Error {
    readonly code: string
    readonly service?: string

    constructor(input: {
        readonly code: string
        readonly reason: string
        readonly service?: string
    }) {
        super(input.reason)
        this.name = 'ServiceReleaseError'
        this.code = input.code
        if (input.service !== undefined) this.service = input.service
    }
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** SQLSTATEs that mean the object this statement creates is already there. */
const DUPLICATE_SQLSTATES: ReadonlySet<string> = new Set([
    '42P04', // duplicate_database
    '42710', // duplicate_object
    '42P07', // duplicate_table
])

const isDuplicate = (error: unknown): boolean => {
    const state = sqlStateOf(error)
    return state !== null && DUPLICATE_SQLSTATES.has(state)
}

/** The message plus its SQLSTATE, never the statement's parameters. */
export const describe = (error: unknown): string => {
    const state = sqlStateOf(error)
    return state === null ? messageOf(error) : `${messageOf(error)} (SQLSTATE ${state})`
}

const toServiceReleaseError = (
    error: unknown,
    code: string,
    service: string
): ServiceReleaseError =>
    error instanceof ServiceReleaseError
        ? error
        : new ServiceReleaseError({ code, reason: describe(error), service })

/** A PostgreSQL identifier: double quotes, embedded quotes doubled. */
export const quoteIdentifier = (value: string): string =>
    `"${value.replaceAll('"', '""')}"`

/** A PostgreSQL string literal: single quotes, embedded quotes doubled; a NUL byte is not representable. */
export const quoteLiteral = (value: string): string => {
    if (value.includes('\u0000'))
        throw new Error('A SQL string literal cannot contain a NUL byte.')
    return `'${value.replaceAll("'", "''")}'`
}

export type ServiceDatabaseSetup = {
    readonly role: string
    readonly database: string
    readonly password: string
}

/**
 * Read the role, database and password a service's own URL names.
 *
 * The password is returned for interpolation into DDL and is never part of an
 * error message.
 */
export const planServiceDatabaseSetup = (
    service: string,
    serviceUrl: string
): ServiceDatabaseSetup => {
    let url: URL
    try {
        url = new URL(serviceUrl)
    } catch {
        throw new Error(
            `Service '${service}' database URL is not a valid URL.`
        )
    }
    const role = decodeURIComponent(url.username)
    const password = decodeURIComponent(url.password)
    const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
    if (role.length === 0)
        throw new Error(`Service '${service}' database URL has no user.`)
    if (password.length === 0)
        throw new Error(`Service '${service}' database URL has no password.`)
    if (database.length === 0 || database.includes('/'))
        throw new Error(`Service '${service}' database URL has no database name.`)
    return { role, database, password }
}

export type ServiceDatabaseQueries = {
    readonly existsRole: { readonly sql: string; readonly params: readonly unknown[] }
    readonly createRole: string
    readonly alterRole: string
    readonly existsDatabase: {
        readonly sql: string
        readonly params: readonly unknown[]
    }
    readonly createDatabase: string
    readonly grantConnect: string
}

/** The exact statements that make a role and a database exist and converge the password. */
export const planServiceDatabaseQueries = (
    setup: ServiceDatabaseSetup
): ServiceDatabaseQueries => {
    const role = quoteIdentifier(setup.role)
    const database = quoteIdentifier(setup.database)
    const password = quoteLiteral(setup.password)
    return {
        existsRole: {
            sql: 'SELECT 1 FROM pg_roles WHERE rolname = $1',
            params: [setup.role],
        },
        createRole: `CREATE ROLE ${role} LOGIN PASSWORD ${password}`,
        alterRole: `ALTER ROLE ${role} WITH LOGIN PASSWORD ${password}`,
        existsDatabase: {
            sql: 'SELECT 1 FROM pg_database WHERE datname = $1',
            params: [setup.database],
        },
        createDatabase: `CREATE DATABASE ${database} OWNER ${role}`,
        grantConnect: `GRANT CONNECT ON DATABASE ${database} TO ${role}`,
    }
}

export type SqlClient = {
    query(
        sql: string,
        params?: readonly unknown[]
    ): Effect.Effect<{ readonly rows: readonly unknown[] }, unknown>
}

const tolerateDuplicate = (
    run: () => Effect.Effect<unknown, unknown>
): Effect.Effect<void, unknown> =>
    Effect.suspend(run).pipe(
        Effect.asVoid,
        Effect.catch((error: unknown) =>
            isDuplicate(error) ? Effect.void : Effect.fail(error)
        )
    )

/** Wrap a DynamicDatabaseClient as the Effect `SqlClient` `ensureServiceDatabase` consumes. */
export const sqlClientOf = (client: DynamicDatabaseClient): SqlClient => ({
    query: (sql, params) =>
        Effect.try({
            try: () =>
                client.client.unsafe<Record<string, unknown>>(sql, params),
            catch: (error) => error,
        }).pipe(
            Effect.flatten,
            Effect.map((rows) => ({ rows }))
        ),
})

/**
 * Open one scoped Effect admin client for `adminUrl`, run `run` and close every
 * PgClient scope on success, failure or interruption.
 */
export const withAdminSqlClient = <A, E>(
    adminUrl: string,
    label: string,
    run: (client: SqlClient) => Effect.Effect<A, E>
): Effect.Effect<A, E> =>
    Effect.acquireUseRelease(
        Effect.sync(
            () =>
                new DynamicDatabaseClient({
                    label,
                    sizing: POOL_SIZING,
                    resolveUrl: () => adminUrl,
                })
        ),
        (client) => run(sqlClientOf(client)),
        (client) => client.closeAll()
    )

/**
 * Converge one service's role and database.
 *
 * The role is created when absent and its password is ALWAYS re-applied, so a
 * rotated `SERVICE_DB_<SVC>_PASSWORD` wins on the next run. A duplicate-database
 * or duplicate-object error means a concurrent run won the race: that is success.
 */
export const ensureServiceDatabase = (
    client: SqlClient,
    setup: ServiceDatabaseSetup
): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
        const queries = planServiceDatabaseQueries(setup)
        const role = yield* client.query(
            queries.existsRole.sql,
            queries.existsRole.params
        )
        if (role.rows.length === 0)
            yield* tolerateDuplicate(() => client.query(queries.createRole))
        yield* tolerateDuplicate(() => client.query(queries.alterRole))
        const database = yield* client.query(
            queries.existsDatabase.sql,
            queries.existsDatabase.params
        )
        if (database.rows.length === 0)
            yield* tolerateDuplicate(() => client.query(queries.createDatabase))
        yield* tolerateDuplicate(() => client.query(queries.grantConnect))
    })

export type PlanServiceDatabaseBootstrapInput = {
    readonly selected: readonly PlatformServiceName[]
    readonly hasMigrations: (service: PlatformServiceName) => boolean
}

export type PlanServiceDatabaseBootstrapResult =
    | {
          readonly ok: true
          readonly services: PlatformServiceName[]
      }
    | {
          readonly ok: false
          readonly code:
              | 'UPGRADE_SERVICE_MIGRATION_MISSING'
              | 'UPGRADE_SERVICE_DB_NOT_READY'
          readonly service: PlatformServiceName
          readonly reason: string
      }

/**
 * Every database-owning service, in catalog order. A selected service that is
 * not split-ready or has no committed migration would boot against an incomplete
 * schema, so each is a refusal, not a skip.
 */
export const planServiceDatabaseBootstrap = (
    input: PlanServiceDatabaseBootstrapInput
): PlanServiceDatabaseBootstrapResult => {
    const services: PlatformServiceName[] = []
    for (const entry of PLATFORM_SERVICE_CATALOG) {
        if (!entry.database || !input.selected.includes(entry.name)) continue
        if (!isSplitReady(entry.name))
            return {
                ok: false,
                code: 'UPGRADE_SERVICE_DB_NOT_READY',
                service: entry.name,
                reason: `Service '${entry.name}' has a database baseline but is not marked split-ready; split-ready services are ${SPLIT_READY_SERVICES.join(', ')}.`,
            }
        if (!input.hasMigrations(entry.name))
            return {
                ok: false,
                code: 'UPGRADE_SERVICE_MIGRATION_MISSING',
                service: entry.name,
                reason: `Service '${entry.name}' is selected for a split database but has no committed migrations.`,
            }
        services.push(entry.name)
    }
    return { ok: true, services }
}

export type ServiceDatabaseProvisionerShape = {
    readonly selected: () => Effect.Effect<readonly DbService[]>
    /** The admin connection URL, or null when this node has no configuration or no URL. */
    readonly adminDatabaseUrl: () => Effect.Effect<string | null>
    readonly ensure: (service: DbService) => Effect.Effect<void, ServiceReleaseError>
    readonly migrate: (service: DbService) => Effect.Effect<void, ServiceReleaseError>
    /**
     * The service's own database URL resolved from env credentials.
     * Optional on the shape so existing test/stub provisioners stay valid.
     */
    readonly serviceDatabaseUrl?: (
        service: DbService
    ) => Effect.Effect<string, ServiceReleaseError>
    /**
     * Apply the global ops baseline (`GLOBAL_MIGRATIONS_DIR`) to the admin
     * database. Optional for the same reason as `platformDatabase`.
     */
    readonly migrateGlobalOpsBaseline?: (
        adminUrl: string
    ) => Effect.Effect<void, ServiceReleaseError>
    /**
     * Provision and migrate `platform_db` (role `platform`) unconditionally.
     * Optional on the shape so existing test/stub provisioners stay valid; the
     * live provisioner always implements it and `bootstrap()` calls it directly.
     */
    readonly platformDatabase?: () => Effect.Effect<void, ServiceReleaseError>
    readonly bootstrap: () => Effect.Effect<
        { readonly skipped: boolean; readonly services: readonly DbService[] },
        ServiceReleaseError
    >
}

class ServiceDatabaseProvisionerImpl implements ServiceDatabaseProvisionerShape {
    constructor(
        private readonly env: EnvService,
        private readonly nodeConfig: LocalNodeConfig['Service']
    ) {}

    /** Scoped Effect admin client boundary, overridable in tests without a server. */
    protected adminSql<A, E>(
        adminUrl: string,
        label: string,
        run: (client: SqlClient) => Effect.Effect<A, E>
    ): Effect.Effect<A, E> {
        return withAdminSqlClient(adminUrl, label, run)
    }

    /** Platform migrations use the same scoped client as service migrations. */
    protected migratePlatformDatabase(
        platformUrl: string
    ): Effect.Effect<void, ServiceReleaseError> {
        return migrateServiceDatabase('platform', platformUrl)
    }

    selected(): ReturnType<ServiceDatabaseProvisionerShape['selected']> {
        return Effect.sync(() => this.selectedNow())
    }

    adminDatabaseUrl(): ReturnType<
        ServiceDatabaseProvisionerShape['adminDatabaseUrl']
    > {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.nodeConfig
                .find()
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (row === null) return null
            return yield* Effect.try({
                try: () => this.adminUrlOf(row),
                catch: () => null,
            }).pipe(Effect.catch(() => Effect.succeed(null)))
        })
    }

    ensure(service: DbService): ReturnType<ServiceDatabaseProvisionerShape['ensure']> {
        return Effect.gen({ self: this }, function* () {
            const adminUrl = yield* this.adminUrlFor(service)

            const setup = yield* Effect.try({
                try: () =>
                    planServiceDatabaseSetup(
                        service,
                        this.serviceUrlOf(service)
                    ),
                catch: (error: unknown) =>
                    toServiceReleaseError(
                        error,
                        'UPGRADE_SERVICE_DB_SETUP_FAILED',
                        service
                    ),
            })

            yield* this.adminSql(adminUrl, `service-database:${service}`, (client) =>
                ensureServiceDatabase(client, setup)
            ).pipe(
                Effect.mapError((error: unknown) =>
                    toServiceReleaseError(
                        error,
                        'UPGRADE_SERVICE_DB_SETUP_FAILED',
                        service
                    )
                )
            )
        })
    }

    migrate(service: DbService): ReturnType<ServiceDatabaseProvisionerShape['migrate']> {
        return Effect.gen({ self: this }, function* () {
            const serviceUrl = yield* Effect.try({
                try: () => this.serviceUrlOf(service),
                catch: (error: unknown) =>
                    toServiceReleaseError(
                        error,
                        'UPGRADE_SERVICE_DB_SETUP_FAILED',
                        service
                    ),
            })
            yield* migrateServiceDatabase(service, serviceUrl)
        })
    }

    serviceDatabaseUrl(
        service: DbService
    ): Effect.Effect<string, ServiceReleaseError> {
        return Effect.gen({ self: this }, function* () {
            return yield* Effect.try({
                try: () => this.serviceUrlOf(service),
                catch: (error: unknown) =>
                    toServiceReleaseError(
                        error,
                        'UPGRADE_SERVICE_DB_SETUP_FAILED',
                        service
                    ),
            })
        })
    }

    migrateGlobalOpsBaseline(
        adminUrl: string
    ): Effect.Effect<void, ServiceReleaseError> {
        return Effect.acquireUseRelease(
            Effect.sync(
                () =>
                    new DynamicDatabaseClient({
                        label: 'global-ops-migrations',
                        sizing: POOL_SIZING,
                        resolveUrl: () => adminUrl,
                    })
            ),
            (client) =>
                Effect.suspend(() =>
                    applyGlobalMigrations(client.database, {
                        migrationsFolder: GLOBAL_MIGRATIONS_DIR,
                    })
                ).pipe(
                    Effect.asVoid,
                    Effect.mapError((error: unknown) =>
                        toServiceReleaseError(
                            error,
                            'UPGRADE_GLOBAL_MIGRATION_FAILED',
                            'global'
                        )
                    )
                ),
            (client) => client.closeAll()
        )
    }

    platformDatabase(): ReturnType<
        NonNullable<ServiceDatabaseProvisionerShape['platformDatabase']>
    > {
        return Effect.gen({ self: this }, function* () {
            const env = { ...process.env }
            const platformUrl = yield* Effect.try({
                try: () => resolvePlatformDbUrl(env, this.globalEnv()),
                catch: (error: unknown) =>
                    new ServiceReleaseError({
                        code: 'UPGRADE_PLATFORM_DB_PASSWORD_MISSING',
                        reason: messageOf(error),
                        service: 'platform',
                    }),
            })
            const adminUrl = yield* this.adminUrlFor('platform')
            const setup = yield* Effect.try({
                try: () => planServiceDatabaseSetup('platform', platformUrl),
                catch: (error: unknown) =>
                    toServiceReleaseError(
                        error,
                        'UPGRADE_PLATFORM_DB_SETUP_FAILED',
                        'platform'
                    ),
            })
            yield* this.adminSql(adminUrl, 'service-database:platform', (client) =>
                ensureServiceDatabase(client, setup)
            ).pipe(
                Effect.mapError((error: unknown) =>
                    toServiceReleaseError(
                        error,
                        'UPGRADE_PLATFORM_DB_SETUP_FAILED',
                        'platform'
                    )
                )
            )
            yield* this.migratePlatformDatabase(platformUrl)
        })
    }

    bootstrap(): ReturnType<ServiceDatabaseProvisionerShape['bootstrap']> {
        return Effect.gen({ self: this }, function* () {
            const selected = yield* this.selected()
            const plan = planServiceDatabaseBootstrap({
                selected,
                hasMigrations: hasServiceMigrations,
            })
            if (!plan.ok)
                return yield* Effect.fail(
                    new ServiceReleaseError({
                        code: plan.code,
                        reason: plan.reason,
                        service: plan.service,
                    })
                )

            const row = yield* this.nodeConfig.find().pipe(
                Effect.mapError(
                    (error) =>
                        new ServiceReleaseError({
                            code: 'UPGRADE_NODE_CONFIG_UNREADABLE',
                            reason: messageOf(error),
                        })
                )
            )
            if (row === null) return { skipped: true, services: [] }

            const services: DbService[] = []
            for (const name of plan.services) {
                const service = DB_SERVICES.find(
                    (candidate) => candidate === name
                )
                if (service === undefined)
                    return yield* Effect.fail(
                        new ServiceReleaseError({
                            code: 'UPGRADE_SERVICE_DB_NOT_SELECTED',
                            reason: `Service '${name}' is not a database service.`,
                            service: name,
                        })
                    )
                services.push(service)
            }

            for (const service of services) {
                yield* this.ensure(service)
                yield* this.migrate(service)
            }
            yield* this.platformDatabase()
            return { skipped: false, services }
        })
    }

    private selectedNow(): readonly DbService[] {
        const services: DbService[] = []
        const seen = new Set<DbService>()
        for (const entry of PLATFORM_SERVICE_CATALOG) {
            if (!entry.database) continue
            const service = DB_SERVICES.find(
                (candidate) => candidate === entry.name
            )
            if (service === undefined || seen.has(service)) continue
            services.push(service)
            seen.add(service)
        }
        // Every DB_SERVICES owner is mandatory; append any not present in the
        // catalog yet so a catalog/env rollout cannot silently skip one.
        for (const service of DB_SERVICES) {
            if (seen.has(service)) continue
            services.push(service)
            seen.add(service)
        }
        return services
    }

    /** The admin URL: the configured URL when present, else the managed server for a local database. */
    private adminUrlOf(row: NodeConfigRow): string | null {
        const url = row.databaseUrl?.trim()
        if (url !== undefined && url.length > 0) return url
        if (row.databaseProvisioning === 'local')
            return resolveManagedGlobalDbUrl(this.globalEnv())
        return null
    }

    /** Read the node config and derive the admin URL, failing closed with the same codes as `ensure`. */
    private adminUrlFor(
        service: string
    ): Effect.Effect<string, ServiceReleaseError> {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.nodeConfig.find().pipe(
                Effect.mapError(
                    (error) =>
                        new ServiceReleaseError({
                            code: 'UPGRADE_NODE_CONFIG_UNREADABLE',
                            reason: messageOf(error),
                            service,
                        })
                )
            )
            if (row === null)
                return yield* Effect.fail(
                    new ServiceReleaseError({
                        code: 'UPGRADE_DB_ADMIN_URL_MISSING',
                        reason: 'This node has no node configuration; set SETUP_DATABASE_URL to provision service databases.',
                        service,
                    })
                )

            const adminUrl = yield* Effect.try({
                try: () => this.adminUrlOf(row),
                catch: (error: unknown) =>
                    new ServiceReleaseError({
                        code: 'UPGRADE_DB_ADMIN_URL_MISSING',
                        reason: messageOf(error),
                        service,
                    }),
            })
            if (adminUrl === null)
                return yield* Effect.fail(
                    new ServiceReleaseError({
                        code: 'UPGRADE_DB_ADMIN_URL_MISSING',
                        reason: 'This node has no database URL; set SETUP_DATABASE_URL to provision service databases.',
                        service,
                    })
                )
            return adminUrl
        })
    }

    private globalEnv(): ManagedGlobalDbEnv {
        return {
            enabled: this.env.get('MANAGED_GLOBAL_DB_ENABLED'),
            url: this.env.get('MANAGED_GLOBAL_DB_URL'),
            host: this.env.get('MANAGED_GLOBAL_DB_HOST'),
            port: this.env.get('MANAGED_GLOBAL_DB_PORT'),
            user: this.env.get('MANAGED_GLOBAL_DB_USER'),
            password: this.env.get('MANAGED_GLOBAL_DB_PASSWORD'),
            name: this.env.get('MANAGED_GLOBAL_DB_NAME'),
            image: this.env.get('MANAGED_GLOBAL_DB_IMAGE'),
        }
    }

    private serviceUrlOf(service: DbService): string {
        try {
            return resolveServiceDbUrl(
                service,
                { ...process.env },
                this.globalEnv()
            )
        } catch (error: unknown) {
            throw new ServiceReleaseError({
                code: 'UPGRADE_SERVICE_DB_PASSWORD_MISSING',
                reason: messageOf(error),
                service,
            })
        }
    }
}

const mapMigrationError = (
    service: string,
    error: unknown
): ServiceReleaseError => {
    if (error instanceof ServiceMigrationsMissingError) {
        return new ServiceReleaseError({
            code:
                service === 'platform'
                    ? 'UPGRADE_PLATFORM_DB_MIGRATION_FAILED'
                    : 'UPGRADE_SERVICE_MIGRATION_MISSING',
            reason: messageOf(error),
            service,
        })
    }
    if (error instanceof MigrationFailedError) {
        return new ServiceReleaseError({
            code:
                service === 'platform'
                    ? 'UPGRADE_PLATFORM_DB_MIGRATION_FAILED'
                    : 'UPGRADE_SERVICE_DB_MIGRATION_FAILED',
            reason: messageOf(error),
            service,
        })
    }
    return toServiceReleaseError(
        error,
        service === 'platform'
            ? 'UPGRADE_PLATFORM_DB_MIGRATION_FAILED'
            : 'UPGRADE_SERVICE_DB_MIGRATION_FAILED',
        service
    )
}

const migrateServiceDatabase = (
    service: string,
    serviceUrl: string
): Effect.Effect<void, ServiceReleaseError> =>
    Effect.acquireUseRelease(
        Effect.sync(
            () =>
                new DynamicDatabaseClient({
                    label: `service-migrations:${service}`,
                    sizing: POOL_SIZING,
                    resolveUrl: () => serviceUrl,
                })
        ),
        (client) =>
            Effect.suspend(() => {
                try {
                    return applyServiceMigrations({
                        service,
                        db: client.database,
                    })
                } catch (error: unknown) {
                    return Effect.fail(error)
                }
            }).pipe(
                Effect.asVoid,
                Effect.mapError((error: unknown) =>
                    mapMigrationError(service, error)
                )
            ),
        (client) => client.closeAll()
    )

export class ServiceDatabaseProvisioner extends Context.Service<
    ServiceDatabaseProvisioner,
    ServiceDatabaseProvisionerShape
>()('orchestrator/ServiceDatabaseProvisioner') {
    static readonly live = ServiceDatabaseProvisionerImpl
}
