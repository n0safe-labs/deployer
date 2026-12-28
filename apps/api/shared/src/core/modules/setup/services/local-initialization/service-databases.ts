import { sql } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    DB_SERVICES,
    resolvePlatformDbUrl,
    resolveServiceDbUrl,
    type DbService,
} from '@deployer/env'

import {
    DynamicDatabaseClient,
    POOL_SIZING,
} from '../../../database/global/global-database-clients'
import { sqlStateOf } from '../../../database/migrations/global-migrations'
import { applyServiceMigrations } from '../../../database/migrations/service-migrations'

import type { ManagedServicesShape } from '../../../managed-services'
import type { GlobalDatabase } from '../../../database/global/global-database/global-database.service'

/** Flat env values the split database resolvers read. */
export type DatabaseEnv = Readonly<Record<string, string | undefined>>

export type ServiceDatabaseTarget = {
    readonly service: DbService | 'platform'
    readonly url: string
}

export type ServiceDatabasePlan = ServiceDatabaseTarget & {
    readonly role: string
    readonly database: string
    readonly password: string
}

type EnvSource = {
    readonly values?: object
}

const serviceEnvKeys = DB_SERVICES.flatMap((service) => {
    const prefix = `SERVICE_DB_${service.toUpperCase()}`
    return [`${prefix}_URL`, `${prefix}_PASSWORD`]
})

const SERVICE_URL_KEYS = [
    ...serviceEnvKeys,
    'PLATFORM_DB_URL',
    'PLATFORM_DB_PASSWORD',
] as const

/**
 * Read the split database credentials from the app env, with `process.env`
 * fallback for the per-service URL/password keys the env schema does not list.
 */
export function databaseEnvOf(source: EnvSource): DatabaseEnv {
    const record: Record<string, string | undefined> = {}
    for (const [key, value] of Object.entries(source.values ?? {})) {
        if (typeof value === 'string' && value.length > 0) record[key] = value
    }
    for (const key of SERVICE_URL_KEYS) {
        if (record[key] !== undefined) continue
        const fromProcess = process.env[key]
        if (fromProcess !== undefined && fromProcess.length > 0)
            record[key] = fromProcess
    }
    return record
}

/**
 * Resolve every split database URL (the five services plus `platform_db`).
 * Missing credentials fail here, before any connection is opened: no defaults.
 */
export function resolveServiceDatabaseTargets(
    env: DatabaseEnv,
    managed: ManagedServicesShape
): readonly ServiceDatabaseTarget[] {
    const global = managed.configFor('globalDb')
    return [
        ...DB_SERVICES.map((service) => ({
            service,
            url: resolveServiceDbUrl(service, env, global),
        })),
        { service: 'platform' as const, url: resolvePlatformDbUrl(env, global) },
    ]
}

/** The identity service's own database URL, resolved the same way as every split service. */
export function resolveIdentityDatabaseUrl(
    env: DatabaseEnv,
    managed: ManagedServicesShape
): string {
    return resolveServiceDbUrl('identity', env, managed.configFor('globalDb'))
}

const quoteIdentifier = (value: string): string =>
    `"${value.replaceAll('"', '""')}"`

const quoteLiteral = (value: string): string => {
    if (value.includes('\u0000'))
        throw new Error('A SQL string literal cannot contain a NUL byte.')
    return `'${value.replaceAll("'", "''")}'`
}

const planServiceDatabase = (
    service: ServiceDatabaseTarget['service'],
    url: string
): ServiceDatabasePlan => {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        throw new Error(
            `Service '${service}' database URL is not a valid URL.`
        )
    }
    const role = decodeURIComponent(parsed.username)
    const password = decodeURIComponent(parsed.password)
    const database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
    if (role.length === 0)
        throw new Error(`Service '${service}' database URL has no user.`)
    if (password.length === 0)
        throw new Error(`Service '${service}' database URL has no password.`)
    if (database.length === 0 || database.includes('/'))
        throw new Error(`Service '${service}' database URL has no database name.`)
    return { service, url, role, database, password }
}

const DUPLICATE_SQLSTATES = new Set(['42P04', '42710', '42P07'])

const isDuplicate = (error: unknown): boolean => {
    const state = sqlStateOf(error)
    return state !== null && DUPLICATE_SQLSTATES.has(state)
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

const ensureRoleAndDatabase = (
    db: GlobalDatabase,
    plan: ServiceDatabasePlan
): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
        const role = quoteIdentifier(plan.role)
        const database = quoteIdentifier(plan.database)
        const password = quoteLiteral(plan.password)
        const roleRows = yield* db.execute<{ readonly exists?: unknown }>(
            sql`SELECT 1 AS exists FROM pg_roles WHERE rolname = ${plan.role}`,
            'objects'
        )
        if (roleRows.length === 0)
            yield* tolerateDuplicate(() =>
                db.execute(
                    sql.raw(`CREATE ROLE ${role} LOGIN PASSWORD ${password}`),
                    'objects'
                )
            )
        yield* tolerateDuplicate(() =>
            db.execute(
                sql.raw(`ALTER ROLE ${role} WITH LOGIN PASSWORD ${password}`),
                'objects'
            )
        )
        const databaseRows = yield* db.execute<{ readonly exists?: unknown }>(
            sql`SELECT 1 AS exists FROM pg_database WHERE datname = ${plan.database}`,
            'objects'
        )
        if (databaseRows.length === 0)
            yield* tolerateDuplicate(() =>
                db.execute(
                    sql.raw(`CREATE DATABASE ${database} OWNER ${role}`),
                    'objects'
                )
            )
        yield* tolerateDuplicate(() =>
            db.execute(
                sql.raw(`GRANT CONNECT ON DATABASE ${database} TO ${role}`),
                'objects'
            )
        )
    })

const messageOf = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

/**
 * Converge the role/database of all five services plus `platform_db` on the
 * admin server, then apply each one's committed migrations. Idempotent: roles,
 * databases and grants tolerate duplicates and migrations re-read the journal.
 */
export function provisionServiceDatabases(input: {
    readonly adminUrl: string
    readonly env: DatabaseEnv
    readonly managed: ManagedServicesShape
    readonly log?: (line: string) => Effect.Effect<void>
}): Effect.Effect<{ readonly identityUrl: string }, Error> {
    return Effect.gen(function* () {
        const log = input.log ?? (() => Effect.void)
        const targets = yield* Effect.try({
            try: () => resolveServiceDatabaseTargets(input.env, input.managed),
            catch: (cause) =>
                cause instanceof Error ? cause : new Error(messageOf(cause)),
        })
        const plans = yield* Effect.try({
            try: () =>
                targets.map((target) =>
                    planServiceDatabase(target.service, target.url)
                ),
            catch: (cause) =>
                cause instanceof Error ? cause : new Error(messageOf(cause)),
        })
        const identity = targets.find((target) => target.service === 'identity')
        if (identity === undefined)
            return yield* Effect.fail(
                new Error('Identity database target was not resolved.')
            )

        yield* Effect.acquireUseRelease(
            Effect.sync(
                () =>
                    new DynamicDatabaseClient({
                        label: 'setup-service-databases',
                        sizing: POOL_SIZING,
                        resolveUrl: () => input.adminUrl,
                    })
            ),
            (admin) =>
                Effect.forEach(
                    plans,
                    (plan) =>
                        Effect.gen(function* () {
                            yield* log(
                                `▸ Converging ${plan.service} role/database (${plan.database})…`
                            )
                            yield* ensureRoleAndDatabase(
                                admin.database,
                                plan
                            )
                            yield* log(
                                `▸ Applying ${plan.service} migrations…`
                            )
                            yield* Effect.acquireUseRelease(
                                Effect.sync(
                                    () =>
                                        new DynamicDatabaseClient({
                                            label: `setup-migrations:${plan.service}`,
                                            sizing: POOL_SIZING,
                                            resolveUrl: () => plan.url,
                                        })
                                ),
                                (client) =>
                                    applyServiceMigrations({
                                        service: plan.service,
                                        db: client.database,
                                    }).pipe(Effect.asVoid),
                                (client) => client.closeAll()
                            )
                            yield* log(`  ✅ ${plan.service} database ready`)
                        }),
                    { discard: true }
                ).pipe(
                    Effect.mapError(
                        (cause) =>
                            new Error(
                                `Could not provision or migrate split service databases: ${messageOf(cause)}`
                            )
                    )
                ),
            (admin) => admin.closeAll()
        )
        return { identityUrl: identity.url }
    })
}
