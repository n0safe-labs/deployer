import { describe, expect, it, vi } from 'vitest'

import { formatLogLine, formatLogText, install } from './log-line-prefix'

const SCOPE = 'dashboard'
const FIXED_TIME = '2026-12-18T12:00:00.000Z'
const INSTALL_FLAG = Symbol.for('deployer.log-line-prefix.installed')

type WriteCallback = (error?: Error | null) => void

interface WriteCall {
    chunk: string
    args: unknown[]
}

interface RuntimeOptions {
    bun?: boolean
    phase?: string
    returnValue?: boolean
}

function makeRuntime(options: RuntimeOptions = {}) {
    const stdoutCalls: WriteCall[] = []
    const stderrCalls: WriteCall[] = []
    const consoleCalls: Array<{ method: string; args: unknown[] }> = []
    const returnValue = options.returnValue ?? true

    const makeStream = (calls: WriteCall[]) => ({
        write(chunk: unknown, ...args: unknown[]): boolean {
            calls.push({ chunk: String(chunk), args })
            const maybeCallback =
                typeof args[0] === 'function' ? args[0] : args[1]
            if (typeof maybeCallback === 'function') {
                ;(maybeCallback as WriteCallback)(undefined)
            }
            return returnValue
        },
    })

    const stdout = makeStream(stdoutCalls)
    const stderr = makeStream(stderrCalls)
    const methods = ['log', 'info', 'warn', 'error', 'debug'] as const

    const consoleObject = Object.fromEntries(
        methods.map((method) => [
            method,
            (...args: unknown[]): void => {
                consoleCalls.push({ method, args })
                if (options.bun !== true) {
                    stdout.write(`${args.map(String).join(' ')}\n`)
                }
            },
        ])
    ) as Record<(typeof methods)[number], (...args: unknown[]) => void>

    return {
        process: {
            env: {
                NODE_ENV: 'test',
                ...(options.phase === undefined
                    ? {}
                    : { NEXT_PHASE: options.phase }),
            },
            stdout,
            stderr,
        },
        console: consoleObject,
        stdout,
        stderr,
        stdoutCalls,
        stderrCalls,
        consoleCalls,
    }
}

function withFakeGlobals(
    runtime: ReturnType<typeof makeRuntime> | undefined,
    run: () => void
): void {
    const processDescriptor = Object.getOwnPropertyDescriptor(
        globalThis,
        'process'
    )
    const consoleDescriptor = Object.getOwnPropertyDescriptor(
        globalThis,
        'console'
    )
    const symbolStore = globalThis as unknown as Record<symbol, unknown>
    delete symbolStore[INSTALL_FLAG]

    Object.defineProperty(globalThis, 'process', {
        value: runtime?.process,
        configurable: true,
        writable: true,
    })
    Object.defineProperty(globalThis, 'console', {
        value: runtime?.console,
        configurable: true,
        writable: true,
    })
    try {
        run()
    } finally {
        delete symbolStore[INSTALL_FLAG]
        if (processDescriptor !== undefined) {
            Object.defineProperty(globalThis, 'process', processDescriptor)
        }
        if (consoleDescriptor !== undefined) {
            Object.defineProperty(globalThis, 'console', consoleDescriptor)
        }
    }
}

function withFixedTime(run: () => void): void {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(FIXED_TIME))
    try {
        run()
    } finally {
        vi.useRealTimers()
    }
}

describe('log line formatting', () => {
    it('prefixes ISO UTC timestamp, uppercase level and scope', () => {
        expect(formatLogLine('hello', 'INFO', SCOPE, FIXED_TIME)).toBe(
            `${FIXED_TIME} INFO [${SCOPE}] hello`
        )
        expect(formatLogLine('lower', 'warn', SCOPE, FIXED_TIME)).toBe(
            `${FIXED_TIME} WARN [${SCOPE}] lower`
        )
    })

    it('uses a real ISO UTC timestamp by default', () => {
        expect(formatLogLine('hello', 'WARN', SCOPE)).toMatch(
            new RegExp(
                `^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z WARN \\[${SCOPE}\\] hello$`
            )
        )
    })

    it('prefixes each non-empty line of a multi-line string and preserves blank lines', () => {
        expect(
            formatLogText('first\n\nsecond\nthird', 'WARN', SCOPE, FIXED_TIME)
        ).toBe(
            `${FIXED_TIME} WARN [${SCOPE}] first\n\n` +
                `${FIXED_TIME} WARN [${SCOPE}] second\n` +
                `${FIXED_TIME} WARN [${SCOPE}] third`
        )
    })

    it('skips lines that already begin with an ISO timestamp, bracketed or ANSI-wrapped', () => {
        const already = `${FIXED_TIME} INFO [${SCOPE}] already`
        const bracketed = `[${FIXED_TIME}] INFO [${SCOPE}] bracketed`
        const ansi = `\u001B[32m${FIXED_TIME} INFO [${SCOPE}] colored\u001B[39m`
        const pretty = `[2026-12-18 12:00:00.000] INFO [${SCOPE}] pretty`

        expect(formatLogLine(already, 'ERROR', SCOPE, FIXED_TIME)).toBe(already)
        expect(formatLogLine(bracketed, 'ERROR', SCOPE, FIXED_TIME)).toBe(
            bracketed
        )
        expect(formatLogLine(ansi, 'ERROR', SCOPE, FIXED_TIME)).toBe(ansi)
        expect(formatLogLine(pretty, 'ERROR', SCOPE, FIXED_TIME)).toBe(pretty)
    })

    it('skips pino JSON and pino-pretty ISO records', () => {
        const json = '{"level":30,"time":1766060000000,"msg":"pino"}'
        const prettyIso = `2026-12-18T12:00:00.000Z INFO [${SCOPE}] pretty`

        expect(formatLogLine(json, 'ERROR', SCOPE, FIXED_TIME)).toBe(json)
        expect(formatLogLine(prettyIso, 'ERROR', SCOPE, FIXED_TIME)).toBe(
            prettyIso
        )
    })
})

describe('install', () => {
    it('wraps console methods with levels and scope for Bun-style consoles that bypass stdout', () => {
        const runtime = makeRuntime({ bun: true })
        withFixedTime(() =>
            withFakeGlobals(runtime, () => {
                install(SCOPE)
                runtime.console.log('log message')
                runtime.console.info('info message')
                runtime.console.warn('warn message')
                runtime.console.error('error message')
                runtime.console.debug('debug message')
            })
        )

        expect(runtime.consoleCalls).toEqual([
            {
                method: 'log',
                args: [`${FIXED_TIME} INFO [${SCOPE}] log message`],
            },
            {
                method: 'info',
                args: [`${FIXED_TIME} INFO [${SCOPE}] info message`],
            },
            {
                method: 'warn',
                args: [`${FIXED_TIME} WARN [${SCOPE}] warn message`],
            },
            {
                method: 'error',
                args: [`${FIXED_TIME} ERROR [${SCOPE}] error message`],
            },
            {
                method: 'debug',
                args: [`${FIXED_TIME} DEBUG [${SCOPE}] debug message`],
            },
        ])
        expect(runtime.stdoutCalls).toEqual([])
    })

    it('does not double-prefix when console forwards to the wrapped stdout (Node-style)', () => {
        const runtime = makeRuntime({ bun: false })
        withFixedTime(() =>
            withFakeGlobals(runtime, () => {
                install(SCOPE)
                runtime.console.info('node through stdout')
            })
        )

        expect(runtime.stdoutCalls).toHaveLength(1)
        const output = runtime.stdoutCalls[0]?.chunk ?? ''
        expect(output).toBe(
            `${FIXED_TIME} INFO [${SCOPE}] node through stdout\n`
        )
        expect(
            output.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g)
        ).toHaveLength(1)
    })

    it('prefixes chunked multi-line stream writes with per-stream carry buffers', () => {
        const runtime = makeRuntime({ bun: true })
        withFixedTime(() =>
            withFakeGlobals(runtime, () => {
                install(SCOPE)

                expect(runtime.stdout.write('first ')).toBe(true)
                expect(runtime.stdoutCalls).toHaveLength(0)

                runtime.stdout.write('line\n\nsecond\nthird')
                expect(runtime.stdoutCalls).toHaveLength(1)
                expect(runtime.stdoutCalls[0]?.chunk).toBe(
                    `${FIXED_TIME} INFO [${SCOPE}] first line\n\n` +
                        `${FIXED_TIME} INFO [${SCOPE}] second\n`
                )

                runtime.stdout.write(' end\n')
                expect(runtime.stdoutCalls).toHaveLength(2)
                expect(runtime.stdoutCalls[1]?.chunk).toBe(
                    `${FIXED_TIME} INFO [${SCOPE}] third end\n`
                )

                runtime.stderr.write('bad news\n')
                expect(runtime.stderrCalls[0]?.chunk).toBe(
                    `${FIXED_TIME} ERROR [${SCOPE}] bad news\n`
                )
            })
        )
    })

    it('preserves stream write return value, encoding and callback arguments', () => {
        const runtime = makeRuntime({ bun: true, returnValue: false })
        const callback = vi.fn()
        const callbackOnly = vi.fn()
        let result: boolean | undefined

        withFixedTime(() =>
            withFakeGlobals(runtime, () => {
                install(SCOPE)
                result = runtime.stdout.write(
                    'with args\n',
                    'utf8',
                    callback
                )
                runtime.stdout.write('callback only\n', callbackOnly)
                runtime.stdout.write('plain\n')
            })
        )

        expect(result).toBe(false)
        expect(runtime.stdoutCalls[0]?.chunk).toBe(
            `${FIXED_TIME} INFO [${SCOPE}] with args\n`
        )
        expect(runtime.stdoutCalls[0]?.args).toEqual(['utf8', callback])
        expect(callback).toHaveBeenCalledTimes(1)
        expect(runtime.stdoutCalls[1]?.args).toEqual([callbackOnly])
        expect(callbackOnly).toHaveBeenCalledTimes(1)
        expect(runtime.stdoutCalls[2]?.args).toEqual([])
    })

    it('is idempotent through the globalThis Symbol flag', () => {
        const runtime = makeRuntime({ bun: true })
        withFixedTime(() =>
            withFakeGlobals(runtime, () => {
                install(SCOPE)
                const firstConsoleLog = runtime.console.log
                const firstStdoutWrite = runtime.stdout.write
                const firstStderrWrite = runtime.stderr.write

                install(SCOPE)
                expect(runtime.console.log).toBe(firstConsoleLog)
                expect(runtime.stdout.write).toBe(firstStdoutWrite)
                expect(runtime.stderr.write).toBe(firstStderrWrite)

                runtime.console.info('once')
            })
        )

        expect(runtime.consoleCalls).toHaveLength(1)
        expect(runtime.consoleCalls[0]?.args).toEqual([
            `${FIXED_TIME} INFO [${SCOPE}] once`,
        ])
    })

    it('is a no-op during the production build phase', () => {
        const runtime = makeRuntime({
            bun: true,
            phase: 'phase-production-build',
        })
        withFakeGlobals(runtime, () => {
            const originalLog = runtime.console.log
            const originalWrite = runtime.stdout.write

            install(SCOPE)

            expect(runtime.console.log).toBe(originalLog)
            expect(runtime.stdout.write).toBe(originalWrite)
        })
    })

    it('is a no-op without a Node process/console', () => {
        withFakeGlobals(undefined, () => {
            expect(() => install(SCOPE)).not.toThrow()
        })
    })
})
