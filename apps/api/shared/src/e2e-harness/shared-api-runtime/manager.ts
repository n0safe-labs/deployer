import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Logger, type INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import Dockerode from 'dockerode'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { Wait } from 'testcontainers'

import { DB_SERVICES } from '@deployer/env'
import { getMockEnv } from '@deployer/env/mock'
import {
    GLOBAL_MIGRATIONS_DIR,
    listServiceMigrations,
} from '@deployer/schema'

import {
    GlobalDatabasePool,
    type GlobalDatabasePoolShape,
} from '../../core/modules/database/global/global-database.module'
import {
    DynamicDatabaseClient,
    POOL_SIZING,
} from '../../core/modules/database/global/global-database-clients'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '../../core/modules/database/global/global-database/global-database.service'
import {
    applyGlobalMigrations,
    sqlStateOf,
} from '../../core/modules/database/migrations/global-migrations'
import { splitSqlStatements } from '../../core/modules/database/migrations/sql-statements'
import {
    TraefikFileSystemService,
    type TraefikFileSystemShape,
} from '../../core/modules/traefik/services/traefik-file-system/traefik-file-system.service'
import { containerHttpEdge, mountHttpEdge } from '../../server/http-edge/http-edge'

import {
    DEFAULT_SHARED_RUNTIME_KEY,
    SHARED_POSTGRES_CONNECTION_URI_ENV,
    resolveSharedRuntimeMaxConcurrency,
    type SharedApiRuntime,
    type SharedApiRuntimeOptions,
    type SharedRuntimeDatabaseContext,
    type SharedPostgresContainerHandle,
    type RuntimeTestDatabase,
    type SharedRuntimeNestAppInitContext,
    type SharedRuntimePlugin,
} from './types'
import {
    createRuntimeTestDatabase,
    runTestPgQuery,
} from './test-pg-client'

import type { AddressInfo } from 'node:net'

import type { EnvService } from '../../config/env/env.module'
import type { ManagedServicesShape } from '../../core/modules/managed-services'
import type { NodeConfigSnapshotShape } from '../../core/modules/node-state/node-config.snapshot'

const SHARED_RUNTIME_LOG_ENV = 'E2E_SHARED_RUNTIME_LOGS'
/** When set, a compile timeout writes the whole provider graph here (JSON), to find a cycle or a stuck factory offline. */
const PROVIDER_GRAPH_DUMP_ENV = 'E2E_PROVIDER_GRAPH_DUMP'

class ExternalSharedPostgresContainerHandle implements SharedPostgresContainerHandle {
    public constructor(private readonly connectionUri: string) {}

    public getConnectionUri(): string {
        return this.connectionUri
    }

    public async stop(): Promise<void> {
        // External container lifecycle is managed by global Vitest setup.
    }
}

function isTruthyEnv(value: string | undefined): boolean {
    if (!value) return false
    const normalized = value.trim().toLowerCase()
    return (
        normalized === '1' ||
        normalized === 'true' ||
        normalized === 'yes' ||
        normalized === 'on'
    )
}

function isSharedRuntimeLoggingEnabled(): boolean {
    return isTruthyEnv(process.env[SHARED_RUNTIME_LOG_ENV])
}

function logStep(message: string): void {
    if (!isSharedRuntimeLoggingEnabled()) return
    const now = new Date().toISOString()
    console.log(`[e2e-runtime ${now}] ${message}`)
}

function describeActiveHandles(): string {
    const handles =
        (
            process as typeof process & {
                _getActiveHandles?: () => unknown[]
            }
        )._getActiveHandles?.() ?? []

    if (handles.length === 0) {
        return 'none'
    }

    return handles
        .map((handle) => {
            const typed = handle as {
                constructor?: { name?: string }
                hasRef?: () => boolean
            }
            const name = typed.constructor?.name ?? 'unknown'
            const ref =
                typeof typed.hasRef === 'function'
                    ? ` ref=${String(typed.hasRef())}`
                    : ''
            return `${name}${ref}`
        })
        .join(', ')
}

async function withWatchdog<T>(
    stepLabel: string,
    timeoutMs: number,
    action: () => Promise<T>,
    describePending?: () => string
): Promise<T> {
    const startedAt = Date.now()

    const interval = setInterval(() => {
        const elapsed = Date.now() - startedAt
        logStep(
            `${stepLabel} still running after ${String(elapsed)}ms | active handles: ${describeActiveHandles()}`
        )
    }, 5_000)

    const timeout = setTimeout(() => {
        logStep(
            `${stepLabel} timeout after ${String(timeoutMs)}ms | active handles: ${describeActiveHandles()}`
        )
    }, timeoutMs)

    const race: { timer?: ReturnType<typeof setTimeout> } = {}

    try {
        return await Promise.race([
            action(),
            new Promise<T>((_, reject) => {
                race.timer = setTimeout(() => {
                    reject(
                        new Error(
                            `${stepLabel} exceeded ${String(timeoutMs)}ms (active handles: ${describeActiveHandles()})${describePending === undefined ? '' : ` | ${describePending()}`}`
                        )
                    )
                }, timeoutMs)
            }),
        ])
    } finally {
        clearInterval(interval)
        clearTimeout(timeout)
        clearTimeout(race.timer)
    }
}

/**
 * The providers Nest has not finished instantiating: when `compile()` hangs, this names the one it is waiting on (a
 * factory that never settles, a cycle between factories) instead of leaving a bare timeout.
 */
function describeUnresolvedProviders(builder: unknown): string {
    type Wrapper = {
        isResolved?: boolean
        inject?: unknown[] | null
        metatype?: unknown
        name?: unknown
        getInstanceByContextId?: (context: {
            id: number
        }) => { isResolved?: boolean; isPending?: boolean } | undefined
    }
    type ModuleLike = {
        metatype?: { name?: string }
        providers: Map<unknown, Wrapper>
        controllers: Map<unknown, Wrapper>
        injectables: Map<unknown, Wrapper>
    }
    const tokenName = (token: unknown): string => {
        const entry = (token as { token?: unknown } | undefined)?.token ?? token
        return typeof entry === 'function' ? entry.name : String(entry)
    }
    const container = (
        builder as {
            container?: { getModules?: () => Map<string, ModuleLike> }
        } | null
    )?.container
    const modules = container?.getModules?.()
    if (modules === undefined) return 'unresolved providers: unavailable'
    const graph: Record<string, string[]> = {}
    let unresolved = 0
    let total = 0
    for (const module of modules.values()) {
        for (const [kind, wrappers] of [
            ['provider', module.providers],
            ['controller', module.controllers],
            ['injectable', module.injectables],
        ] as const) {
            for (const [token, wrapper] of wrappers) {
                total += 1
                const resolved = wrapper.getInstanceByContextId?.({
                    id: 1,
                })?.isResolved
                if (resolved === false) unresolved += 1
                let deps: unknown[] = wrapper.inject ?? []
                if (wrapper.inject === null || wrapper.inject === undefined) {
                    const target = wrapper.metatype as object | undefined
                    const types: unknown[] =
                        typeof target === 'function'
                            ? ((Reflect.getMetadata(
                                  'design:paramtypes',
                                  target
                              ) as unknown[] | undefined) ?? [])
                            : []
                    const selfs =
                        typeof target === 'function'
                            ? ((Reflect.getMetadata(
                                  'self:paramtypes',
                                  target
                              ) as
                                  | { index: number; param: unknown }[]
                                  | undefined) ?? [])
                            : []
                    deps = types.map(
                        (type, index) =>
                            selfs.find((self) => self.index === index)?.param ??
                            type
                    )
                }
                graph[
                    `${module.metatype?.name ?? 'module'}:${kind}:${tokenName(token)}${resolved === false ? '[unresolved]' : ''}`
                ] = deps.map(tokenName)
            }
        }
    }
    const dump = process.env[PROVIDER_GRAPH_DUMP_ENV]
    if (dump !== undefined && dump !== '')
        writeFileSync(dump, JSON.stringify(graph, null, 1))
    return `unresolved (${String(unresolved)} of ${String(total)} across ${String(modules.size)} modules)${dump === undefined ? '' : `; graph written to ${dump}`}`
}

function normalizeError(error: unknown): Error {
    if (error instanceof Error) {
        return error
    }

    return new Error(String(error))
}

function buildBootstrapAsyncFailure(errors: Error[]): Error {
    const details = errors
        .map((error, index) => `${String(index + 1)}. ${error.message}`)
        .join(' | ')

    return new Error(
        `shared-api-runtime bootstrap detected async failure(s): ${details}`
    )
}

function normalizeDbHost(host: string): string {
    return host === 'localhost' ? '127.0.0.1' : host
}

function summarizeDatabaseEndpoint(url: string): string {
    const parsed = new URL(url)
    return `${normalizeDbHost(parsed.hostname)}:${parsed.port || '<default>'}${parsed.pathname}`
}

function sanitizeDatabaseNamePart(value: string): string {
    const normalized = value
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '')

    if (normalized.length === 0) {
        return 'runtime'
    }

    return normalized.slice(0, 24)
}

function buildAdminDatabaseUrl(baseConnectionUri: string): string {
    const parsed = new URL(baseConnectionUri)
    if (parsed.hostname === 'localhost') {
        parsed.hostname = '127.0.0.1'
    }
    parsed.pathname = '/postgres'
    return parsed.toString()
}

function buildDatabaseUrlWithDatabase(
    baseConnectionUri: string,
    databaseName: string
): string {
    const parsed = new URL(baseConnectionUri)
    if (parsed.hostname === 'localhost') {
        parsed.hostname = '127.0.0.1'
    }
    parsed.pathname = `/${databaseName}`
    if (!parsed.searchParams.has('connect_timeout')) {
        parsed.searchParams.set('connect_timeout', '5')
    }
    if (!parsed.searchParams.has('statement_timeout')) {
        parsed.searchParams.set('statement_timeout', '10000')
    }
    return parsed.toString()
}

/**
 * Test-only readiness probe over the Effect PgClient boundary. Each attempt
 * uses its own scoped one-connection pool, closed automatically before retry.
 */
async function waitForDatabaseReady(databaseUrl: string): Promise<void> {
    const deadline = Date.now() + 20_000
    let lastError: Error | null = null

    while (Date.now() < deadline) {
        try {
            await runTestPgQuery(databaseUrl, 'SELECT 1')
            return
        } catch (error) {
            lastError = normalizeError(error)
            await new Promise((resolve) => setTimeout(resolve, 300))
        }
    }

    throw new Error(
        `Postgres testcontainer not ready in time: ${lastError?.message ?? 'unknown connection error'}`
    )
}

/**
 * SQLSTATEs skipped while composing the test-only union schema in one isolated
 * e2e database. Each authoritative service/platform baseline declares the shared
 * enum types and infrastructure tables, so later baselines collide on them. Any
 * other SQLSTATE is a real failure.
 */
const UNION_SCHEMA_DUPLICATE_SQLSTATES: ReadonlySet<string> = new Set([
    '42710', // duplicate_object (enum/type, constraint, trigger, index)
    '42P07', // duplicate_table (table, index, sequence relation)
    '42701', // duplicate_column
    '42P06', // duplicate_schema
    '42723', // duplicate_function
])

/**
 * Prepare the ONE isolated e2e test database.
 *
 * Production is mandatory split: five `DB_SERVICES` databases + `platform_db` +
 * the global ops database. Tier e2e suites still seed and query service/platform
 * tables through this single database with local auth, so this test-only harness
 * composes the union of the authoritative schemas here: the global ops baseline
 * (`GLOBAL_MIGRATIONS_DIR`, job queue tables + journal), then every service
 * baseline in `DB_SERVICES` order, then platform baseline + seeds. Baselines
 * repeat shared enum types and infrastructure tables; duplicate-object
 * SQLSTATEs are skipped statement-by-statement while every other error fails.
 * This is not a production fallback.
 *
 * Same resolver the CLI uses. This file used to count its own `../../../` to
 * the old `src/config` location, which broke silently when the migrations
 * moved — the container came up against an EMPTY schema and every assertion
 * downstream failed for a reason unrelated to what it was testing.
 */
async function migrateDatabaseSchema(databaseUrl: string): Promise<void> {
    const migrationsFolder = GLOBAL_MIGRATIONS_DIR
    const client = new DynamicDatabaseClient({
        label: 'e2e-migrations',
        sizing: POOL_SIZING,
        resolveUrl: () => databaseUrl,
    })

    try {
        await Effect.runPromise(
            applyGlobalMigrations(client.database, { migrationsFolder }).pipe(
                Effect.tap((outcome) =>
                    Effect.sync(() => {
                        logStep(`database schema migration outcome: ${outcome}`)
                    })
                )
            )
        )

        for (const service of [...DB_SERVICES, 'platform']) {
            for (const migration of listServiceMigrations(service)) {
                const statements = splitSqlStatements(
                    readFileSync(migration.sqlPath, 'utf8')
                )
                for (const statement of statements) {
                    try {
                        await Effect.runPromise(
                            client.client.unsafe(statement)
                        )
                    } catch (error) {
                        const sqlState = sqlStateOf(error)
                        if (
                            sqlState !== null &&
                            UNION_SCHEMA_DUPLICATE_SQLSTATES.has(sqlState)
                        ) {
                            continue
                        }
                        const message =
                            error instanceof Error
                                ? error.message
                                : String(error)
                        throw new Error(
                            `Shared e2e union schema migration failed (${service}/${migration.name}${sqlState === null ? '' : `, SQLSTATE ${sqlState}`}): ${message}`,
                            { cause: error }
                        )
                    }
                }
            }
            logStep(`database union schema migrations applied: ${service}`)
        }
    } finally {
        await Effect.runPromise(client.closeAll())
    }
}

async function withPgRetry<T>(
    label: string,
    action: () => Promise<T>,
    options: { retries?: number; delayMs?: number } = {}
): Promise<T> {
    const retries = options.retries ?? 8
    const delayMs = options.delayMs ?? 250
    let lastError: Error | null = null

    for (let attempt = 1; attempt <= retries; attempt += 1) {
        try {
            return await action()
        } catch (error) {
            lastError = normalizeError(error)
            if (attempt >= retries) {
                break
            }

            logStep(
                `${label} failed (attempt ${String(attempt)}/${String(retries)}): ${lastError.message}`
            )
            await new Promise((resolve) => setTimeout(resolve, delayMs))
        }
    }

    throw new Error(
        `${label} failed after ${String(retries)} attempts: ${lastError?.message ?? 'unknown error'}`
    )
}

function createTestGlobalDatabasePool(
    databaseUrl: string
): GlobalDatabasePoolShape {
    // GlobalDatabasePool.live resolves its URL synchronously from these
    // collaborators. This harness process has no `DB_SERVICE`, so it is a
    // platform-global process bound to the isolated test database through the
    // snapshot URL; there is no mode branch to override.
    const snapshot = {
        current: () => ({ databaseUrl }),
    } as unknown as NodeConfigSnapshotShape
    const managed = {
        configFor: () => ({ enabled: false }),
    } as unknown as ManagedServicesShape
    const env = {
        get: () => undefined,
    } as unknown as EnvService

    return new GlobalDatabasePool.live(snapshot, managed, env)
}

async function assertRuntimeDatabaseBinding(
    moduleRef: TestingModule,
    expectedDatabaseUrl: string
): Promise<void> {
    const databaseService = moduleRef.get<
        typeof GlobalDatabaseService,
        GlobalDatabaseServiceShape
    >(GlobalDatabaseService)
    if (!(await Effect.runPromise(databaseService.probe()))) {
        throw new Error(
            'GlobalDatabaseService is not connected after app bootstrap'
        )
    }

    await Effect.runPromise(databaseService.db.execute(sql`SELECT 1`))

    const pools = moduleRef.get<
        typeof GlobalDatabasePool,
        GlobalDatabasePoolShape
    >(GlobalDatabasePool)
    const actualConnectionString = pools.resolveUrl()

    if (!actualConnectionString) {
        throw new Error(
            `Database pool mismatch (expected ${summarizeDatabaseEndpoint(expectedDatabaseUrl)}, got <unconfigured>)`
        )
    }

    const expected = new URL(expectedDatabaseUrl)
    const actual = new URL(actualConnectionString)

    const expectedHost = normalizeDbHost(expected.hostname)
    const actualHost = normalizeDbHost(actual.hostname)
    const expectedPort = expected.port || '5432'
    const actualPort = actual.port || '5432'
    const expectedDb = expected.pathname
    const actualDb = actual.pathname

    if (
        expectedHost !== actualHost ||
        expectedPort !== actualPort ||
        expectedDb !== actualDb
    ) {
        throw new Error(
            `Database pool mismatch (expected ${summarizeDatabaseEndpoint(expectedDatabaseUrl)}, got ${summarizeDatabaseEndpoint(actualConnectionString)})`
        )
    }
}

async function configureTraefikPathsForE2E(
    moduleRef: TestingModule
): Promise<void> {
    // ── WHY THIS IS A TRY/CATCH AND NOT A TRUTHINESS CHECK ──────────────────
    // Not every app under test has Traefik: the identity service and the BFF
    // compose no ingress, so they never import `TraefikCoreModule`. The previous
    // `moduleRef.get(...)` + `if (!service) return` treated absence as a value,
    // but `ModuleRef.get` THROWS when a provider is not in the graph — so the
    // guard was unreachable and the boot died with
    // `Nest could not find TraefikFileSystemService element`, a message that names
    // a Traefik provider for a test that has nothing to do with Traefik.
    //
    // Only the INGRESS path is made optional. Everything below still runs for an
    // app that HAS the service, and a genuinely misconfigured path still throws.
    let traefikFileSystemService: unknown
    try {
        traefikFileSystemService = moduleRef.get(TraefikFileSystemService, {
            strict: false,
        })
    } catch {
        return
    }

    const basePath = process.env.TRAEFIK_CONFIG_BASE_PATH
    if (!basePath) {
        throw new Error('TRAEFIK_CONFIG_BASE_PATH is required for e2e runtime')
    }
    const backupPath = join(basePath, 'backups')

    const fs = await import('node:fs/promises')
    await fs.mkdir(basePath, { recursive: true })
    await fs.mkdir(backupPath, { recursive: true })

    await Promise.all([
        // `fs.writeFile`, not the `Bun` global: this harness runs under vitest on Node
        // as well as under Bun, and `Bun` is undefined there (the same reason
        // `bun:sqlite` is aliased to a node:sqlite shim for the same runs).
        fs.writeFile(join(basePath, '.e2e-writable-check'), ''),
        fs.writeFile(join(backupPath, '.e2e-writable-check'), ''),
    ])

    ;(traefikFileSystemService as TraefikFileSystemShape).setBasePaths({
        basePath,
        backupPath,
    })
}

function resolveDefaultRuntimeKey(): string {
    const workerKey = process.env.VITEST_WORKER_ID ?? process.env.VITEST_POOL_ID
    if (workerKey && workerKey.length > 0) {
        return `worker-${workerKey}`
    }

    return DEFAULT_SHARED_RUNTIME_KEY
}

function resolveRuntimeKey(options?: SharedApiRuntimeOptions): string {
    if (options?.instanceKey && options.instanceKey.length > 0) {
        return options.instanceKey
    }
    return resolveDefaultRuntimeKey()
}

export class SharedApiRuntimeManager {
    private runtimePromisesByKey = new Map<string, Promise<SharedApiRuntime>>()
    private runtimeEnvSnapshotsByKey = new Map<
        string,
        Map<string, string | undefined>
    >()
    private runtimeStartStopLock: Promise<void> = Promise.resolve()
    private sharedPostgresContainerPromise: Promise<SharedPostgresContainerHandle> | null =
        null
    private sharedPostgresContainerRefCount = 0

    private resolvePlugins(
        options: SharedApiRuntimeOptions
    ): SharedRuntimePlugin[] {
        return options.plugins ?? []
    }

    private async runPluginHook(
        plugins: SharedRuntimePlugin[],
        hook: keyof SharedRuntimePlugin,
        context: unknown
    ): Promise<void> {
        for (const plugin of plugins) {
            const handler = plugin[hook]
            if (typeof handler !== 'function') {
                continue
            }

            await withWatchdog(
                `plugin:${plugin.name}:${hook}`,
                30_000,
                async () => {
                    await handler(context as never)
                }
            )
        }
    }

    private applyRuntimeEnv(
        // Values are `string | undefined`: an absent var means "unset", and the
        // callers build these records from optional config.
        entries: Record<string, string | undefined>
    ): Map<string, string | undefined> {
        const snapshot = new Map<string, string | undefined>()

        for (const [key, value] of Object.entries(entries)) {
            snapshot.set(key, process.env[key])
            process.env[key] = value
        }

        return snapshot
    }

    private restoreRuntimeEnv(snapshot: Map<string, string | undefined>): void {
        for (const [key, value] of snapshot.entries()) {
            if (value === undefined) {
                // DELETING a key is NOT "restore what we found".
                //
                // `vitest.setup.e2e.ts` supplies its defaults with `??`, so it
                // only fills a key while that key is UNSET. Deleting here
                // therefore does not restore the setup value — it hands the next
                // file in this worker the SCHEMA DEFAULT. For
                // `NODE_LOCAL_DB_PATH` that default is `/app/data/local.db`, the
                // path INSIDE the container, so the local-SQLite factory then
                // died with `EACCES: mkdir '/app/data'` in whatever file ran
                // next.
                //
                // That is why the failure moved between runs and never
                // reproduced in isolation, and why the two files it landed on
                // looked unrelated to each other.
                continue
            }

            process.env[key] = value
        }
    }

    private requireValue<T>(value: T | null | undefined, message: string): T {
        if (value == null) {
            throw new Error(message)
        }

        return value
    }

    /**
     * Remove any Docker containers with the `deployer.managed` label.
     * These are created by LocalInitializationService.provisionDockerDatabase()
     * during the `initialize` ORPC call and are never auto-removed because
     * Postgres keeps them alive. If left running they accumulate across the
     * test suite and slow down subsequent Docker operations.
     */
    private async cleanupDeployerManagedContainers(): Promise<void> {
        const docker = new Dockerode()
        const containers = await docker.listContainers({
            all: true,
            filters: { label: ['deployer.managed'] },
        })

        if (containers.length === 0) {
            return
        }

        for (const containerInfo of containers) {
            const dockerContainer = docker.getContainer(containerInfo.Id) as {
                stop: (options: { t: number }) => Promise<unknown>
                remove: (options: { force: boolean }) => Promise<unknown>
            }
            try {
                await dockerContainer.stop({ t: 5 }).catch(() => undefined)
                await dockerContainer
                    .remove({ force: true })
                    .catch(() => undefined)
                logStep(
                    `Cleaned up deployer-managed container: ${containerInfo.Names.at(0) ?? containerInfo.Id}`
                )
            } catch {
                // already removed or inaccessible — ignore
            }
        }
    }

    private async withRuntimeStartStopLock<T>(
        action: () => Promise<T>
    ): Promise<T> {
        // Start from a no-op rather than null: the real resolve is assigned inside
        // the executor closure, which TS control-flow analysis cannot observe, so
        // a `null` initialiser narrows the variable to `null` forever.
        let releaseLock: () => void = () => undefined
        const current = this.runtimeStartStopLock
        this.runtimeStartStopLock = new Promise<void>((resolve) => {
            releaseLock = resolve
        })

        await current

        try {
            return await action()
        } finally {
            releaseLock()
        }
    }

    private async acquireSharedPostgresContainer(): Promise<SharedPostgresContainerHandle> {
        return await this.withRuntimeStartStopLock(async () => {
            if (!this.sharedPostgresContainerPromise) {
                const sharedConnectionUri =
                    process.env[SHARED_POSTGRES_CONNECTION_URI_ENV]
                if (sharedConnectionUri && sharedConnectionUri.length > 0) {
                    logStep(
                        `acquireSharedPostgresContainer: using EXTERNAL shared container (${summarizeDatabaseEndpoint(sharedConnectionUri)})`
                    )
                    this.sharedPostgresContainerPromise = Promise.resolve(
                        new ExternalSharedPostgresContainerHandle(
                            sharedConnectionUri
                        )
                    )
                } else {
                    logStep(
                        'acquireSharedPostgresContainer: creating NEW container (no shared URI)'
                    )
                    this.sharedPostgresContainerPromise =
                        new PostgreSqlContainer('postgres:16-alpine')
                            .withDatabase('deployer_e2e')
                            .withUsername('deployer')
                            .withPassword('deployer')
                            .withWaitStrategy(
                                Wait.forLogMessage(
                                    'database system is ready to accept connections'
                                )
                            )
                            .withStartupTimeout(180_000)
                            .start()
                }
            }

            const containerPromise = this.sharedPostgresContainerPromise
            const container = await containerPromise
            this.sharedPostgresContainerRefCount += 1
            logStep(
                `acquireSharedPostgresContainer: refCount now ${String(this.sharedPostgresContainerRefCount)}`
            )
            return container
        })
    }

    private async releaseSharedPostgresContainer(): Promise<void> {
        await this.withRuntimeStartStopLock(async () => {
            if (!this.sharedPostgresContainerPromise) {
                return
            }

            this.sharedPostgresContainerRefCount = Math.max(
                0,
                this.sharedPostgresContainerRefCount - 1
            )
            if (this.sharedPostgresContainerRefCount > 0) {
                return
            }

            const container = await this.sharedPostgresContainerPromise
            await container.stop().catch(() => undefined)
            this.sharedPostgresContainerPromise = null
        })
    }

    private async createRuntimeDatabase(
        container: SharedPostgresContainerHandle,
        options: SharedApiRuntimeOptions,
        instanceKey: string
    ): Promise<{ databaseName: string; databaseUrl: string }> {
        const baseConnectionUri = container.getConnectionUri()
        const adminDatabaseUrl = buildAdminDatabaseUrl(baseConnectionUri)

        const suffix = randomUUID().replace(/-/g, '').slice(0, 8)
        const databaseName = options.database?.name
            ? sanitizeDatabaseNamePart(options.database.name)
            : `deployer_e2e_${sanitizeDatabaseNamePart(instanceKey)}_${suffix}`

        const escapedName = `"${databaseName.replaceAll('"', '""')}"`
        await waitForDatabaseReady(adminDatabaseUrl)
        await withPgRetry(
            `create runtime database ${databaseName}`,
            async () => {
                await runTestPgQuery(
                    adminDatabaseUrl,
                    `CREATE DATABASE ${escapedName}`
                )
            }
        )

        return {
            databaseName,
            databaseUrl: buildDatabaseUrlWithDatabase(
                baseConnectionUri,
                databaseName
            ),
        }
    }

    private async dropRuntimeDatabase(
        container: SharedPostgresContainerHandle,
        databaseName: string
    ): Promise<void> {
        const adminDatabaseUrl = buildAdminDatabaseUrl(
            container.getConnectionUri()
        )
        const escapedName = `"${databaseName.replaceAll('"', '""')}"`

        await waitForDatabaseReady(adminDatabaseUrl)
        await withPgRetry(
            `drop runtime database ${databaseName}`,
            async () => {
                try {
                    await runTestPgQuery(
                        adminDatabaseUrl,
                        `DROP DATABASE IF EXISTS ${escapedName} WITH (FORCE)`
                    )
                } catch {
                    await runTestPgQuery(
                        adminDatabaseUrl,
                        `DROP DATABASE IF EXISTS ${escapedName}`
                    )
                }
            },
            { retries: 4, delayMs: 200 }
        )
    }

    public async getRuntime(
        options: SharedApiRuntimeOptions = {}
    ): Promise<SharedApiRuntime> {
        const key = resolveRuntimeKey(options)
        const maxParallelSharedRuntimes = resolveSharedRuntimeMaxConcurrency()

        if (
            !this.runtimePromisesByKey.has(key) &&
            this.runtimePromisesByKey.size >= maxParallelSharedRuntimes
        ) {
            throw new Error(
                `Max shared runtime instances reached (${String(maxParallelSharedRuntimes)}). Stop one before creating ${key}.`
            )
        }

        if (!this.runtimePromisesByKey.has(key)) {
            this.runtimePromisesByKey.set(key, this.startRuntime(key, options))
        }

        const runtimePromise = this.runtimePromisesByKey.get(key)
        if (!runtimePromise) {
            throw new Error(`Missing runtime promise for key ${key}`)
        }

        try {
            return await runtimePromise
        } catch (error) {
            this.runtimePromisesByKey.delete(key)
            throw error
        }
    }

    public async stopRuntime(
        options: SharedApiRuntimeOptions = {}
    ): Promise<void> {
        const key = resolveRuntimeKey(options)
        const runtimePromise = this.runtimePromisesByKey.get(key)

        if (!runtimePromise) {
            return
        }

        this.runtimePromisesByKey.delete(key)

        let runtime: SharedApiRuntime
        try {
            runtime = await runtimePromise
        } catch {
            return
        }

        // Always clean up containers even if app.close() times out
        const cleanupContainer = async (): Promise<void> => {
            // Close the test assertion handle first — this disconnects its
            // Effect PgClient connections *before* we drop the database and
            // stop the Docker containers below. Never mask the original error.
            await runtime.runtimePool.close().catch(() => undefined)

            await this.dropRuntimeDatabase(
                runtime.postgresContainer,
                runtime.databaseName
            ).catch(() => undefined)
            await this.releaseSharedPostgresContainer().catch(() => undefined)
        }

        let appCloseError: Error | undefined

        try {
            await withWatchdog(`Nest app close (${key})`, 20_000, async () => {
                await runtime.app.close()
            })
        } catch (error) {
            appCloseError =
                error instanceof Error ? error : new Error(String(error))
            logStep(
                `stopRuntime: app.close failed (${key}): ${appCloseError.message} — continuing with container cleanup`
            )
        }

        try {
            await withWatchdog(
                `Nest module close (${key})`,
                20_000,
                async () => {
                    await runtime.moduleRef.close()
                }
            )
        } catch (error) {
            logStep(
                `stopRuntime: moduleRef.close failed (${key}): ${error instanceof Error ? error.message : String(error)}`
            )
        }

        // Always clean up containers regardless of app/module close failures
        await cleanupContainer()

        const snapshot = this.runtimeEnvSnapshotsByKey.get(key)
        if (snapshot) {
            this.restoreRuntimeEnv(snapshot)
            this.runtimeEnvSnapshotsByKey.delete(key)
        }

        // Re-throw app close error after cleanup is complete
        if (appCloseError) {
            throw appCloseError
        }
    }

    public async stopAllRuntimes(): Promise<void> {
        const keys = [...this.runtimePromisesByKey.keys()]
        let lastError: Error | undefined

        for (const key of keys) {
            try {
                await this.stopRuntime({ instanceKey: key })
            } catch (error) {
                lastError =
                    error instanceof Error ? error : new Error(String(error))
                logStep(
                    `stopAllRuntimes: runtime "${key}" stop failed: ${lastError.message}`
                )
            }
        }

        // Clean up any bootstrap Postgres containers created by the setup wizard
        // (LocalInitializationService.provisionDockerDatabase) during tests.
        // These carry the "deployer.managed" label and accumulate across the
        // test suite if not explicitly removed.
        try {
            await this.cleanupDeployerManagedContainers()
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error)
            logStep(
                `stopAllRuntimes: cleanupDeployerManagedContainers failed: ${message}`
            )
        }

        if (lastError) {
            logStep(
                `stopAllRuntimes: completed with errors — ${String(keys.length)} runtime(s) processed, last error: ${lastError.message}`
            )
        }
    }

    private async startRuntime(
        instanceKey: string,
        options: SharedApiRuntimeOptions
    ): Promise<SharedApiRuntime> {
        const startedAt = Date.now()
        logStep(`bootstrap start (${instanceKey})`)
        const plugins = this.resolvePlugins(options)

        const bootstrapAsyncErrors: Error[] = []
        const onUnhandledRejection = (reason: unknown): void => {
            bootstrapAsyncErrors.push(normalizeError(reason))
        }
        const onUncaughtException = (error: Error): void => {
            bootstrapAsyncErrors.push(normalizeError(error))
        }

        process.on('unhandledRejection', onUnhandledRejection)
        process.on('uncaughtException', onUncaughtException)

        let postgresContainer: SharedPostgresContainerHandle | null = null
        let databaseName = ''
        let databaseUrl = ''
        let runtimePool: RuntimeTestDatabase | null = null
        let moduleBuilder: ReturnType<typeof Test.createTestingModule> | null =
            null
        let moduleRef: TestingModule | null = null
        let compilePhase = 'not started'
        let app: INestApplication | null = null
        let runtimeEnvSnapshot: Map<string, string | undefined> | null = null

        try {
            logStep(`acquiring shared postgres container (${instanceKey})`)
            postgresContainer = await this.acquireSharedPostgresContainer()

            await this.runPluginHook(plugins, 'onContainerReady', {
                instanceKey,
                postgresContainer,
            })

            logStep(`creating isolated database (${instanceKey})`)
            const dbInfo = await this.createRuntimeDatabase(
                postgresContainer,
                options,
                instanceKey
            )
            databaseName = dbInfo.databaseName
            databaseUrl = dbInfo.databaseUrl

            const databaseContext: SharedRuntimeDatabaseContext = {
                instanceKey,
                databaseName,
                databaseUrl,
                postgresContainer,
            }

            await options.database?.onDatabaseCreate?.(databaseContext)
            await this.runPluginHook(
                plugins,
                'onDatabaseCreated',
                databaseContext
            )

            const apiMockEnv = getMockEnv('api')
            const runtimeEnv = {
                ...apiMockEnv,
                // E2E runs against ONE isolated test database, whose test-only
                // schema unions the authoritative service baselines, platform
                // baseline + seeds, and global ops baseline. Production still
                // mandates split databases (6 service DBs + `platform_db` +
                // global ops), so point `PLATFORM_DB_URL` at this same isolated
                // test database (explicit URL wins; no password needed) rather
                // than inheriting a host URL.
                PLATFORM_DB_URL: databaseUrl,
                PLATFORM_DB_PASSWORD: '',
                SETUP_DATABASE_URL: databaseUrl,
                AUTH_SECRET: process.env.AUTH_SECRET ?? apiMockEnv.AUTH_SECRET,
                NEXT_PUBLIC_API_URL:
                    process.env.NEXT_PUBLIC_API_URL ??
                    apiMockEnv.NEXT_PUBLIC_API_URL,
                NEXT_PUBLIC_APP_URL:
                    process.env.NEXT_PUBLIC_APP_URL ??
                    apiMockEnv.NEXT_PUBLIC_APP_URL,
                NODE_ENV: 'test',
                NODE_LOCAL_DB_PATH: join(
                    tmpdir(),
                    `deployer-api-e2e-${instanceKey}-${randomUUID()}.db`
                ),
                TRAEFIK_CONFIG_BASE_PATH: join(
                    tmpdir(),
                    `deployer-api-e2e-traefik-${instanceKey}-${randomUUID()}`
                ),
            }
            runtimeEnvSnapshot = this.applyRuntimeEnv(runtimeEnv)
            this.runtimeEnvSnapshotsByKey.set(instanceKey, runtimeEnvSnapshot)
            await this.runPluginHook(plugins, 'onEnvironmentPrepared', {
                ...databaseContext,
                env: runtimeEnv,
            })

            await withWatchdog(
                `database readiness bootstrap (${instanceKey})`,
                30_000,
                async () => {
                    await waitForDatabaseReady(databaseUrl)
                }
            )

            await withWatchdog(
                `database schema migrate bootstrap (${instanceKey})`,
                120_000,
                async () => {
                    await migrateDatabaseSchema(databaseUrl)
                }
            )

            logStep(`loading root module (${instanceKey})`)
            // ── WHY THE ROOT MODULE IS REQUIRED, NOT DEFAULTED ──────────────────
            // The harness used to hardcode `@/app.module`. That tied it to the monolith: once
            // a domain moved into its own service, no test for it could boot the app it
            // actually ships in. It cannot default either — the harness lives in `shared`,
            // where `@/app.module` resolves to nothing, so a default would be a path that is
            // wrong for every caller. Requiring the loader makes each suite state which app it
            // is testing, which is the fact the boot depends on.
            const rootModuleLoader = options.nest?.rootModuleLoader
            if (rootModuleLoader === undefined) {
                throw new Error(
                    `SharedApiRuntimeOptions.nest.rootModuleLoader is required: pass () => import('./app.module') from the app whose e2e suite is running (${instanceKey}).`
                )
            }
            const AppModule = await withWatchdog(
                `root module import (${instanceKey})`,
                45_000,
                async () => await rootModuleLoader()
            )

            moduleRef = await withWatchdog(
                `Nest testing module compile (${instanceKey})`,
                60_000,
                async () => {
                    compilePhase = 'pool'
                    // Test-only Effect PgClient boundary: specs use runtimePool
                    // for direct assertions. It is NOT injected into the app;
                    // the app gets real Effect database clients through
                    // GlobalDatabasePool.
                    runtimePool = createRuntimeTestDatabase(databaseUrl)

                    moduleBuilder = Test.createTestingModule({
                        imports: [AppModule],
                    })
                        .overrideProvider(GlobalDatabasePool)
                        .useValue(createTestGlobalDatabasePool(databaseUrl))

                    const moduleBuilderContext = {
                        ...databaseContext,
                        moduleBuilder,
                    }
                    compilePhase = 'options.onModuleBuilder'
                    await options.nest?.onModuleBuilder?.(moduleBuilderContext)
                    compilePhase = 'plugins.onModuleBuilder'
                    await this.runPluginHook(
                        plugins,
                        'onModuleBuilder',
                        moduleBuilderContext
                    )

                    if (isSharedRuntimeLoggingEnabled()) {
                        moduleBuilder.setLogger(new Logger())
                    }

                    compilePhase = 'moduleBuilder.compile()'
                    const compiled = await moduleBuilder.compile()
                    compilePhase = 'compiled'

                    const moduleCompiledContext = {
                        ...databaseContext,
                        moduleBuilder,
                        moduleRef: compiled,
                    }
                    compilePhase = 'options.onModuleCompiled'
                    await options.nest?.onModuleCompiled?.(
                        moduleCompiledContext
                    )
                    compilePhase = 'plugins.onModuleCompiled'
                    await this.runPluginHook(
                        plugins,
                        'onModuleCompiled',
                        moduleCompiledContext
                    )

                    return compiled
                },
                () =>
                    `phase=${compilePhase} | ${describeUnresolvedProviders(moduleBuilder)}`
            )

            await withWatchdog(
                `traefik e2e path configure (${instanceKey})`,
                10_000,
                async () => {
                    await configureTraefikPathsForE2E(
                        this.requireValue(
                            moduleRef,
                            'moduleRef missing for Traefik configure'
                        )
                    )
                }
            )

            app = this.requireValue(
                moduleRef,
                'moduleRef missing for app init'
            ).createNestApplication({
                logger: isSharedRuntimeLoggingEnabled() ? undefined : ['error'],
            })

            // The HTTP edge, as `createApiServerApp` mounts it: what the container holds (Better Auth's routes, body parsing),
            // then what the app adds. Mounted AFTER the header copy above, the order Nest's own `configure()` ran in.
            mountHttpEdge(app, [
                ...containerHttpEdge(app),
                ...(options.nest?.edge ?? []),
            ])

            // `moduleBuilder` is reassigned later in this method, so TypeScript's
            // control-flow analysis still sees its `null` initialiser as one member of
            // the union at this point — `requireValue` therefore returns
            // `RuntimeModuleBuilder | null`, which does not satisfy the context type.
            // An explicit annotation on the target states the invariant the runtime
            // check already enforces: past `requireValue`, it is a builder.
            const appInitContext: SharedRuntimeNestAppInitContext = {
                ...databaseContext,
                app,
                moduleRef: this.requireValue(
                    moduleRef,
                    'moduleRef missing for onAppInit'
                ),
                moduleBuilder: this.requireValue<
                    ReturnType<typeof Test.createTestingModule>
                >(
                    // Explicit type argument: `requireValue<T>` infers `T` from
                    // `value: T | null | undefined`, so passing a variable typed
                    // `Builder | null` yields `T = Builder` only if the compiler can
                    // eliminate the `null` — which it cannot while `moduleBuilder` is
                    // reassigned later in this method. Naming the type here states the
                    // invariant the runtime null check already guarantees.
                    moduleBuilder,
                    'moduleBuilder missing for onAppInit'
                ),
            }
            await options.nest?.onAppInit?.(appInitContext)
            await this.runPluginHook(plugins, 'onAppInit', appInitContext)

            await withWatchdog(
                `Nest app listen (${instanceKey})`,
                45_000,
                async () => {
                    await this.requireValue(
                        app,
                        'app missing before listen'
                    ).listen(0)
                }
            )

            const resolvedModuleRef = this.requireValue(
                moduleRef,
                `Nest module missing after bootstrap (${instanceKey})`
            )
            const resolvedApp = this.requireValue(
                app,
                `Nest app missing after bootstrap (${instanceKey})`
            )
            const resolvedRuntimePool =
                this.requireValue<RuntimeTestDatabase>(
                    runtimePool,
                    `Runtime pool missing after bootstrap (${instanceKey})`
                )

            await withWatchdog(
                `runtime database binding assert (${instanceKey})`,
                10_000,
                async () => {
                    await assertRuntimeDatabaseBinding(
                        resolvedModuleRef,
                        databaseUrl
                    )
                }
            )

            const httpServer = resolvedApp.getHttpServer() as {
                address: () => AddressInfo | string | null
            }
            const address = httpServer.address()
            if (!address || typeof address === 'string') {
                throw new Error(
                    'Unable to resolve Nest HTTP server address for e2e runtime'
                )
            }

            const baseUrl = `http://127.0.0.1:${String(address.port)}`

            await withWatchdog(
                `bootstrap async error guard (${instanceKey})`,
                5_000,
                async () => {
                    await new Promise((resolve) => setTimeout(resolve, 250))
                    if (bootstrapAsyncErrors.length > 0) {
                        throw buildBootstrapAsyncFailure(bootstrapAsyncErrors)
                    }
                }
            )

            logStep(
                `bootstrap complete (${instanceKey}) in ${String(Date.now() - startedAt)}ms (baseUrl=${baseUrl})`
            )

            const runtime: SharedApiRuntime = {
                app: resolvedApp,
                moduleRef: resolvedModuleRef,
                postgresContainer,
                runtimePool: resolvedRuntimePool,
                instanceKey,
                databaseName,
                databaseUrl,
                baseUrl,
            }

            await this.runPluginHook(plugins, 'onApplicationBootstrap', {
                runtime,
            })

            return runtime
        } catch (error) {
            const normalizedError = normalizeError(error)
            if (bootstrapAsyncErrors.length > 0) {
                const asyncFailure =
                    buildBootstrapAsyncFailure(bootstrapAsyncErrors)
                normalizedError.message = `${normalizedError.message} | ${asyncFailure.message}`
            }

            await this.runPluginHook(plugins, 'onError', {
                instanceKey,
                error: normalizedError,
                databaseName:
                    databaseName.length > 0 ? databaseName : undefined,
                databaseUrl: databaseUrl.length > 0 ? databaseUrl : undefined,
                postgresContainer: postgresContainer ?? undefined,
            }).catch(() => undefined)

            if (app) await app.close().catch(() => undefined)
            if (moduleRef) await moduleRef.close().catch(() => undefined)
            // Inside `catch`, TS narrows a `let` to its initialiser (`null`), so
            // `.close()` resolves on `never`. Widen explicitly to restore the union.
            // Close the assertion handle first, swallowing close failures so the
            // original bootstrap error is never masked.
            const poolToClose = runtimePool as RuntimeTestDatabase | null
            if (poolToClose) await poolToClose.close().catch(() => undefined)

            if (postgresContainer && databaseName.length > 0) {
                await this.dropRuntimeDatabase(
                    postgresContainer,
                    databaseName
                ).catch(() => undefined)
            }

            if (postgresContainer) {
                await this.releaseSharedPostgresContainer().catch(
                    () => undefined
                )
            }

            if (runtimeEnvSnapshot) {
                this.restoreRuntimeEnv(runtimeEnvSnapshot)
                this.runtimeEnvSnapshotsByKey.delete(instanceKey)
            }

            throw normalizedError
        } finally {
            process.off('unhandledRejection', onUnhandledRejection)
            process.off('uncaughtException', onUncaughtException)
        }
    }
}
