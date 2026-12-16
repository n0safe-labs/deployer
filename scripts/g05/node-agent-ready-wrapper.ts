#!/usr/bin/env bun
/**
 * Bridges a real node-agent process that does not itself print `READY <socket>`.
 *
 * Usage:
 *   bun --bun scripts/g05/node-agent-ready-wrapper.ts \
 *     --socket /tmp/agent.sock \
 *     --command "bun --bun apps/api/tier/node-agent/src/main.ts"
 *
 * The wrapper exports NODE_AGENT_RUNTIME_SOCKET=<socket> to the child, forwards
 * the child's output to stderr, waits until the Unix socket exists and is live,
 * then prints `READY <socket>` on stdout for the conformance harness. If the
 * child exits before the socket is ready, or the timeout expires, it exits 2
 * with a typed UNAVAILABLE line on stderr (never a fake ready).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type WrapperOptions = {
    readonly socketPath: string
    readonly command: string
    readonly readyTimeoutMs?: number
}

export type WrapperResult = {
    readonly exitCode: number
    readonly reason?: string
}

function socketLive(path: string): boolean {
    try {
        return lstatSync(path).isSocket()
    } catch {
        return false
    }
}

export function parseWrapperArgs(argv: readonly string[]):
    | {
          readonly ok: true
          readonly options: WrapperOptions
      }
    | {
          readonly ok: false
          readonly message: string
      } {
    let socketPath: string | undefined
    let command: string | undefined
    let readyTimeoutMs = 15_000
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]
        const take = (): string | undefined => {
            const next = argv[index + 1]
            if (next !== undefined) index += 1
            return next
        }
        if (arg === '--socket') {
            socketPath = take()
        } else if (arg === '--command') {
            command = take()
        } else if (arg === '--ready-timeout-ms') {
            const parsed = Number(take())
            if (!Number.isInteger(parsed) || parsed <= 0) {
                return {
                    ok: false,
                    message: '--ready-timeout-ms must be a positive integer',
                }
            }
            readyTimeoutMs = parsed
        } else if (arg === '--help' || arg === '-h') {
            return {
                ok: false,
                message:
                    'Usage: node-agent-ready-wrapper.ts --socket <path> --command "<node-agent command>" [--ready-timeout-ms <ms>]',
            }
        } else {
            return { ok: false, message: `Unknown argument: ${String(arg)}` }
        }
    }
    if (socketPath === undefined || socketPath === '') {
        return { ok: false, message: '--socket is required' }
    }
    if (command === undefined || command.trim() === '') {
        return { ok: false, message: '--command is required' }
    }
    return { ok: true, options: { socketPath, command, readyTimeoutMs } }
}

export async function runReadyWrapper(
    options: WrapperOptions,
    deps: {
        readonly onReady?: (socketPath: string) => void
        readonly onUnavailable?: (reason: string, message: string) => void
        readonly keepAlive?: boolean
    } = {}
): Promise<WrapperResult> {
    let child: ChildProcess
    try {
        child = spawn(options.command, {
            shell: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
                ...process.env,
                NODE_AGENT_RUNTIME_SOCKET: options.socketPath,
            },
        })
    } catch (error) {
        return {
            exitCode: 2,
            reason: `Cannot spawn node-agent command: ${error instanceof Error ? error.message : String(error)}`,
        }
    }
    // Child stdout is not the READY channel; send it to stderr so protocol
    // output stays parseable on stdout.
    child.stdout?.on('data', (chunk: Buffer) => process.stderr.write(chunk))
    child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(chunk))

    const timeoutMs = options.readyTimeoutMs ?? 15_000
    const ready = await new Promise<
        { ok: true } | { ok: false; reason: string; message: string }
    >((resolvePromise) => {
        let settled = false
        let exited = false
        const finish = (
            value: { ok: true } | { ok: false; reason: string; message: string }
        ): void => {
            if (settled) return
            settled = true
            clearInterval(poll)
            clearTimeout(timer)
            resolvePromise(value)
        }
        const poll = setInterval(() => {
            if (socketLive(options.socketPath)) finish({ ok: true })
        }, 50)
        const timer = setTimeout(() => {
            finish({
                ok: false,
                reason: 'ready-timeout',
                message: `Node agent did not bind ${options.socketPath} within ${String(timeoutMs)}ms`,
            })
        }, timeoutMs)
        child.once('error', (error) => {
            exited = true
            finish({
                ok: false,
                reason: 'agent-start-failed',
                message: `Node agent failed to start: ${error.message}`,
            })
        })
        child.once('exit', (code, signal) => {
            if (exited) return
            exited = true
            finish({
                ok: false,
                reason: 'agent-exited',
                message: `Node agent exited before binding ${options.socketPath} (code=${String(code)}, signal=${String(signal)})`,
            })
        })
    })
    if (!ready.ok) {
        try {
            child.kill('SIGTERM')
        } catch {
            // ignore already exited child
        }
        deps.onUnavailable?.(ready.reason, ready.message)
        return { exitCode: 2, reason: `${ready.reason}: ${ready.message}` }
    }
    deps.onReady?.(options.socketPath)
    const forward = (signal: NodeJS.Signals): void => {
        try {
            child.kill(signal)
        } catch {
            // ignore already exited child
        }
    }
    process.once('SIGTERM', () => forward('SIGTERM'))
    process.once('SIGINT', () => forward('SIGINT'))
    if (deps.keepAlive === false) {
        forward('SIGTERM')
        return { exitCode: 0 }
    }
    const exitCode = await new Promise<number>((resolvePromise) => {
        child.once('exit', (code, signal) => {
            resolvePromise(code ?? (signal === null ? 1 : 0))
        })
    })
    return { exitCode }
}

export async function main(argv: readonly string[]): Promise<number> {
    const parsed = parseWrapperArgs(argv)
    if (!parsed.ok) {
        process.stderr.write(
            `UNAVAILABLE [invalid-arguments] ${parsed.message}\n`
        )
        return 2
    }
    const result = await runReadyWrapper(parsed.options, {
        onReady: (socketPath) => {
            process.stdout.write(`READY ${socketPath}\n`)
        },
        onUnavailable: (reason, message) => {
            process.stderr.write(`UNAVAILABLE [${reason}] ${message}\n`)
        },
    })
    return result.exitCode
}

if (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    process.exitCode = await main(process.argv.slice(2))
}
