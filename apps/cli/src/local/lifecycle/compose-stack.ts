import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { Context, Effect } from 'effect'

import { CliError } from '../../runtime/output-errors/errors'

import {
    needsLoopbackOverride,
    type ComposeSettings,
} from '../state/project-paths'

/** The subset of `docker compose ps --format json` this CLI reads. */
export type ComposeServiceStatus = {
    readonly name: string
    readonly service: string
    readonly state: string
    readonly health: string
    readonly exitCode: number | null
}

export type ComposeResult = {
    readonly project: string
    readonly services: readonly string[]
    readonly output: string
}

export type ComposeUpInput = {
    readonly services: readonly string[]
    /** Build the images first through the tracked Compose producers. */
    readonly build?: boolean
    /** Values passed through the process environment (Compose interpolation). */
    readonly env?: Readonly<Record<string, string>>
    readonly profiles?: readonly string[]
    readonly noDeps?: boolean
}

export type ComposeDownInput = {
    readonly volumes?: boolean
    readonly profiles?: readonly string[]
}

export type ComposeBuildInput = {
    readonly services: readonly string[]
    readonly profiles?: readonly string[]
    readonly env?: Readonly<Record<string, string>>
}

export type ComposeStackShape = {
    readonly projectName: string
    readonly composeFile: string
    readonly managed: boolean
    readonly up: (
        input: ComposeUpInput
    ) => Effect.Effect<ComposeResult, CliError>
    readonly down: (
        input?: ComposeDownInput
    ) => Effect.Effect<ComposeResult, CliError>
    readonly build: (
        input: ComposeBuildInput
    ) => Effect.Effect<ComposeResult, CliError>
    /** Build one image from a Dockerfile when no Compose producer exists. */
    readonly buildImage: (input: {
        readonly dockerfile: string
        readonly ref: string
    }) => Effect.Effect<ComposeResult, CliError>
    /** Pull image references directly; Compose's producer services are not the runtime tags. */
    readonly pullImages: (
        refs: readonly string[]
    ) => Effect.Effect<ComposeResult, CliError>
    /** Retag a pulled image to the name Compose generated for a build-only service. */
    readonly tagImage: (
        source: string,
        target: string
    ) => Effect.Effect<ComposeResult, CliError>
    readonly ps: () => Effect.Effect<readonly ComposeServiceStatus[], CliError>
    /** The fully merged Compose configuration (tracked files + generated override), as JSON. */
    readonly config: () => Effect.Effect<string, CliError>
}

export type ComposeStackOptions = ComposeSettings & {
    readonly env: NodeJS.ProcessEnv
    readonly timeoutMs: number
}

type CommandOutput = {
    readonly code: number
    readonly stdout: string
    readonly stderr: string
}

const MAX_CAPTURE = 1_000_000

function capture(
    stream: NodeJS.ReadableStream | null,
    onChunk: (chunk: string) => void
): void {
    if (stream === null) return
    stream.setEncoding('utf8')
    stream.on('data', (chunk: string | Buffer) => {
        onChunk(typeof chunk === 'string' ? chunk : chunk.toString('utf8'))
    })
}

function runProcess(
    command: string,
    args: readonly string[],
    options: {
        readonly cwd: string
        readonly env: NodeJS.ProcessEnv
        readonly timeoutMs: number
    }
): Promise<CommandOutput> {
    return new Promise((resolvePromise, reject) => {
        let stdout = ''
        let stderr = ''
        let settled = false
        const child = spawn(command, [...args], {
            cwd: options.cwd,
            env: options.env,
            stdio: ['ignore', 'pipe', 'pipe'],
            signal: AbortSignal.timeout(options.timeoutMs),
        })

        capture(child.stdout, (chunk) => {
            if (stdout.length < MAX_CAPTURE) stdout += chunk
        })
        capture(child.stderr, (chunk) => {
            if (stderr.length < MAX_CAPTURE) stderr += chunk
        })

        const finish = (result: CommandOutput): void => {
            if (settled) return
            settled = true
            resolvePromise(result)
        }

        child.on('error', (error) => {
            if (settled) return
            settled = true
            reject(error)
        })
        child.on('close', (code) => {
            finish({ code: code ?? -1, stdout, stderr })
        })
    })
}

function failure(
    action: string,
    args: readonly string[],
    output: CommandOutput
): CliError {
    const detail =
        output.stderr.trim().length > 0
            ? output.stderr.trim()
            : output.stdout.trim()
    return new CliError({
        code: 'COMPOSE_FAILED',
        exitCode: 5,
        reason: `docker compose ${action} failed (${args.join(' ')}): ${detail.length > 0 ? detail.slice(0, 2000) : `exited with code ${String(output.code)}`}`,
    })
}

function asCliError(action: string, cause: unknown): CliError {
    if (cause instanceof CliError) return cause
    const message = cause instanceof Error ? cause.message : String(cause)
    return new CliError({
        code:
            cause instanceof Error && cause.name === 'AbortError'
                ? 'COMPOSE_TIMEOUT'
                : 'COMPOSE_UNAVAILABLE',
        exitCode: 5,
        reason: `docker compose ${action} could not run: ${message}`,
        cause,
    })
}

type ParsedConfig = {
    readonly services?: Record<
        string,
        { readonly ports?: readonly Record<string, unknown>[] }
    >
}

function publishesPort(config: ParsedConfig, port: number): boolean {
    const ports = config.services?.['svc-orchestrator']?.ports
    if (ports === undefined) return false
    return ports.some((entry) => {
        const published = entry.published ?? entry.host_port
        return Number(published) === port
    })
}

let overrideCleanupRegistered = false

/**
 * The CLI's only Compose writer.
 *
 * It invokes the tracked files with `-f`, `--project-name`, `--env-file` and
 * `--profile`; it never rewrites a tracked file. The one generated input is an
 * additive override in the CLI state directory that publishes the
 * orchestrator on loopback (or mounts its Unix socket).
 */
class ComposeStackImpl implements ComposeStackShape {
    readonly projectName: string
    readonly composeFile: string
    readonly managed: boolean
    private readonly options: ComposeStackOptions
    private overrideWritten = false

    constructor(options: ComposeStackOptions) {
        this.options = options
        this.projectName = options.projectName
        this.composeFile = options.composeFile
        this.managed = options.managed
    }

    up(input: ComposeUpInput): Effect.Effect<ComposeResult, CliError> {
        return Effect.gen({ self: this }, function* () {
            if (input.build === true) {
                yield* this.build({
                    services: input.services,
                    ...(input.profiles === undefined
                        ? {}
                        : { profiles: input.profiles }),
                })
            }

            const profiles = input.profiles ?? ['all']
            const override = yield* this.ensureOverride()
            const args = this.baseArgs(profiles, override)
            args.push('up', '-d')
            if (input.noDeps !== false) args.push('--no-deps')
            args.push(input.build === true ? '--build' : '--no-build')
            if (input.services.length > 0) args.push(...input.services)

            const output = yield* this.execute('up', args, {
                ...(input.env === undefined
                    ? {}
                    : { env: { ...this.options.env, ...input.env } }),
            })
            return {
                project: this.projectName,
                services: [...input.services],
                output,
            }
        }).pipe(Effect.withSpan('cli.compose.up'))
    }

    down(input: ComposeDownInput = {}): Effect.Effect<ComposeResult, CliError> {
        return Effect.gen({ self: this }, function* () {
            const profiles = input.profiles ?? ['all']
            const override = yield* this.ensureOverride()
            const args = this.baseArgs(profiles, override)
            args.push('down', '--remove-orphans')
            if (input.volumes === true) args.push('--volumes')
            const output = yield* this.execute('down', args)
            return { project: this.projectName, services: [], output }
        }).pipe(Effect.withSpan('cli.compose.down'))
    }

    build(input: ComposeBuildInput): Effect.Effect<ComposeResult, CliError> {
        return Effect.gen({ self: this }, function* () {
            const profiles = input.profiles ?? ['all']
            const override = yield* this.ensureOverride()
            const args = this.baseArgs(profiles, override)
            args.push('build')
            if (input.services.length > 0) args.push(...input.services)
            const output = yield* this.execute('build', args, {
                ...(input.env === undefined
                    ? {}
                    : { env: { ...this.options.env, ...input.env } }),
            })
            return {
                project: this.projectName,
                services: [...input.services],
                output,
            }
        }).pipe(Effect.withSpan('cli.compose.build'))
    }

    buildImage(input: {
        readonly dockerfile: string
        readonly ref: string
    }): Effect.Effect<ComposeResult, CliError> {
        return Effect.gen({ self: this }, function* () {
            yield* this.docker(
                'build',
                ['build', '-f', input.dockerfile, '-t', input.ref, '.'],
                input.ref
            )
            return {
                project: this.projectName,
                services: [input.ref],
                output: input.ref,
            }
        }).pipe(Effect.withSpan('cli.compose.buildImage'))
    }

    pullImages(
        refs: readonly string[]
    ): Effect.Effect<ComposeResult, CliError> {
        return Effect.gen({ self: this }, function* () {
            const pulled: string[] = []
            for (const ref of refs) {
                yield* this.docker('pull', ['pull', ref], ref)
                pulled.push(ref)
            }
            return {
                project: this.projectName,
                services: pulled,
                output: pulled.join('\n'),
            }
        }).pipe(Effect.withSpan('cli.compose.pullImages'))
    }

    tagImage(
        source: string,
        target: string
    ): Effect.Effect<ComposeResult, CliError> {
        return Effect.gen({ self: this }, function* () {
            yield* this.docker('tag', ['tag', source, target], target)
            return {
                project: this.projectName,
                services: [target],
                output: target,
            }
        }).pipe(Effect.withSpan('cli.compose.tagImage'))
    }

    ps(): Effect.Effect<readonly ComposeServiceStatus[], CliError> {
        return Effect.gen({ self: this }, function* () {
            const override = yield* this.ensureOverride()
            const args = this.baseArgs(['all'], override)
            args.push('ps', '--all', '--format', 'json')
            const output = yield* this.execute('ps', args)
            return parsePs(output)
        }).pipe(Effect.withSpan('cli.compose.ps'))
    }

    config(): Effect.Effect<string, CliError> {
        return Effect.gen({ self: this }, function* () {
            const override = yield* this.ensureOverride()
            const args = this.baseArgs(['all'], override)
            args.push('config', '--format', 'json')
            return yield* this.execute('config', args)
        }).pipe(Effect.withSpan('cli.compose.config'))
    }

    private docker(
        action: string,
        args: readonly string[],
        subject: string
    ): Effect.Effect<string, CliError> {
        return Effect.tryPromise({
            try: async () => {
                const output = await runProcess('docker', args, {
                    cwd: this.options.productRoot,
                    env: this.options.env,
                    timeoutMs: this.options.timeoutMs,
                })
                if (output.code !== 0) {
                    throw new CliError({
                        code: 'COMPOSE_FAILED',
                        exitCode: 5,
                        reason: `docker ${action} ${subject} failed: ${output.stderr.trim().slice(0, 2000)}`,
                    })
                }
                return output.stdout.trim()
            },
            catch: (cause) => asCliError(action, cause),
        })
    }

    private baseArgs(
        profiles: readonly string[],
        override: string | null
    ): string[] {
        const args = ['--project-name', this.projectName]
        if (existsSync(this.options.envFile)) {
            args.push('--env-file', this.options.envFile)
        }
        args.push('-f', this.composeFile)
        if (override !== null) args.push('-f', override)
        for (const profile of profiles) args.push('--profile', profile)
        return args
    }

    private execute(
        action: string,
        args: readonly string[],
        options: { readonly env?: NodeJS.ProcessEnv } = {}
    ): Effect.Effect<string, CliError> {
        return Effect.tryPromise({
            try: async () => {
                const output = await runProcess('docker', args, {
                    cwd: this.options.productRoot,
                    env: options.env ?? this.options.env,
                    timeoutMs: this.options.timeoutMs,
                })
                if (output.code !== 0) {
                    throw failure(action, args, output)
                }
                return output.stdout.trim()
            },
            catch: (cause) => asCliError(action, cause),
        })
    }

    /**
     * Writes the additive override only when the CLI host needs loopback or a
     * Unix socket. A tracked file that already publishes the port wins.
     */
    private ensureOverride(): Effect.Effect<string | null, CliError> {
        return Effect.gen({ self: this }, function* () {
            if (!this.managed) return null

            if (this.options.socketPath !== undefined) {
                return yield* this.writeOverride(
                    socketOverride(this.options.socketPath)
                )
            }

            if (!needsLoopbackOverride(this.options)) return null

            const published = yield* this.trackedPublishesPort(
                this.options.orchestratorPort
            )
            if (published) return null

            return yield* this.writeOverride(
                portOverride(this.options.orchestratorPort)
            )
        })
    }

    private writeOverride(content: string): Effect.Effect<string, CliError> {
        return Effect.try({
            try: () => {
                mkdirSync(dirname(this.options.overridePath), {
                    recursive: true,
                    mode: 0o700,
                })
                writeFileSync(this.options.overridePath, content, {
                    encoding: 'utf8',
                    mode: 0o600,
                })
                this.overrideWritten = true
                registerOverrideCleanup(() => {
                    rmSync(this.options.overridePath, { force: true })
                })
                return this.options.overridePath
            },
            catch: (cause) =>
                new CliError({
                    code: 'COMPOSE_OVERRIDE_WRITE_FAILED',
                    exitCode: 1,
                    reason:
                        cause instanceof Error
                            ? cause.message
                            : 'the generated Compose override could not be written',
                    cause,
                }),
        })
    }

    private trackedPublishesPort(port: number): Effect.Effect<boolean> {
        return Effect.tryPromise({
            try: async () => {
                const args = this.baseArgs(['all'], null)
                args.push('config', '--format', 'json')
                const output = await runProcess('docker', args, {
                    cwd: this.options.productRoot,
                    env: this.options.env,
                    timeoutMs: Math.min(this.options.timeoutMs, 30_000),
                })
                if (output.code !== 0) return false
                const parsed: unknown = JSON.parse(output.stdout)
                return publishesPort(parsed as ParsedConfig, port)
            },
            catch: () => false,
        }).pipe(Effect.catch(() => Effect.succeed(false)))
    }
}

function registerOverrideCleanup(cleanup: () => void): void {
    if (overrideCleanupRegistered) return
    overrideCleanupRegistered = true
    process.once('exit', cleanup)
}

function portOverride(port: number): string {
    return `services:\n  svc-orchestrator:\n    ports:\n      - "127.0.0.1:${String(port)}:3100"\n`
}

function socketOverride(socketPath: string): string {
    const directory = dirname(socketPath)
    return `services:\n  svc-orchestrator:\n    volumes:\n      - ${JSON.stringify(`${directory}:${directory}`)}\n`
}

function parsePs(output: string): readonly ComposeServiceStatus[] {
    const text = output.trim()
    if (text.length === 0) return []

    const entries: unknown[] = []
    try {
        const parsed: unknown = JSON.parse(text)
        if (Array.isArray(parsed)) entries.push(...(parsed as unknown[]))
        else entries.push(parsed)
    } catch {
        for (const line of text.split(/\r?\n/)) {
            if (line.trim().length === 0) continue
            try {
                entries.push(JSON.parse(line) as unknown)
            } catch {
                // Compose emitted a human line; skip it rather than fail ps.
            }
        }
    }

    return entries.flatMap((entry) => {
        if (typeof entry !== 'object' || entry === null) return []
        const record = entry as Record<string, unknown>
        const name = textValue(record.Names) ?? textValue(record.Name)
        const service = textValue(record.Service)
        if (name === null || service === null) return []
        const exitCode = record.ExitCode
        return [
            {
                name,
                service,
                state: textValue(record.State) ?? 'unknown',
                health: textValue(record.Health) ?? '',
                exitCode:
                    typeof exitCode === 'number' && Number.isInteger(exitCode)
                        ? exitCode
                        : null,
            },
        ]
    })
}

function textValue(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

export class ComposeStack extends Context.Service<
    ComposeStack,
    ComposeStackShape
>()('cli/ComposeStack') {
    static readonly live = ComposeStackImpl
}
