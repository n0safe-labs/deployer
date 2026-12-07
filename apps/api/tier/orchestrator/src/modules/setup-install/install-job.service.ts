import { randomUUID } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Context, Effect, Stream } from 'effect'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import {
    MANAGED_POSTGRES_IMAGE,
    MANAGED_POSTGRES_PORT,
    makePostgresProvisioner,
} from '@deployer/docker'
import type {
    CreateContainerOptions,
    DockerEngineShape,
    PostgresIdentity,
} from '@deployer/docker'

import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import {
    DEP_OUTPUT_MOUNT,
    installRunsInOrchestrator,
    parseInstallJobConfig,
    type EnvSource,
    type InstallJobConfig,
} from './install-job.config'
import {
    InstallJobOutputParser,
    judgeInstallRun,
    parseInstallJobOutput,
    type InstallJobLine,
    type InstallJobStepId,
} from './install-job.output'
import {
    redactDatabaseUrl,
    redactSecrets,
    secretsOf,
} from './install-job.redact'
import { applyInstallLine, InstallTimeline } from './install-job.timeline'

/** The install, in one object. Held for the duration of ONE call, then dropped. */
export interface InstallJobRunInput {
    /** The database the job installs into (already resolved, see `resolveInstallDatabaseUrl`). */
    readonly databaseUrl: string
    readonly adminName: string
    readonly adminEmail: string
    /** Memory only: never logged, persisted, or placed in an error. */
    readonly adminPassword: string
    /** Reported on the `completed` event; a fresh UUID when the caller has none. */
    readonly nodeId?: string
}

/** What a successful install run produced. Held until the handover can mark it done. */
export interface InstallJobResult {
    readonly nodeId: string
    readonly databaseUrl: string
}

/** The install failed. `message` has been through the redactor. */
export class InstallJobFailed extends Error {
    override readonly name = 'InstallJobFailed'

    constructor(
        message: string,
        readonly stepId?: InstallJobStepId
    ) {
        super(message)
    }
}

/**
 * The job's command; the identity image's entrypoint execs it.
 *
 * `--cwd` is NOT optional. The tier images set `WORKDIR /app` (the workspace
 * root, so `bun` resolves the shared `node_modules`), and a container's Cmd
 * starts there — so `bun run provision` looked for the script in the ROOT
 * manifest, which has none, and the job died with
 *
 *   error: Script not found "provision"
 *
 * The script lives in the app (`apps/api/tier/identity`), the same shape the
 * setup image's CMD uses (`--cwd=apps/setup`). The server's own CMD gets this
 * from `APP_DIR`; a one-shot job has no such build arg, so it is written here.
 */
export const INSTALL_JOB_COMMAND = [
    'bun',
    '--bun',
    // ABSOLUTE, not `apps/...`: the two images this job runs in have DIFFERENT
    // working directories. The prod tier image sets `WORKDIR /app`; the dev image
    // sets `WORKDIR /app/apps/api/tier/<app>`. A relative `--cwd` therefore resolves
    // in one and CHDIRs into a path that does not exist in the other:
    //
    //   ENOENT: No such file or directory: Could not change directory to
    //   "apps/api/tier/identity" (chdir)
    //
    // `/app/...` is the same directory from both.
    '--cwd=/app/apps/api/tier/identity',
    'run',
    'provision',
] as const

/** A job that has not finished by then is stuck (migrations take seconds to minutes). */
const DEFAULT_TIMEOUT_MS = 600_000

/** `logs.stream` marks stderr lines with this prefix. They are not part of the protocol. */
const STDERR_PREFIX = '[stderr] '

/** The last stderr lines kept to explain a crash that printed no `failed` line. */
const STDERR_TAIL_LINES = 5

/** Long enough to read the whole log from the container's start, not just "from now". */
const LOG_TAIL_LINES = 100_000

/** What a run of the container produced. */
interface ContainerOutcome {
    readonly exitCode: number
    readonly lines: readonly InstallJobLine[]
    readonly stderrTail: readonly string[]
}

/** The container's create options for one run. Pure, so a spec can read it. */
export function buildInstallContainerOptions(
    config: InstallJobConfig,
    input: InstallJobRunInput,
    name: string
): CreateContainerOptions {
    return {
        name,
        Image: config.image,
        Cmd: [...INSTALL_JOB_COMMAND],
        // Inputs travel in the ENVIRONMENT, never argv: argv is world-readable in
        // `ps` and in `docker inspect`'s Cmd, and ends up in more logs.
        Env: [
            `INSTALL_DATABASE_URL=${input.databaseUrl}`,
            `INSTALL_ADMIN_NAME=${input.adminName}`,
            `INSTALL_ADMIN_EMAIL=${input.adminEmail}`,
            `INSTALL_ADMIN_PASSWORD=${input.adminPassword}`,
            ...(config.depOutputVolume === null
                ? []
                : ['WAIT_FOR_DEPS=1', `DEP_OUTPUT_ROOT=${DEP_OUTPUT_MOUNT}`]),
            ...(config.nodeEnv === null ? [] : [`NODE_ENV=${config.nodeEnv}`]),
        ],
        Labels: { 'deployer.install-job': 'true' },
        HostConfig: {
            AutoRemove: false,
            ...(config.network === null ? {} : { NetworkMode: config.network }),
            ...(config.depOutputVolume === null
                ? {}
                : {
                      Binds: [
                          `${config.depOutputVolume}:${DEP_OUTPUT_MOUNT}:ro`,
                      ],
                  }),
        },
    }
}

/** A failure's words, whatever its shape (a domain error exposes `publicMessage()`). */
function describeFailure(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        const publicMessage = (error as { publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const message: unknown = (publicMessage as () => unknown).call(
                error
            )
            if (typeof message === 'string' && message !== '') return message
        }
        if (error instanceof Error && error.message !== '') return error.message
    }
    return String(error)
}

function isTimeout(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const shape = error as { _tag?: unknown; name?: unknown }
    return shape._tag === 'TimeoutError' || shape.name === 'TimeoutError'
}

/**
 * Runs the install as a ONE-SHOT CONTAINER, so the orchestrator stays free of a
 * database connection (docs/architecture/14-orchestrator.md §14.2).
 *
 * ── THE SHAPE ────────────────────────────────────────────────────────────────
 *   create → start → (read stdout live ‖ wait for exit) → remove
 * with the remove in a finalizer: the container goes away on success, on a
 * failed job, on a daemon error and on a timeout alike. The install's secrets
 * live in that container's environment, so leaving it behind would leave them in
 * `docker inspect`.
 *
 * ── THE ADMIN PASSWORD ───────────────────────────────────────────────────────
 * It enters through `run(input)`, goes into the container's env, and nowhere
 * else. Every string that leaves this class (the thrown reason, the logs, the
 * stream events) passes through `redactSecrets` with the password and the
 * database password. The input is not stored on the instance.
 *
 * ── WHERE THE PROGRESS GOES ──────────────────────────────────────────────────
 * Each parsed stdout line becomes stream events as it arrives (see
 * `applyInstallLine`), through `OrchestrationStreamService.forward`. The
 * orchestrator also reports `provision_database`, `register_node` and `finalize`
 * itself around the job, and the terminal `completed`, so the wizard's timeline
 * is the one the API used to produce.
 */
class InstallJobServiceImpl {
    private readonly logger = new Logger('InstallJobService')

    /** Read once, on first use: the flag being OFF must never demand the image. */
    private config: InstallJobConfig | null = null

    /** `step_detail` definitions are announced once; a retry would only duplicate them. */
    private announced = false

    /**
     * The timeline of the latest successful run.
     *
     * `completed` is NOT emitted by `run`: the job only provisions the
     * database. The node is marked configured and the ingress is swapped by the
     * handover afterwards, so a terminal emitted here would tell the operator
     * "setup complete" while the platform is still unreachable. `complete()`
     * emits it at the end, after those steps.
     */
    private lastTimeline: InstallTimeline | null = null

    constructor(
        private readonly docker: DockerEngineShape,
        private readonly orchestration: OrchestrationStreamService['Service'],
        private readonly source: EnvSource = process.env,
        private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS
    ) {}

    /**
     * Provision the platform's own Postgres and return its URL.
     *
     * ── WHY THIS LIVES HERE ──────────────────────────────────────────────────
     * The wizard's third answer is "provision a database for me": the gate then
     * persists `databaseUrl = null`, and this job refused to start with
     *
     *   No database to install into: the install job needs a connection string
     *
     * because a one-shot job cannot create one — a limitation of the job, not of
     * the platform. The boot authority CAN: it holds the engine and the same
     * `PostgresProvisioner` the API's global-db supervisor uses, so the database
     * the operator asked for is created here, on the platform overlay, before
     * the migrations run against it.
     *
     * The password comes from the caller and is DERIVED, not generated: Postgres
     * keeps the one it was initialised with, so a new value on a retry fails every
     * authentication against the very data directory the first attempt created.
     */
    async ensureDatabase(password: string): Promise<string> {
        const prefix = this.source.DEPLOYER_PREFIX?.trim()
        const scope = prefix === undefined || prefix === '' ? null : prefix
        const identity: PostgresIdentity = {
            databaseName: 'deployer',
            username: 'deployer',
            password,
            image: MANAGED_POSTGRES_IMAGE,
        }
        const provisioner = makePostgresProvisioner(this.docker)
        await runPromiseUnwrapped(provisioner.ensureOverlay(scope))
        const spec = await runPromiseUnwrapped(
            provisioner.ensure({ prefix: scope, identity })
        )
        this.logger.log(
            `Provisioned the platform Postgres (${spec.name}) for the install`
        )
        return `postgresql://${identity.username}:${identity.password}@${spec.name}:${String(MANAGED_POSTGRES_PORT)}/${identity.databaseName}`
    }

    /** Whether the orchestrator runs the install (`ORCHESTRATOR_RUNS_INSTALL`). */
    enabled(): boolean {
        return installRunsInOrchestrator(this.source)
    }

    /**
     * Run the install. Resolves when the job reported `done` and exited 0;
     * otherwise throws `InstallJobFailed` carrying the job's reason.
     */
    async run(input: InstallJobRunInput): Promise<InstallJobResult> {
        const secrets = secretsOf(input)
        const redact = (text: string): string => redactSecrets(text, secrets)
        const timeline = new InstallTimeline((event) => {
            this.orchestration.forward(event)
        })
        this.lastTimeline = timeline
        if (!this.announced) {
            timeline.stepDetails()
            this.announced = true
        }
        timeline.begin()

        try {
            this.config ??= parseInstallJobConfig(this.source)
            const config = this.config

            timeline.setStatus('provision_database', 'in_progress')
            timeline.log(
                'provision_database',
                `Using the database at ${redactDatabaseUrl(input.databaseUrl)}`
            )
            timeline.setStatus('provision_database', 'completed')

            this.logger.log(
                `Running the install job (${config.image})${config.network === null ? '' : ` on network ${config.network}`}`
            )
            const outcome = await runPromiseUnwrapped(
                this.runContainer(config, input, (line) => {
                    applyInstallLine(timeline, line, redact)
                })
            )

            const verdict = judgeInstallRun(outcome.exitCode, outcome.lines)
            if (!verdict.ok) {
                const tail =
                    outcome.stderrTail.length > 0 &&
                    verdict.stepId === undefined &&
                    verdict.reason.startsWith(
                        'the install job exited with code'
                    )
                        ? ` (last output: ${outcome.stderrTail.join(' | ')})`
                        : ''
                throw new InstallJobFailed(
                    redact(`${verdict.reason}${tail}`),
                    verdict.stepId
                )
            }

            // The two steps the orchestrator owns after the job. `node_config` is
            // written by the gate and is flipped to `setup_done` by the handover; there
            // is nothing left to do here but report the result and say so later.
            const result: InstallJobResult = {
                nodeId: input.nodeId ?? randomUUID(),
                databaseUrl: redactDatabaseUrl(input.databaseUrl),
            }
            this.logger.log('The install job finished')
            return result
        } catch (error: unknown) {
            const failure =
                error instanceof InstallJobFailed
                    ? error
                    : new InstallJobFailed(
                          redact(
                              isTimeout(error)
                                  ? `the install job did not finish within ${String(this.timeoutMs / 1000)}s`
                                  : describeFailure(error)
                          )
                      )
            timeline.failFallback(failure.message)
            this.logger.error(`The install job failed: ${failure.message}`)
            throw failure
        }
    }

    /**
     * Emit the terminal `completed`, after the node is configured and the
     * ingress has converged.
     *
     * Idempotent: a retried handover that reaches success twice must not append
     * a second terminal. A caller that never ran a job (a restart) has no
     * timeline and simply gets nothing.
     */
    complete(result: InstallJobResult): void {
        const timeline = this.lastTimeline
        if (timeline === null) return
        timeline.setStatus('register_node', 'in_progress')
        timeline.log('register_node', 'This node is recorded as configured')
        timeline.setStatus('register_node', 'completed')
        timeline.setStatus('finalize', 'in_progress')
        timeline.log('finalize', 'Setup is complete')
        timeline.setStatus('finalize', 'completed')
        timeline.completed(result)
        this.lastTimeline = null
        this.logger.log('Setup completion reported to the operator')
    }

    /**
     * Create, start, read, wait, remove — composed from the engine's primitives.
     *
     * stdout is read through `logs.stream` (stdout AND stderr, so a crash's
     * stack trace is not lost); stderr lines are set aside and never parsed.
     * The stream is followed from the start of the container's log (a large
     * `tail`), because a bare follow only shows lines that arrive afterwards and
     * a fast script prints its first lines before the follow attaches.
     *
     * If the live read fails (the daemon drops the connection) the exit code is
     * still authoritative, and the log is re-read once so the verdict is not lost.
     */
    private runContainer(
        config: InstallJobConfig,
        input: InstallJobRunInput,
        onLine: (line: InstallJobLine) => void
    ): Effect.Effect<ContainerOutcome, unknown> {
        const docker = this.docker
        const timeoutMs = this.timeoutMs
        const name = `deployer-install-${randomUUID().slice(0, 8)}`

        return Effect.gen(function* () {
            const lines: InstallJobLine[] = []
            const stderrTail: string[] = []
            const parser = new InstallJobOutputParser()
            let streamFailed = false

            const accept = (parsed: readonly InstallJobLine[]): void => {
                for (const line of parsed) {
                    lines.push(line)
                    onLine(line)
                }
            }
            const consume = (text: string): void => {
                if (text.startsWith(STDERR_PREFIX)) {
                    stderrTail.push(text.slice(STDERR_PREFIX.length))
                    if (stderrTail.length > STDERR_TAIL_LINES)
                        stderrTail.shift()
                    return
                }
                accept(parser.push(`${text}\n`))
            }

            const created = yield* docker.containers.create(
                buildInstallContainerOptions(config, input, name)
            )
            const id = created.id

            const attempt = Effect.gen(function* () {
                yield* docker.containers.start(id)

                const drain = docker.logs
                    .stream(id, {
                        stdout: true,
                        stderr: true,
                        tail: LOG_TAIL_LINES,
                    })
                    .pipe(
                        Stream.runForEach((text) =>
                            Effect.sync(() => {
                                consume(text)
                            })
                        ),
                        Effect.catch(() =>
                            Effect.sync(() => {
                                streamFailed = true
                            })
                        )
                    )

                const [exitCode] = yield* Effect.all(
                    [docker.containers.wait(id), drain],
                    { concurrency: 'unbounded' }
                ).pipe(Effect.timeout(timeoutMs))

                accept(parser.flush())

                if (streamFailed) {
                    const text = yield* docker.logs
                        .read(id, { stdout: true, stderr: false })
                        .pipe(Effect.catch(() => Effect.succeed('')))
                    accept(parseInstallJobOutput(text).slice(lines.length))
                }

                return { exitCode, lines, stderrTail }
            })

            // ALWAYS removed — see the class note. A failed removal must not mask
            // the job's own outcome, so it is swallowed here.
            return yield* attempt.pipe(
                Effect.ensuring(
                    docker.containers
                        .removeIfExists(id, { removeVolumes: true })
                        .pipe(Effect.catch(() => Effect.void))
                )
            )
        })
    }
}

/** The tag: what a module provides and a consumer asks for (`InstallJobService["Service"]` is its type). */
export class InstallJobService extends Context.Service<
    InstallJobService,
    InstallJobServiceImpl
>()('orchestrator/InstallJobService') {
    static readonly live = InstallJobServiceImpl
}
