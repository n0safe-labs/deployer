import { Cause, Context, Effect } from 'effect'

import { CLI_PROTOCOL_VERSION, CLI_VERSION } from '../version'

import type { CliFailurePayload } from './errors'
import type { DeploymentModeReport } from '../config/deployment-mode'

export type OutputMode = 'human' | 'json'

export type CommandResult<T = unknown> = {
    readonly data: T
    readonly human: string
    /** Nonzero for a report that ran successfully but found a problem. */
    readonly exitCode?: 0 | 1 | 2 | 3 | 4 | 5 | 6
    /**
     * The command already wrote its own stdout (a log/event stream). The
     * runner must not append a summary document after it.
     */
    readonly streamed?: boolean
}

export type ProgressEvent = {
    readonly step: string
    readonly state: 'start' | 'done' | 'failed' | 'skipped'
    readonly message?: string
}

export type LogEntry = {
    readonly level: 'debug' | 'info' | 'warn' | 'error'
    readonly message: string
    readonly fields?: Readonly<Record<string, unknown>>
}

export type CliEnvelope<T> = {
    readonly schemaVersion: 1
    readonly ok: boolean
    readonly command: string
    readonly cliVersion: string
    readonly protocolVersion: number
    readonly environment: DeploymentModeReport
    readonly data?: T
    readonly error?: CliFailurePayload
}

export type CliOutputShape = {
    readonly command: string
    readonly mode: OutputMode
    /** `--quiet`: suppress progress, logs and human success output. */
    readonly quiet: boolean
    readonly version: string
    readonly environment: DeploymentModeReport
    readonly result: <T>(result: CommandResult<T>) => Effect.Effect<void>
    readonly progress: (event: ProgressEvent) => Effect.Effect<void>
    readonly log: (entry: LogEntry) => Effect.Effect<void>
    /** One raw line of a human-readable stream (logs, command output). */
    readonly text: (text: string) => Effect.Effect<void>
    /** One NDJSON record of a machine-readable stream. */
    readonly record: (value: unknown) => Effect.Effect<void>
    readonly failure: (failure: CliFailurePayload) => Effect.Effect<void>
    /** Synchronous by design: `handle`'s defect logger is a void callback. */
    readonly defect: (
        cause: Cause.Cause<unknown>,
        correlationId: string
    ) => void
}

export type CliOutputOptions = {
    readonly command: string
    readonly options: {
        readonly json?: boolean
        readonly quiet?: boolean
        readonly verbose?: boolean
    }
    readonly environment: DeploymentModeReport
    readonly version?: string
    readonly stdout?: NodeJS.WritableStream
    readonly stderr?: NodeJS.WritableStream
    readonly isTty?: boolean
    readonly color?: boolean
}

class CliOutputImpl implements CliOutputShape {
    readonly command: string
    readonly mode: OutputMode
    readonly quiet: boolean
    readonly version: string
    readonly environment: DeploymentModeReport
    private readonly stdout: NodeJS.WritableStream
    private readonly stderr: NodeJS.WritableStream
    private readonly verbose: boolean
    private readonly color: boolean
    private readonly isTty: boolean

    constructor(options: CliOutputOptions) {
        this.command = options.command
        // `--json --quiet` is the CI form: one machine document, no progress.
        this.mode = options.options.json ? 'json' : 'human'
        this.quiet = options.options.quiet === true
        this.version = options.version ?? CLI_VERSION
        this.environment = options.environment
        this.stdout = options.stdout ?? process.stdout
        this.stderr = options.stderr ?? process.stderr
        this.verbose = options.options.verbose === true
        this.color = options.color ?? true
        this.isTty = options.isTty ?? process.stderr.isTTY
    }

    result<T>(result: CommandResult<T>): Effect.Effect<void> {
        return Effect.sync(() => {
            if (result.streamed === true) return
            if (this.mode === 'json') {
                this.stdout.write(`${JSON.stringify(this.envelope(result))}\n`)
                return
            }
            if (this.quiet) return
            if (result.human.length > 0) {
                this.stdout.write(`${result.human}\n`)
            }
        })
    }

    progress(event: ProgressEvent): Effect.Effect<void> {
        return Effect.sync(() => {
            if (this.quiet || event.message === undefined) return
            this.stderr.write(
                `${event.state} ${event.step}: ${event.message}\n`
            )
        })
    }

    log(entry: LogEntry): Effect.Effect<void> {
        return Effect.sync(() => {
            if (this.quiet || this.mode !== 'human') return
            if (entry.level === 'debug' && !this.verbose) return
            this.stderr.write(`${entry.level}: ${entry.message}\n`)
        })
    }

    text(text: string): Effect.Effect<void> {
        return Effect.sync(() => {
            if (this.quiet || this.mode !== 'human') return
            this.stdout.write(text.endsWith('\n') ? text : `${text}\n`)
        })
    }

    record(value: unknown): Effect.Effect<void> {
        return Effect.sync(() => {
            if (this.quiet || this.mode !== 'json') return
            this.stdout.write(`${JSON.stringify(value)}\n`)
        })
    }

    failure(failure: CliFailurePayload): Effect.Effect<void> {
        return Effect.sync(() => {
            if (this.mode === 'json') {
                this.stdout.write(
                    `${JSON.stringify({
                        schemaVersion: 1,
                        ok: false,
                        command: this.command,
                        cliVersion: this.version,
                        protocolVersion: CLI_PROTOCOL_VERSION,
                        environment: this.environment,
                        error: failure,
                    } satisfies CliEnvelope<never>)}\n`
                )
                return
            }

            const prefix = this.color
                ? '\u001b[31mdeployer:\u001b[0m'
                : 'deployer:'
            this.stderr.write(`${prefix} ${failure.message}\n`)
            if (failure.hint !== undefined) {
                this.stderr.write(`hint: ${failure.hint}\n`)
            }
        })
    }

    defect(cause: Cause.Cause<unknown>, correlationId: string): void {
        if (this.mode === 'json' && !this.verbose) return
        this.stderr.write(
            `deployer: internal error (correlation ${correlationId})\n`
        )
        if (this.verbose) {
            this.stderr.write(`${Cause.pretty(cause)}\n`)
        }
    }

    private envelope<T>(result: CommandResult<T>): CliEnvelope<T> {
        return {
            schemaVersion: 1,
            ok: true,
            command: this.command,
            cliVersion: this.version,
            protocolVersion: CLI_PROTOCOL_VERSION,
            environment: this.environment,
            data: result.data,
        }
    }
}

/** The process output boundary: stdout is the result, stderr is diagnostics. */
export class CliOutput extends Context.Service<CliOutput, CliOutputShape>()(
    'cli/Output'
) {
    static readonly live = CliOutputImpl
}

export function createCliOutput(options: CliOutputOptions): CliOutputShape {
    return new CliOutput.live(options)
}
