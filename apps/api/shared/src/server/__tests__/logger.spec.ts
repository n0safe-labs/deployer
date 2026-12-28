import {
    createLogger,
    type LogLevel,
    DEFAULT_REDACT_PATHS,
} from '@n0safe-labs/logger'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type ConsoleSpies = {
    log: ReturnType<typeof vi.spyOn>
    info: ReturnType<typeof vi.spyOn>
    warn: ReturnType<typeof vi.spyOn>
    error: ReturnType<typeof vi.spyOn>
}

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const FIXTURE = {
    authorization: 'fixture-not-a-real-authorization',
    cookie: 'fixture-not-a-real-cookie',
    setCookie: 'fixture-not-a-real-set-cookie',
    token: 'fixture-not-a-real-token',
    apiKey: 'fixture-not-a-real-apiKey',
    apiKeySnake: 'fixture-not-a-real-api_key',
    secret: 'fixture-not-a-real-secret',
    password: 'fixture-not-a-real-password',
    headerAuth: 'fixture-not-a-real-header-auth',
    headerCookie: 'fixture-not-a-real-header-cookie',
    headerSetCookie: 'fixture-not-a-real-header-set-cookie',
    reqAuth: 'fixture-not-a-real-req-auth',
    reqCookie: 'fixture-not-a-real-req-cookie',
    reqSetCookie: 'fixture-not-a-real-req-set-cookie',
    arrayToken: 'fixture-not-a-real-array-token',
    arrayApiKey: 'fixture-not-a-real-array-api-key',
    baseToken: 'fixture-not-a-real-base-token',
    baseAuthorization: 'fixture-not-a-real-base-authorization',
    childSecret: 'fixture-not-a-real-child-secret',
    customPath: 'fixture-not-a-real-custom-path',
    errorOwnToken: 'fixture-not-a-real-error-token',
}

const KEEP = {
    requestId: 'request-id-keep-123',
    tokenId: 'token-id-keep-456',
    headerId: 'header-id-keep-789',
    childId: 'child-id-keep-000',
}

let envBaseline: { LOG_LEVEL: string | undefined; NODE_ENV: string | undefined }

function captureConsoles(): ConsoleSpies {
    return {
        log: vi.spyOn(console, 'log').mockImplementation(() => undefined),
        info: vi.spyOn(console, 'info').mockImplementation(() => undefined),
        warn: vi.spyOn(console, 'warn').mockImplementation(() => undefined),
        error: vi.spyOn(console, 'error').mockImplementation(() => undefined),
    }
}

function allConsoleLines(spies: ConsoleSpies): string[] {
    return [
        ...spies.log.mock.calls,
        ...spies.info.mock.calls,
        ...spies.warn.mock.calls,
        ...spies.error.mock.calls,
    ].map((call) => String(call[0]))
}

function clearConsoleSpies(spies: ConsoleSpies): void {
    spies.log.mockClear()
    spies.info.mockClear()
    spies.warn.mockClear()
    spies.error.mockClear()
}

function installWindow(): void {
    Object.defineProperty(globalThis, 'window', {
        value: {},
        configurable: true,
        writable: true,
    })
}

async function loadFallbackLogger() {
    installWindow()
    const consoles = captureConsoles()
    vi.resetModules()
    const mod = await import('@n0safe-labs/logger')
    clearConsoleSpies(consoles)
    return { mod, consoles }
}

function captureStdout() {
    const chunks: string[] = []
    const spy = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation(((chunk: unknown, ...args: unknown[]) => {
            chunks.push(
                typeof chunk === 'string'
                    ? chunk
                    : Buffer.from(chunk as Uint8Array).toString('utf8')
            )
            const callback = args.find((arg) => typeof arg === 'function')
            if (typeof callback === 'function') {
                ;(callback as () => void)()
            }
            return true
        }) as typeof process.stdout.write)
    return { chunks, spy }
}

function isFallbackNotice(line: string): boolean {
    return (
        line.includes('[logger]') &&
        line.includes('pino unavailable; using structured console fallback')
    )
}

beforeEach(() => {
    envBaseline = {
        LOG_LEVEL: process.env.LOG_LEVEL,
        NODE_ENV: process.env.NODE_ENV,
    }
})

afterEach(() => {
    if (envBaseline.LOG_LEVEL === undefined) {
        delete process.env.LOG_LEVEL
    } else {
        process.env.LOG_LEVEL = envBaseline.LOG_LEVEL
    }
    if (envBaseline.NODE_ENV === undefined) {
        delete process.env.NODE_ENV
    } else {
        process.env.NODE_ENV = envBaseline.NODE_ENV
    }
    delete (globalThis as { window?: unknown }).window
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.resetModules()
})

describe('pino backend', () => {
    it('loads real pino without a fallback notice and writes ISO JSON with filtering and redaction', () => {
        expect('window' in globalThis).toBe(false)
        const warn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined)
        const { chunks, spy } = captureStdout()

        try {
            const log = createLogger({
                pretty: false,
                level: 'info',
                scope: 'PinoPresent',
            })
            log.debug('pino-debug-dropped')
            log.info('pino-info', {
                token: FIXTURE.token,
                ok: true,
            })
            log.warn('pino-warn', {
                apiKey: FIXTURE.apiKey,
                headers: {
                    Authorization: FIXTURE.headerAuth,
                    Cookie: FIXTURE.headerCookie,
                    'Set-Cookie': FIXTURE.headerSetCookie,
                },
                list: [{ token: FIXTURE.arrayToken }],
            })
        } finally {
            spy.mockRestore()
        }

        const raw = chunks.join('')
        const entries = raw
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as Record<string, unknown>)

        expect(
            entries.some((entry) => entry.msg === 'pino-debug-dropped')
        ).toBe(false)

        const info = entries.find((entry) => entry.msg === 'pino-info')
        expect(info).toBeDefined()
        expect(info?.level).toBe(30)
        expect(info?.name).toBe('PinoPresent')
        expect(info?.time).toMatch(ISO_TIMESTAMP)
        expect(info?.token).toBe('[REDACTED]')
        expect(info?.ok).toBe(true)

        const warning = entries.find((entry) => entry.msg === 'pino-warn')
        expect(warning).toBeDefined()
        expect(warning?.level).toBe(40)
        expect(warning?.apiKey).toBe('[REDACTED]')
        const headers = warning?.headers as Record<string, unknown>
        expect(headers.authorization ?? headers.Authorization).toBe(
            '[REDACTED]'
        )
        expect(headers.cookie ?? headers.Cookie).toBe('[REDACTED]')
        expect(headers['set-cookie'] ?? headers['Set-Cookie']).toBe(
            '[REDACTED]'
        )
        const list = warning?.list as Array<Record<string, unknown>>
        expect(list[0]?.token).toBe('[REDACTED]')

        expect(raw).not.toContain(FIXTURE.token)
        expect(raw).not.toContain(FIXTURE.apiKey)
        expect(raw).not.toContain(FIXTURE.headerAuth)
        expect(raw).not.toContain(FIXTURE.headerCookie)
        expect(raw).not.toContain(FIXTURE.headerSetCookie)
        expect(raw).not.toContain(FIXTURE.arrayToken)
        expect(warn.mock.calls.some((call) => isFallbackNotice(String(call[0])))).toBe(
            false
        )
    })

    it('applies LOG_LEVEL to pino level filtering', () => {
        expect('window' in globalThis).toBe(false)
        process.env.LOG_LEVEL = 'error'
        const { chunks, spy } = captureStdout()

        try {
            const log = createLogger({ pretty: false, scope: 'PinoEnv' })
            log.info('pino-env-info-dropped')
            log.error('pino-env-error-shown')
        } finally {
            spy.mockRestore()
        }

        const raw = chunks.join('')
        expect(raw).not.toContain('pino-env-info-dropped')
        expect(raw).toContain('pino-env-error-shown')
        const entries = raw
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as Record<string, unknown>)
        expect(entries[0]?.time).toMatch(ISO_TIMESTAMP)
        expect(entries[0]?.level).toBe(50)
    })
})

describe('structured console fallback', () => {
    it('emits the fallback notice exactly once across logger creations', async () => {
        installWindow()
        const consoles = captureConsoles()
        vi.resetModules()

        const mod = await import('@n0safe-labs/logger')

        const noticesAfterImport = consoles.warn.mock.calls
            .map((call) => String(call[0]))
            .filter(isFallbackNotice)
        expect(noticesAfterImport).toHaveLength(1)
        expect(noticesAfterImport[0]).toMatch(
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z WARN \[logger\] pino unavailable; using structured console fallback$/
        )

        mod.createLogger({ level: 'info' }).info('first fallback')
        mod.createLogger({ level: 'info', scope: 'Other' }).warn(
            'second fallback'
        )

        const noticesAfterMoreLoggers = consoles.warn.mock.calls
            .map((call) => String(call[0]))
            .filter(isFallbackNotice)
        expect(noticesAfterMoreLoggers).toHaveLength(1)

        const lines = allConsoleLines(consoles)
        expect(lines.some((line) => line.includes('first fallback'))).toBe(true)
        expect(lines.some((line) => line.includes('second fallback'))).toBe(
            true
        )
    })

    it('enforces every level threshold and routes to the matching console method', async () => {
        const { mod, consoles } = await loadFallbackLogger()
        const cases: Array<[LogLevel, string[]]> = [
            ['trace', ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL']],
            ['debug', ['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL']],
            ['info', ['INFO', 'WARN', 'ERROR', 'FATAL']],
            ['warn', ['WARN', 'ERROR', 'FATAL']],
            ['error', ['ERROR', 'FATAL']],
            ['fatal', ['FATAL']],
            ['silent', []],
        ]

        for (const [level, expected] of cases) {
            clearConsoleSpies(consoles)
            const log = mod.createLogger({ level, scope: 'Gate' })
            log.trace('trace message')
            log.debug('debug message')
            log.info('info message')
            log.warn('warn message')
            log.error('error message')
            log.fatal('fatal message')

            const emitted = allConsoleLines(consoles)
                .map((line) => line.split(' ')[1])
                .filter((value): value is string => typeof value === 'string')

            expect(emitted).toEqual(expected)

            const logLines = consoles.log.mock.calls.map((call) =>
                String(call[0])
            )
            const infoLines = consoles.info.mock.calls.map((call) =>
                String(call[0])
            )
            const warnLines = consoles.warn.mock.calls.map((call) =>
                String(call[0])
            )
            const errorLines = consoles.error.mock.calls.map((call) =>
                String(call[0])
            )

            expect(
                logLines.every((line) => / (TRACE|DEBUG) /.test(line))
            ).toBe(true)
            expect(
                infoLines.every((line) => / INFO \[/.test(line))
            ).toBe(true)
            expect(
                warnLines.every((line) => / WARN \[/.test(line))
            ).toBe(true)
            expect(
                errorLines.every((line) => / (ERROR|FATAL) /.test(line))
            ).toBe(true)
        }
    })

    it('resolves LOG_LEVEL env with explicit level precedence and defaults', async () => {
        const { mod, consoles } = await loadFallbackLogger()

        process.env.LOG_LEVEL = '  WaRn  '
        let log = mod.createLogger({ scope: 'Env' })
        log.debug('env-debug-dropped')
        log.warn('env-warn-shown')
        let lines = allConsoleLines(consoles)
        expect(lines.some((line) => line.includes('env-debug-dropped'))).toBe(
            false
        )
        expect(lines.some((line) => line.includes('env-warn-shown'))).toBe(true)

        clearConsoleSpies(consoles)
        process.env.LOG_LEVEL = 'not-a-level'
        process.env.NODE_ENV = 'development'
        log = mod.createLogger({ scope: 'Env' })
        log.trace('env-trace-dropped')
        log.debug('env-debug-default-shown')
        lines = allConsoleLines(consoles)
        expect(lines.some((line) => line.includes('env-trace-dropped'))).toBe(
            false
        )
        expect(
            lines.some((line) => line.includes('env-debug-default-shown'))
        ).toBe(true)

        clearConsoleSpies(consoles)
        process.env.LOG_LEVEL = 'error'
        log = mod.createLogger({ level: 'debug', scope: 'Env' })
        log.debug('explicit-debug-shown')
        lines = allConsoleLines(consoles)
        expect(
            lines.some((line) => line.includes('explicit-debug-shown'))
        ).toBe(true)

        clearConsoleSpies(consoles)
        delete process.env.LOG_LEVEL
        process.env.NODE_ENV = 'production'
        log = mod.createLogger({ scope: 'Env' })
        log.debug('prod-debug-dropped')
        log.info('prod-info-shown')
        lines = allConsoleLines(consoles)
        expect(lines.some((line) => line.includes('prod-debug-dropped'))).toBe(
            false
        )
        expect(lines.some((line) => line.includes('prod-info-shown'))).toBe(
            true
        )
    })

    it('redacts default and custom paths in base, payload, headers, and arrays without mutating input', async () => {
        const { mod, consoles } = await loadFallbackLogger()
        const base = {
            token: FIXTURE.baseToken,
            authorization: FIXTURE.baseAuthorization,
            requestId: KEEP.requestId,
        }
        const log = mod
            .createLogger({
                level: 'debug',
                scope: 'Redaction',
                base,
            })
            .child({
                secret: FIXTURE.childSecret,
                headerId: KEEP.headerId,
            })

        const payload = {
            authorization: FIXTURE.authorization,
            cookie: FIXTURE.cookie,
            'set-cookie': FIXTURE.setCookie,
            token: FIXTURE.token,
            apiKey: FIXTURE.apiKey,
            api_key: FIXTURE.apiKeySnake,
            secret: FIXTURE.secret,
            password: FIXTURE.password,
            headers: {
                Authorization: FIXTURE.headerAuth,
                Cookie: FIXTURE.headerCookie,
                'Set-Cookie': FIXTURE.headerSetCookie,
            },
            req: {
                headers: {
                    Authorization: FIXTURE.reqAuth,
                    Cookie: FIXTURE.reqCookie,
                    'Set-Cookie': FIXTURE.reqSetCookie,
                },
            },
            list: [
                { token: FIXTURE.arrayToken },
                { nested: { api_key: FIXTURE.arrayApiKey, keep: 'nested-keep' } },
            ],
            tokenId: KEEP.tokenId,
        }
        const payloadSnapshot = structuredClone(payload)

        log.info('redaction check', payload)

        const output = allConsoleLines(consoles).join('\n')
        for (const secret of Object.values(FIXTURE)) {
            expect(output).not.toContain(secret)
        }
        expect(output).toContain('[REDACTED]')
        expect(output).toContain(KEEP.requestId)
        expect(output).toContain(KEEP.tokenId)
        expect(output).toContain(KEEP.headerId)
        expect(output).toContain('nested-keep')
        expect(payload).toEqual(payloadSnapshot)

        clearConsoleSpies(consoles)
        const customLog = mod.createLogger({
            redact: [...DEFAULT_REDACT_PATHS, 'customPath'],
            level: 'info',
            scope: 'CustomRedaction',
        })
        customLog.info('custom redaction', {
            customPath: FIXTURE.customPath,
            token: FIXTURE.token,
            ordinary: 'ordinary-value',
        })
        const customOutput = allConsoleLines(consoles).join('\n')
        expect(customOutput).not.toContain(FIXTURE.customPath)
        expect(customOutput).not.toContain(FIXTURE.token)
        expect(customOutput).toContain('[REDACTED]')
        expect(customOutput).toContain('ordinary-value')
    })

    it('formats one line with ISO timestamp, level, scope, bindings, and safe error serialization', async () => {
        const { mod, consoles } = await loadFallbackLogger()
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-12-18T12:00:00.000Z'))

        const log = mod
            .createLogger({
                scope: 'Scope',
                base: { bind: 'base-value' },
            })
            .child({ childKey: 'child-value' })
        log.warn('message', { task: 'x', absent: undefined })

        expect(consoles.warn).toHaveBeenCalledTimes(1)
        expect(consoles.warn.mock.calls[0]).toHaveLength(1)
        const line = String(consoles.warn.mock.calls[0]?.[0])
        expect(line).toMatch(/^2026-12-18T12:00:00\.000Z WARN \[Scope\] message /)
        expect(line).toContain('"bind":"base-value"')
        expect(line).toContain('"childKey":"child-value"')
        expect(line).toContain('"task":"x"')
        expect(line).not.toContain('absent')
        expect(line).not.toContain('undefined')

        clearConsoleSpies(consoles)
        const error = Object.assign(new TypeError('boom-message'), {
            code: 'E_FIXTURE',
            token: FIXTURE.errorOwnToken,
        }) as Error & { cause?: unknown; code?: string }
        error.cause = error
        const errorLog = mod.createLogger({ scope: 'Errors', level: 'error' })
        errorLog.error(error)

        expect(consoles.error).toHaveBeenCalledTimes(1)
        const errorLine = String(consoles.error.mock.calls[0]?.[0])
        expect(errorLine).toMatch(/^2026-12-18T12:00:00\.000Z ERROR \[Errors\] /)
        expect(errorLine).toContain('boom-message')
        expect(errorLine).toContain('"name":"TypeError"')
        expect(errorLine).toContain('"stack":')
        expect(errorLine).toContain('"code":"E_FIXTURE"')
        expect(errorLine).toContain('[Circular]')
        expect(errorLine).not.toContain(FIXTURE.errorOwnToken)
        expect(errorLine).toContain('[REDACTED]')

        clearConsoleSpies(consoles)
        const circular: Record<string, unknown> = { label: 'ok' }
        circular.self = circular
        mod.createLogger({ level: 'info', scope: 'Safe' }).info(
            'safe serialization',
            {
                big: 1234567890123456789n,
                circular,
            }
        )
        const safeLine = String(consoles.info.mock.calls[0]?.[0])
        expect(safeLine).toContain('"big":"1234567890123456789"')
        expect(safeLine).toContain('"self":"[Circular]"')
    })
})
