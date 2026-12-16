import * as http from 'node:http'
import * as https from 'node:https'
import { isAbsolute, join, resolve } from 'node:path'

import { Context, Effect, Option } from 'effect'

import { nonEmptyString } from '@n0safe-labs/type-guards'

import { CliOutput } from '../../runtime/output-errors/cli-output'
import { CliError } from '../../runtime/output-errors/errors'
import {
    ComposeStack,
    type ComposeStackShape,
} from '../lifecycle/compose-stack'
import {
    DEFAULT_PROJECT_NAME,
    lifecycleSettings,
    readDotEnvValue,
    resolveComposeSettings,
} from '../state/project-paths'

import {
    InstallPreflight,
    type InstallPreflightReport,
} from './install-preflight'
import {
    InstallRuntimeError,
    installRuntimeEnv,
    parseInstallRuntimeOptions,
    type InstallRuntimeOptions,
} from './install-runtime'
import {
    beginInstallStep,
    ensureInstallEnv,
    finishInstallStep,
    InstallEnvError,
    installStepLabel,
    pendingInstallSteps,
    readInstallState,
    writeInstallState,
    type InstallState,
    type InstallStateStatus,
    type InstallStepId,
    type InstallStepRecord,
} from './install-state'

import type { LocalStack } from '../../runtime/config/config'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

/**
 * The one-command production installer.
 *
 * It wraps the same primitives every other local command uses — the tracked
 * Compose file (`ComposeStack`), the deployment env file and the setup health
 * surface — and records every step in `install.json`. It never shells out to
 * `scripts/install.sh`, never rotates a secret, never removes a volume, and
 * never reports a step it did not run as done.
 */

export type InstallInput = {
    /** Re-run a COMPLETED install. Never rotates secrets or deletes volumes. */
    readonly force?: boolean
    /** Preflight + env + `docker compose config` only; nothing is started. */
    readonly check?: boolean
    /** Start and print the claim URL without waiting for health/dashboard. */
    readonly wait?: boolean
    readonly build?: boolean
    /** `--setup-url`; the setup origin used for the claim URL and health poll. */
    readonly setupUrl?: string
    /** `--project`; the Compose project name written to `.env`. */
    readonly project?: string
    /** `--runtime`; enable the workload runtime socket door in the deployment env. */
    readonly runtime?: boolean | undefined
    /** `--runtime-uid`; non-root workload/socket owner uid (default 1001). */
    readonly runtimeUid?: string | number | undefined
    /** `--runtime-gid`; non-root workload/socket owner gid (default 1001). */
    readonly runtimeGid?: string | number | undefined
    /**
     * `deployer start` on a node whose install record is missing but whose
     * containers are running: adopt the existing stack instead of refusing it
     * as "already complete". Never exposed as an `install` flag.
     */
    readonly allowExisting?: boolean
}

export type InstallReport = {
    readonly status: InstallStateStatus
    readonly checked: boolean
    readonly projectName: string
    readonly envFile: string
    readonly steps: readonly InstallStepRecord[]
    readonly preflight?: InstallPreflightReport
    readonly claimUrl?: string
    readonly setupUrl?: string
    readonly dashboardUrl?: string
    /** The SSH tunnel form, when a remote node is implied. */
    readonly tunnel?: string
}

export type InstallHttpObservation =
    | {
          readonly kind: 'response'
          readonly status: number
          readonly body: string
      }
    | { readonly kind: 'error'; readonly message: string }

/** Injectable for specs: no network and no Docker in a unit test. */
export type InstallHttpGet = (
    url: string,
    hostHeader: string | undefined,
    signal?: AbortSignal
) => Promise<InstallHttpObservation>

export type InstallerOptions = {
    readonly env: NodeJS.ProcessEnv
    readonly productRoot: string
    readonly dataPath: string
    readonly localStack?: LocalStack
    readonly orchestratorUrl: string
    readonly now?: () => Date
    readonly httpGet?: InstallHttpGet
    /** Injectable Compose factory; the real one is `new ComposeStack.live(…)`. */
    readonly compose?: (input: {
        readonly projectName: string
    }) => ComposeStackShape
}

export type InstallerShape = {
    readonly install: (
        input?: InstallInput
    ) => Effect.Effect<CommandResult<InstallReport>, CliError, InstallPreflight>
}

type StepFailureExitCode = 3 | 4 | 5

const DEFAULT_SETUP_HOST = 'setup.deployer.localhost'
const DEFAULT_DASHBOARD_URL = 'http://web.deployer.localhost/'
const DEFAULT_WAIT_MS = 180_000
const DEFAULT_SETUP_WAIT_MS = 600_000
const MIN_SETUP_WAIT_MS = 1_000
const DEFAULT_POLL_MS = 2_000
const REQUEST_TIMEOUT_MS = 5_000
const MAX_BODY = 65_536

const nonEmpty = (value: string | undefined): string | undefined =>
    nonEmptyString(value) ?? undefined

function positiveInteger(value: string | undefined, fallback: number): number {
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * How long to wait for the operator to finish the wizard and let the
 * orchestrator provision the dashboard. `awaiting` is normal on a fresh node.
 */
export function installSetupWaitMs(env: NodeJS.ProcessEnv): number {
    return Math.max(
        MIN_SETUP_WAIT_MS,
        positiveInteger(
            env.DEPLOYER_INSTALL_SETUP_WAIT_MS,
            DEFAULT_SETUP_WAIT_MS
        )
    )
}

function isReadyPhase(phase: string | undefined): boolean {
    return phase === 'ready' || phase === 'completed' || phase === 'setup_done'
}

function isFailedPhase(phase: string | undefined): boolean {
    return phase === 'failed'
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

function tail(value: string, limit = 1_200): string {
    const trimmed = value.trim()
    return trimmed.length <= limit ? trimmed : trimmed.slice(-limit)
}

type SetupPhase = {
    readonly phase?: string
    readonly detail?: string
}

/** Read the phase from a `/setup/health` body (200 and 503 share the shape). */
export function readSetupPhase(body: string): SetupPhase {
    let parsed: unknown
    try {
        parsed = JSON.parse(body) as unknown
    } catch {
        return {}
    }
    if (typeof parsed !== 'object' || parsed === null) return {}
    const record = parsed as Record<string, unknown>
    for (const key of ['details', 'info', 'error']) {
        const group = record[key]
        if (typeof group !== 'object' || group === null) continue
        const setup = (group as Record<string, unknown>).setup
        if (typeof setup !== 'object' || setup === null) continue
        const candidate = setup as Record<string, unknown>
        const phase =
            typeof candidate.phase === 'string' ? candidate.phase : undefined
        const detail =
            typeof candidate.detail === 'string' ? candidate.detail : undefined
        if (phase !== undefined || detail !== undefined) {
            return {
                ...(phase === undefined ? {} : { phase }),
                ...(detail === undefined ? {} : { detail }),
            }
        }
    }
    return {}
}

function defaultHttpGet(
    url: string,
    hostHeader: string | undefined,
    signal?: AbortSignal
): Promise<InstallHttpObservation> {
    return new Promise((resolvePromise) => {
        let parsed: URL
        try {
            parsed = new URL(url)
        } catch (error) {
            resolvePromise({
                kind: 'error',
                message: error instanceof Error ? error.message : String(error),
            })
            return
        }

        let settled = false
        const finish = (observation: InstallHttpObservation): void => {
            if (settled) return
            settled = true
            resolvePromise(observation)
        }

        const transport = parsed.protocol === 'https:' ? https : http
        try {
            const request = transport.request(
                {
                    protocol: parsed.protocol,
                    hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
                    port: parsed.port === '' ? undefined : Number(parsed.port),
                    path: `${parsed.pathname}${parsed.search}`,
                    method: 'GET',
                    headers: {
                        accept: 'application/json',
                        ...(hostHeader === undefined
                            ? {}
                            : { host: hostHeader }),
                    },
                    timeout: REQUEST_TIMEOUT_MS,
                    ...(signal === undefined ? {} : { signal }),
                },
                (response) => {
                    let body = ''
                    response.setEncoding('utf8')
                    response.on('data', (chunk: string) => {
                        if (body.length < MAX_BODY) body += chunk
                    })
                    response.on('end', () => {
                        finish({
                            kind: 'response',
                            status: response.statusCode ?? 0,
                            body,
                        })
                    })
                    response.on('error', (error) => {
                        finish({ kind: 'error', message: error.message })
                    })
                }
            )
            request.on('timeout', () => {
                request.destroy(new Error('the request timed out'))
            })
            request.on('error', (error) => {
                finish({ kind: 'error', message: error.message })
            })
            request.end()
        } catch (error) {
            finish({
                kind: 'error',
                message: error instanceof Error ? error.message : String(error),
            })
        }
    })
}

type PollTarget = {
    readonly label: string
    readonly origin: URL
    readonly path: string
    readonly accept: (status: number) => boolean
    readonly describe: (status: number, body: string) => string
    readonly timeoutMs: number
    readonly pollMs: number
}

type PollResult =
    | {
          readonly ok: true
          readonly status: number
          readonly body: string
          readonly detail: string
      }
    | { readonly ok: false; readonly detail: string }

type SetupPollResult =
    | {
          readonly kind: 'answered' | 'ready'
          readonly status: number
          readonly phase?: string
          readonly detail: string
      }
    | {
          readonly kind: 'failed'
          readonly status: number
          readonly phase: string
          readonly detail: string
      }
    | { readonly kind: 'timeout'; readonly detail: string }

class InstallerImpl implements InstallerShape {
    private readonly options: InstallerOptions

    constructor(options: InstallerOptions) {
        this.options = options
    }

    install(input: InstallInput = {}): ReturnType<InstallerShape['install']> {
        return Effect.gen({ self: this }, function* () {
            const preflightService = yield* InstallPreflight
            const nowIso = (): string => this.now().toISOString()
            const env = this.options.env
            const envFile = this.resolveEnvFile()
            const projectName =
                nonEmpty(env.DEPLOYER_COMPOSE_PROJECT) ??
                nonEmpty(env.COMPOSE_PROJECT_NAME) ??
                readDotEnvValue(envFile, 'COMPOSE_PROJECT_NAME') ??
                nonEmpty(input.project) ??
                DEFAULT_PROJECT_NAME

            const previous = readInstallState(this.options.dataPath)
            const allowExisting = input.allowExisting === true
            const force = input.force === true || allowExisting
            if (previous?.status === 'completed' && !force) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'INSTALL_ALREADY_COMPLETE',
                        exitCode: 1,
                        reason: `This node is already installed (${previous.projectName}, completed ${previous.completedAt ?? previous.updatedAt}).`,
                        hint: 'Use `deployer start` to converge the running stack, or re-run `deployer install --force` to re-validate it. Secrets and volumes are preserved either way.',
                        details: {
                            status: previous.status,
                            completedAt: previous.completedAt,
                            steps: previous.steps,
                        },
                    })
                )
            }

            const startedAt =
                previous !== null && previous.status !== 'completed'
                    ? previous.startedAt
                    : nowIso()
            let steps: readonly InstallStepRecord[] = pendingInstallSteps()
            let state: InstallState = {
                version: 1,
                status: 'in_progress',
                steps,
                startedAt,
                updatedAt: nowIso(),
                projectName,
                envFile,
            }
            let preflightReport: InstallPreflightReport | undefined = undefined
            let claimUrl: string | undefined = undefined
            let tunnel: string | undefined = undefined
            let claimAnnounced = false
            const setupOrigin = this.setupOrigin(input.setupUrl)
            const dashboardUrlValue = this.dashboardUrl().toString()
            let resolvedProject = projectName

            const persist = (
                status: InstallStateStatus
            ): Effect.Effect<void, CliError> => {
                state = {
                    version: 1,
                    status,
                    steps,
                    startedAt,
                    updatedAt: nowIso(),
                    ...(status === 'completed'
                        ? { completedAt: nowIso() }
                        : {}),
                    projectName: resolvedProject,
                    envFile,
                }
                return Effect.try({
                    try: () => {
                        writeInstallState(this.options.dataPath, state)
                    },
                    catch: (cause) =>
                        new CliError({
                            code: 'INSTALL_STATE_WRITE_FAILED',
                            exitCode: 1,
                            reason: `The install record at ${join(this.options.dataPath, 'install.json')} could not be written: ${cause instanceof Error ? cause.message : String(cause)}`,
                            hint: 'Make the node data directory writable, then re-run `deployer install`; it resumes without rotating secrets.',
                        }),
                })
            }

            const makeReport = (): InstallReport => ({
                status: state.status,
                checked: input.check === true,
                projectName: resolvedProject,
                envFile,
                steps,
                ...(preflightReport === undefined
                    ? {}
                    : { preflight: preflightReport }),
                ...(claimUrl === undefined ? {} : { claimUrl }),
                ...(setupOrigin === undefined
                    ? {}
                    : { setupUrl: setupOrigin.toString() }),
                dashboardUrl: dashboardUrlValue,
                ...(tunnel === undefined ? {} : { tunnel }),
            })

            const makeHuman = (): string =>
                renderInstall(makeReport(), { omitClaim: claimAnnounced })

            const announceClaim = (): Effect.Effect<void> =>
                Effect.gen(function* () {
                    const report = makeReport()
                    if (report.claimUrl === undefined) return
                    claimAnnounced = true
                    const lines = [`Claim URL: ${report.claimUrl}`]
                    if (report.tunnel !== undefined) {
                        lines.push(`Tunnel: ${report.tunnel}`)
                    }
                    lines.push(
                        'Setup is awaiting the operator; the dashboard is provisioned after handover.',
                        `Waiting up to ${String(
                            Math.floor(installSetupWaitMs(env) / 1_000)
                        )} s for the wizard to finish. Ctrl-C leaves this install resumable.`
                    )
                    const text = lines.join('\n')
                    const output = yield* Effect.serviceOption(CliOutput)
                    if (Option.isSome(output)) {
                        yield* output.value.text(text)
                        return
                    }
                    // Outside a command (a direct service call) the URL still
                    // has to reach the operator.
                    process.stdout.write(`${text}\n`)
                })

            const failure = (
                exitCode: StepFailureExitCode,
                reason: string,
                hint?: string
            ): CommandResult<InstallReport> => {
                const report = makeReport()
                return {
                    data: report,
                    human: `${renderInstall(report, {
                        omitClaim: claimAnnounced,
                    })}\n${reason}${hint === undefined ? '' : `\nhint: ${hint}`}`,
                    exitCode,
                }
            }

            const begin = (id: InstallStepId, detail: string): void => {
                steps = beginInstallStep(steps, id, nowIso(), detail)
            }
            const finish = (
                id: InstallStepId,
                result: 'done' | 'failed' | 'skipped',
                detail: string,
                code?: string
            ): void => {
                steps = finishInstallStep(
                    steps,
                    id,
                    result,
                    detail,
                    nowIso(),
                    code
                )
            }
            const skipRemaining = (detail: string): void => {
                for (const id of [
                    'start',
                    'setup-health',
                    'dashboard',
                ] as const) {
                    if (
                        steps.find((step) => step.id === id)?.state ===
                        'pending'
                    ) {
                        finish(id, 'skipped', detail)
                    }
                }
            }

            // ── preflight ────────────────────────────────────────────────
            // Preflight is read-only, so the record is first written only once
            // it can say something true: a completed install is REFUSED without
            // rewriting the node's state, and a failed host is persisted failed.
            begin('preflight', 'checking the host')
            preflightReport = yield* preflightService.run({
                force,
                projectName,
            })
            if (preflightReport.alreadyInstalled && !force) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'INSTALL_ALREADY_COMPLETE',
                        exitCode: 1,
                        reason: 'This node already has a completed install (detected from its containers or install state).',
                        hint: 'Use `deployer start`, or re-run `deployer install --force`. Secrets and volumes are preserved either way.',
                        details: { preflight: preflightReport },
                    })
                )
            }
            if (!preflightReport.ready) {
                const failedChecks = preflightReport.checks.filter(
                    (check) => check.required && check.outcome === 'failed'
                )
                const detail = failedChecks
                    .map(
                        (check) =>
                            `${check.id} (${check.detail})${check.fix === undefined ? '' : ` — fix: ${check.fix}`}`
                    )
                    .join('\n  ')
                finish(
                    'preflight',
                    'failed',
                    detail.length > 0 ? detail : 'a required check failed',
                    'INSTALL_PREFLIGHT_FAILED'
                )
                yield* persist('failed')
                const dockerMissing = failedChecks.some(
                    (check) => check.id === 'docker' || check.id === 'compose'
                )
                return failure(
                    dockerMissing ? 5 : 4,
                    'The host is not ready to install.',
                    'Resolve the failed checks, then re-run `deployer install`; it resumes without rotating secrets.'
                )
            }
            finish(
                'preflight',
                'done',
                `${String(
                    preflightReport.checks.filter(
                        (check) => check.outcome !== 'skipped'
                    ).length
                )} checks observed · ${preflightReport.platform}/${preflightReport.arch}`
            )
            yield* persist('in_progress')

            // ── env ──────────────────────────────────────────────────────
            begin('env', `ensuring the deployment env in ${envFile}`)
            yield* persist('in_progress')
            let runtimeOptions: InstallRuntimeOptions
            try {
                runtimeOptions = parseInstallRuntimeOptions({
                    runtime: input.runtime,
                    runtimeUid: input.runtimeUid,
                    runtimeGid: input.runtimeGid,
                })
            } catch (cause) {
                const refusal =
                    cause instanceof InstallRuntimeError
                        ? cause
                        : new InstallRuntimeError(
                              cause instanceof Error
                                  ? cause.message
                                  : String(cause)
                          )
                finish(
                    'env',
                    'failed',
                    refusal.reason,
                    'INSTALL_RUNTIME_INVALID'
                )
                yield* persist('failed')
                return failure(3, refusal.reason, refusal.hint)
            }
            const runtimeEnv = installRuntimeEnv(runtimeOptions)
            const envOutcome = yield* Effect.result(
                Effect.try({
                    try: () =>
                        ensureInstallEnv({
                            envFile,
                            ...(input.project === undefined
                                ? {}
                                : { requestedProject: input.project }),
                            ...(runtimeOptions.enabled ? { runtimeEnv } : {}),
                            env,
                        }),
                    catch: (cause) => cause,
                })
            )
            if (envOutcome._tag === 'Failure') {
                const raw = envOutcome.failure
                const refusal =
                    raw instanceof InstallEnvError
                        ? raw
                        : new InstallEnvError(
                              raw instanceof Error ? raw.message : String(raw)
                          )
                finish('env', 'failed', refusal.reason, 'INSTALL_ENV_INVALID')
                yield* persist('failed')
                return failure(3, refusal.reason, refusal.hint)
            }
            const envResult = envOutcome.success
            resolvedProject = envResult.projectName
            finish(
                'env',
                'done',
                envResult.written.length === 0
                    ? `kept the existing secrets in ${envFile} (nothing rewritten)`
                    : `added ${envResult.written.join(', ')} to ${envFile}`
            )
            yield* persist('in_progress')

            // ── compose-config ───────────────────────────────────────────
            const compose = this.composeFor(resolvedProject)
            begin('compose-config', 'validating the Compose configuration')
            yield* persist('in_progress')
            const configuration = yield* Effect.result(compose.config())
            if (configuration._tag === 'Failure') {
                const reason = tail(configuration.failure.reason)
                finish(
                    'compose-config',
                    'failed',
                    reason,
                    'INSTALL_COMPOSE_INVALID'
                )
                yield* persist('failed')
                return failure(
                    4,
                    `The Compose configuration is not valid: ${reason}`,
                    'Fix the reported Compose/environment problem, then re-run `deployer install`.'
                )
            }
            finish('compose-config', 'done', 'configuration is valid')
            yield* persist('in_progress')

            const claim = this.claimUrl(envFile, input.setupUrl)

            if (input.check === true) {
                skipRemaining('not run in --check mode')
                yield* persist('in_progress')
                return {
                    data: makeReport(),
                    human: makeHuman(),
                }
            }
            if (claim !== undefined) {
                claimUrl = claim.url
                tunnel = claim.tunnel
            }

            // ── start ────────────────────────────────────────────────────
            begin(
                'start',
                input.build === true
                    ? 'docker compose up -d --build (profile all)'
                    : 'docker compose up -d --no-build (profile all)'
            )
            yield* persist('in_progress')
            const started = yield* Effect.result(
                compose.up({
                    services: [],
                    profiles: ['all'],
                    noDeps: false,
                    ...(input.build === true ? { build: true } : {}),
                })
            )
            if (started._tag === 'Failure') {
                const detail = tail(started.failure.reason)
                finish('start', 'failed', detail, 'INSTALL_START_FAILED')
                yield* persist('failed')
                return failure(
                    4,
                    `The platform did not start: ${detail}`,
                    'Fix the Compose failure above, then re-run `deployer install`; it resumes without rotating secrets.'
                )
            }
            finish(
                'start',
                'done',
                input.build === true
                    ? 'converged the full profile (built)'
                    : 'converged the full profile'
            )
            yield* persist('in_progress')

            if (input.wait === false) {
                // Started is not installed: setup still has to be claimed and
                // the dashboard provisioned. Record an honest resume point.
                skipRemaining('not awaited (--no-wait)')
                yield* persist('in_progress')
                return {
                    data: makeReport(),
                    human: makeHuman(),
                }
            }

            // ── setup health ─────────────────────────────────────────────
            begin('setup-health', 'waiting for the setup health endpoint')
            yield* persist('in_progress')
            const waitMs = positiveInteger(
                env.DEPLOYER_INSTALL_WAIT_MS,
                DEFAULT_WAIT_MS
            )
            const pollMs = positiveInteger(
                env.DEPLOYER_INSTALL_POLL_MS,
                DEFAULT_POLL_MS
            )
            const setupWaitMs = installSetupWaitMs(env)
            const setupBase = setupOrigin
            const health: SetupPollResult =
                setupBase === undefined
                    ? {
                          kind: 'timeout',
                          detail: 'no setup origin could be derived',
                      }
                    : yield* this.watchSetup({
                          origin: setupBase,
                          timeoutMs: waitMs,
                          pollMs,
                          readyOnly: false,
                      })
            if (health.kind === 'timeout') {
                finish(
                    'setup-health',
                    'failed',
                    health.detail,
                    'INSTALL_HEALTH_TIMEOUT'
                )
                yield* persist('failed')
                return failure(
                    4,
                    `Setup health did not answer: ${health.detail}`,
                    'The stack may still be starting. Re-run `deployer install` (it resumes) or `deployer install --no-wait` to print the claim URL now.'
                )
            }
            if (health.kind === 'failed') {
                finish(
                    'setup-health',
                    'failed',
                    health.detail,
                    'INSTALL_SETUP_FAILED'
                )
                yield* persist('failed')
                return failure(
                    4,
                    `Setup failed: ${health.detail}`,
                    'Inspect `docker compose logs setup-prod` and the orchestrator, fix the failure, then re-run `deployer install`; it resumes without rotating secrets.'
                )
            }

            finish('setup-health', 'done', health.detail)
            yield* persist('in_progress')

            // The dashboard (`deployer-managed-web`) does not exist until the
            // orchestrator finishes the handover. `awaiting`/`collecting` is a
            // normal fresh-node state, not a failed install: print the claim
            // URL, give the operator time to finish the wizard, and only treat
            // a genuinely unreachable dashboard as a failure once setup is ready.
            if (!isReadyPhase(health.phase) && setupBase !== undefined) {
                yield* announceClaim()
                const readiness = yield* this.watchSetup({
                    origin: setupBase,
                    timeoutMs: setupWaitMs,
                    pollMs,
                    readyOnly: true,
                })
                if (readiness.kind === 'failed') {
                    finish(
                        'setup-health',
                        'failed',
                        readiness.detail,
                        'INSTALL_SETUP_FAILED'
                    )
                    yield* persist('failed')
                    return failure(
                        4,
                        `Setup failed: ${readiness.detail}`,
                        'Inspect `docker compose logs setup-prod` and the orchestrator, fix the failure, then re-run `deployer install`; it resumes without rotating secrets.'
                    )
                }
                if (readiness.kind === 'timeout') {
                    finish(
                        'dashboard',
                        'skipped',
                        'setup is still awaiting the operator; the dashboard is provisioned after handover — open the claim URL and finish the wizard; re-run `deployer install` to verify'
                    )
                    yield* persist('in_progress')
                    return {
                        data: makeReport(),
                        human: makeHuman(),
                    }
                }
                finish('setup-health', 'done', readiness.detail)
                yield* persist('in_progress')
            }

            // ── dashboard ────────────────────────────────────────────────
            begin('dashboard', 'waiting for the dashboard')
            yield* persist('in_progress')
            const dashboardTimeoutMs = positiveInteger(
                env.DEPLOYER_DASHBOARD_WAIT_MS,
                DEFAULT_WAIT_MS
            )
            const dashboardOrigin = this.dashboardUrl()
            const dashboard = yield* this.poll({
                label: 'dashboard',
                origin: dashboardOrigin,
                path: pathOf(dashboardOrigin),
                accept: (status) => status >= 200 && status < 400,
                describe: (status) => `HTTP ${String(status)}`,
                timeoutMs: dashboardTimeoutMs,
                pollMs,
            })
            if (!dashboard.ok) {
                finish(
                    'dashboard',
                    'failed',
                    dashboard.detail,
                    'INSTALL_HEALTH_TIMEOUT'
                )
                yield* persist('failed')
                return failure(
                    4,
                    `The dashboard did not answer: ${dashboard.detail}`,
                    'The platform may still be converging. Re-run `deployer install` (it resumes) or `deployer install --no-wait` to print the claim URL now.'
                )
            }
            finish('dashboard', 'done', dashboard.detail)
            yield* persist('completed')

            return {
                data: makeReport(),
                human: makeHuman(),
            }
        }).pipe(Effect.withSpan('cli.install'))
    }

    private poll(target: PollTarget): Effect.Effect<PollResult> {
        return Effect.gen({ self: this }, function* () {
            const started = this.now().getTime()
            let last = `${target.label} did not answer`
            for (;;) {
                if (this.now().getTime() - started >= target.timeoutMs) {
                    return {
                        ok: false as const,
                        detail: `${target.label} did not become ready within ${String(target.timeoutMs)} ms (last: ${last})`,
                    }
                }
                const observation = yield* this.requestOnce(
                    target.origin,
                    target.path
                )
                if (observation.kind === 'response') {
                    last = `HTTP ${String(observation.status)}`
                    if (target.accept(observation.status)) {
                        return {
                            ok: true as const,
                            status: observation.status,
                            body: observation.body,
                            detail: target.describe(
                                observation.status,
                                observation.body
                            ),
                        }
                    }
                } else {
                    last = observation.message
                }
                yield* Effect.sleep(target.pollMs)
            }
        }).pipe(Effect.withSpan('cli.install.poll'))
    }

    /**
     * Poll `/setup/health` for the setup phase.
     *
     * `readyOnly: false` returns the first 200/503 answer (transport proof).
     * `readyOnly: true` keeps polling an awaiting/collecting/handover phase
     * until it reports ready, reports failed, or the operator window expires.
     */
    private watchSetup(input: {
        readonly origin: URL
        readonly timeoutMs: number
        readonly pollMs: number
        readonly readyOnly: boolean
    }): Effect.Effect<SetupPollResult> {
        return Effect.gen({ self: this }, function* () {
            const started = this.now().getTime()
            let last: string | undefined
            for (;;) {
                const observation = yield* this.requestOnce(
                    input.origin,
                    '/setup/health'
                )
                if (observation.kind === 'response') {
                    if (
                        observation.status === 200 ||
                        observation.status === 503
                    ) {
                        const parsed = readSetupPhase(observation.body)
                        const detail = `HTTP ${String(observation.status)}${parsed.phase === undefined ? '' : ` (phase ${parsed.phase})`}`
                        last = detail
                        if (isFailedPhase(parsed.phase)) {
                            return {
                                kind: 'failed' as const,
                                status: observation.status,
                                phase: parsed.phase ?? 'failed',
                                detail:
                                    parsed.detail !== undefined &&
                                    parsed.detail.trim().length > 0
                                        ? parsed.detail
                                        : `setup reported phase ${parsed.phase ?? 'failed'}`,
                            }
                        }
                        if (isReadyPhase(parsed.phase)) {
                            return {
                                kind: 'ready' as const,
                                status: observation.status,
                                ...(parsed.phase === undefined
                                    ? {}
                                    : { phase: parsed.phase }),
                                detail,
                            }
                        }
                        if (!input.readyOnly) {
                            return {
                                kind: 'answered' as const,
                                status: observation.status,
                                ...(parsed.phase === undefined
                                    ? {}
                                    : { phase: parsed.phase }),
                                detail,
                            }
                        }
                    } else {
                        last = `HTTP ${String(observation.status)}`
                    }
                } else {
                    last = observation.message
                }
                if (this.now().getTime() - started >= input.timeoutMs) {
                    return {
                        kind: 'timeout' as const,
                        detail: `${input.readyOnly ? 'setup did not become ready' : 'setup health did not answer'} within ${String(input.timeoutMs)} ms (last: ${last})`,
                    }
                }
                yield* Effect.sleep(input.pollMs)
            }
        }).pipe(Effect.withSpan('cli.install.setup'))
    }

    private requestOnce(
        origin: URL,
        path: string
    ): Effect.Effect<InstallHttpObservation> {
        const candidates = requestCandidates(origin, path)
        const httpGet = this.options.httpGet ?? defaultHttpGet
        return Effect.gen(function* () {
            let last: InstallHttpObservation = {
                kind: 'error',
                message: `${origin.host} did not answer`,
            }
            for (const candidate of candidates) {
                const outcome = yield* Effect.result(
                    Effect.tryPromise({
                        try: (signal) =>
                            httpGet(
                                candidate.url,
                                candidate.hostHeader,
                                signal
                            ),
                        catch: (cause) =>
                            cause instanceof Error
                                ? cause.message
                                : String(cause),
                    })
                )
                if (outcome._tag === 'Success') {
                    last = outcome.success
                    if (outcome.success.kind === 'response') {
                        return outcome.success
                    }
                } else {
                    last = { kind: 'error', message: outcome.failure }
                }
            }
            return last
        }).pipe(Effect.withSpan('cli.install.request'))
    }

    private resolveEnvFile(): string {
        const configured = nonEmpty(this.options.env.DEPLOYER_ENV_FILE)
        if (configured === undefined) {
            return join(this.options.productRoot, '.env')
        }
        return isAbsolute(configured)
            ? configured
            : resolve(this.options.productRoot, configured)
    }

    private composeFor(projectName: string): ComposeStackShape {
        if (this.options.compose !== undefined) {
            return this.options.compose({ projectName })
        }
        const settings = resolveComposeSettings({
            env: this.options.env,
            productRoot: this.options.productRoot,
            stateDir: this.options.dataPath,
            localStack: this.options.localStack,
            orchestratorUrl: this.options.orchestratorUrl,
        })
        return new ComposeStack.live({
            ...settings,
            projectName,
            env: this.options.env,
            timeoutMs: lifecycleSettings(this.options.env).composeTimeoutMs,
        })
    }

    private setupOrigin(setupUrl: string | undefined): URL | undefined {
        const raw =
            nonEmpty(setupUrl) ??
            nonEmpty(this.options.env.DEPLOYER_SETUP_URL) ??
            this.defaultSetupOrigin()
        try {
            return new URL(raw)
        } catch {
            return undefined
        }
    }

    private defaultSetupOrigin(): string {
        const prefix = nonEmpty(this.options.env.DEPLOYER_PREFIX)
        return prefix === undefined
            ? `http://${DEFAULT_SETUP_HOST}/`
            : `http://setup.${prefix}.deployer.localhost/`
    }

    private dashboardUrl(): URL {
        const raw =
            nonEmpty(this.options.env.DEPLOYER_DASHBOARD_URL) ??
            DEFAULT_DASHBOARD_URL
        try {
            return new URL(raw)
        } catch {
            return new URL(DEFAULT_DASHBOARD_URL)
        }
    }

    private claimUrl(
        envFile: string,
        setupUrl: string | undefined
    ): { readonly url: string; readonly tunnel?: string } | undefined {
        const token = readDotEnvValue(envFile, 'SETUP_CLAIM_TOKEN')
        const origin = this.setupOrigin(setupUrl)
        if (token === undefined || origin === undefined) return undefined
        const url = new URL(origin.toString())
        url.searchParams.set('claim', token)

        const sshHost =
            nonEmpty(this.options.env.DEPLOYER_SSH_HOST) ??
            (isLoopbackHost(url.hostname) ? undefined : url.hostname)
        if (sshHost === undefined) return { url: url.toString() }
        const user =
            nonEmpty(this.options.env.DEPLOYER_SSH_USER) ??
            nonEmpty(this.options.env.SUDO_USER) ??
            nonEmpty(this.options.env.USER) ??
            '<user>'
        return {
            url: url.toString(),
            tunnel: `sudo ssh -N -L 80:127.0.0.1:80 ${user}@${sshHost}`,
        }
    }

    private now(): Date {
        return this.options.now?.() ?? new Date()
    }
}

function pathOf(url: URL): string {
    return url.pathname.length === 0 ? '/' : url.pathname
}

function requestCandidates(
    origin: URL,
    path: string
): readonly { readonly url: string; readonly hostHeader?: string }[] {
    const host = origin.hostname
    const port =
        origin.port === ''
            ? origin.protocol === 'https:'
                ? '443'
                : '80'
            : origin.port
    const ipUrl = `${origin.protocol}//127.0.0.1:${port}${path}`
    if (isLoopbackHost(host)) {
        return [{ url: ipUrl, hostHeader: origin.host }]
    }
    return [
        { url: `${origin.protocol}//${origin.host}${path}` },
        { url: ipUrl, hostHeader: origin.host },
    ]
}

/** The checklist the human result renders; JSON carries the same data. */
export function renderInstall(
    report: InstallReport,
    options: { readonly omitClaim?: boolean } = {}
): string {
    const status =
        report.checked && report.status === 'in_progress'
            ? 'checked (nothing was started)'
            : report.status === 'completed'
              ? 'completed'
              : report.status === 'failed'
                ? 'failed'
                : 'in progress'
    const lines = [`Install ${report.projectName}: ${status}`]
    for (const step of report.steps) {
        lines.push(
            `${stepMark(step.state)} ${installStepLabel(step.id)}: ${step.detail}`
        )
    }
    if (options.omitClaim !== true) {
        if (report.claimUrl !== undefined) {
            lines.push(`Claim URL: ${report.claimUrl}`)
        }
        if (report.tunnel !== undefined) {
            lines.push(`Tunnel: ${report.tunnel}`)
        }
    }
    if (report.status === 'failed') {
        lines.push('Re-run `deployer install` to resume; secrets are kept.')
    }
    if (report.status === 'in_progress' && !report.checked) {
        lines.push(
            'Setup is not finished yet; re-run `deployer install` after the wizard completes to verify the dashboard.'
        )
    }
    return lines.join('\n')
}

function stepMark(state: InstallStepRecord['state']): string {
    switch (state) {
        case 'done':
            return '✓'
        case 'failed':
            return '✗'
        case 'skipped':
            return '-'
        case 'in_progress':
            return '…'
        case 'pending':
            return '·'
    }
}

/** The production installer: install, resume, or verify — never a second mechanism. */
export class InstallerService extends Context.Service<
    InstallerService,
    InstallerShape
>()('cli/InstallerService') {
    static readonly live = InstallerImpl
}
