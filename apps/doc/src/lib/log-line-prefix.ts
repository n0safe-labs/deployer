/**
 * Server-only per-line log prefixing for the docs app (dev server and
 * `serve.ts`). Kept dependency-free and browser-safe to import: it is only
 * loaded from server instrumentation or `serve.ts`, never from client code.
 */

export type LogLineLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR'
export type LogLineLevelInput = LogLineLevel | Lowercase<LogLineLevel>

type WriteCallback = (error?: Error | null) => void

interface StreamWriteState {
    carry: string
    callbacks: WriteCallback[]
}

type RawWrite = (
    this: unknown,
    chunk: string | Uint8Array,
    encodingOrCallback?: unknown,
    callback?: unknown
) => boolean

type ConsoleMethod = 'log' | 'info' | 'warn' | 'error' | 'debug'

const ANSI_ESCAPE_PATTERN = /\u001B\[[0-?]*[ -/]*[@-~]/g
const ISO_PREFIX_PATTERN =
    /^\[?\s*\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/
const PINO_JSON_PATTERN = /^\{\s*"level"\s*:/
const INSTALL_FLAG = Symbol.for('deployer.log-line-prefix.installed')

function isPrefixedLogLine(line: string): boolean {
    const plain = line.replace(ANSI_ESCAPE_PATTERN, '').trimStart()
    return PINO_JSON_PATTERN.test(plain) || ISO_PREFIX_PATTERN.test(plain)
}

/** Prefix one non-empty, unprefixed line; preserve blank/structured lines. */
export function formatLogLine(
    line: string,
    level: LogLineLevelInput,
    scope: string,
    timestamp: string = new Date().toISOString()
): string {
    if (line.trim() === '' || isPrefixedLogLine(line)) return line
    const uppercaseLevel = level.toUpperCase()
    const head = scope
        ? `${timestamp} ${uppercaseLevel} [${scope}]`
        : `${timestamp} ${uppercaseLevel}`
    return `${head} ${line}`
}

/** Prefix each line in a multi-line string, preserving blanks/newlines. */
export function formatLogText(
    text: string,
    level: LogLineLevelInput,
    scope: string,
    timestamp: string = new Date().toISOString()
): string {
    return text
        .split('\n')
        .map((line) => formatLogLine(line, level, scope, timestamp))
        .join('\n')
}

/** Format a single scoped log message (used by `serve.ts`). */
export function logLine(
    level: LogLineLevelInput,
    scope: string,
    message: string
): string {
    return formatLogLine(message, level, scope)
}

function formatConsoleArg(arg: unknown): string {
    if (typeof arg === 'string') return arg
    if (arg instanceof Error) return arg.stack ?? `${arg.name}: ${arg.message}`
    if (typeof arg === 'object' && arg !== null) {
        try {
            const json = JSON.stringify(arg)
            if (json !== undefined) return json
        } catch {
            // Fall through to String(arg) for circular or opaque values.
        }
    }
    return String(arg)
}

function chunkToString(
    chunk: unknown,
    encoding: BufferEncoding | undefined
): string {
    if (typeof chunk === 'string') return chunk
    if (chunk instanceof Uint8Array) {
        if (typeof Buffer !== 'undefined') {
            return Buffer.from(chunk).toString(encoding ?? 'utf8')
        }
        return new TextDecoder().decode(chunk)
    }
    return String(chunk)
}

function wrapConsoleMethod(
    consoleObject: Console,
    method: ConsoleMethod,
    level: LogLineLevel,
    scope: string
): void {
    const original: unknown = consoleObject[method]
    if (typeof original !== 'function') return
    const callOriginal = original as (...args: unknown[]) => void
    const wrapped = (...args: unknown[]): void => {
        try {
            const text = args.map(formatConsoleArg).join(' ')
            callOriginal.apply(consoleObject, [
                formatLogText(text, level, scope),
            ])
        } catch {
            try {
                callOriginal.apply(consoleObject, args)
            } catch {
                // Logging must never throw into the caller.
            }
        }
    }
    try {
        ;(consoleObject as unknown as Record<ConsoleMethod, unknown>)[method] =
            wrapped
    } catch {
        // Console methods may be read-only in some runtimes.
    }
}

function wrapStream(stream: unknown, level: LogLineLevel, scope: string): void {
    if (typeof stream !== 'object' || stream === null) return
    const target = stream as { write?: unknown }
    if (typeof target.write !== 'function') return
    const write = target.write as RawWrite
    const state: StreamWriteState = { carry: '', callbacks: [] }

    const wrapped = function (
        chunk: string | Uint8Array,
        encodingOrCallback?: BufferEncoding | WriteCallback,
        callback?: WriteCallback
    ): boolean {
        const encoding =
            typeof encodingOrCallback === 'string'
                ? encodingOrCallback
                : undefined
        const writeCallback =
            typeof encodingOrCallback === 'function'
                ? encodingOrCallback
                : callback
        try {
            const text = chunkToString(chunk, encoding)
            const combined = state.carry + text
            const lastNewline = combined.lastIndexOf('\n')
            if (lastNewline === -1) {
                state.carry = combined
                if (writeCallback !== undefined) {
                    state.callbacks.push(writeCallback)
                }
                return true
            }

            const complete = combined.slice(0, lastNewline)
            state.carry = combined.slice(lastNewline + 1)
            const prefixed = `${formatLogText(complete, level, scope)}\n`

            if (state.callbacks.length === 0) {
                if (callback !== undefined) {
                    return write.call(
                        stream,
                        prefixed,
                        encodingOrCallback,
                        callback
                    )
                }
                if (encodingOrCallback !== undefined) {
                    return write.call(stream, prefixed, encodingOrCallback)
                }
                return write.call(stream, prefixed)
            }

            const allCallbacks = writeCallback
                ? [...state.callbacks, writeCallback]
                : [...state.callbacks]
            state.callbacks = []
            const forwardCallback: WriteCallback = (error) => {
                for (const pending of allCallbacks) {
                    try {
                        pending(error)
                    } catch {
                        // A failing stream callback must not break logging.
                    }
                }
            }
            if (encoding !== undefined) {
                return write.call(stream, prefixed, encoding, forwardCallback)
            }
            return write.call(stream, prefixed, forwardCallback)
        } catch {
            try {
                return write.call(stream, chunk, encodingOrCallback, callback)
            } catch {
                return true
            }
        }
    }
    try {
        target.write = wrapped
    } catch {
        // Streams may be read-only in some runtimes.
    }
}

function isServerRuntime(): boolean {
    if (typeof process === 'undefined') return false
    if (typeof process.stdout?.write !== 'function') return false
    if (typeof process.stderr?.write !== 'function') return false
    if (typeof globalThis.console !== 'object' || globalThis.console === null) {
        return false
    }
    return true
}

function isProductionBuildPhase(): boolean {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- Next's build marker, not a Deployer runtime env var
    const phase = process.env.NEXT_PHASE
    return (
        phase === 'phase-production-build' ||
        phase === 'phase-production-compile'
    )
}

/**
 * Install per-line prefixing on the current Node process. Idempotent and
 * best-effort; a no-op outside Node or during the production build phase.
 */
export function install(scope: string): void {
    try {
        if (!isServerRuntime() || isProductionBuildPhase()) return
        const globals = globalThis as unknown as Record<symbol, unknown>
        if (globals[INSTALL_FLAG] === true) return
        globals[INSTALL_FLAG] = true

        const consoleObject = globalThis.console
        wrapConsoleMethod(consoleObject, 'log', 'INFO', scope)
        wrapConsoleMethod(consoleObject, 'info', 'INFO', scope)
        wrapConsoleMethod(consoleObject, 'warn', 'WARN', scope)
        wrapConsoleMethod(consoleObject, 'error', 'ERROR', scope)
        wrapConsoleMethod(consoleObject, 'debug', 'DEBUG', scope)
        wrapStream(process.stdout, 'INFO', scope)
        wrapStream(process.stderr, 'ERROR', scope)
    } catch {
        // Logging must never break the host process.
    }
}
