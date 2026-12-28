import { randomUUID } from 'node:crypto'

import {
    ConsoleLogger,
    type LoggerService,
    type LogLevel,
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { ExpressAdapter } from '@nestjs/platform-express'
import { Effect } from 'effect'
import express from 'express'

import { logger } from '@n0safe-labs/logger'

import { type RequirementsMet } from '@deployer/nest-effect'

import { accessLogEdge } from '../core/middlewares/access-log.edge'
import { requestContextEdge } from '../core/middlewares/internal-error/request-context.edge'
import {
    buildAllowedOrigins,
    resolveCorsDecision,
    CORS_ALLOWED_HEADERS,
} from '../core/utils/cors/cors.utils'

import {
    enforceAccessAudit,
    modulesOf,
    type AccessAuditMode,
} from './access-audit/access-audit'
import {
    containerHttpEdge,
    mountHttpEdge,
    type HttpEdgeEntry,
} from './http-edge/http-edge'
import {
    PreflightService,
    type PreflightServiceShape,
} from './preflight/preflight.service'

import type { PreflightDependency, PreflightReport } from './preflight/types'
import type { INestApplication, Type } from '@nestjs/common'
import type { NestApplicationOptions } from '@nestjs/common'

/**
 * CORS for a platform app.
 *
 * Cookie presence separates the credentialed (allowlisted) path from the
 * credential-free app-instance-token path — see `resolveCorsDecision`. Every app
 * uses the same policy because a browser reaches the BFF and (through it)
 * nothing else: a service's CORS answer only ever matters to the BFF, and making
 * it identical removes a class of "works locally, 403 in compose" reports.
 */
export function createCorsMiddleware(): express.RequestHandler {
    const corsAllowedOrigins = buildAllowedOrigins(
        process.env as Record<string, string | undefined>
    )
    const isDevelopment = process.env.NODE_ENV !== 'production'

    return (req, res, next) => {
        const cookieHeader = req.headers.cookie
        const hasCookieHeader =
            typeof cookieHeader === 'string' && cookieHeader.length > 0

        const decision = resolveCorsDecision({
            origin: req.headers.origin,
            hasCookieHeader,
            allowedOrigins: corsAllowedOrigins,
            isDevelopment,
            // The host this request was addressed to: its console siblings are
            // first-party even when they are not in the deployment-wide list.
            ...(req.headers.host === undefined
                ? {}
                : { apiHost: req.headers.host }),
        })

        if (decision.allowOrigin) {
            res.setHeader(
                'Access-Control-Allow-Origin',
                req.headers.origin ?? '*'
            )
            if (decision.allowCredentials) {
                res.setHeader('Access-Control-Allow-Credentials', 'true')
                res.setHeader('Access-Control-Expose-Headers', 'Set-Cookie')
            }
            res.setHeader(
                'Access-Control-Allow-Methods',
                'GET, POST, PUT, DELETE, PATCH, OPTIONS'
            )
            res.setHeader(
                'Access-Control-Allow-Headers',
                CORS_ALLOWED_HEADERS.join(', ')
            )
        }

        if (req.method === 'OPTIONS') {
            res.status(204).end()
            return
        }

        next()
    }
}

const BOOT_STATE_KEY = Symbol.for('deployer.boot.lifecycle')

type BootState = {
    readonly bootId: string
    lifecycleInstalled: boolean
}

function bootState(): BootState {
    const store = globalThis as unknown as Record<
        symbol,
        BootState | undefined
    >
    const existing = store[BOOT_STATE_KEY]
    if (existing !== undefined) return existing
    const created: BootState = {
        bootId: `${String(process.pid)}-${randomUUID().slice(0, 8)}`,
        lifecycleInstalled: false,
    }
    store[BOOT_STATE_KEY] = created
    return created
}

/** Stable per-process boot identifier, carried by boot and shutdown log lines. */
export function getBootId(): string {
    return bootState().bootId
}

/**
 * Log the signal/exit that ends this process, once per process.
 *
 * `bun --watch` restarts by signalling the old process (SIGTERM), so the signal
 * is the only honest reload cause available here — no file path is known in the
 * child. `once` keeps the listener from swallowing the default termination:
 * after this handler (and Nest's shutdown hooks) finish, the signal re-raises as
 * before.
 */
function installBootLifecycleLogging(appName: string): void {
    const state = bootState()
    if (state.lifecycleInstalled) return
    state.lifecycleInstalled = true
    const log = logger.scope(appName)
    const signals = [
        { signal: 'SIGTERM', reason: 'shutdown-or-watch-reload' },
        { signal: 'SIGINT', reason: 'interrupt' },
        { signal: 'SIGHUP', reason: 'reload' },
    ] as const
    for (const { signal, reason } of signals) {
        process.once(signal, () => {
            log.info(
                `boot lifecycle: received ${signal} (${reason}) (boot ${state.bootId})`,
                {
                    bootId: state.bootId,
                    app: appName,
                    pid: process.pid,
                    signal,
                    reason,
                }
            )
        })
    }
    process.once('beforeExit', () => {
        log.info(
            `boot lifecycle: beforeExit (event loop drained) (boot ${state.bootId})`,
            {
                bootId: state.bootId,
                app: appName,
                pid: process.pid,
                reason: 'beforeExit',
            }
        )
    })
}

export interface BootstrapLogger extends LoggerService {
    /** How many RouterExplorer `Mapped ... route` lines were seen (suppressed or not). */
    readonly routeCount: () => number
    /** Emit the one-line route-map summary. */
    readonly emitRouteSummary: (appName?: string) => void
}

const LOG_LEVEL_TO_NEST: Readonly<
    Record<string, readonly LogLevel[]>
> = {
    trace: ['verbose', 'debug', 'log', 'warn', 'error', 'fatal'],
    debug: ['debug', 'log', 'warn', 'error', 'fatal'],
    info: ['log', 'warn', 'error', 'fatal'],
    warn: ['warn', 'error', 'fatal'],
    error: ['error', 'fatal'],
    fatal: ['fatal'],
    silent: [],
}

/**
 * Translate the shared `LOG_LEVEL` env value into Nest `ConsoleLogger` levels.
 * Unset or invalid values return `undefined`, leaving Nest's default (including
 * `NEST_LOG_LEVEL`) untouched.
 */
export function bootstrapLogLevels(
    value: string | undefined = process.env.LOG_LEVEL
): LogLevel[] | undefined {
    const key = value?.trim().toLowerCase()
    if (!key) return undefined
    const levels = LOG_LEVEL_TO_NEST[key]
    return levels === undefined ? undefined : [...levels]
}

class IsoConsoleLogger extends ConsoleLogger {
    protected override getTimestamp(): string {
        return new Date().toISOString()
    }
}

/**
 * Nest's default logger, minus the per-route firehose.
 *
 * Dev boot logs were 70% `RouterExplorer ... Mapped` lines. Suppress those (and
 * the matching `RoutesResolver` controller lines) unless `APP_ROUTE_LOG=true`
 * asks for them back, count the mapped routes, and emit one summary line after
 * init. Every other Nest log (warn/error/debug/other contexts) passes through
 * the ordinary ConsoleLogger with ISO timestamps and its normal level filtering,
 * with `LOG_LEVEL` (when valid) overriding the enabled levels.
 */
export function createBootstrapLogger(
    options: { readonly logRoutes?: boolean } = {}
): BootstrapLogger {
    const logLevels = bootstrapLogLevels(process.env.LOG_LEVEL)
    const delegate =
        logLevels === undefined
            ? new IsoConsoleLogger()
            : new IsoConsoleLogger({ logLevels })
    const logRoutes =
        options.logRoutes ?? process.env.APP_ROUTE_LOG === 'true'
    let mappedRoutes = 0

    const lastContext = (params: readonly unknown[]): string | undefined => {
        const last = params.at(-1)
        return typeof last === 'string' ? last : undefined
    }
    const isMappedRoute = (
        message: unknown,
        params: readonly unknown[]
    ): boolean =>
        typeof message === 'string' &&
        message.startsWith('Mapped {') &&
        lastContext(params) === 'RouterExplorer'
    const isControllerMapping = (
        message: unknown,
        params: readonly unknown[]
    ): boolean =>
        typeof message === 'string' &&
        lastContext(params) === 'RoutesResolver' &&
        /\{[^}]*\}(?: \(version: [^)]+\))?:$/.test(message)
    const suppress = (message: unknown, params: readonly unknown[]): boolean => {
        if (isMappedRoute(message, params)) {
            mappedRoutes += 1
            return !logRoutes
        }
        if (isControllerMapping(message, params)) return !logRoutes
        return false
    }

    return {
        log(message: unknown, ...params: unknown[]): void {
            if (suppress(message, params)) return
            delegate.log(message, ...params)
        },
        error(message: unknown, ...params: unknown[]): void {
            delegate.error(message, ...params)
        },
        warn(message: unknown, ...params: unknown[]): void {
            delegate.warn(message, ...params)
        },
        debug(message: unknown, ...params: unknown[]): void {
            delegate.debug(message, ...params)
        },
        verbose(message: unknown, ...params: unknown[]): void {
            delegate.verbose(message, ...params)
        },
        fatal(message: unknown, ...params: unknown[]): void {
            delegate.fatal(message, ...params)
        },
        setLogLevels(levels: Parameters<ConsoleLogger['setLogLevels']>[0]): void {
            delegate.setLogLevels(levels)
        },
        routeCount: () => mappedRoutes,
        emitRouteSummary(appName?: string): void {
            const scope =
                appName === undefined
                    ? logger.scope('bootstrap')
                    : logger.scope(appName)
            scope.info(`${String(mappedRoutes)} routes mapped`, {
                routes: mappedRoutes,
            })
        },
    }
}

/** The `NestFactory` options every app shares. */
export function apiAppOptions(options: {
    readonly logger?: LoggerService
} = {}): NestApplicationOptions {
    return {
        // `snapshot` traces the whole bootstrap on every start, costing boot time and
        // memory, so it is opt-in rather than implied by NODE_ENV: a dev who is not
        // debugging startup should not pay for it. Set APP_BOOT_SNAPSHOT=true to get
        // a readable boot trace.
        snapshot: process.env.APP_BOOT_SNAPSHOT === 'true',
        // Nest must not parse the body twice: each app hands it an Express
        // instance it built itself (so CORS and the probes can answer before the
        // graph resolves).
        bodyParser: false,
        logger: options.logger ?? createBootstrapLogger(),
    }
}

/**
 * A ceiling on JSON bodies (`SEC-026`).
 *
 * The apps run with `bodyParser: false`, so nothing upstream reads a length: a caller can post a 500 MB JSON document and
 * the process buffers it before validation ever sees a field. This checks `content-length` BEFORE the body is consumed,
 * so the rejection costs a header read.
 *
 * JSON only, on purpose. `uploadBundle` is multipart and legitimately large, and a cap that had to exempt it would be
 * the same cap everywhere else. A chunked body without `content-length` is not caught here — that is the streaming case,
 * which belongs to the route that consumes it.
 */
/** 10 MiB: large enough for a task payload, small enough to bound one request. */
export const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024

export function jsonBodyLimit(
    maxBytes: number = MAX_JSON_BODY_BYTES
): express.RequestHandler {
    return (req, res, next) => {
        const contentType = req.headers['content-type'] ?? ''
        if (!contentType.includes('application/json')) {
            next()
            return
        }

        const declared = Number(req.headers['content-length'] ?? '0')
        if (Number.isFinite(declared) && declared > maxBytes) {
            res.status(413).json({
                statusCode: 413,
                code: 'PAYLOAD_TOO_LARGE',
                message: `request body exceeds ${String(maxBytes)} bytes`,
            })
            return
        }
        next()
    }
}

/** The bare Express instance an app's middleware is attached to. */
export function createGateway(): express.Express {
    const gateway = express()
    gateway.use(jsonBodyLimit())
    gateway.use(createCorsMiddleware())
    return gateway
}

/**
 * Liveness, registered on the raw Express gateway BEFORE Nest's router is mounted.
 *
 * Mounted after the HTTP edge so request ids and access logs cover `/health`, but
 * before `app.init()`: registering it as a controller would be a lie in exactly
 * the window the orchestrator probes it most, because no controller exists while
 * the graph is still resolving.
 */
export function mountLiveness(gateway: express.Express): void {
    gateway.get('/health', (_req, res) => {
        res.status(200).json({ status: 'ok', uptime: process.uptime() })
    })
}

/**
 * Create a platform app from a root module, UNSTARTED.
 *
 * `init()` is called but `listen()` is not: the caller owns the port, because
 * the port is the one thing that differs between the apps (and the tests bind
 * `0` to avoid colliding with a live dev stack).
 *
 * Deliberately not `createApplicationContext`: that skips the HTTP adapter, so
 * the app a `compile`-style check validates would not be the app that ships.
 */
export async function createApiServerApp(
    rootModule: Type<unknown>,
    options: {
        /** App name used by lifecycle and route-summary logs. */
        readonly name?: string
        readonly edge?: readonly HttpEdgeEntry[]
        /**
         * Raw handlers mounted on the bare Express gateway BEFORE Nest and before any body parser.
         * A webhook proxy needs the request's exact bytes; a parser mounted earlier consumes them.
         */
        readonly preHandlers?: readonly express.RequestHandler[]
        /** Procedures still allowed to have no access middleware while the migration runs (`AUTHZ-012`); only shrinks. */
        readonly accessLedger?: readonly string[]
        /**
         * `strict` (the default): refuse to start on any procedure with no access declaration outside the ledger
         * (and on a stale ledger entry); a clean run with an empty ledger arms per-area `enforce`.
         * `report` only logs, `off` skips the audit — both remain explicit opt-outs.
         */
        readonly accessAudit?: AccessAuditMode
    } = {}
): Promise<INestApplication> {
    const gateway = createGateway()
    for (const handler of options.preHandlers ?? []) gateway.use(handler)
    installBootLifecycleLogging(options.name ?? 'api')
    const routeLogger = createBootstrapLogger()

    const app = await NestFactory.create(
        rootModule,
        new ExpressAdapter(gateway),
        apiAppOptions({ logger: routeLogger })
    )
    applySecurityHeaders(app)
    // Between `create()` (the container is live) and `init()` (the router is registered): the edge runs before any route.
    // Request context first (ids for everything after), access log second (sees every response), then what the container
    // holds (Better Auth's routes, if `AuthModule` is imported), then what the app adds.
    mountHttpEdge(app, [
        requestContextEdge(),
        accessLogEdge(),
        ...containerHttpEdge(app),
        ...(options.edge ?? []),
    ])
    // Registered AFTER the edge so request ids and access logs cover `/health` too, and BEFORE `init()` so the probe
    // answers without a controller (Nest's router is mounted during `init()`).
    mountLiveness(gateway)
    app.enableShutdownHooks()
    await app.init()
    routeLogger.emitRouteSummary(options.name)
    enforceAccessAudit(modulesOf(app), {
        ledger: options.accessLedger,
        mode: options.accessAudit ?? 'strict',
    })

    return app
}

/**
 * Baseline response headers (`SEC-025`).
 *
 * The API answers JSON and the occasional auth HTML page, so these are the headers that are true for both:
 * no MIME sniffing, no framing, and no referrer leaking a signed URL to a third party. There is deliberately no
 * Content-Security-Policy here — the auth handler serves an interactive reference page, and a policy that permits it
 * would be a policy in name only. HSTS belongs to the edge that terminates TLS, not to a process that also runs on
 * plain HTTP in dev.
 */
function applySecurityHeaders(app: INestApplication): void {
    app.use(
        (
            _req: unknown,
            res: { setHeader: (name: string, value: string) => void },
            next: () => void
        ) => {
            res.setHeader('X-Content-Type-Options', 'nosniff')
            res.setHeader('X-Frame-Options', 'DENY')
            res.setHeader('Referrer-Policy', 'no-referrer')
            next()
        }
    )
}

/** Build the graph WITHOUT an HTTP adapter, for a boot check. */
export async function createCompileContext(rootModule: Type<unknown>) {
    const routeLogger = createBootstrapLogger()
    const context = await NestFactory.createApplicationContext(
        rootModule,
        apiAppOptions({ logger: routeLogger })
    )
    if (routeLogger.routeCount() > 0) routeLogger.emitRouteSummary()
    return context
}

/**
 * Start a platform app on `port`, proving its dependencies before it serves.
 *
 * The single entry point every app's `main.ts` calls, so "what a started app
 * looks like" is defined once — including the ORDER, which is load-bearing:
 *
 *   1. build the graph and `init()` it        (DI resolved, providers alive)
 *   2. **bind the port**                      (liveness answers from here)
 *   3. run dependency preflight               (`/health/ready` is 503 until it passes)
 *   4. exit non-zero if a dependency is missing
 *
 * BINDING BEFORE PREFLIGHT is deliberate and not an optimisation. A swarm or
 * compose healthcheck whose target port does not exist yet reports the task as
 * DEAD, and the orchestrator then restarts a process that is merely waiting for
 * its database — a restart loop that never converges. Binding first means the
 * probe always gets an answer, and the answer during startup is the honest one:
 * liveness 200, readiness 503.
 *
 * WHAT THIS DOES NOT DO: it does not throw when a dependency is missing. The
 * exit code is the signal, and a thrown error here would be caught by `main.ts`
 * and reported as an unhandled boot failure — which reads like a code defect
 * rather than "the database is not up yet".
 */
export async function bootstrapApiServer<M extends Type<unknown>>(options: {
    /** The composition root, accepted only once its requirement set is empty. */
    rootModule: M & RequirementsMet<M>
    port: number
    /**
     * The interface to bind. Defaults to every interface (`0.0.0.0`); an app whose peer door must stay off the public
     * one binds the node's own address instead.
     */
    host?: string
    name: string
    /**
     * Dependency set to prove before serving. Omit for an app with none, in which
     * case the port binds and the app is immediately ready.
     */
    dependencies?: readonly PreflightDependency[]
    /** Extra HTTP-edge pieces for this app (plain functions, mounted after the container's own). */
    edge?: readonly HttpEdgeEntry[]
    /** Raw handlers on the Express gateway, before Nest and every body parser (webhook proxies). */
    preHandlers?: readonly express.RequestHandler[]
    /** Procedures still allowed to have no access middleware (`accessAudit: 'strict'` refuses any other). */
    accessLedger?: readonly string[]
    /** Defaults to `'strict'` in `createApiServerApp`; pass `'report'` or `'off'` to opt out. */
    accessAudit?: AccessAuditMode
}): Promise<INestApplication> {
    const bootId = getBootId()
    const appLog = logger.scope(options.name)
    appLog.info(
        `boot start: ${options.name} on ${options.host ?? '0.0.0.0'}:${String(options.port)} (boot ${bootId})`,
        {
            bootId,
            app: options.name,
            port: options.port,
            host: options.host ?? '0.0.0.0',
        }
    )
    const app = await createApiServerApp(options.rootModule, {
        name: options.name,
        edge: options.edge,
        preHandlers: options.preHandlers,
        accessLedger: options.accessLedger,
        accessAudit: options.accessAudit,
    })

    // `init()` already ran inside `createApiServerApp`, so the container is live.
    // An app that declares NO dependencies (`DEPENDENCIES.none`) never imports `PreflightModule`, so there is
    // nothing to look up. Asking anyway is fatal, not `null`: `app.get(..., { strict: false })` throws
    // `UnknownElementException` for a provider that exists nowhere, and Nest's exception zone around the application
    // handle logs it and aborts the process before any `try/catch` here could see it (the node agent crash-looped on
    // exactly this). The node agent also owns its own readiness (`SERVICE_READINESS`), by design.
    const preflight: PreflightServiceShape | null =
        options.dependencies?.length === 0
            ? null
            : app.get<typeof PreflightService, PreflightServiceShape | null>(
                  PreflightService,
                  { strict: false }
              )

    // Bind BEFORE the checks. See the ordering note above.
    await app.listen(options.port, options.host ?? '0.0.0.0')
    appLog.info(
        `🚀 ${options.name} listening on ${options.host ?? '0.0.0.0'}:${String(options.port)} (boot ${bootId})`,
        {
            bootId,
            app: options.name,
            port: options.port,
            host: options.host ?? '0.0.0.0',
        }
    )

    if (preflight !== null) {
        const report = await Effect.runPromise(preflight.run())
        if (!report.ready) {
            // Close the listener so the port is not left answering probes with a
            // process that will not serve, then exit non-zero for the orchestrator.
            await app.close()
            throw new DependencyNotReadyError(options.name, report)
        }
    }

    return app
}

/**
 * A dependency the app declares was not usable in time.
 *
 * A distinct type so `main.ts` can exit with the documented "engine/dependency
 * unavailable" code instead of the generic failure code, and so the CLI — which
 * runs the same checks — can recognise the same condition.
 */
export class DependencyNotReadyError extends Error {
    readonly appName: string
    readonly report: PreflightReport

    constructor(appName: string, report: PreflightReport) {
        super(
            `${appName} cannot serve: ${report.results
                .filter((result) => result.outcome === 'failed')
                .map((result) => `${result.dependency} (${result.detail})`)
                .join(', ')}`
        )
        this.name = 'DependencyNotReadyError'
        this.appName = appName
        this.report = report
    }
}
