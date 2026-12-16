#!/usr/bin/env bun
/**
 * Real node-agent conformance harness.
 *
 * The protocol package's conformance CLI already understands `--socket` and
 * `--server`; this harness adds the release-grade contract around a real node
 * agent: a named command must spawn, print `READY <unix-socket>` within a
 * bounded timeout, and leave a live Unix socket. It then invokes the existing
 * conformance CLI against `--socket <path>` without modifying it.
 *
 * Absent dependencies never pass: they exit 2 with a typed message naming the
 * missing dependency (command, spawn failure, READY timeout, missing socket,
 * or the conformance script/bun runtime).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_READY_TIMEOUT_MS = 15_000
export const DEFAULT_CONFORMANCE_SCRIPT = fileURLToPath(
    new URL(
        '../../packages/contracts/runtime-protocol/scripts/conformance.ts',
        import.meta.url
    )
)

export type HarnessReason = {
    readonly code:
        | 'invalid-arguments'
        | 'agent-command-missing'
        | 'agent-start-failed'
        | 'ready-timeout'
        | 'agent-exited'
        | 'socket-missing'
        | 'conformance-unavailable'
    readonly message: string
}

export type HarnessOptions = {
    readonly command?: string
    readonly socketPath?: string
    readonly vectorsDir?: string
    readonly filter?: string
    readonly json?: boolean
    readonly readyTimeoutMs?: number
}

export type HarnessResult = {
    readonly status: 'passed' | 'failed' | 'unavailable'
    readonly exitCode: number
    readonly socketPath?: string
    readonly reason?: HarnessReason
    readonly conformanceExitCode?: number
}

type SpawnedAgent =
    | {
          readonly ok: true
          readonly socketPath: string
          readonly child: ChildProcess
          readonly stop: () => Promise<void>
      }
    | {
          readonly ok: false
          readonly reason: HarnessReason
      }

async function stopChild(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return
    const killGroup = (signal: NodeJS.Signals): boolean => {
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
    await new Promise<void>((resolvePromise) => {
        let settled = false
        const done = (): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolvePromise()
        }
        const timer = setTimeout(() => {
            killGroup('SIGKILL')
            done()
        }, 2_000)
        child.once('exit', done)
        killGroup('SIGTERM')
    })
}

export async function spawnReadyAgent(
    command: string,
    options: {
        readonly timeoutMs?: number
        readonly env?: NodeJS.ProcessEnv
    } = {}
): Promise<SpawnedAgent> {
    if (command.trim() === '') {
        return {
            ok: false,
            reason: {
                code: 'agent-command-missing',
                message:
                    'A real node-agent command is required: pass --command "<agent command>" or --socket <path>.',
            },
        }
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_READY_TIMEOUT_MS
    let child: ChildProcess
    try {
        child = spawn(command, {
            shell: true,
            detached: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: options.env ?? process.env,
        })
    } catch (error) {
        return {
            ok: false,
            reason: {
                code: 'agent-start-failed',
                message: `Could not spawn node-agent command: ${error instanceof Error ? error.message : String(error)}`,
            },
        }
    }
    const result = await new Promise<SpawnedAgent>((resolvePromise) => {
        let settled = false
        let buffer = ''
        let stderrTail = ''
        const finish = (value: SpawnedAgent): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolvePromise(value)
        }
        const timer = setTimeout(() => {
            void stopChild(child)
            finish({
                ok: false,
                reason: {
                    code: 'ready-timeout',
                    message: `Node agent did not print READY <socket> within ${String(timeoutMs)}ms${stderrTail.trim() === '' ? '' : `; stderr: ${stderrTail.trim().slice(-500)}`}`,
                },
            })
        }, timeoutMs)
        child.stdout?.on('data', (chunk: Buffer) => {
            buffer += chunk.toString('utf8')
            const lines = buffer.split(/\r?\n/)
            buffer = lines.pop() ?? ''
            for (const line of lines) {
                const match = /^READY\s+(\S+)\s*$/.exec(line.trim())
                if (match !== null && match[1] !== undefined) {
                    finish({
                        ok: true,
                        socketPath: match[1],
                        child,
                        stop: () => stopChild(child),
                    })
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
                    code: 'agent-start-failed',
                    message: `Node agent failed to start: ${error.message}`,
                },
            })
        })
        child.once('exit', (code, signal) => {
            finish({
                ok: false,
                reason: {
                    code: 'agent-exited',
                    message: `Node agent exited before READY (code=${String(code)}, signal=${String(signal)})${stderrTail.trim() === '' ? '' : `; stderr: ${stderrTail.trim().slice(-500)}`}`,
                },
            })
        })
    })
    if (!result.ok) await stopChild(child)
    return result
}

function socketIsLive(path: string): boolean {
    if (!existsSync(path)) return false
    try {
        return lstatSync(path).isSocket()
    } catch {
        return false
    }
}

export type ConformanceInvocation = {
    readonly socketPath: string
    readonly vectorsDir?: string
    readonly filter?: string
    readonly json: boolean
}

export type ConformanceInvoker = (
    invocation: ConformanceInvocation
) => Promise<{
    readonly exitCode: number
    readonly stdout: string
    readonly stderr: string
}>

export function defaultConformanceInvoker(
    command: string = process.execPath,
    scriptPath: string = DEFAULT_CONFORMANCE_SCRIPT
): ConformanceInvoker {
    return async (invocation) => {
        const args = [
            '--bun',
            scriptPath,
            '--socket',
            invocation.socketPath,
            ...(invocation.vectorsDir === undefined
                ? []
                : ['--vectors', invocation.vectorsDir]),
            ...(invocation.filter === undefined
                ? []
                : ['--filter', invocation.filter]),
            ...(invocation.json ? ['--json'] : []),
        ]
        return await new Promise((resolvePromise, reject) => {
            const child = spawn(command, args, {
                stdio: ['ignore', 'pipe', 'pipe'],
                env: process.env,
            })
            let stdout = ''
            let stderr = ''
            child.stdout?.on('data', (chunk: Buffer) => {
                stdout += chunk.toString('utf8')
            })
            child.stderr?.on('data', (chunk: Buffer) => {
                stderr += chunk.toString('utf8')
            })
            child.once('error', reject)
            child.once('exit', (code) => {
                resolvePromise({ exitCode: code ?? 1, stdout, stderr })
            })
        })
    }
}

function unavailable(reason: HarnessReason): HarnessResult {
    return { status: 'unavailable', exitCode: 2, reason }
}

export async function runRealConformance(
    options: HarnessOptions,
    deps: {
        readonly invokeConformance?: ConformanceInvoker
        readonly env?: NodeJS.ProcessEnv
        readonly onOutput?: (chunk: string) => void
        readonly scriptPath?: string
        readonly bunCommand?: string
    } = {}
): Promise<HarnessResult> {
    const write =
        deps.onOutput ?? ((chunk: string) => process.stdout.write(chunk))
    if (
        (options.command === undefined || options.command.trim() === '') &&
        (options.socketPath === undefined || options.socketPath.trim() === '')
    ) {
        return unavailable({
            code: 'agent-command-missing',
            message:
                'A real node-agent is required: pass --command "<command that prints READY <socket>>" or --socket <existing socket>.',
        })
    }

    let socketPath = options.socketPath?.trim()
    let cleanup: (() => Promise<void>) | undefined
    if (socketPath === undefined || socketPath === '') {
        const spawned = await spawnReadyAgent(options.command ?? '', {
            ...(options.readyTimeoutMs === undefined
                ? {}
                : { timeoutMs: options.readyTimeoutMs }),
            ...(deps.env === undefined ? {} : { env: deps.env }),
        })
        if (!spawned.ok) {
            return unavailable(spawned.reason)
        }
        socketPath = spawned.socketPath
        cleanup = spawned.stop
        if (!socketIsLive(socketPath)) {
            await cleanup()
            return unavailable({
                code: 'socket-missing',
                message: `Node agent printed READY ${socketPath} but no live Unix socket exists there.`,
            })
        }
    } else if (!socketIsLive(socketPath)) {
        return unavailable({
            code: 'socket-missing',
            message: `The runtime socket ${socketPath} does not exist or is not a Unix socket.`,
        })
    }

    try {
        const scriptPath = deps.scriptPath ?? DEFAULT_CONFORMANCE_SCRIPT
        if (deps.invokeConformance === undefined && !existsSync(scriptPath)) {
            return unavailable({
                code: 'conformance-unavailable',
                message: `Conformance CLI not found at ${scriptPath}.`,
            })
        }
        const invoker =
            deps.invokeConformance ??
            defaultConformanceInvoker(
                deps.bunCommand ?? process.execPath,
                scriptPath
            )
        let result: {
            readonly exitCode: number
            readonly stdout: string
            readonly stderr: string
        }
        try {
            result = await invoker({
                socketPath,
                ...(options.vectorsDir === undefined
                    ? {}
                    : { vectorsDir: options.vectorsDir }),
                ...(options.filter === undefined
                    ? {}
                    : { filter: options.filter }),
                json: options.json === true,
            })
        } catch (error) {
            return unavailable({
                code: 'conformance-unavailable',
                message: `Could not run conformance CLI: ${error instanceof Error ? error.message : String(error)}`,
            })
        }
        if (result.stdout !== '') write(result.stdout)
        if (result.stderr !== '') process.stderr.write(result.stderr)
        return {
            status: result.exitCode === 0 ? 'passed' : 'failed',
            exitCode: result.exitCode === 2 ? 2 : result.exitCode === 0 ? 0 : 1,
            socketPath,
            conformanceExitCode: result.exitCode,
        }
    } finally {
        await cleanup?.()
    }
}

export function parseHarnessArgs(argv: readonly string[]):
    | {
          readonly ok: true
          readonly options: HarnessOptions
      }
    | {
          readonly ok: false
          readonly reason: HarnessReason
      } {
    const options: {
        command?: string
        socketPath?: string
        vectorsDir?: string
        filter?: string
        json?: boolean
        readyTimeoutMs?: number
    } = {}
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]
        const take = (): string | undefined => {
            const next = argv[index + 1]
            if (next !== undefined) index += 1
            return next
        }
        switch (arg) {
            case '--command': {
                const value = take()
                if (value === undefined) {
                    return {
                        ok: false,
                        reason: {
                            code: 'invalid-arguments',
                            message: '--command requires a value',
                        },
                    }
                }
                options.command = value
                break
            }
            case '--socket': {
                const value = take()
                if (value === undefined) {
                    return {
                        ok: false,
                        reason: {
                            code: 'invalid-arguments',
                            message: '--socket requires a path',
                        },
                    }
                }
                options.socketPath = value
                break
            }
            case '--vectors': {
                const value = take()
                if (value === undefined) {
                    return {
                        ok: false,
                        reason: {
                            code: 'invalid-arguments',
                            message: '--vectors requires a directory',
                        },
                    }
                }
                options.vectorsDir = value
                break
            }
            case '--filter': {
                const value = take()
                if (value === undefined) {
                    return {
                        ok: false,
                        reason: {
                            code: 'invalid-arguments',
                            message: '--filter requires a vector category',
                        },
                    }
                }
                options.filter = value
                break
            }
            case '--ready-timeout-ms': {
                const value = take()
                const parsed = value === undefined ? Number.NaN : Number(value)
                if (!Number.isInteger(parsed) || parsed <= 0) {
                    return {
                        ok: false,
                        reason: {
                            code: 'invalid-arguments',
                            message:
                                '--ready-timeout-ms requires a positive integer',
                        },
                    }
                }
                options.readyTimeoutMs = parsed
                break
            }
            case '--json':
                options.json = true
                break
            case '--help':
            case '-h':
                return {
                    ok: false,
                    reason: {
                        code: 'invalid-arguments',
                        message:
                            'Usage: runtime-conformance-real.ts (--command "<cmd>" | --socket <path>) [--vectors <dir>] [--filter <category>] [--ready-timeout-ms <ms>] [--json]',
                    },
                }
            default:
                return {
                    ok: false,
                    reason: {
                        code: 'invalid-arguments',
                        message: `Unknown argument: ${String(arg)}`,
                    },
                }
        }
    }
    if (
        (options.command === undefined || options.command.trim() === '') &&
        (options.socketPath === undefined || options.socketPath.trim() === '')
    ) {
        return {
            ok: false,
            reason: {
                code: 'agent-command-missing',
                message:
                    'Exactly one of --command or --socket is required to run real-agent conformance.',
            },
        }
    }
    return { ok: true, options }
}

export async function main(argv: readonly string[]): Promise<number> {
    const parsed = parseHarnessArgs(argv)
    if (!parsed.ok) {
        if (argv.includes('--json')) {
            process.stdout.write(
                `${JSON.stringify({ status: 'unavailable', exitCode: 2, error: parsed.reason }, null, 2)}\n`
            )
        } else {
            process.stderr.write(
                `UNAVAILABLE [${parsed.reason.code}] ${parsed.reason.message}\n`
            )
        }
        return 2
    }
    const result = await runRealConformance(parsed.options)
    if (result.reason !== undefined) {
        if (parsed.options.json === true) {
            process.stdout.write(
                `${JSON.stringify({ status: 'unavailable', exitCode: 2, error: result.reason }, null, 2)}\n`
            )
        } else {
            process.stderr.write(
                `UNAVAILABLE [${result.reason.code}] ${result.reason.message}\n`
            )
        }
    }
    return result.exitCode
}

if (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    process.exitCode = await main(process.argv.slice(2))
}
