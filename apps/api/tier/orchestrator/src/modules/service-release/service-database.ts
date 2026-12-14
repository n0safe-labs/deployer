import { drizzle } from 'drizzle-orm/node-postgres'
import { Context, Effect } from 'effect'
import { Pool } from 'pg'

import {
    DB_SERVICES,
    SPLIT_READY_SERVICES,
    isSplitReady,
    resolveManagedGlobalDbUrl,
    resolveServiceDbUrl,
    splitServiceNames,
} from '@deployer/env'
import type { DbService, ManagedGlobalDbEnv } from '@deployer/env'
import type { NodeConfigRow } from '@deployer/node-state'
import {
    PLATFORM_SERVICE_CATALOG,
    type PlatformServiceName,
} from '@deployer/release'
import { hasServiceMigrations, SHARED_TABLES } from '@deployer/schema'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import {
    applyServiceMigrations,
    ServiceMigrationsMissingError,
} from '@deployer/shared/core/modules/database/migrations/service-migrations'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    convergeForeignTables,
    globalDatabaseOf,
    planForeignTables,
} from './service-database-fdw'

/**
 * Database-per-service setup: create a service's role and database on the global
 * server, then apply that service's own migrations.
 *
 * The SQL planning is pure and exported, so the quoting, the statements and the
 * bootstrap refusal are testable without a server. Only `live` opens a `Pool`, and
 * it never logs a connection string or a password.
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

const sqlStateOf = (error: unknown): string | null => {
    if (typeof error !== 'object' || error === null) return null
    const code = (error as { readonly code?: unknown }).code
    return typeof code === 'string' ? code : null
}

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
    service: DbService,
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
    ): Promise<{ rows: readonly unknown[] }>
}

const tolerateDuplicate = async (
    run: () => Promise<{ rows: readonly unknown[] }>
): Promise<void> => {
    try {
        await run()
    } catch (error: unknown) {
        if (!isDuplicate(error)) throw error
    }
}

/**
 * Converge one service's role and database.
 *
 * The role is created when absent and its password is ALWAYS re-applied, so a
 * rotated `SERVICE_DB_<SVC>_PASSWORD` wins on the next run. A duplicate-database
 * or duplicate-object error means a concurrent run won the race: that is success.
 */
export const ensureServiceDatabase = async (
    client: SqlClient,
    setup: ServiceDatabaseSetup
): Promise<void> => {
    const queries = planServiceDatabaseQueries(setup)
    const role = await client.query(
        queries.existsRole.sql,
        queries.existsRole.params
    )
    if (role.rows.length === 0)
        await tolerateDuplicate(() => client.query(queries.createRole))
    await tolerateDuplicate(() => client.query(queries.alterRole))
    const database = await client.query(
        queries.existsDatabase.sql,
        queries.existsDatabase.params
    )
    if (database.rows.length === 0)
        await tolerateDuplicate(() => client.query(queries.createDatabase))
    await tolerateDuplicate(() => client.query(queries.grantConnect))
}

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
 * The database owners among the selected services, in catalog order. A selected
 * service that is not split-ready (platform tables / BFF sessions still shared)
 * or has no committed migration would boot against an empty schema, so that is
 * a refusal, not a skip.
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
                reason: `Service '${entry.name}' has a database baseline but its split path is not ready: it still reads or writes platform tables or identity's session tables. Only ${SPLIT_READY_SERVICES.join(', ')} may be selected until the platform database/client exists.`,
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
     * Converge cross-service READ access over `postgres_fdw` for every split
     * service. A no-op when nothing needs importing.
     */
    readonly foreignTables: () => Effect.Effect<void, ServiceReleaseError>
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

            yield* Effect.tryPromise({
                try: () => ensureWithAdminPool(adminUrl, setup),
                catch: (error: unknown) =>
                    toServiceReleaseError(
                        error,
                        'UPGRADE_SERVICE_DB_SETUP_FAILED',
                        service
                    ),
            })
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
            yield* Effect.tryPromise({
                try: () => migrateServiceDatabase(service, serviceUrl),
                catch: (error: unknown) =>
                    error instanceof ServiceMigrationsMissingError
                        ? new ServiceReleaseError({
                              code: 'UPGRADE_SERVICE_MIGRATION_MISSING',
                              reason: messageOf(error),
                              service,
                          })
                        : toServiceReleaseError(
                              error,
                              'UPGRADE_SERVICE_DB_MIGRATION_FAILED',
                              service
                          ),
            })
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

            const done: {
                skipped: boolean
                services: readonly DbService[]
            } = { skipped: false, services: [] }
            if (plan.services.length === 0) return done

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
            // Only after every split database exists and is migrated: health is
            // migrated before the owner databases it reads are created.
            yield* this.foreignTables()
            return { skipped: false, services }
        })
    }

    foreignTables(): ReturnType<ServiceDatabaseProvisionerShape['foreignTables']> {
        return Effect.gen({ self: this }, function* () {
            const selected = yield* this.selected()
            if (selected.length === 0) return

            const adminUrl = yield* this.adminDatabaseUrl()
            if (adminUrl === null)
                return yield* Effect.fail(
                    new ServiceReleaseError({
                        code: 'UPGRADE_DB_ADMIN_URL_MISSING',
                        reason: 'This node has no database URL; set SETUP_DATABASE_URL to provision cross-service reads.',
                    })
                )

            const globalDatabase = yield* Effect.try({
                try: () => globalDatabaseOf(adminUrl),
                catch: (error: unknown) =>
                    new ServiceReleaseError({
                        code: 'UPGRADE_SERVICE_DB_FDW_FAILED',
                        reason: messageOf(error),
                    }),
            })
            const split = new Set<string>(selected)
            for (const service of selected) {
                const plan = planForeignTables(service, SHARED_TABLES, split, {
                    globalDatabase,
                })
                if (!plan.ok)
                    return yield* Effect.fail(
                        new ServiceReleaseError({
                            code: plan.code,
                            reason: plan.reason,
                            service,
                        })
                    )
                if (plan.imports.length === 0) continue

                const reader = yield* Effect.try({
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
                yield* Effect.tryPromise({
                    try: () =>
                        convergeForeignTables({
                            adminUrl,
                            service,
                            reader,
                            plans: plan.imports,
                        }),
                    catch: (error: unknown) =>
                        toServiceReleaseError(
                            error,
                            'UPGRADE_SERVICE_DB_FDW_FAILED',
                            service
                        ),
                })
            }
        })
    }

    private selectedNow(): readonly DbService[] {
        const split = new Set<string>(splitServiceNames({ ...process.env }))
        const services: DbService[] = []
        for (const entry of PLATFORM_SERVICE_CATALOG) {
            if (!entry.database || !split.has(entry.name)) continue
            const service = DB_SERVICES.find(
                (candidate) => candidate === entry.name
            )
            if (service !== undefined) services.push(service)
        }
        return services
    }

    /** The admin URL: the managed server for a local database, the configured URL otherwise. */
    private adminUrlOf(row: NodeConfigRow): string | null {
        if (row.databaseProvisioning === 'local')
            return resolveManagedGlobalDbUrl(this.globalEnv())
        const url = row.databaseUrl?.trim()
        return url === undefined || url.length === 0 ? null : url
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

const ensureWithAdminPool = async (
    adminUrl: string,
    setup: ServiceDatabaseSetup
): Promise<void> => {
    const pool = new Pool({ connectionString: adminUrl })
    try {
        const client: SqlClient = {
            query: async (sql, params) => {
                const result = await pool.query(
                    sql,
                    params === undefined ? undefined : [...params]
                )
                return { rows: result.rows }
            },
        }
        await ensureServiceDatabase(client, setup)
    } finally {
        await pool.end()
    }
}

const migrateServiceDatabase = async (
    service: DbService,
    serviceUrl: string
): Promise<void> => {
    const pool = new Pool({ connectionString: serviceUrl })
    try {
        const db = drizzle({ client: pool })
        await applyServiceMigrations({ service, db, pool })
    } finally {
        await pool.end()
    }
}

export class ServiceDatabaseProvisioner extends Context.Service<
    ServiceDatabaseProvisioner,
    ServiceDatabaseProvisionerShape
>()('orchestrator/ServiceDatabaseProvisioner') {
    static readonly live = ServiceDatabaseProvisionerImpl
}
