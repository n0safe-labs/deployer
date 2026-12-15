import { spawn, type ChildProcess } from 'node:child_process'

import { VECTOR_CATEGORIES, type VectorCategory } from './constants'
import {
    DEFAULT_VECTORS_DIR,
    runConformance,
    type ConformanceReport,
    type ConformanceReason,
    type VectorResult,
} from './runner'

type ParsedArgs = {
    readonly vectorsDir: string
    readonly socketPath?: string
    readonly fakeAgent: boolean
    readonly serverCommand?: string
    readonly json: boolean
    readonly filter?: VectorCategory
}

type ParseResult =
    | { readonly ok: true; readonly args: ParsedArgs }
    | { readonly ok: false; readonly reason: ConformanceReason }

const USAGE =
    'Usage: conformance.ts [--vectors <dir>] [--socket <path> | --fake-agent | --server <command>] [--json] [--filter <category>]'

function parseArgs(argv: readonly string[]): ParseResult {
    let vectorsDir = DEFAULT_VECTORS_DIR
    let socketPath: string | undefined
    let fakeAgent = false
    let serverCommand: string | undefined
    let json = false
    let filter: string | undefined

    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]
        if (arg === undefined) continue
        const eq = arg.indexOf('=')
        const flag = eq === -1 ? arg : arg.slice(0, eq)
        const inline = eq === -1 ? undefined : arg.slice(eq + 1)
        const takeValue = (): string | undefined => {
            if (inline !== undefined) return inline
            const next = argv[index + 1]
            if (next !== undefined) index += 1
            return next
        }
        switch (flag) {
            case '--vectors': {
                const value = takeValue()
                if (value === undefined || value === '') {
                    return {
                        ok: false,
                        reason: {
                            code: 'invalid-arguments',
                            message: '--vectors requires a directory',
                        },
                    }
                }
                vectorsDir = value
                break
            }
            case '--socket': {
                const value = takeValue()
                if (value === undefined || value === '') {
                    return {
                        ok: false,
                        reason: {
                            code: 'invalid-arguments',
                            message: '--socket requires a path',
                        },
                    }
                }
                socketPath = value
                break
            }
            case '--fake-agent':
                fakeAgent = true
                break
            case '--server': {
                const value = takeValue()
                if (value === undefined || value === '') {
                    return {
                        ok: false,
                        reason: {
                            code: 'invalid-arguments',
                            message: '--server requires a command',
                        },
                    }
                }
                serverCommand = value
                break
            }
            case '--json':
                json = true
                break
            case '--filter': {
                const value = takeValue()
                if (value === undefined || value === '') {
                    return {
                        ok: false,
                        reason: {
                            code: 'invalid-arguments',
                            message: '--filter requires a vector category',
                        },
                    }
                }
                filter = value
                break
            }
            default:
                return {
                    ok: false,
                    reason: {
                        code: 'invalid-arguments',
                        message: `Unknown argument ${arg}. ${USAGE}`,
                    },
                }
        }
    }

    const targets = [
        socketPath === undefined ? 0 : 1,
        fakeAgent ? 1 : 0,
        serverCommand === undefined ? 0 : 1,
    ].reduce((sum, value) => sum + value, 0)
    if (targets !== 1) {
        return {
            ok: false,
            reason: {
                code: 'invalid-arguments',
                message: `Exactly one of --socket, --fake-agent or --server is required. ${USAGE}`,
            },
        }
    }
    if (
        filter !== undefined &&
        !VECTOR_CATEGORIES.includes(filter as VectorCategory)
    ) {
        return {
            ok: false,
            reason: {
                code: 'invalid-filter',
                message: `Unknown vector category ${filter}; expected one of ${VECTOR_CATEGORIES.join(', ')}`,
            },
        }
    }
    return {
        ok: true,
        args: {
            vectorsDir,
            socketPath,
            fakeAgent,
            serverCommand,
            json,
            filter: filter as VectorCategory | undefined,
        },
    }
}

function configurationErrorReport(
    reason: ConformanceReason
): ConformanceReport {
    return {
        status: 'error',
        exitCode: 2,
        target: null,
        summary: { total: 0, pass: 0, fail: 0, skip: 0, unavailable: 0 },
        results: [],
        error: reason,
    }
}

function formatHumanLine(result: VectorResult): string {
    const reason =
        result.reason === undefined
            ? ''
            : ` [${result.reason.code}] ${result.reason.message}`
    return `${result.status.toUpperCase()} ${result.name} (${result.category})${reason}\n`
}

async function stopChild(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return
    const groupKill = (signal: NodeJS.Signals): boolean => {
        if (child.pid === undefined) return false
        try {
            process.kill(-child.pid, signal)
            return true
        } catch {
            try {
                child.kill(signal)
                return true
            } catch {
                return false
            }
        }
    }
    await new Promise<void>((resolve) => {
        let settled = false
        const done = (): void => {
            if (settled) return
            settled = true
            clearTimeout(killTimer)
            resolve()
        }
        const killTimer = setTimeout(() => {
            groupKill('SIGKILL')
            done()
        }, 1_000)
        child.once('exit', done)
        groupKill('SIGTERM')
    })
}

type ServerStartResult =
    | {
          readonly ok: true
          readonly socketPath: string
          readonly child: ChildProcess
      }
    | { readonly ok: false; readonly reason: ConformanceReason }

async function startServerCommand(command: string): Promise<ServerStartResult> {
    let child: ChildProcess
    try {
        child = spawn(command, {
            shell: true,
            detached: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        })
    } catch (error) {
        return {
            ok: false,
            reason: {
                code: 'server-start-failed',
                message: `Cannot spawn server command: ${error instanceof Error ? error.message : String(error)}`,
            },
        }
    }
    const result = await new Promise<ServerStartResult>((resolve) => {
        let settled = false
        let stdoutBuffer = ''
        let stderrTail = ''
        const finish = (value: ServerStartResult): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve(value)
        }
        const timer = setTimeout(() => {
            void stopChild(child)
            finish({
                ok: false,
                reason: {
                    code: 'server-start-timeout',
                    message: `Server command did not print READY <socket> within 15000ms${stderrTail.trim() === '' ? '' : `; stderr: ${stderrTail.trim().slice(-500)}`}`,
                },
            })
        }, 15_000)
        child.stdout?.on('data', (chunk: Buffer) => {
            stdoutBuffer += chunk.toString('utf8')
            const lines = stdoutBuffer.split(/\r?\n/)
            stdoutBuffer = lines.pop() ?? ''
            for (const line of lines) {
                const match = /^READY\s+(\S+)\s*$/.exec(line.trim())
                if (match !== null) {
                    const socketPath = match[1]
                    if (socketPath !== undefined) {
                        finish({ ok: true, socketPath, child })
                    }
                    return
                }
            }
        })
        child.stderr?.on('data', (chunk: Buffer) => {
            stderrTail = `${stderrTail}${chunk.toString('utf8')}`.slice(-2_000)
        })
        child.once('error', (error) => {
            finish({
                ok: false,
                reason: {
                    code: 'server-start-failed',
                    message: `Server command failed to start: ${error.message}`,
                },
            })
        })
        child.once('exit', (code, signal) => {
            finish({
                ok: false,
                reason: {
                    code: 'server-start-failed',
                    message: `Server command exited before READY (code=${String(code)}, signal=${String(signal)})${stderrTail.trim() === '' ? '' : `; stderr: ${stderrTail.trim().slice(-500)}`}`,
                },
            })
        })
    })
    if (!result.ok) await stopChild(child)
    return result
}

export async function runConformanceCli(
    argv: readonly string[],
    write: (chunk: string) => void = (chunk) => {
        process.stdout.write(chunk)
    }
): Promise<number> {
    const parsed = parseArgs(argv)
    if (!parsed.ok) {
        const report = configurationErrorReport(parsed.reason)
        if (argv.includes('--json'))
            write(`${JSON.stringify(report, null, 2)}\n`)
        else write(`ERROR [${parsed.reason.code}] ${parsed.reason.message}\n`)
        return 2
    }
    const args = parsed.args
    const human = (chunk: string): void => {
        if (!args.json) write(chunk)
    }

    if (args.serverCommand !== undefined) {
        const started = await startServerCommand(args.serverCommand)
        if (!started.ok) {
            const report = configurationErrorReport(started.reason)
            if (args.json) write(`${JSON.stringify(report, null, 2)}\n`)
            else
                write(
                    `ERROR [${started.reason.code}] ${started.reason.message}\n`
                )
            return 2
        }
        try {
            const report = await runConformance({
                vectorsDir: args.vectorsDir,
                target: { kind: 'socket', socketPath: started.socketPath },
                ...(args.filter === undefined ? {} : { filter: args.filter }),
                onResult: (result) => {
                    human(formatHumanLine(result))
                },
            })
            return emitReport(report, args.json, write)
        } finally {
            await stopChild(started.child)
        }
    }

    const report = await runConformance({
        vectorsDir: args.vectorsDir,
        target: args.fakeAgent
            ? { kind: 'fake-agent' }
            : {
                  kind: 'socket',
                  socketPath: args.socketPath ?? '',
              },
        ...(args.filter === undefined ? {} : { filter: args.filter }),
        onResult: (result) => {
            human(formatHumanLine(result))
        },
    })
    return emitReport(report, args.json, write)
}

function emitReport(
    report: ConformanceReport,
    json: boolean,
    write: (chunk: string) => void
): number {
    if (json) {
        write(`${JSON.stringify(report, null, 2)}\n`)
        return report.exitCode
    }
    if (report.error !== undefined) {
        write(
            `ERROR [${report.error.code}] ${report.error.message}${
                report.error.details === undefined
                    ? ''
                    : ` ${JSON.stringify(report.error.details)}`
            }\n`
        )
    }
    const { summary } = report
    write(
        `SUMMARY status=${report.status} pass=${String(summary.pass)} fail=${String(summary.fail)} skip=${String(summary.skip)} unavailable=${String(summary.unavailable)} total=${String(summary.total)} exit=${String(report.exitCode)}\n`
    )
    return report.exitCode
}
