/**
 * Cross-service READ access over `postgres_fdw`.
 *
 * A split service owns its database and can only read its own tables. Tables it
 * needs but does not write are shared by ownership (`SHARED_TABLES`): the reader
 * gets a foreign server pointing at the owner's database and a foreign table per
 * shared table. Writes are never mapped (`updatable 'false'`).
 *
 * Planning is pure: the caller passes the registry, the split set and the target
 * database names, and gets the exact statements. Only `convergeForeignTables`
 * opens pools, and it never logs a URL or a password.
 *
 * Order per owner: extension/server/user mapping (reader DB) → remote SELECT
 * (owner DB) → local relkind pre-check → IMPORT (reader DB) → local SELECT
 * (reader DB). `IMPORT FOREIGN SCHEMA` makes the executing role the foreign
 * table's owner, so the service role needs its own local GRANT.
 */
import { Pool } from 'pg'

import { DB_SERVICES, serviceDbName, type DbService } from '@deployer/env'
import type { SharedTable, TableOwner } from '@deployer/schema'

import {
    describe,
    quoteIdentifier,
    quoteLiteral,
    ServiceReleaseError,
    type ServiceDatabaseSetup,
} from './service-database'

const isDbService = (owner: TableOwner): owner is DbService =>
    DB_SERVICES.some((service) => service === owner)

export type ForeignTablePlan = {
    readonly owner: TableOwner
    readonly database: string
    readonly tables: readonly string[]
}

export type PlanForeignTablesResult =
    | { readonly ok: true; readonly imports: readonly ForeignTablePlan[] }
    | {
          readonly ok: false
          readonly code: 'FOREIGN_TABLE_LOCAL_CONFLICT'
          readonly table: string
          readonly reason: string
      }

/**
 * The foreign tables `service` must import, grouped by the database that holds
 * them.
 *
 * Only shared entries the service may READ and does not WRITE are imported. A
 * writer that is not a database service (`bff`, `platform`) never gets a
 * `<owner>_db`; its tables stay in the global database. A planned table that
 * already exists locally is a refusal: importing over it would shadow a real
 * relation.
 */
export const planForeignTables = (
    service: TableOwner,
    sharedTables: readonly SharedTable[],
    split: ReadonlySet<string>,
    options: {
        readonly globalDatabase: string
        readonly localTables?: readonly string[]
        readonly ownedTables?: readonly string[]
    }
): PlanForeignTablesResult => {
    const local = new Set(options.localTables ?? [])
    const owned = new Set(options.ownedTables ?? [])
    const byOwner = new Map<TableOwner, Set<string>>()

    for (const entry of sharedTables) {
        // A service never imports a table it owns: it is already local.
        if (entry.writer === service) continue
        if (!entry.readers.includes(service)) continue
        if (owned.has(entry.table) || local.has(entry.table))
            return {
                ok: false,
                code: 'FOREIGN_TABLE_LOCAL_CONFLICT',
                table: entry.table,
                reason: `Table '${entry.table}' is declared shared for '${service}' but already exists in '${service}'s own database; refusing to shadow a local relation.`,
            }
        const tables = byOwner.get(entry.writer) ?? new Set<string>()
        tables.add(entry.table)
        byOwner.set(entry.writer, tables)
    }

    const imports = [...byOwner.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(
            ([owner, tables]): ForeignTablePlan => ({
                owner,
                database:
                    isDbService(owner) && split.has(owner)
                        ? serviceDbName(owner)
                        : options.globalDatabase,
                tables: [...tables].sort(),
            })
        )
    return { ok: true, imports }
}

/** Stable name of the foreign server that reaches `owner`'s database. */
export const foreignServerName = (owner: TableOwner): string => `fdw_${owner}`

export type ForeignServerPlanInput = {
    readonly server: string
    readonly host: string
    readonly port: string | number
    readonly database: string
    readonly role: string
    readonly password: string
}

/**
 * The statements that make a foreign server and the reader's user mapping
 * exist and converge. Both are re-applied every run, so a rotated password or a
 * moved host wins.
 *
 * The password appears ONLY in the returned DDL; it is never part of a plan
 * object the caller could log or throw.
 */
export const planForeignServerQueries = (
    input: ForeignServerPlanInput
): readonly string[] => {
    const server = quoteIdentifier(input.server)
    const role = quoteIdentifier(input.role)
    const roleLiteral = quoteLiteral(input.role)
    const password = quoteLiteral(input.password)
    const host = quoteLiteral(input.host)
    const port = quoteLiteral(String(input.port))
    const database = quoteLiteral(input.database)
    return [
        'CREATE EXTENSION IF NOT EXISTS postgres_fdw',
        `CREATE SERVER IF NOT EXISTS ${server} FOREIGN DATA WRAPPER postgres_fdw OPTIONS (updatable 'false', use_remote_estimate 'true', host ${host}, port ${port}, dbname ${database})`,
        `ALTER SERVER ${server} OPTIONS (SET updatable 'false', SET use_remote_estimate 'true', SET host ${host}, SET port ${port}, SET dbname ${database})`,
        `CREATE USER MAPPING IF NOT EXISTS FOR ${role} SERVER ${server} OPTIONS (user ${roleLiteral}, password ${password})`,
        `ALTER USER MAPPING FOR ${role} SERVER ${server} OPTIONS (SET user ${roleLiteral}, SET password ${password})`,
    ]
}

const selectGrants = (
    role: string,
    tables: readonly string[]
): readonly string[] => {
    if (tables.length === 0) return []
    const quotedRole = quoteIdentifier(role)
    return [
        `GRANT USAGE ON SCHEMA public TO ${quotedRole}`,
        `GRANT SELECT ON TABLE ${tables
            .map((table) => `public.${quoteIdentifier(table)}`)
            .join(', ')} TO ${quotedRole}`,
    ]
}

/** Remote side: the reader role may connect as itself and SELECT the tables. */
export const planRemoteSelectGrant = (input: {
    readonly role: string
    readonly tables: readonly string[]
}): readonly string[] => selectGrants(input.role, input.tables)

/** Local side: the imported foreign tables are owned by the importer (admin). */
export const planLocalSelectGrant = (input: {
    readonly role: string
    readonly tables: readonly string[]
}): readonly string[] => selectGrants(input.role, input.tables)

/** The one statement that materializes the missing foreign tables. */
export const planImportForeignSchema = (input: {
    readonly server: string
    readonly tables: readonly string[]
}): string =>
    `IMPORT FOREIGN SCHEMA public LIMIT TO (${input.tables
        .map((table) => quoteIdentifier(table))
        .join(', ')}) FROM SERVER ${quoteIdentifier(input.server)} INTO public`

/** Replace only the database in a URL; credentials and query are preserved. */
export const databaseUrlFor = (url: string, database: string): string => {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        throw new Error('The database URL is not a valid URL.')
    }
    parsed.pathname = `/${encodeURIComponent(database)}`
    return parsed.toString()
}

/** The database name an admin URL points at. Throws without echoing the URL. */
export const globalDatabaseOf = (url: string): string => {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        throw new Error('The database URL is not a valid URL.')
    }
    const database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
    if (database.length === 0 || database.includes('/'))
        throw new Error('The database URL names no database.')
    return database
}

export type ConvergeForeignTablesInput = {
    readonly adminUrl: string
    readonly service: DbService
    /** The reader's OWN role and password: the foreign server connects as it. */
    readonly reader: ServiceDatabaseSetup
    readonly plans: readonly ForeignTablePlan[]
    /** Defaults to the split service's own database (`<service>_db`). */
    readonly readerDatabase?: string
}

const RELKIND_QUERY =
    "SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = $1"

const serverPartsOf = (url: string): { host: string; port: string } => {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        throw new Error('The admin database URL is not a valid URL.')
    }
    return {
        host: parsed.hostname,
        port: parsed.port === '' ? '5432' : parsed.port,
    }
}

/**
 * Converge every planned foreign server and import on a real server.
 *
 * `adminUrl` is the provisioning superuser: creating a `postgres_fdw` server and
 * importing a foreign schema need it, and `IMPORT` makes the admin the local
 * foreign table's owner, which is why the service role gets an explicit local
 * GRANT. Pools are per database and closed in `finally`.
 */
export const convergeForeignTables = async (
    input: ConvergeForeignTablesInput
): Promise<void> => {
    if (input.plans.length === 0) return
    const readerDatabase = input.readerDatabase ?? serviceDbName(input.service)
    const { host, port } = serverPartsOf(input.adminUrl)

    const pools = new Map<string, Pool>()
    const poolOf = (database: string): Pool => {
        const cached = pools.get(database)
        if (cached !== undefined) return cached
        const pool = new Pool({
            connectionString: databaseUrlFor(input.adminUrl, database),
        })
        pools.set(database, pool)
        return pool
    }

    try {
        const reader = poolOf(readerDatabase)
        const superuser = await reader.query(
            'SELECT rolsuper FROM pg_roles WHERE rolname = current_user'
        )
        const row = superuser.rows[0] as
            | { readonly rolsuper?: unknown }
            | undefined
        if (row?.rolsuper !== true)
            throw new ServiceReleaseError({
                code: 'UPGRADE_SERVICE_DB_FDW_NOT_SUPERUSER',
                reason: "Creating a postgres_fdw server requires a superuser admin connection; the admin URL's role is not a superuser.",
                service: input.service,
            })

        // `IMPORT FOREIGN SCHEMA` runs as the admin connection, so the admin
        // role needs its own user mapping too. It never reaches a caller.
        const admin = new URL(input.adminUrl)
        const adminUser = decodeURIComponent(admin.username)
        const adminPassword = decodeURIComponent(admin.password)

        for (const plan of input.plans) {
            const server = foreignServerName(plan.owner)
            for (const sql of planForeignServerQueries({
                server,
                host,
                port,
                database: plan.database,
                role: input.reader.role,
                password: input.reader.password,
            }))
                await reader.query(sql)
            await reader.query(
                `CREATE USER MAPPING IF NOT EXISTS FOR CURRENT_USER SERVER ${quoteIdentifier(server)} OPTIONS (user ${quoteLiteral(adminUser)}, password ${quoteLiteral(adminPassword)})`
            )

            for (const sql of planRemoteSelectGrant({
                role: input.reader.role,
                tables: plan.tables,
            }))
                await poolOf(plan.database).query(sql)

            const missing: string[] = []
            for (const table of plan.tables) {
                const found = (await reader.query(RELKIND_QUERY, [table]))
                    .rows[0] as
                    | { readonly relkind?: unknown }
                    | undefined
                const relkind = found?.relkind
                if (relkind === 'f') continue
                if (relkind !== undefined)
                    throw new ServiceReleaseError({
                        code: 'FOREIGN_TABLE_LOCAL_CONFLICT',
                        reason: `Table '${table}' already exists in '${readerDatabase}' and is not a foreign table; refusing to import over it.`,
                        service: input.service,
                    })
                missing.push(table)
            }

            if (missing.length > 0)
                await reader.query(
                    planImportForeignSchema({ server, tables: missing })
                )

            for (const sql of planLocalSelectGrant({
                role: input.reader.role,
                tables: plan.tables,
            }))
                await reader.query(sql)
        }
    } catch (error: unknown) {
        if (error instanceof ServiceReleaseError) throw error
        throw new ServiceReleaseError({
            code: 'UPGRADE_SERVICE_DB_FDW_FAILED',
            reason: describe(error),
            service: input.service,
        })
    } finally {
        await Promise.allSettled([...pools.values()].map((pool) => pool.end()))
    }
}
