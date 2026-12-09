import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { Effect } from 'effect'

import { DockerUnavailable, type DockerError } from '../../errors/errors'
import { fromAbortable } from '@n0safe-labs/effect-core'

const execFileAsync = promisify(execFile)

/** One iptables invocation; `ifMissing` is a `-C` check run before an idempotent insert. */
export type FirewallCommand = {
    readonly argv: readonly string[]
    readonly ifMissing?: readonly string[]
    readonly ignoreFailure?: boolean
}

export type FirewallCommandResult = {
    readonly code: number
    readonly stdout: string
    readonly stderr: string
}

/** Injectable so the apply path is testable without a root network namespace. */
export type FirewallCommandRunner = (
    argv: readonly string[]
) => Promise<FirewallCommandResult>

/** The production runner: `iptables` (the nft-backed binary on modern hosts). */
export const runIptables: FirewallCommandRunner = async (argv) => {
    try {
        const result = await execFileAsync('iptables', [...argv], {
            timeout: 15_000,
            maxBuffer: 256 * 1024,
        })
        return {
            code: 0,
            stdout: result.stdout,
            stderr: result.stderr,
        }
    } catch (cause) {
        const error = cause as {
            code?: number | string
            stdout?: string
            stderr?: string
            message?: string
        }
        if (error.code === 'ENOENT') {
            throw new DockerUnavailable({
                reason:
                    'Static/no-egress enforcement needs iptables on this host, but the binary is not installed. ' +
                    'Install iptables (or run the runtime on a host that has it) and retry.',
                cause,
            })
        }
        return {
            code: typeof error.code === 'number' ? error.code : 1,
            stdout: error.stdout ?? '',
            stderr: error.stderr ?? error.message ?? String(cause),
        }
    }
}

/**
 * Applies a rendered workload-egress program.
 *
 * A rule that a previous apply already installed is skipped through its `-C` check, so
 * creating a network twice does not append duplicate jumps. A missing chain on disable is
 * success: the goal state has no chain.
 */
export class EgressFirewall {
    constructor(private readonly run: FirewallCommandRunner = runIptables) {}

    apply(
        chain: string,
        commands: readonly FirewallCommand[]
    ): Effect.Effect<void, DockerError> {
        const run = this.run
        return Effect.gen(function* () {
            for (const command of commands) {
                if (command.ifMissing !== undefined) {
                    const existing = yield* execute(
                        run,
                        command.ifMissing,
                        true
                    )
                    if (existing.code === 0) continue
                }
                const result = yield* execute(run, command.argv, false)
                if (result.code === 0) continue
                if (command.ignoreFailure === true) {
                    yield* Effect.logDebug(
                        `iptables ${command.argv.join(' ')} was already in the target state`
                    )
                    continue
                }
                return yield* Effect.fail(
                    new DockerUnavailable({
                        reason: `Could not enforce workload egress (iptables ${command.argv.join(' ')}): ${result.stderr.trim() || `exit ${String(result.code)}`}`,
                    })
                )
            }
            yield* Effect.logDebug(`Applied workload egress chain ${chain}`)
        })
    }

    remove(
        chain: string,
        commands: readonly FirewallCommand[]
    ): Effect.Effect<void> {
        const run = this.run
        return Effect.gen(function* () {
            for (const command of commands) {
                const result = yield* execute(run, command.argv, true).pipe(
                    Effect.catch(() =>
                        Effect.succeed({
                            code: 1,
                            stdout: '',
                            stderr: '',
                        })
                    )
                )
                if (result.code !== 0 && command.ignoreFailure !== true) {
                    yield* Effect.logWarning(
                        `Could not remove workload egress rule (iptables ${command.argv.join(' ')}): ${result.stderr.trim() || `exit ${String(result.code)}`}`
                    )
                }
            }
            yield* Effect.logDebug(`Removed workload egress chain ${chain}`)
        })
    }
}

function execute(
    run: FirewallCommandRunner,
    argv: readonly string[],
    tolerateMissingBinary: boolean
): Effect.Effect<FirewallCommandResult, DockerError> {
    return fromAbortable(
        () => run(argv),
        (cause) =>
            cause instanceof DockerUnavailable
                ? cause
                : new DockerUnavailable({
                      reason: `iptables ${argv.join(' ')} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
                      cause,
                  })
    ).pipe(
        Effect.catchIf(
            (error) =>
                tolerateMissingBinary &&
                error instanceof DockerUnavailable &&
                error.reason.includes('not installed'),
            () => Effect.succeed({ code: 1, stdout: '', stderr: '' })
        )
    )
}
