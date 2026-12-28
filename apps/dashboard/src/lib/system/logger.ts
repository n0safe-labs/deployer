/**
 * The dashboard's logging facade: the one place business code logs through,
 * so "no console, use the logger" holds. It wraps `@n0safe-labs/logger`:
 * the default sink is backed by an `AppLogger('dashboard')` instance (see
 * `vendorLogger` below), while tests inject a fake `LogSink` via
 * `createLogger(scope, { sink })` and keep the facade's level gating,
 * `[scope]` prefix and variadic args unchanged.
 *
 * The vendor API is not re-exported: its `child(bindings)` takes structured
 * data and its methods take at most `(msg, data | Error)` across seven
 * levels, which does not match this facade's `child(scope: string)`,
 * variadic calls and four levels. `buildLogger` below owns gating and
 * prefixing; the default sink only forwards accepted records to the
 * vendor logger.
 *
 * Importable from both server and client components: the vendor package
 * is browser-safe (no static `pino` import in its dist; in the browser
 * its pino factory is `null` and its console backend takes over), so no
 * server-only import enters the client bundle through this module. The
 * only environment reads here are `NODE_ENV` (build-time) and `LOG_LEVEL`
 * (guarded `process` lookup, ignored when unset or invalid).
 */

import {
    AppLogger,
    createLogger as createVendorLogger,
    type Logger as VendorLogger,
    type LogData as VendorLogData,
} from '@n0safe-labs/logger'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

type EffectiveLogLevel = LogLevel | 'silent'

export interface LogSink {
    debug(message: string, ...args: unknown[]): void
    info(message: string, ...args: unknown[]): void
    warn(message: string, ...args: unknown[]): void
    error(message: string, ...args: unknown[]): void
}

export interface Logger {
    debug(message: string, ...args: unknown[]): void
    info(message: string, ...args: unknown[]): void
    warn(message: string, ...args: unknown[]): void
    error(message: string, ...args: unknown[]): void
    /** A logger that prefixes every message with `[scope]` (nested: `[a:b]`). */
    child(scope: string): Logger
    /** Alias of {@link Logger.child}. */
    scope(name: string): Logger
}

export interface CreateLoggerOptions {
    /**
     * Minimum level emitted; defaults to `LOG_LEVEL` when valid, otherwise
     * `debug` in development and `info` elsewhere.
     */
    level?: LogLevel
    /** Where accepted records go; defaults to {@link consoleSink}. */
    sink?: LogSink
}

const LEVEL_PRIORITY: Record<EffectiveLogLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
    silent: 100,
}

/**
 * The vendor logger backing the default sink. `createAppLogger('dashboard')`
 * cannot carry a level override, so construct `AppLogger` directly with a
 * `debug`-level base logger scoped `dashboard` — the same scope
 * `createAppLogger('dashboard')` applies via `logger.scope(tag)`. Facade
 * gating in `buildLogger` stays authoritative (it decides from `NODE_ENV`
 * or the caller's `level`); the vendor level only has to admit everything
 * the facade may emit, i.e. `debug` up.
 */
const vendorLogger: VendorLogger = new AppLogger(
    'dashboard',
    createVendorLogger({ level: 'debug', scope: 'dashboard' })
).log

/**
 * Normalise one variadic arg into the vendor's `LogData` payload: plain
 * objects pass through, an `Error` becomes `{ err }`, and anything else is
 * wrapped as `{ value }`. Wrapping (instead of forwarding scalars) keeps
 * both vendor backends sane — pino merges an object payload into the
 * record and the browser console backend spreads it the same way.
 */
function toVendorData(arg: unknown): VendorLogData {
    if (arg instanceof Error) return { err: arg }
    if (typeof arg === 'object' && arg !== null && !Array.isArray(arg)) {
        return arg as VendorLogData
    }
    return { value: arg }
}

/**
 * Forward one accepted facade record to the vendor logger. The vendor
 * methods take at most `(message, data | Error)`, so the facade's variadic
 * args map as follows: none → `vendor(message)`; a single `Error` at
 * `warn`/`error` → `vendor(message, error)` (the vendor's native overload);
 * a single other arg → `vendor(message, toVendorData(arg))`; many args →
 * `vendor(message, { values: [...args] })` (lossless under the 2-arg limit).
 */
function emitToVendor(level: LogLevel, message: string, args: unknown[]): void {
    if (args.length === 0) {
        switch (level) {
            case 'debug':
                vendorLogger.debug(message)
                break
            case 'info':
                vendorLogger.info(message)
                break
            case 'warn':
                vendorLogger.warn(message)
                break
            case 'error':
                vendorLogger.error(message)
                break
        }
        return
    }

    const firstArg: unknown = args[0]
    if (
        args.length === 1 &&
        firstArg instanceof Error &&
        (level === 'warn' || level === 'error')
    ) {
        if (level === 'warn') vendorLogger.warn(message, firstArg)
        else vendorLogger.error(message, firstArg)
        return
    }

    const data: VendorLogData =
        args.length === 1 ? toVendorData(firstArg) : { values: [...args] }
    switch (level) {
        case 'debug':
            vendorLogger.debug(message, data)
            break
        case 'info':
            vendorLogger.info(message, data)
            break
        case 'warn':
            vendorLogger.warn(message, data)
            break
        case 'error':
            vendorLogger.error(message, data)
            break
    }
}

/**
 * The default sink — now vendor-backed via `@n0safe-labs/logger`. The
 * actual `console.*` fallback in browsers lives inside that package (its
 * pino factory is `null` there, leaving its console backend); this facade
 * no longer calls `console.*` directly. The historical name is kept: this
 * is still the sink `createLogger` falls back to when none is injected.
 */
const defaultSink: LogSink = {
    debug(message, ...args) {
        emitToVendor('debug', message, args)
    },
    info(message, ...args) {
        emitToVendor('info', message, args)
    },
    warn(message, ...args) {
        emitToVendor('warn', message, args)
    },
    error(message, ...args) {
        emitToVendor('error', message, args)
    },
}

export const consoleSink: LogSink = defaultSink

function parseLogLevel(
    value: string | undefined
): EffectiveLogLevel | undefined {
    if (value === undefined) return undefined
    switch (value.trim().toLowerCase()) {
        case 'trace':
        case 'debug':
            return 'debug'
        case 'info':
            return 'info'
        case 'warn':
            return 'warn'
        case 'error':
        case 'fatal':
            return 'error'
        case 'silent':
            return 'silent'
        default:
            return undefined
    }
}

function readLogLevelEnv(): string | undefined {
    if (typeof process === 'undefined') return undefined
    const env = (process as { env?: Record<string, string | undefined> }).env
    return env?.LOG_LEVEL
}

function defaultLevel(): EffectiveLogLevel {
    const configured = parseLogLevel(readLogLevelEnv())
    if (configured !== undefined) return configured
    return process.env.NODE_ENV === 'development' ? 'debug' : 'info'
}

function buildLogger(
    scope: string | undefined,
    level: EffectiveLogLevel,
    sink: LogSink
): Logger {
    const accepts = (candidate: LogLevel): boolean =>
        LEVEL_PRIORITY[candidate] >= LEVEL_PRIORITY[level]

    const emit =
        (candidate: LogLevel) =>
        (message: string, ...args: unknown[]): void => {
            if (!accepts(candidate)) return
            const prefixed = scope ? `[${scope}] ${message}` : message
            sink[candidate](prefixed, ...args)
        }

    const child = (next: string): Logger =>
        buildLogger(scope ? `${scope}:${next}` : next, level, sink)

    return {
        debug: emit('debug'),
        info: emit('info'),
        warn: emit('warn'),
        error: emit('error'),
        child,
        scope: child,
    }
}

/**
 * Create a scoped logger. The scope is optional (empty scope logs the bare
 * message); `child`/`scope` derive nested scopes that inherit level and sink.
 * Also accepts a lone options object: `createLogger({ sink })`.
 */
export function createLogger(
    scope?: string,
    options?: CreateLoggerOptions
): Logger
export function createLogger(options: CreateLoggerOptions): Logger
export function createLogger(
    scopeOrOptions?: string | CreateLoggerOptions,
    maybeOptions?: CreateLoggerOptions
): Logger {
    const scope =
        typeof scopeOrOptions === 'string' ? scopeOrOptions : undefined
    const options =
        maybeOptions ??
        (typeof scopeOrOptions === 'object' ? scopeOrOptions : undefined)
    return buildLogger(
        scope,
        options?.level ?? defaultLevel(),
        options?.sink ?? consoleSink
    )
}

/** The app-wide logger: vendor-backed sink, `LOG_LEVEL`/development defaults. */
export const logger: Logger = createLogger()
