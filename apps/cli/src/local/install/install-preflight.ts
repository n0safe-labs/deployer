import { spawn } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { createReadStream } from 'node:fs'

import { Context, Effect } from 'effect'

import { nonEmptyString } from '@n0safe-labs/type-guards'

import type { DockerEngineShape } from '@deployer/docker'
import {
    runSetupPreflight,
    setupPreflightProbeFrom,
    type SetupPreflightCheck,
} from '@deployer/shared/core/modules/setup/setup-preflight'

import { readInstallState } from './install-state'

/**
 * The host checks `deployer install` refuses to skip.
 *
 * The engine/ports/memory/disk/installed judgements are the shared pure
 * preflight (`runSetupPreflight`) — the same rows the setup wizard shows — so
 * the CLI and the wizard cannot disagree. This service only collects the facts
 * and adds what the shared probe does not know: Compose v2, the CPU
 * architecture, and DNS for a real (non-`*.localhost`) setup host.
 *
 * A fact this process cannot observe is `skipped` with the reason; it is never
 * reported `ok`.
 */

export type CommandRunOptions = {
    readonly cwd?: string
    readonly env?: NodeJS.ProcessEnv
    readonly timeoutMs?: number
    /** Feed this file into the child's stdin (a `pg_restore` dump). */
    readonly stdinFile?: string
}

export type ProcessOutput = {
    readonly code: number
    readonly stdout: string
    readonly stderr: string
    /** Why the process could not run (or did not finish), when that is known. */
    readonly failure?: 'missing' | 'timeout' | 'spawn'
}

export type CommandRunnerShape = {
    /** Run a command and capture its output; a nonzero exit is data, not a defect. */
    readonly run: (
        command: string,
        args: readonly string[],
        options?: CommandRunOptions
    ) => Effect.Effect<ProcessOutput>
}

const MAX_CAPTURE = 1_000_000
const DEFAULT_COMMAND_TIMEOUT_MS = 120_000

function runProcess(
    command: string,
    args: readonly string[],
    options: CommandRunOptions
): Promise<ProcessOutput> {
    return new Promise((resolvePromise) => {
        let stdout = ''
        let stderr = ''
        let failure: ProcessOutput['failure']
        let settled = false

        const finish = (result: ProcessOutput): void => {
            if (settled) return
            settled = true
            resolvePromise(result)
        }

        let child: ReturnType<typeof spawn>
        try {
            child = spawn(command, [...args], {
                cwd: options.cwd,
                env: options.env,
                stdio: ['pipe', 'pipe', 'pipe'],
                signal: AbortSignal.timeout(
                    options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS
                ),
            })
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code
            finish({
                code: -1,
                stdout: '',
                stderr: error instanceof Error ? error.message : String(error),
                failure: code === 'ENOENT' ? 'missing' : 'spawn',
            })
            return
        }

        child.stdout?.setEncoding('utf8')
        child.stderr?.setEncoding('utf8')
        child.stdout?.on('data', (chunk: string) => {
            if (stdout.length < MAX_CAPTURE) stdout += chunk
        })
        child.stderr?.on('data', (chunk: string) => {
            if (stderr.length < MAX_CAPTURE) stderr += chunk
        })

        child.stdin?.on('error', () => {
            // A child that exits before reading stdin closes the pipe; the exit
            // code and stderr are the real answer, not the EPIPE.
        })

        if (options.stdinFile !== undefined) {
            const stdin = child.stdin
            if (stdin === null) {
                finish({
                    code: -1,
                    stdout,
                    stderr: 'the child has no stdin pipe',
                    failure: 'spawn',
                })
                return
            }
            const source = createReadStream(options.stdinFile)
            source.on('error', (error) => {
                failure = 'spawn'
                stderr += `\n${error.message}`
                child.kill()
            })
            source.pipe(stdin)
        } else {
            child.stdin?.end()
        }

        child.on('error', (error) => {
            const code = (error as NodeJS.ErrnoException).code
            failure =
                error.name === 'AbortError' || error.name === 'TimeoutError'
                    ? 'timeout'
                    : code === 'ENOENT'
                      ? 'missing'
                      : 'spawn'
            finish({
                code: -1,
                stdout,
                stderr:
                    stderr.length > 0
                        ? stderr
                        : error instanceof Error
                          ? error.message
                          : String(error),
                failure,
            })
        })
        child.on('close', (code) => {
            finish({
                code: code ?? -1,
                stdout,
                stderr,
                ...(failure === undefined ? {} : { failure }),
            })
        })
    })
}

class CommandRunnerImpl implements CommandRunnerShape {
    run(
        command: string,
        args: readonly string[],
        options: CommandRunOptions = {}
    ): ReturnType<CommandRunnerShape['run']> {
        return Effect.promise(() => runProcess(command, args, options))
    }
}

/** One process spawn primitive for the installer and the snapshot commands. */
export class CommandRunner extends Context.Service<
    CommandRunner,
    CommandRunnerShape
>()('cli/CommandRunner') {
    static readonly live = CommandRunnerImpl
}

// ── preflight report ───────────────────────────────────────────────────────

export type InstallPreflightOutcome = 'ok' | 'failed' | 'skipped'

export type InstallPreflightCheck = {
    readonly id: string
    readonly label: string
    readonly outcome: InstallPreflightOutcome
    readonly detail: string
    readonly fix?: string
    readonly required: boolean
}

export type InstallPreflightReport = {
    readonly ready: boolean
    readonly checks: readonly InstallPreflightCheck[]
    readonly checkedAt: string
    readonly platform: string
    readonly arch: string
    /** A completed install was detected (by `install.json` or by its containers). */
    readonly alreadyInstalled: boolean
    readonly installedBy: 'state' | 'containers' | null
    readonly force: boolean
}

/**
 * The host facts only the machine can answer (kernel module, memory, free
 * disk). Injected so a caller — a spec above all — can pin them instead of
 * grading whichever host the process happens to run on.
 */
export type InstallPreflightHostFacts = {
    readonly wireguardModule?: boolean | null
    readonly memoryTotalMb?: number | null
    readonly diskFreeGb?: number | null
}

export type InstallPreflightOptions = {
    readonly env: NodeJS.ProcessEnv
    readonly productRoot: string
    readonly dataPath: string
    /** The engine and process runner are wired by the module (or faked in a spec). */
    readonly docker: Pick<DockerEngineShape, 'info' | 'containers'>
    readonly runner: CommandRunnerShape
    /** Overrides for the facts read from this host; absent means read the host. */
    readonly hostFacts?: InstallPreflightHostFacts
    readonly platform?: NodeJS.Platform
    readonly arch?: string
    readonly now?: () => Date
    readonly dnsLookup?: (host: string) => Promise<readonly string[]>
}

export type InstallPreflightInput = {
    /** `--force` (or `start` adopting a working stack): a completed install may re-run. */
    readonly force: boolean
    readonly projectName: string
}

export type InstallPreflightShape = {
    readonly run: (
        input: InstallPreflightInput
    ) => Effect.Effect<InstallPreflightReport>
}

const COMPOSE_MIN_MAJOR = 2
const DNS_TIMEOUT_MS = 5_000

const nonEmpty = (value: string | undefined): string | undefined =>
    nonEmptyString(value) ?? undefined

function firstLine(value: string): string {
    return (
        value
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find((line) => line.length > 0) ?? ''
    )
}

function hostnameOf(value: string): string | undefined {
    const trimmed = nonEmpty(value)
    if (trimmed === undefined) return undefined
    try {
        return new URL(
            /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
                ? trimmed
                : `http://${trimmed}`
        ).hostname
    } catch {
        return undefined
    }
}

function isLoopbackHost(host: string): boolean {
    return (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host === '[::1]'
    )
}

/** The setup hostname the operator configured, or null when setup binds loopback. */
export function configuredSetupHost(
    env: NodeJS.ProcessEnv
): { readonly host: string; readonly source: string } | undefined {
    const explicit = nonEmpty(env.DEPLOYER_SETUP_HOST)
    if (explicit !== undefined) {
        return {
            host: hostnameOf(explicit) ?? explicit,
            source: 'DEPLOYER_SETUP_HOST',
        }
    }
    const publicHost = nonEmpty(env.DEPLOYER_PUBLIC_HOST)
    if (publicHost !== undefined) {
        return {
            host: hostnameOf(publicHost) ?? publicHost,
            source: 'DEPLOYER_PUBLIC_HOST',
        }
    }
    const setupUrl = nonEmpty(env.DEPLOYER_SETUP_URL)
    if (setupUrl !== undefined) {
        const host = hostnameOf(setupUrl)
        if (host !== undefined) {
            return { host, source: 'DEPLOYER_SETUP_URL' }
        }
    }
    const prefix = nonEmpty(env.DEPLOYER_PREFIX)
    if (prefix !== undefined) {
        return {
            host: `setup.${prefix}.deployer.localhost`,
            source: 'DEPLOYER_PREFIX',
        }
    }
    return undefined
}

async function withTimeout<A>(
    promise: Promise<A>,
    timeoutMs: number,
    signal?: AbortSignal
): Promise<A> {
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    try {
        const racers: Promise<A>[] = [
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    const error = new Error('DNS lookup timed out')
                    error.name = 'TimeoutError'
                    reject(error)
                }, timeoutMs)
                timer.unref()
            }),
        ]
        if (signal !== undefined) {
            racers.push(
                new Promise<never>((_resolve, reject) => {
                    onAbort = () => {
                        reject(
                            signal.reason instanceof Error
                                ? signal.reason
                                : new Error('aborted')
                        )
                    }
                    if (signal.aborted) onAbort()
                    else
                        signal.addEventListener('abort', onAbort, {
                            once: true,
                        })
                })
            )
        }
        return await Promise.race(racers)
    } finally {
        if (timer !== undefined) clearTimeout(timer)
        if (signal !== undefined && onAbort !== undefined)
            signal.removeEventListener('abort', onAbort)
    }
}

async function defaultDnsLookup(host: string): Promise<readonly string[]> {
    const addresses = await lookup(host, { all: true })
    return addresses.map((entry) => entry.address)
}

type DnsOutcome =
    | { readonly kind: 'resolved'; readonly address: string }
    | { readonly kind: 'not-found'; readonly code: string }
    | { readonly kind: 'unobservable'; readonly message: string }

function dnsFailure(error: unknown): DnsOutcome {
    const code =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof (error as { code?: unknown }).code === 'string'
            ? (error as { code: string }).code
            : undefined
    if (code === 'ENOTFOUND' || code === 'EAI_NODATA' || code === 'ENODATA') {
        return { kind: 'not-found', code }
    }
    return {
        kind: 'unobservable',
        message:
            error instanceof Error
                ? error.message
                : 'the DNS lookup did not answer',
    }
}

class InstallPreflightImpl implements InstallPreflightShape {
    private readonly options: InstallPreflightOptions

    constructor(options: InstallPreflightOptions) {
        this.options = options
    }

    run(
        input: InstallPreflightInput
    ): ReturnType<InstallPreflightShape['run']> {
        return Effect.gen({ self: this }, function* () {
            const docker = this.options.docker
            const runner = this.options.runner

            const dockerInfo = yield* docker
                .info()
                .pipe(Effect.catchCause(() => Effect.succeed(null)))
            const containers =
                dockerInfo === null
                    ? null
                    : yield* docker.containers
                          .list({ all: true })
                          .pipe(Effect.catchCause(() => Effect.succeed(null)))

            const compose = yield* this.composeCheck(runner)
            const arch = this.archCheck()
            const dns = yield* this.dnsCheck()

            const stateCompleted =
                readInstallState(this.options.dataPath)?.status === 'completed'
            const containersPresent = this.installedFromContainers(
                containers,
                input.projectName
            )
            const alreadyInstalled =
                stateCompleted || containersPresent === true
            const installedBy = stateCompleted
                ? ('state' as const)
                : containersPresent === true
                  ? ('containers' as const)
                  : null
            const observableInstalled =
                stateCompleted || containersPresent !== null
                    ? alreadyInstalled
                    : null

            const now = this.now()
            const observed = setupPreflightProbeFrom({
                dockerVersion:
                    typeof dockerInfo?.ServerVersion === 'string'
                        ? dockerInfo.ServerVersion
                        : null,
                dockerObservable: true,
                containers,
                alreadyInstalled: input.force ? false : observableInstalled,
                dataPath: this.options.productRoot,
                now,
                selfContainerId: this.options.env.HOSTNAME,
            })
            const hostFacts = this.options.hostFacts
            const probe = {
                ...observed,
                wireguardModule:
                    hostFacts?.wireguardModule ?? observed.wireguardModule,
                memoryTotalMb:
                    hostFacts?.memoryTotalMb ?? observed.memoryTotalMb,
                diskFreeGb: hostFacts?.diskFreeGb ?? observed.diskFreeGb,
            }
            const shared = runSetupPreflight(probe)
            const checks: InstallPreflightCheck[] = shared.checks.map(
                (check: SetupPreflightCheck) => ({
                    id: check.id,
                    label: check.label,
                    outcome: check.outcome,
                    detail: check.detail,
                    ...(check.fix === undefined ? {} : { fix: check.fix }),
                    required: check.required,
                })
            )

            // `--force` turns the shared "already installed" refusal into a
            // re-run that keeps the secrets and the volumes. Say so instead of
            // silently rewording the operator's install.
            if (input.force && alreadyInstalled) {
                const index = checks.findIndex(
                    (check) => check.id === 'already-installed'
                )
                if (index !== -1) {
                    checks[index] = {
                        id: 'already-installed',
                        label: 'A completed install may be re-run',
                        outcome: 'ok',
                        detail:
                            installedBy === 'state'
                                ? 'install.json says this node is installed; --force re-validates and reconverges without rotating secrets or deleting volumes'
                                : 'this project already has containers; --force re-validates and reconverges without rotating secrets or deleting volumes',
                        required: true,
                    }
                }
            }

            checks.push(compose, arch, dns)

            return {
                ready: checks.every(
                    (check) => !check.required || check.outcome !== 'failed'
                ),
                checks,
                checkedAt: now.toISOString(),
                platform: this.options.platform ?? process.platform,
                arch: this.options.arch ?? process.arch,
                alreadyInstalled,
                installedBy,
                force: input.force,
            }
        }).pipe(Effect.withSpan('cli.install.preflight'))
    }

    private composeCheck(
        runner: CommandRunnerShape
    ): Effect.Effect<InstallPreflightCheck> {
        return Effect.gen({ self: this }, function* () {
            const output = yield* runner.run('docker', ['compose', 'version'], {
                env: this.options.env,
                timeoutMs: 15_000,
            })
            const stdout = output.stdout.trim()
            const version = stdout.split(/\r?\n/)[0]?.trim() ?? ''
            if (output.failure === 'missing') {
                return {
                    id: 'compose',
                    label: 'Docker Compose v2',
                    outcome: 'failed' as const,
                    detail: 'the docker CLI is not on PATH',
                    fix: 'Install Docker Engine with the Compose v2 plugin, then re-run the installer.',
                    required: true,
                }
            }
            if (output.failure === 'timeout') {
                return {
                    id: 'compose',
                    label: 'Docker Compose v2',
                    outcome: 'failed' as const,
                    detail: '`docker compose version` timed out',
                    fix: 'Check the Docker daemon and re-run the installer.',
                    required: true,
                }
            }
            if (output.code !== 0) {
                return {
                    id: 'compose',
                    label: 'Docker Compose v2',
                    outcome: 'failed' as const,
                    detail:
                        firstLine(output.stderr) ||
                        firstLine(output.stdout) ||
                        '`docker compose version` failed',
                    fix: 'Install the Compose v2 plugin (the docker-compose v1 binary is not supported).',
                    required: true,
                }
            }
            const versionMatch = /v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(stdout)
            const major =
                versionMatch === null
                    ? Number.NaN
                    : Number.parseInt(versionMatch[1] ?? '', 10)
            if (!Number.isInteger(major) || major < COMPOSE_MIN_MAJOR) {
                return {
                    id: 'compose',
                    label: 'Docker Compose v2',
                    outcome: 'failed' as const,
                    detail:
                        version.length > 0
                            ? `docker compose reports ${version}`
                            : 'docker compose answered no version',
                    fix: 'Install the Compose v2 plugin; the v1 `docker-compose` binary is not supported.',
                    required: true,
                }
            }
            return {
                id: 'compose',
                label: 'Docker Compose v2',
                outcome: 'ok' as const,
                detail:
                    version.length > 0
                        ? `docker compose ${version}`
                        : 'docker compose v2',
                required: true,
            }
        }).pipe(Effect.withSpan('cli.install.preflight.compose'))
    }

    private archCheck(): InstallPreflightCheck {
        const platform = this.options.platform ?? process.platform
        const arch = this.options.arch ?? process.arch
        const supported =
            platform === 'linux' && (arch === 'x64' || arch === 'arm64')
        return supported
            ? {
                  id: 'arch',
                  label: 'CPU architecture',
                  outcome: 'ok',
                  detail: `${platform}/${arch}`,
                  required: true,
              }
            : {
                  id: 'arch',
                  label: 'CPU architecture',
                  outcome: 'failed',
                  detail: `${platform}/${arch} is not a supported install target`,
                  fix: 'Install on linux/amd64 or linux/arm64.',
                  required: true,
              }
    }

    private dnsCheck(): Effect.Effect<InstallPreflightCheck> {
        return Effect.gen({ self: this }, function* () {
            const configured = configuredSetupHost(this.options.env)
            if (configured === undefined) {
                return {
                    id: 'dns',
                    label: 'Setup hostname',
                    outcome: 'skipped' as const,
                    detail: 'no public setup hostname configured; the wizard binds loopback until the platform owns the ingress',
                    required: false,
                }
            }
            if (isLoopbackHost(configured.host)) {
                return {
                    id: 'dns',
                    label: 'Setup hostname',
                    outcome: 'ok' as const,
                    detail: `${configured.host} is loopback (${configured.source})`,
                    required: false,
                }
            }

            const lookupHost = this.options.dnsLookup ?? defaultDnsLookup
            const lookup = yield* Effect.result(
                Effect.tryPromise({
                    try: (signal) =>
                        withTimeout(
                            lookupHost(configured.host),
                            DNS_TIMEOUT_MS,
                            signal
                        ),
                    catch: (cause) => cause,
                })
            )
            const outcome =
                lookup._tag === 'Success'
                    ? {
                          kind: 'resolved' as const,
                          address: lookup.success[0] ?? 'unknown',
                      }
                    : dnsFailure(lookup.failure)

            if (outcome.kind === 'resolved') {
                return {
                    id: 'dns',
                    label: 'Setup hostname',
                    outcome: 'ok' as const,
                    detail: `${configured.host} resolves to ${outcome.address} (${configured.source})`,
                    required: false,
                }
            }
            if (outcome.kind === 'not-found') {
                return {
                    id: 'dns',
                    label: 'Setup hostname',
                    outcome: 'failed' as const,
                    detail: `${configured.host} does not resolve (${outcome.code})`,
                    fix: `Create the DNS record for ${configured.host}, or point DEPLOYER_SETUP_URL at the name that reaches this node.`,
                    required: true,
                }
            }
            return {
                id: 'dns',
                label: 'Setup hostname',
                outcome: 'skipped' as const,
                detail: `${configured.host} could not be resolved from this process: ${outcome.message}`,
                required: false,
            }
        }).pipe(Effect.withSpan('cli.install.preflight.dns'))
    }

    private installedFromContainers(
        containers:
            | readonly {
                  readonly Labels?: Readonly<Record<string, string>> | undefined
              }[]
            | null,
        projectName: string
    ): boolean | null {
        if (containers === null) return null
        return containers.some(
            (container) =>
                container.Labels?.['com.docker.compose.project'] === projectName
        )
    }

    private now(): Date {
        return this.options.now?.() ?? new Date()
    }
}

/** The install preflight: shared checks plus Compose v2, architecture and DNS. */
export class InstallPreflight extends Context.Service<
    InstallPreflight,
    InstallPreflightShape
>()('cli/InstallPreflight') {
    static readonly live = InstallPreflightImpl
}
