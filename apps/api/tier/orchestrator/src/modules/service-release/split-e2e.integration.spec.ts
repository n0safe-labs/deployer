/**
 * Integration: the full mandatory split stack — one global ops database holding
 * only the durable job queue, the five canonical split service databases
 * (`<service>_db`) and the dedicated `platform_db`, five
 * real split-database service processes plus the real stateless BFF process —
 * against a REAL Postgres 16. Skipped unless `DEPLOYER_TEST_DATABASE_URL` is set.
 *
 * ── HOW TO RUN IT ───────────────────────────────────────────────────────────
 * scripts/e2e/split-stack-e2e.sh
 *
 * Or against an already-running clean Postgres 16:
 * DEPLOYER_TEST_DATABASE_URL=postgresql://deployer:deployer@127.0.0.1:55435/deployer \
 *   bun --bun vitest run \
 *   apps/api/tier/orchestrator/src/modules/service-release/split-e2e.integration.spec.ts
 *
 * What it proves, on a clean migrated database:
 *   1. global migrations leave only the three `job_queue_*` tables in the
 *      global ops database; `ServiceDatabaseProvisioner.live` ensure+migrate
 *      for all five split service databases and
 *      `platformDatabase()` for the dedicated platform scratch database;
 *   2. fresh global has no platform tables and no `platform_plans` FKs, while
 *      the platform database has all 15 platform tables and committed seeds;
 *   3. auth user/account rows are seeded directly in `identity_db` and health
 *      rows directly in `health_db` before boot;
 *   4. zero shared-table FDW: every split service database, the platform
 *      database and the global database have no foreign servers or foreign
 *      tables (no platform FDW);
 *   5. identity boots first, then project/runtime/fleet/health, then the BFF;
 *      every process answers `/health` + `/health/ready`. Split processes use
 *      the remote `PlatformControlStore`; NO orchestrator platform host is
 *      booted here and platform-control contracts are not exercised (calls
 *      fail closed while no host is reachable);
 *   6. real HTTP: identity credential check (`GET /user/check/email`), BFF
 *      `/health` + `/health/ready`, BFF `/health/platform` fan-out to the five
 *      services (via the harness-only `svc-*` fetch preload), BFF anonymous
 *      `GET /projects` -> 401, and the project service's own anonymous 401.
 *      Authenticated login/BFF `/auth/session` probes remain deferred while
 *      identity auth hardening is in progress.
 *
 * It never logs a URL or password; cleanup always stops children, closes
 * pools/Redis and drops only the databases/roles it created.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import * as fs from 'node:fs'
import type { Dirent } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Effect } from 'effect'
import { Pool } from 'pg'
import { describe, expect, it } from 'vitest'

import { apiServicePort, DB_SERVICES, type DbService } from '@deployer/env'
import { GLOBAL_MIGRATIONS_DIR, listServiceMigrations } from '@deployer/schema'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import { applyGlobalMigrations } from '@deployer/shared/core/modules/database/migrations/global-migrations'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import { quoteIdentifier, ServiceDatabaseProvisioner } from './service-database'
import { withEffectDatabase } from './testing/effect-database'
import {
    createScratchServiceDatabase,
    type ScratchServiceDatabase,
} from './testing/scratch-database'

const adminUrl = process.env.DEPLOYER_TEST_DATABASE_URL
const TEST_TIMEOUT_MS = 900_000
const READY_DEADLINE_MS = 120_000
const LOG_RING_LINES = 200
const SERVER_HOST = '127.0.0.1'
const IDENTITY_URL = `http://127.0.0.1:${String(apiServicePort('identity'))}`
const WORKSPACE_ROOT = fileURLToPath(
    new URL('../../../../../../..', import.meta.url)
)
const PRELOAD_PATH = fileURLToPath(
    new URL('./testing/split-e2e-preload.ts', import.meta.url)
)
const PACKAGE_SCAN_MAX_DEPTH = 5
const SOURCE_ALIAS_SKIP = new Set(['@deployer/nest-effect'])
const HEALTH_TABLES = [
    'health_check_jobs',
    'health_checks',
    'service_health_configs',
] as const
const JOB_QUEUE_TABLES = [
    'job_queue_dead_letters',
    'job_queue_jobs',
    'job_queue_schedules',
] as const
const PLATFORM_TABLES = [
    'app_config',
    'platform_plans',
    'retention_policies',
    'retention_enforcement_runs',
    'audit_legal_holds',
    'compliance_evidence_bundles',
    'dsar_requests',
    'app_instances',
    'platform_audit_events',
    'platform_audit_checkpoints',
    'schema_version',
    'seed_version',
    'core_event_streams',
    'core_event_logs',
    'control_plane_leases',
] as const
const PROCESS_SERVICES = DB_SERVICES

const ENV_KEYS = [
    ...DB_SERVICES.map((service) => `SERVICE_DB_${service.toUpperCase()}_URL`),
    'PLATFORM_DB_URL',
    'PLATFORM_DB_PASSWORD',
] as readonly string[]

const STRIP_ENV_KEYS = new Set([
    'ORCHESTRATOR_URL',
    'AUTH_PROVIDER',
    'AUTH_SERVICE_URL',
    'ACTOR_CLAIM_SECRET',
    'ROLE_CATALOGUE_SOURCE',
    'NODE_CONFIG_SOURCE',
    'NODE_CONFIG_PROJECTION_PATH',
    'NODE_LOCAL_DB_ENABLED',
    'NODE_LOCAL_DB_PATH',
    'NODE_AGENT_SOCKET',
    'NODE_AGENT_ADMIN_SOCKET',
    'NODE_AGENT_SUPERVISE',
    'NODE_AGENT_SWARM_MODE',
    'AUTH_SECRET',
    'BETTER_AUTH_SECRET',
    'DEPLOYER_ROOT_SECRET',
    'MANAGED_TRAEFIK_ENABLED',
    'MANAGED_EDGE_CONNECTOR_HANDOFF_DIR',
    'MESH_SERVICE_RELAY',
    'DB_SERVICE',
    'SERVICE_NAME',
    'BFF_PORT',
    'SERVICE_DB_URL',
    'SERVICE_DB_PASSWORD',
    'MANAGED_REDIS_ENABLED',
    'MANAGED_REDIS_URL',
    'PREFLIGHT_WAIT_MS',
    'DISABLE_AUTO_SCAN',
    'PLATFORM_DB_BACKUP_INTERVAL_SECONDS',
])

/** A database service or the BFF process. */
type ChildName = DbService | 'bff'

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const redactText = (text: string, secrets: readonly string[]): string => {
    let redacted = text.replace(
        /(:\/\/[^:/@\s]+:)[^@\s]+(@)/gu,
        '$1***$2'
    )
    for (const secret of secrets) {
        if (secret.length >= 4) {
            redacted = redacted.split(secret).join('***')
        }
    }
    return redacted
}

const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, ms)
    })

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const stripChildEnv = (source: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = { ...source }
    for (const key of Object.keys(env)) {
        if (
            key.startsWith('SERVICE_DB_') ||
            key.startsWith('MANAGED_GLOBAL_DB_') ||
            key.startsWith('PLATFORM_DB_') ||
            STRIP_ENV_KEYS.has(key)
        ) {
            Reflect.deleteProperty(env, key)
        }
    }
    return env
}

const appDirOf = (service: ChildName): string =>
    fileURLToPath(new URL(`../../../../${service}`, import.meta.url))

/**
 * Split processes expect each canonical `<owner>_db` database name. The
 * scratch helper generates random database names, so rename each service
 * scratch database to its canonical name; its role stays the scratch role.
 * Refuse to rename over an existing canonical database.
 */
const renameScratchDatabase = async (
    databaseAdminUrl: string,
    scratch: ScratchServiceDatabase,
    database: string
): Promise<ScratchServiceDatabase> => {
    const withDatabase = (url: string): string => {
        const parsed = new URL(url)
        parsed.pathname = `/${database}`
        return parsed.toString()
    }
    const databaseUrl = withDatabase(scratch.databaseUrl)
    const serviceUrl = withDatabase(scratch.serviceUrl)
    const admin = new Pool({ connectionString: databaseAdminUrl })
    try {
        const existing = await admin.query(
            'SELECT 1 FROM pg_database WHERE datname = $1',
            [database]
        )
        if (existing.rows.length > 0) {
            throw new Error(
                `Canonical database "${database}" already exists; refusing to rename "${scratch.database}" over it. Drop the unrelated database manually before running this spec.`
            )
        }
        await admin.query(
            `ALTER DATABASE ${quoteIdentifier(scratch.database)} RENAME TO ${quoteIdentifier(database)}`
        )
    } finally {
        await admin.end()
    }
    return { ...scratch, database, databaseUrl, serviceUrl }
}

const assertCanonicalDatabasesAbsent = async (pool: Pool): Promise<void> => {
    const canonical = DB_SERVICES.map((service) => `${service}_db`)
    const result = await pool.query(
        `SELECT datname
           FROM pg_database
          WHERE datname = ANY($1::text[])
          ORDER BY datname`,
        [canonical]
    )
    if (result.rows.length > 0) {
        const names = (
            result.rows as readonly { readonly datname?: unknown }[]
        ).map((row) => String(row.datname))
        throw new Error(
            `Canonical split database(s) already exist: ${names.join(', ')}. Drop them before running this spec; refusing to reuse or drop unrelated databases.`
        )
    }
}

const publicTableNames = async (
    pool: Pool,
    names: readonly string[]
): Promise<readonly string[]> => {
    const result = await pool.query(
        `SELECT table_name
           FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name = ANY($1::text[])
          ORDER BY table_name`,
        [[...names]]
    )
    return (result.rows as readonly { readonly table_name?: unknown }[]).map(
        (row) => String(row.table_name)
    )
}

const allPublicTableNames = async (pool: Pool): Promise<readonly string[]> => {
    const result = await pool.query(
        `SELECT table_name
           FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE'
          ORDER BY table_name`
    )
    return (result.rows as readonly { readonly table_name?: unknown }[]).map(
        (row) => String(row.table_name)
    )
}

const countRows = async (pool: Pool, table: string): Promise<number> => {
    const result = await pool.query(
        `SELECT count(*)::int AS count FROM public.${quoteIdentifier(table)}`
    )
    const row = result.rows[0] as { readonly count?: unknown } | undefined
    return Number(row?.count ?? -1)
}

/** Better Auth's credential hash format (`salt:hex(scrypt)`). */
const betterAuthPasswordHash = (password: string): string => {
    const salt = randomBytes(16).toString('hex')
    const key = scryptSync(password.normalize('NFKC'), salt, 64, {
        N: 16384,
        r: 16,
        p: 1,
        maxmem: 128 * 16384 * 16 * 2,
    })
    return `${salt}:${key.toString('hex')}`
}

const seedHealthRows = async (pool: Pool): Promise<void> => {
    await pool.query(`
        INSERT INTO public.health_checks
            (id, service_id, status, message, check_type, check_config, checked_at)
        VALUES
            ('11111111-1111-4111-8111-111111111111',
             '22222222-2222-4222-8222-222222222222',
             'healthy', 'from-health-seed', 'http', '{"path":"/health"}'::jsonb,
             '2026-12-14T00:00:00Z')
    `)
    await pool.query(`
        INSERT INTO public.health_check_jobs
            (id, name, cron_expression)
        VALUES
            ('33333333-3333-4333-8333-333333333333',
             'health-job', '* * * * *')
    `)
    await pool.query(`
        INSERT INTO public.service_health_configs
            (id, service_id, config)
        VALUES
            ('44444444-4444-4444-8444-444444444444',
             '55555555-5555-4555-8555-555555555555',
             '{}'::jsonb)
    `)
}

type LogRing = {
    readonly push: (chunk: string) => void
    readonly contains: (text: string) => boolean
    readonly tail: () => string
}

const createLogRing = (limit: number): LogRing => {
    const lines: string[] = []
    let pending = ''
    const appendLine = (line: string): void => {
        lines.push(line)
        if (lines.length > limit) lines.shift()
    }
    return {
        push: (chunk) => {
            pending += chunk
            let index = pending.indexOf('\n')
            while (index !== -1) {
                appendLine(pending.slice(0, index))
                pending = pending.slice(index + 1)
                index = pending.indexOf('\n')
            }
        },
        contains: (text) =>
            lines.some((line) => line.includes(text)) ||
            pending.includes(text),
        tail: () =>
            [...lines, ...(pending.length > 0 ? [pending] : [])]
                .slice(-limit)
                .join('\n'),
    }
}

type ChildService = {
    readonly service: ChildName
    readonly child: ChildProcess
    readonly ring: LogRing
    readonly exited: Promise<void>
    readonly baseUrl: string
    sawSplitLog: boolean
    spawnError: Error | null
}

type WorkspaceSourcePackage = {
    readonly name: string
    readonly srcDir: string
}

/** Scan `<workspaceRoot>/packages` for `@deployer/*` packages with `src/index.ts`. */
const workspaceSourcePackages = (): readonly WorkspaceSourcePackage[] => {
    const found: WorkspaceSourcePackage[] = []
    const walk = (dir: string, depth: number): void => {
        if (depth > PACKAGE_SCAN_MAX_DEPTH) return
        let entries: Dirent[] = []
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true })
        } catch {
            return
        }
        if (
            entries.some(
                (entry) =>
                    entry.isFile() && entry.name === 'package.json'
            )
        ) {
            try {
                const manifest = JSON.parse(
                    fs.readFileSync(join(dir, 'package.json'), 'utf8')
                ) as { readonly name?: unknown }
                if (
                    typeof manifest.name === 'string' &&
                    manifest.name.startsWith('@deployer/') &&
                    !SOURCE_ALIAS_SKIP.has(manifest.name)
                ) {
                    const srcDir = join(dir, 'src')
                    if (fs.existsSync(join(srcDir, 'index.ts'))) {
                        found.push({ name: manifest.name, srcDir })
                    }
                }
            } catch {
                // Ignore an unreadable/malformed manifest.
            }
        }
        for (const entry of entries) {
            if (!entry.isDirectory()) continue
            if (
                entry.name === 'node_modules' ||
                entry.name === 'dist' ||
                entry.name.startsWith('.')
            ) {
                continue
            }
            walk(join(dir, entry.name), depth + 1)
        }
    }
    walk(join(WORKSPACE_ROOT, 'packages'), 0)
    return found
}

/**
 * Per-service/BFF temp tsconfig: keep the app's own compiler options and
 * aliases, and resolve every workspace package from source (mirroring the
 * Vitest aliases). `@deployer/shared` is untouched because its exports already
 * point at source.
 */
const writeServiceTsconfig = (
    service: ChildName,
    projectionDir: string
): string => {
    const appDir = appDirOf(service)
    const appTsconfigPath = join(appDir, 'tsconfig.json')
    const parsed = JSON.parse(
        fs.readFileSync(appTsconfigPath, 'utf8')
    ) as {
        readonly compilerOptions?: {
            readonly paths?: Record<string, readonly string[]>
        }
    }
    const relativeFromProjection = (target: string): string =>
        relative(projectionDir, target).replaceAll('\\', '/')
    const paths: Record<string, string[]> = {}
    for (const [key, values] of Object.entries(
        parsed.compilerOptions?.paths ?? {}
    )) {
        paths[key] = values.map((value) =>
            relativeFromProjection(resolve(appDir, value))
        )
    }
    for (const { name, srcDir } of workspaceSourcePackages()) {
        paths[name] = [relativeFromProjection(join(srcDir, 'index.ts'))]
        paths[`${name}/*`] = [
            relativeFromProjection(join(srcDir, '*')),
            relativeFromProjection(join(srcDir, '*/index.ts')),
        ]
    }
    const schemaSrc = join(WORKSPACE_ROOT, 'packages/schema/src')
    paths['@deployer/schema/global'] = [
        relativeFromProjection(join(schemaSrc, 'global/index.ts')),
    ]
    paths['@deployer/schema/local'] = [
        relativeFromProjection(join(schemaSrc, 'local/index.ts')),
    ]
    paths['@deployer/schema/migrations'] = [
        relativeFromProjection(join(schemaSrc, 'migrations.ts')),
    ]
    paths['@deployer/schema/service/*'] = [
        relativeFromProjection(join(schemaSrc, 'service/*/index.ts')),
    ]
    const tsconfigPath = join(projectionDir, `${service}.tsconfig.json`)
    fs.writeFileSync(
        tsconfigPath,
        `${JSON.stringify(
            {
                extends: relative(projectionDir, appTsconfigPath),
                compilerOptions: { baseUrl: '.', paths },
            },
            null,
            2
        )}\n`
    )
    return tsconfigPath
}

const spawnChild = (
    service: ChildName,
    env: NodeJS.ProcessEnv,
    tsconfigPath: string,
    baseUrl: string
): ChildService => {
    const appDir = appDirOf(service)
    const child = spawn(
        'bun',
        [
            '--bun',
            `--tsconfig-override=${tsconfigPath}`,
            '--preload',
            PRELOAD_PATH,
            'src/main.ts',
        ],
        {
            cwd: appDir,
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
        }
    )
    const ring = createLogRing(LOG_RING_LINES)
    let resolveExit: () => void = () => undefined
    const exited = new Promise<void>((resolve) => {
        resolveExit = resolve
    })
    let exitResolved = false
    const finishExit = (): void => {
        if (exitResolved) return
        exitResolved = true
        resolveExit()
    }
    const handle: ChildService = {
        service,
        child,
        ring,
        exited,
        baseUrl,
        sawSplitLog: false,
        spawnError: null,
    }
    const onData = (chunk: Buffer | string): void => {
        ring.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'))
        if (
            service !== 'bff' &&
            ring.contains(`Own database for ${service}`)
        ) {
            handle.sawSplitLog = true
        }
    }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)
    child.on('error', (error) => {
        handle.spawnError = error
        ring.push(`[spawn error] ${error.message}\n`)
        finishExit()
    })
    child.once('exit', (code, signal) => {
        ring.push(`[exit] code=${String(code)} signal=${String(signal)}\n`)
        finishExit()
    })
    child.once('close', finishExit)
    return handle
}

const logTailOf = (
    handle: ChildService,
    secrets: readonly string[]
): string => redactText(handle.ring.tail(), secrets)

const assertChildAlive = (
    handle: ChildService,
    secrets: readonly string[]
): void => {
    if (handle.spawnError !== null) {
        throw new Error(
            `Service ${handle.service} could not spawn: ${redactText(handle.spawnError.message, secrets)}\n--- ${handle.service} log tail ---\n${logTailOf(handle, secrets)}`
        )
    }
    if (handle.child.exitCode !== null || handle.child.signalCode !== null) {
        const exitCode = handle.child.exitCode
        const signalCode = handle.child.signalCode
        const hint =
            exitCode === 5 ? ' (exit 5: preflight dependency failure)' : ''
        throw new Error(
            `Service ${handle.service} exited before the test finished: exitCode=${String(exitCode)} signal=${String(signalCode)}${hint}\n--- ${handle.service} log tail ---\n${logTailOf(handle, secrets)}`
        )
    }
}

type HttpProbe = {
    readonly status: number
    readonly bodyText: string
    readonly body: unknown
}

const fetchProbe = async (
    url: string,
    timeoutMs = 3000,
    init?: RequestInit
): Promise<HttpProbe | null> => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort()
    }, timeoutMs)
    try {
        const response = await fetch(url, {
            ...init,
            signal: controller.signal,
        })
        const bodyText = await response.text()
        let body: unknown = null
        try {
            body = JSON.parse(bodyText)
        } catch {
            body = null
        }
        return { status: response.status, bodyText, body }
    } catch {
        return null
    } finally {
        clearTimeout(timer)
    }
}

const waitForServicesReady = async (
    handles: readonly ChildService[],
    deadlineMs: number,
    secrets: readonly string[]
): Promise<void> => {
    const deadline = Date.now() + deadlineMs
    const lastReadiness = new Map<ChildName, string>()
    while (Date.now() < deadline) {
        for (const handle of handles) assertChildAlive(handle, secrets)
        const results = await Promise.all(
            handles.map(async (handle) => {
                const base = handle.baseUrl
                const health = await fetchProbe(`${base}/health`)
                if (health === null || health.status !== 200) {
                    return {
                        handle,
                        ready: false,
                        detail: `health=${
                            health === null
                                ? 'unreachable'
                                : `${String(health.status)} ${health.bodyText}`
                        }`,
                    }
                }
                const ready = await fetchProbe(`${base}/health/ready`)
                const readyOk =
                    ready !== null &&
                    ready.status === 200 &&
                    isRecord(ready.body) &&
                    ready.body.status === 'ready'
                return {
                    handle,
                    ready: readyOk,
                    detail: `health=200 ready=${
                        ready === null
                            ? 'unreachable'
                            : `${String(ready.status)} ${ready.bodyText}`
                    }`,
                }
            })
        )
        let allReady = true
        for (const result of results) {
            lastReadiness.set(result.handle.service, result.detail)
            if (!result.ready) allReady = false
            assertChildAlive(result.handle, secrets)
        }
        if (allReady) return
        await sleep(250)
    }
    const details = handles
        .map(
            (handle) =>
                `${handle.service}: ${lastReadiness.get(handle.service) ?? 'not probed'}`
        )
        .join('\n')
    const tails = handles
        .map(
            (handle) =>
                `--- ${handle.service} log tail ---\n${logTailOf(handle, secrets)}`
        )
        .join('\n')
    throw new Error(
        `Timed out after ${String(deadlineMs)}ms waiting for services to become ready.\n${details}\n${tails}`
    )
}

const waitForAllExited = async (
    handles: readonly ChildService[],
    timeoutMs: number
): Promise<boolean> => {
    if (handles.length === 0) return true
    return new Promise<boolean>((resolve) => {
        let settled = false
        const timer = setTimeout(() => {
            if (settled) return
            settled = true
            resolve(false)
        }, timeoutMs)
        void Promise.all(handles.map((handle) => handle.exited)).then(() => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve(true)
        })
    })
}

const stopChildren = async (
    handles: readonly ChildService[]
): Promise<void> => {
    if (handles.length === 0) return
    for (const handle of handles) {
        if (
            handle.spawnError === null &&
            handle.child.exitCode === null &&
            handle.child.signalCode === null
        ) {
            handle.child.kill('SIGTERM')
        }
    }
    const graceful = await waitForAllExited(handles, 5000)
    if (graceful) return
    for (const handle of handles) {
        if (
            handle.spawnError === null &&
            handle.child.exitCode === null &&
            handle.child.signalCode === null
        ) {
            handle.child.kill('SIGKILL')
        }
    }
    await waitForAllExited(handles, 2000)
}

const closeRedisStub = async (
    server: Server | null,
    sockets: Set<Socket>
): Promise<void> => {
    for (const socket of sockets) socket.destroy()
    sockets.clear()
    if (server === null) return
    if (!server.listening) return
    await new Promise<void>((resolve) => {
        server.close(() => {
            resolve()
        })
    })
}

const dropScratchResources = async (
    pool: Pool,
    databases: Iterable<string>,
    roles: Iterable<string>,
    secrets: readonly string[],
    errors: unknown[]
): Promise<void> => {
    // Drop every scratch database before the roles: role ownership and grants
    // in each database make role drops depend on those databases being gone.
    for (const database of databases) {
        try {
            await pool.query(
                'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
                [database]
            )
            await pool.query(
                `DROP DATABASE IF EXISTS ${quoteIdentifier(database)}`
            )
        } catch (error: unknown) {
            errors.push(
                new Error(
                    `Could not drop scratch database "${database}": ${redactText(messageOf(error), secrets)}`
                )
            )
        }
    }
    for (const role of roles) {
        try {
            await pool.query(`DROP ROLE IF EXISTS ${quoteIdentifier(role)}`)
        } catch (error: unknown) {
            errors.push(
                new Error(
                    `Could not drop scratch role "${role}": ${redactText(messageOf(error), secrets)}`
                )
            )
        }
    }
}

const findFreePort = async (): Promise<number> =>
    new Promise<number>((resolve, reject) => {
        const server = createServer()
        server.once('error', reject)
        server.listen(0, SERVER_HOST, () => {
            const address = server.address()
            if (address === null || typeof address === 'string') {
                server.close()
                reject(new Error('Could not bind a free loopback port'))
                return
            }
            const port = address.port
            server.close(() => {
                resolve(port)
            })
        })
    })

describe.skipIf(adminUrl === undefined)(
    'split stack live boot with BFF and platform (real Postgres)',
    () => {
        it(
            'boots five split services plus BFF on the fresh mandatory split topology and serves real HTTP',
            async () => {
                if (adminUrl === undefined) {
                    throw new Error(
                        'DEPLOYER_TEST_DATABASE_URL disappeared mid-run'
                    )
                }
                const databaseAdminUrl = adminUrl
                const savedEnv = new Map<string, string | undefined>()
                for (const key of ENV_KEYS) {
                    savedEnv.set(key, process.env[key])
                }

                const createdDatabases = new Set<string>()
                const createdRoles = new Set<string>()
                const secrets: string[] = []
                const pools: Pool[] = []
                const handles: ChildService[] = []
                const redisSockets = new Set<Socket>()
                let tempDir: string | null = null
                let redisServer: Server | null = null
                let adminPool: Pool | null = null
                let testFailure: unknown = undefined
                const cleanupErrors: unknown[] = []

                const openPool = (url: string): Pool => {
                    const pool = new Pool({ connectionString: url })
                    pools.push(pool)
                    return pool
                }

                try {
                    adminPool = new Pool({ connectionString: databaseAdminUrl })
                    await assertCanonicalDatabasesAbsent(adminPool)

                    const createTrackedScratch =
                        async (): Promise<ScratchServiceDatabase> => {
                            const scratch =
                                await createScratchServiceDatabase(
                                    databaseAdminUrl
                                )
                            secrets.push(scratch.password)
                            createdDatabases.add(scratch.database)
                            createdRoles.add(scratch.role)
                            return scratch
                        }
                    const renameTracked = async (
                        scratch: ScratchServiceDatabase,
                        canonical: string
                    ): Promise<ScratchServiceDatabase> => {
                        const renamed = await renameScratchDatabase(
                            databaseAdminUrl,
                            scratch,
                            canonical
                        )
                        createdDatabases.delete(scratch.database)
                        createdDatabases.add(renamed.database)
                        return renamed
                    }

                    const globalScratch = await createTrackedScratch()
                    const platformScratch = await createTrackedScratch()
                    const serviceDbs = {} as Record<
                        DbService,
                        ScratchServiceDatabase
                    >
                    for (const service of DB_SERVICES) {
                        serviceDbs[service] = await renameTracked(
                            await createTrackedScratch(),
                            `${service}_db`
                        )
                    }

                    const globalPool = openPool(globalScratch.databaseUrl)
                    const globalOutcome = await Effect.runPromise(
                        withEffectDatabase(
                            'split-e2e-global-migrations',
                            globalScratch.databaseUrl,
                            (client) =>
                                applyGlobalMigrations(client.database, {
                                    migrationsFolder: GLOBAL_MIGRATIONS_DIR,
                                })
                        )
                    )
                    expect(globalOutcome).toBe('applied')
                    expect(await allPublicTableNames(globalPool)).toEqual([
                        ...JOB_QUEUE_TABLES,
                    ])

                    for (const service of DB_SERVICES) {
                        process.env[
                            `SERVICE_DB_${service.toUpperCase()}_URL`
                        ] = serviceDbs[service].serviceUrl
                    }
                    process.env.PLATFORM_DB_URL = platformScratch.serviceUrl
                    process.env.PLATFORM_DB_PASSWORD = platformScratch.password
                    const environment = {
                        get: () => undefined,
                    } as unknown as EnvService
                    const nodeConfig = {
                        find: () =>
                            Effect.succeed({
                                databaseProvisioning: 'external',
                                databaseUrl: globalScratch.databaseUrl,
                            }),
                    } as unknown as LocalNodeConfig['Service']
                    const provisioner = new ServiceDatabaseProvisioner.live(
                        environment,
                        nodeConfig
                    )
                    for (const service of DB_SERVICES) {
                        await Effect.runPromise(provisioner.ensure(service))
                        await Effect.runPromise(provisioner.migrate(service))
                    }
                    await Effect.runPromise(provisioner.platformDatabase())

                    const platformPool = openPool(platformScratch.serviceUrl)
                    expect(PLATFORM_TABLES).toHaveLength(15)
                    expect(
                        await publicTableNames(globalPool, PLATFORM_TABLES)
                    ).toEqual([])
                    const planFkCount = await globalPool.query(
                        `SELECT count(*)::int AS count
                           FROM pg_constraint con
                           JOIN pg_class parent ON parent.oid = con.confrelid
                           JOIN pg_namespace ns ON ns.oid = parent.relnamespace
                          WHERE con.contype = 'f'
                            AND ns.nspname = 'public'
                            AND parent.relname = 'platform_plans'`
                    )
                    expect(planFkCount.rows[0]).toMatchObject({ count: 0 })
                    expect(
                        await publicTableNames(platformPool, PLATFORM_TABLES)
                    ).toEqual([...PLATFORM_TABLES].sort())
                    expect(
                        await countRows(platformPool, 'platform_plans')
                    ).toBe(4)
                    expect(
                        await countRows(platformPool, 'retention_policies')
                    ).toBe(3)
                    expect(await countRows(platformPool, 'app_config')).toBe(1)
                    expect(
                        (
                            await platformPool.query(
                                `SELECT id, name FROM public.platform_plans WHERE id = 'free'`
                            )
                        ).rows
                    ).toEqual([{ id: 'free', name: 'Free' }])

                    const suffix = randomUUID()
                        .replaceAll('-', '')
                        .slice(0, 12)
                    const seedEmail = `split-e2e-${suffix}@example.test`
                    const seedUserId = `split-e2e-user-${suffix}`
                    const seedPassword = `split-e2e-password-${suffix}`
                    secrets.push(seedPassword)
                    const seedPasswordHash =
                        betterAuthPasswordHash(seedPassword)
                    const accountId = `split-e2e-account-${suffix}`

                    // Seed auth rows directly in identity_db and health rows
                    // directly in health_db before booting any services.
                    const identityPool = openPool(
                        serviceDbs.identity.serviceUrl
                    )
                    await identityPool.query(
                        `INSERT INTO "user"
                            ("id", "name", "email", "email_verified", "role", "created_at", "updated_at")
                         VALUES ($1, 'Split E2E', $2, true, 'user', now(), now())`,
                        [seedUserId, seedEmail]
                    )
                    await identityPool.query(
                        `INSERT INTO "account"
                            ("id", "account_id", "provider_id", "user_id", "password", "created_at", "updated_at")
                         VALUES ($1, $2, 'credential', $3, $4, now(), now())`,
                        [accountId, accountId, seedUserId, seedPasswordHash]
                    )
                    const healthPool = openPool(serviceDbs.health.serviceUrl)
                    await seedHealthRows(healthPool)

                    expect(
                        (
                            await identityPool.query(
                                'SELECT email FROM "user" WHERE id = $1',
                                [seedUserId]
                            )
                        ).rows
                    ).toEqual([{ email: seedEmail }])
                    expect(
                        (
                            await identityPool.query(
                                'SELECT provider_id, user_id FROM "account" WHERE id = $1',
                                [accountId]
                            )
                        ).rows
                    ).toEqual([
                        { provider_id: 'credential', user_id: seedUserId },
                    ])
                    for (const table of HEALTH_TABLES) {
                        expect(await countRows(healthPool, table)).toBe(1)
                    }
                    expect(await allPublicTableNames(globalPool)).toEqual([
                        ...JOB_QUEUE_TABLES,
                    ])

                    for (const service of DB_SERVICES) {
                        const pool = openPool(serviceDbs[service].serviceUrl)
                        const ownTables = await pool.query(
                            `SELECT count(*)::int AS count
                               FROM information_schema.tables
                              WHERE table_schema = 'public'`
                        )
                        expect(
                            Number(
                                (
                                    ownTables.rows[0] as
                                        | { readonly count?: unknown }
                                        | undefined
                                )?.count ?? 0
                            ),
                            `${service}: own tables`
                        ).toBeGreaterThan(0)
                        expect(
                            await publicTableNames(pool, PLATFORM_TABLES),
                            `${service}: no platform tables`
                        ).toEqual([])
                        const foreignServers = await pool.query(
                            'SELECT count(*)::int AS count FROM pg_foreign_server'
                        )
                        expect(
                            foreignServers.rows[0],
                            `${service}: no foreign servers`
                        ).toMatchObject({ count: 0 })
                        const foreignTables = await pool.query(
                            'SELECT count(*)::int AS count FROM pg_foreign_table'
                        )
                        expect(
                            foreignTables.rows[0],
                            `${service}: no foreign tables`
                        ).toMatchObject({ count: 0 })
                    }
                    const platformForeignServers = await platformPool.query(
                        'SELECT count(*)::int AS count FROM pg_foreign_server'
                    )
                    expect(platformForeignServers.rows[0]).toMatchObject({
                        count: 0,
                    })
                    const platformForeignTables = await platformPool.query(
                        'SELECT count(*)::int AS count FROM pg_foreign_table'
                    )
                    expect(platformForeignTables.rows[0]).toMatchObject({
                        count: 0,
                    })
                    const globalForeignServers = await globalPool.query(
                        'SELECT count(*)::int AS count FROM pg_foreign_server'
                    )
                    expect(globalForeignServers.rows[0]).toMatchObject({
                        count: 0,
                    })
                    const globalForeignTables = await globalPool.query(
                        'SELECT count(*)::int AS count FROM pg_foreign_table'
                    )
                    expect(globalForeignTables.rows[0]).toMatchObject({
                        count: 0,
                    })

                    const projectionDir = fs.mkdtempSync(
                        join(tmpdir(), 'deployer-split-e2e-')
                    )
                    tempDir = projectionDir
                    const nodeId = randomUUID()
                    const sharedPlatformSecret = randomBytes(32).toString(
                        'hex'
                    )
                    secrets.push(sharedPlatformSecret)
                    const projection = {
                        v: 1,
                        generation: 1,
                        writtenAt: new Date().toISOString(),
                        nodeId,
                        platformSecret: sharedPlatformSecret,
                        platformSecretPrevious: [],
                        databaseUrl: globalScratch.databaseUrl,
                        node: {
                            nodeId,
                            strategy: 'local',
                            setupState: 'not_started',
                            deployerVersion: null,
                            upgradedAtVersion: null,
                            meshUrlsSnapshot: [],
                            databaseProvisioning: 'external',
                            configuredAt: null,
                            updatedAt: new Date().toISOString(),
                            scanConfig: null,
                            postSetupFlags: null,
                            swarmConfig: null,
                        },
                    }
                    const projectionNames: readonly ChildName[] = [
                        ...DB_SERVICES,
                        'bff',
                    ]
                    for (const name of projectionNames) {
                        const projectionPath = join(
                            projectionDir,
                            `${name}.json`
                        )
                        fs.writeFileSync(
                            projectionPath,
                            `${JSON.stringify(projection)}\n`,
                            { mode: 0o600 }
                        )
                        fs.chmodSync(projectionPath, 0o600)
                    }
                    const tsconfigs = new Map<ChildName, string>()
                    for (const name of projectionNames) {
                        tsconfigs.set(
                            name,
                            writeServiceTsconfig(name, projectionDir)
                        )
                    }

                    // Preflight only TCP-connects to Redis (it never sends PING
                    // or a command), so a plain TCP listener satisfies it.
                    const redisPort = await new Promise<number>(
                        (resolve, reject) => {
                            const server = createServer((socket) => {
                                redisSockets.add(socket)
                                socket.on('close', () => {
                                    redisSockets.delete(socket)
                                })
                                socket.on('error', () => {
                                    redisSockets.delete(socket)
                                })
                            })
                            redisServer = server
                            server.once('error', reject)
                            server.listen(0, SERVER_HOST, () => {
                                const address = server.address()
                                if (
                                    address === null ||
                                    typeof address === 'string'
                                ) {
                                    server.close()
                                    reject(
                                        new Error(
                                            'Redis TCP stub did not bind a numeric port'
                                        )
                                    )
                                    return
                                }
                                resolve(address.port)
                            })
                        }
                    )
                    const bffPort = await findFreePort()
                    const bffBaseUrl = `http://${SERVER_HOST}:${String(bffPort)}`

                    const baseChildEnv = stripChildEnv(process.env)
                    const commonChildEnv = (
                        name: ChildName
                    ): NodeJS.ProcessEnv => ({
                        ...baseChildEnv,
                        NODE_ENV: 'test',
                        PLATFORM_DB_URL: platformScratch.serviceUrl,
                        NODE_CONFIG_SOURCE: 'prefer',
                        NODE_CONFIG_PROJECTION_PATH: join(
                            projectionDir,
                            `${name}.json`
                        ),
                        NODE_LOCAL_DB_PATH: join(
                            projectionDir,
                            `${name}-local.db`
                        ),
                        NODE_AGENT_SOCKET: join(
                            projectionDir,
                            `missing-${name}.sock`
                        ),
                        NODE_AGENT_ADMIN_SOCKET: join(
                            projectionDir,
                            `missing-${name}-admin.sock`
                        ),
                        NODE_AGENT_SUPERVISE: 'false',
                        NODE_AGENT_SWARM_MODE: 'true',
                        MANAGED_REDIS_ENABLED: 'true',
                        MANAGED_REDIS_URL: `redis://${SERVER_HOST}:${String(redisPort)}`,
                        PREFLIGHT_WAIT_MS: '20000',
                        DISABLE_AUTO_SCAN: 'true',
                        PLATFORM_DB_BACKUP_INTERVAL_SECONDS: '0',
                        SERVICE_NAME: `svc-${name}`,
                    })
                    const childEnvFor = (
                        service: DbService
                    ): NodeJS.ProcessEnv => {
                        const db = serviceDbs[service]
                        return {
                            ...commonChildEnv(service),
                            DB_SERVICE: service,
                            SERVICE_DB_URL: db.serviceUrl,
                            SERVICE_DB_PASSWORD: db.password,
                            AUTH_PROVIDER:
                                service === 'identity' ? 'local' : 'remote',
                            ...(service === 'identity'
                                ? {}
                                : { AUTH_SERVICE_URL: IDENTITY_URL }),
                        }
                    }
                    const bffChildEnv = (): NodeJS.ProcessEnv => {
                        const env = commonChildEnv('bff')
                        // The BFF is stateless and receives no DB credentials at all.
                        delete env.PLATFORM_DB_URL
                        return {
                            ...env,
                            BFF_PORT: String(bffPort),
                            AUTH_PROVIDER: 'remote',
                            AUTH_SERVICE_URL: IDENTITY_URL,
                            // BFF edge mints actor claims for peers using the same
                            // platform secret the services verify with.
                            ACTOR_CLAIM_SECRET: sharedPlatformSecret,
                        }
                    }

                    const tsconfigOf = (name: ChildName): string => {
                        const tsconfig = tsconfigs.get(name)
                        if (tsconfig === undefined) {
                            throw new Error(
                                `${name} tsconfig was not written`
                            )
                        }
                        return tsconfig
                    }

                    const identityHandle = spawnChild(
                        'identity',
                        childEnvFor('identity'),
                        tsconfigOf('identity'),
                        IDENTITY_URL
                    )
                    handles.push(identityHandle)
                    await waitForServicesReady(
                        [identityHandle],
                        READY_DEADLINE_MS,
                        secrets
                    )

                    for (const service of PROCESS_SERVICES) {
                        if (service === 'identity') continue
                        handles.push(
                            spawnChild(
                                service,
                                childEnvFor(service),
                                tsconfigOf(service),
                                `http://127.0.0.1:${String(apiServicePort(service))}`
                            )
                        )
                    }
                    await waitForServicesReady(
                        handles,
                        READY_DEADLINE_MS,
                        secrets
                    )

                    const bffHandle = spawnChild(
                        'bff',
                        bffChildEnv(),
                        tsconfigOf('bff'),
                        bffBaseUrl
                    )
                    handles.push(bffHandle)
                    await waitForServicesReady(
                        [bffHandle],
                        READY_DEADLINE_MS,
                        secrets
                    )

                    // Rule out a crash loop after readiness first flips.
                    await sleep(1000)
                    for (const handle of handles) {
                        assertChildAlive(handle, secrets)
                        const health = await fetchProbe(
                            `${handle.baseUrl}/health`
                        )
                        const ready = await fetchProbe(
                            `${handle.baseUrl}/health/ready`
                        )
                        if (
                            health === null ||
                            health.status !== 200 ||
                            ready === null ||
                            ready.status !== 200 ||
                            !isRecord(ready.body) ||
                            ready.body.status !== 'ready'
                        ) {
                            throw new Error(
                                `Service ${handle.service} failed its settled probe: health=${
                                    health === null
                                        ? 'unreachable'
                                        : `${String(health.status)} ${health.bodyText}`
                                } ready=${
                                    ready === null
                                        ? 'unreachable'
                                        : `${String(ready.status)} ${ready.bodyText}`
                                }\n--- ${handle.service} log tail ---\n${logTailOf(handle, secrets)}`
                            )
                        }
                        expect(handle.child.exitCode).toBeNull()
                        expect(handle.child.signalCode).toBeNull()
                        expect(handle.child.killed).toBe(false)
                    }

                    for (const handle of handles) {
                        if (handle.service === 'bff') continue
                        if (!handle.sawSplitLog) {
                            throw new Error(
                                `Service ${handle.service} did not log "Own database for ${handle.service}".\n--- ${handle.service} log tail ---\n${logTailOf(handle, secrets)}`
                            )
                        }
                        expect(handle.sawSplitLog).toBe(true)
                    }

                    for (const service of DB_SERVICES) {
                        const pool = openPool(
                            serviceDbs[service].databaseUrl
                        )
                        const journal = await pool.query(
                            'SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations'
                        )
                        expect(journal.rows[0]).toMatchObject({
                            count: listServiceMigrations(service).length,
                        })
                    }

                    // ── identity HTTP: credential check ───────────────────
                    const checkResponse = await fetch(
                        `${IDENTITY_URL}/user/check/email?email=${encodeURIComponent(seedEmail)}`
                    )
                    expect(checkResponse.status).toBe(200)
                    expect(await checkResponse.json()).toEqual({
                        exists: true,
                    })

                    const missingResponse = await fetch(
                        `${IDENTITY_URL}/user/check/email?email=${encodeURIComponent(`missing-${suffix}@example.test`)}`
                    )
                    expect(missingResponse.status).toBe(200)
                    expect(await missingResponse.json()).toEqual({
                        exists: false,
                    })

                    // ── BFF HTTP ───────────────────────────────────────────
                    // Authenticated login + BFF `/auth/session` are deferred
                    // until the identity auth hardening workstream lands.
                    // `/user/check/email` above already reads the seeded rows
                    // directly from identity_db.
                    const bffHealth = await fetchProbe(
                        `${bffBaseUrl}/health`
                    )
                    expect(bffHealth?.status).toBe(200)
                    const bffReady = await fetchProbe(
                        `${bffBaseUrl}/health/ready`
                    )
                    expect(bffReady?.status).toBe(200)
                    expect(bffReady?.body).toMatchObject({ status: 'ready' })

                    const platformHealth = await fetchProbe(
                        `${bffBaseUrl}/health/platform`,
                        15_000
                    )
                    if (platformHealth?.status !== 200) {
                        throw new Error(
                            `BFF /health/platform failed: ${
                                platformHealth === null
                                    ? 'unreachable'
                                    : `${String(platformHealth.status)} ${platformHealth.bodyText}`
                            }\n--- bff log tail ---\n${logTailOf(bffHandle, secrets)}`
                        )
                    }
                    expect(isRecord(platformHealth.body)).toBe(true)
                    const platformServices = isRecord(platformHealth.body)
                        ? platformHealth.body.services
                        : undefined
                    expect(Array.isArray(platformServices)).toBe(true)
                    const servicesList = Array.isArray(platformServices)
                        ? platformServices
                        : []
                    for (const name of PROCESS_SERVICES) {
                        const entry = servicesList.find(
                            (candidate) =>
                                isRecord(candidate) &&
                                candidate.name === name
                        )
                        expect(entry).toMatchObject({
                            name,
                            healthy: true,
                        })
                    }

                    const bffProjectsAnonymous = await fetchProbe(
                        `${bffBaseUrl}/projects`
                    )
                    expect(bffProjectsAnonymous?.status).toBe(401)

                    // Direct project service auth edge.
                    const projectHandle = handles.find(
                        (handle) => handle.service === 'project'
                    )
                    if (projectHandle === undefined) {
                        throw new Error('project child handle is missing')
                    }
                    const projectProbe = await fetchProbe(
                        `${projectHandle.baseUrl}/projects`
                    )
                    if (projectProbe?.status !== 401) {
                        throw new Error(
                            `Expected anonymous GET /projects on project to answer 401, got ${
                                projectProbe === null
                                    ? 'unreachable'
                                    : `${String(projectProbe.status)} ${projectProbe.bodyText}`
                            }\n--- project log tail ---\n${logTailOf(projectHandle, secrets)}`
                        )
                    }

                    // Children still alive after the HTTP surface checks.
                    for (const handle of handles) {
                        assertChildAlive(handle, secrets)
                    }
                } catch (error: unknown) {
                    testFailure = error
                    throw error
                } finally {
                    await stopChildren(handles)
                    await Promise.allSettled(
                        pools.map((pool) => pool.end())
                    )
                    for (const key of ENV_KEYS) {
                        const previous = savedEnv.get(key)
                        if (previous === undefined) {
                            Reflect.deleteProperty(process.env, key)
                        } else {
                            process.env[key] = previous
                        }
                    }
                    try {
                        await closeRedisStub(redisServer, redisSockets)
                    } catch (error: unknown) {
                        cleanupErrors.push(
                            new Error(
                                `Could not close Redis stub: ${redactText(messageOf(error), secrets)}`
                            )
                        )
                    }
                    if (tempDir !== null) {
                        try {
                            fs.rmSync(tempDir, {
                                recursive: true,
                                force: true,
                            })
                        } catch (error: unknown) {
                            cleanupErrors.push(
                                new Error(
                                    `Could not remove temp dir: ${redactText(messageOf(error), secrets)}`
                                )
                            )
                        }
                    }
                    if (adminPool !== null) {
                        try {
                            await dropScratchResources(
                                adminPool,
                                createdDatabases,
                                createdRoles,
                                secrets,
                                cleanupErrors
                            )
                        } catch (error: unknown) {
                            cleanupErrors.push(
                                new Error(
                                    `Could not drop scratch resources: ${redactText(messageOf(error), secrets)}`
                                )
                            )
                        }
                        try {
                            await adminPool.end()
                        } catch (error: unknown) {
                            cleanupErrors.push(
                                new Error(
                                    `Could not close admin pool: ${redactText(messageOf(error), secrets)}`
                                )
                            )
                        }
                    }
                    if (testFailure === undefined && cleanupErrors.length > 0) {
                        throw new Error(
                            `Cleanup failed: ${cleanupErrors.map(messageOf).join('; ')}`
                        )
                    }
                    if (testFailure !== undefined && cleanupErrors.length > 0) {
                        console.error(
                            `Cleanup failed after test error: ${cleanupErrors.map(messageOf).join('; ')}`
                        )
                    }
                }
            },
            TEST_TIMEOUT_MS
        )
    }
)
