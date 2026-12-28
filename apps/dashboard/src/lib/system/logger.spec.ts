import { describe, expect, it, vi } from 'vitest'

import { createLogger, logger, type LogLevel, type LogSink } from './logger'

interface VendorCall {
    level: string
    message: string
    data?: unknown
}

/**
 * Fake `@n0safe-labs/logger`: records every call the facade's default sink
 * makes into the vendor logger, plus how the vendor logger was constructed.
 * Plain functions/arrays (no `vi.fn` inside `vi.hoisted`) keep this robust
 * across `vi.resetModules()` + dynamic re-import below.
 */
const vendor = vi.hoisted(() => {
    const calls: VendorCall[] = []
    const appLoggerTags: string[] = []
    const createdWith: unknown[] = []

    function makeVendorLogger() {
        const record =
            (level: string) =>
            (message: string, data?: unknown): void => {
                calls.push(
                    data === undefined
                        ? { level, message }
                        : { level, message, data }
                )
            }
        return {
            trace: record('trace'),
            debug: record('debug'),
            info: record('info'),
            warn: record('warn'),
            error: record('error'),
            fatal: record('fatal'),
            scope: () => makeVendorLogger(),
            child: () => makeVendorLogger(),
        }
    }

    function createVendorLogger(options?: unknown) {
        createdWith.push(options)
        return makeVendorLogger()
    }

    class AppLogger {
        readonly log: ReturnType<typeof makeVendorLogger>

        constructor(
            tag: string,
            baseLogger?: ReturnType<typeof makeVendorLogger>
        ) {
            appLoggerTags.push(tag)
            this.log = baseLogger ?? makeVendorLogger()
        }
    }

    function createAppLogger(tag: string) {
        return new AppLogger(tag)
    }

    return {
        calls,
        appLoggerTags,
        createdWith,
        createVendorLogger,
        AppLogger,
        createAppLogger,
    }
})

vi.mock('@n0safe-labs/logger', () => ({
    AppLogger: vendor.AppLogger,
    createAppLogger: vendor.createAppLogger,
    createLogger: vendor.createVendorLogger,
}))

interface RecordedCall {
    level: LogLevel
    message: string
    args: unknown[]
}

function fakeSink() {
    const calls: RecordedCall[] = []
    const record =
        (level: LogLevel) =>
        (message: string, ...args: unknown[]) => {
            calls.push({ level, message, args })
        }
    const sink: LogSink = {
        debug: record('debug'),
        info: record('info'),
        warn: record('warn'),
        error: record('error'),
    }
    return { calls, sink }
}

async function withFreshLoggerModule<T>(
    env: Record<string, string | undefined>,
    run: (mod: typeof import('./logger')) => T
): Promise<T> {
    const previous = new Map<string, string | undefined>()
    for (const [key, value] of Object.entries(env)) {
        previous.set(key, process.env[key])
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }
    vi.resetModules()
    try {
        const mod = await import('./logger')
        return run(mod)
    } finally {
        for (const [key, value] of previous) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
}

describe('createLogger', () => {
    it('suppresses debug at the info level and emits the rest', () => {
        const { calls, sink } = fakeSink()
        const log = createLogger('app', { level: 'info', sink })

        log.debug('hidden')
        log.info('shown')
        log.warn('also shown')
        log.error('still shown')

        expect(calls.map((call) => call.level)).toEqual([
            'info',
            'warn',
            'error',
        ])
    })

    it('emits debug when the level is debug', () => {
        const { calls, sink } = fakeSink()
        const log = createLogger(undefined, { level: 'debug', sink })

        log.debug('visible')

        expect(calls).toEqual([
            { level: 'debug', message: 'visible', args: [] },
        ])
    })

    it('routes error to sink.error with its arguments intact', () => {
        const { calls, sink } = fakeSink()
        const log = createLogger('api', { level: 'debug', sink })
        const failure = new Error('boom')

        log.error('failed', { status: 503 }, failure)

        expect(calls).toHaveLength(1)
        expect(calls[0]?.level).toBe('error')
        expect(calls[0]?.message).toBe('[api] failed')
        expect(calls[0]?.args).toEqual([{ status: 503 }, failure])
    })

    it('prefixes a scope, and nests child scopes with a colon', () => {
        const { calls, sink } = fakeSink()
        const log = createLogger('app', { level: 'debug', sink })

        log.info('root')
        log.child('auth').info('child')
        log.child('auth').scope('session').info('grandchild')

        expect(calls.map((call) => call.message)).toEqual([
            '[app] root',
            '[app:auth] child',
            '[app:auth:session] grandchild',
        ])
    })

    it('inherits level and sink through children', () => {
        const { calls, sink } = fakeSink()
        const log = createLogger('app', { level: 'warn', sink })

        log.child('auth').info('hidden')
        log.child('auth').warn('shown')

        expect(calls.map((call) => call.message)).toEqual(['[app:auth] shown'])
    })

    it('logs the bare message without a scope', () => {
        const { calls, sink } = fakeSink()
        const log = createLogger({ level: 'info', sink })

        log.info('plain')

        expect(calls[0]?.message).toBe('plain')
    })
})

const levelCases: Array<[string, string[]]> = [
    ['trace', ['debug', 'info', 'warn', 'error']],
    ['debug', ['debug', 'info', 'warn', 'error']],
    ['info', ['info', 'warn', 'error']],
    ['warn', ['warn', 'error']],
    ['error', ['error']],
    ['fatal', ['error']],
    ['silent', []],
]

describe('LOG_LEVEL default level', () => {
    it.each(levelCases)('maps LOG_LEVEL=%s', async (value, expected) => {
        vendor.calls.length = 0
        const levels = await withFreshLoggerModule(
            { LOG_LEVEL: value },
            (mod) => {
                mod.logger.debug('d')
                mod.logger.info('i')
                mod.logger.warn('w')
                mod.logger.error('e')
                return vendor.calls.map((call) => call.level)
            }
        )
        expect(levels).toEqual(expected)
    })

    it('trims and lowercases LOG_LEVEL values', async () => {
        vendor.calls.length = 0
        const levels = await withFreshLoggerModule(
            { LOG_LEVEL: '  WaRn  ' },
            (mod) => {
                mod.logger.info('hidden')
                mod.logger.warn('shown')
                return vendor.calls.map((call) => call.level)
            }
        )
        expect(levels).toEqual(['warn'])
    })

    it('falls back to NODE_ENV when LOG_LEVEL is unset or invalid', async () => {
        vendor.calls.length = 0
        const testInfo = await withFreshLoggerModule(
            { LOG_LEVEL: 'verbose', NODE_ENV: 'test' },
            (mod) => {
                mod.logger.debug('hidden')
                mod.logger.info('shown')
                return vendor.calls.map((call) => call.level)
            }
        )
        expect(testInfo).toEqual(['info'])

        vendor.calls.length = 0
        const devDebug = await withFreshLoggerModule(
            { LOG_LEVEL: undefined, NODE_ENV: 'development' },
            (mod) => {
                mod.logger.debug('shown')
                return vendor.calls.map((call) => call.level)
            }
        )
        expect(devDebug).toEqual(['debug'])
    })
})

describe('logger singleton', () => {
    it('exposes every level plus child/scope derivation', () => {
        for (const method of ['debug', 'info', 'warn', 'error'] as const) {
            expect(typeof logger[method]).toBe('function')
        }
        expect(typeof logger.child).toBe('function')
        expect(typeof logger.scope).toBe('function')
        expect(typeof logger.child('feature').info).toBe('function')
    })
})

describe('default vendor-backed sink', () => {
    it('builds the vendor logger at debug level and forwards records to it', async () => {
        const previousLogLevel = process.env.LOG_LEVEL
        delete process.env.LOG_LEVEL
        try {
            vendor.calls.length = 0
            vendor.appLoggerTags.length = 0
            vendor.createdWith.length = 0

            vi.resetModules()
            const fresh = await import('./logger')

            // The vendor logger is constructed once, tagged `dashboard`, at
            // `debug` level so the facade's own gating stays authoritative
            // even outside development.
            expect(vendor.appLoggerTags).toEqual(['dashboard'])
            expect(vendor.createdWith).toEqual([
                { level: 'debug', scope: 'dashboard' },
            ])

            const failure = new Error('boom')
            fresh.logger.info('hello', { status: 200 })
            fresh.logger.child('api').error('failed', failure)
            fresh.logger.warn('plain', 'extra')
            fresh.logger.info('multi', 1, 'two')
            // Facade gating runs before the vendor sink: debug is dropped at
            // the default (non-development) level, and admitted by an explicit
            // debug-level logger even though the process is not development.
            fresh.logger.debug('hidden')
            fresh.createLogger('feat', { level: 'debug' }).debug('visible')

            expect(vendor.calls).toHaveLength(5)
            expect(vendor.calls[0]).toEqual({
                level: 'info',
                message: 'hello',
                data: { status: 200 },
            })
            expect(vendor.calls[1]?.level).toBe('error')
            expect(vendor.calls[1]?.message).toBe('[api] failed')
            expect(vendor.calls[1]?.data).toBe(failure)
            expect(vendor.calls[2]).toEqual({
                level: 'warn',
                message: 'plain',
                data: { value: 'extra' },
            })
            expect(vendor.calls[3]).toEqual({
                level: 'info',
                message: 'multi',
                data: { values: [1, 'two'] },
            })
            expect(vendor.calls[4]).toEqual({
                level: 'debug',
                message: '[feat] visible',
            })
        } finally {
            if (previousLogLevel === undefined) delete process.env.LOG_LEVEL
            else process.env.LOG_LEVEL = previousLogLevel
        }
    })
})
