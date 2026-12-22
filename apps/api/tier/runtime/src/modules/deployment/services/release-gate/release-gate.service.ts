import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { PlatformRole, ProjectRole } from '@deployer/auth'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectAccessService,
    ProjectNotFound,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import type {
    ReleaseGateCheckResult,
    ReleaseGatePreview,
    ReleaseGateRun,
    ReleaseGateRunRequest,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'

import {
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

import {
    ReleaseGateRefused,
    ReleaseGateStorageFailed,
    SmokeGateFailed,
    SmokeGateNotRun,
    releaseGateRefused,
    smokeGateFailed,
    smokeGateNotRun,
    type SmokeGateNotRunStatus,
} from './release-gate.errors'
import { ReleaseGateRepository } from './release-gate.repository'
import {
    aggregateGateStatus,
    judgeHttpCheck,
    judgeScriptCheck,
    judgeTcpCheck,
    planSmokeChecks,
    plannedCheckSummary,
    type CheckJudgement,
    type HttpProbeObservation,
    type PlannedHttpCheck,
    type PlannedScriptCheck,
    type PlannedSmokeCheck,
    type PlannedTcpCheck,
    type ScriptProbeObservation,
    type TcpProbeObservation,
} from './release-gate.rules'
import { SmokeHttpTransport } from './transports/http-smoke.adapter'
import { SmokeScriptAdapter } from './transports/script-smoke.adapter'
import { SmokeTcpProbe } from './transports/tcp-smoke.adapter'

const READ_ROLES: readonly ProjectRole[] = [
    'owner',
    'maintainer',
    'deployer',
    'member',
]
const WRITE_ROLES: readonly ProjectRole[] = ['owner', 'maintainer', 'deployer']
const PLATFORM_OPERATOR_ROLES: readonly PlatformRole[] = [
    'superAdmin',
    'admin',
    'operator',
]

export type ReleaseGateRequesterInput = {
    readonly requesterId?: string | undefined
    readonly requesterPlatformRole?: PlatformRole | null | undefined
}

export type RunReleaseGateInput = ReleaseGateRunRequest &
    ReleaseGateRequesterInput & {
        readonly deploymentId: string
    }

export type PreviewReleaseGateInput = RunReleaseGateInput

export type GetReleaseGateInput = ReleaseGateRequesterInput & {
    readonly deploymentId: string
}

export type ListReleaseGateInput = GetReleaseGateInput & {
    readonly limit?: number | undefined
}

export type ReleaseGateEvaluation =
    | { readonly allowed: true; readonly run: ReleaseGateRun }
    | {
          readonly allowed: false
          readonly code: 'smoke_gate_failed'
          readonly status: 'failed'
          readonly runId: string | null
          readonly refusalCode: string | null
          readonly failedChecks: readonly string[]
          readonly reason: string
          readonly refusal: SmokeGateFailed
      }
    | {
          readonly allowed: false
          readonly code: 'smoke_gate_not_run'
          readonly status: SmokeGateNotRunStatus
          readonly runId: string | null
          readonly refusalCode: string | null
          readonly failedChecks: readonly string[]
          readonly reason: string
          readonly refusal: SmokeGateNotRun
      }

type SmokeAdapters = {
    readonly http: Context.Service.Shape<typeof SmokeHttpTransport>
    readonly tcp: Context.Service.Shape<typeof SmokeTcpProbe>
    readonly script: Context.Service.Shape<typeof SmokeScriptAdapter>
}

export type ReleaseGateServiceShape = {
    readonly run: (
        input: RunReleaseGateInput
    ) => Effect.Effect<
        ReleaseGateRun,
        | ReleaseGateRefused
        | ReleaseGateStorageFailed
        | RuntimeNotFound
        | RuntimeForbidden
        | RuntimeInvalid,
        | ReleaseGateRepository
        | SmokeHttpTransport
        | SmokeTcpProbe
        | SmokeScriptAdapter
        | ProjectAccessService
        | ProjectAccessRepository
    >
    readonly preview: (
        input: PreviewReleaseGateInput
    ) => Effect.Effect<
        ReleaseGatePreview,
        | ReleaseGateRefused
        | ReleaseGateStorageFailed
        | RuntimeNotFound
        | RuntimeForbidden
        | RuntimeInvalid,
        ReleaseGateRepository | ProjectAccessService | ProjectAccessRepository
    >
    readonly getLatest: (
        input: GetReleaseGateInput
    ) => Effect.Effect<
        ReleaseGateRun | null,
        | ReleaseGateStorageFailed
        | RuntimeNotFound
        | RuntimeForbidden
        | RuntimeInvalid,
        ReleaseGateRepository | ProjectAccessService | ProjectAccessRepository
    >
    readonly list: (
        input: ListReleaseGateInput
    ) => Effect.Effect<
        readonly ReleaseGateRun[],
        | ReleaseGateStorageFailed
        | RuntimeNotFound
        | RuntimeForbidden
        | RuntimeInvalid,
        ReleaseGateRepository | ProjectAccessService | ProjectAccessRepository
    >
    /** Evaluate the latest run for a deployment; never throws a gate verdict. */
    readonly evaluateGate: (
        deploymentId: string
    ) => Effect.Effect<
        ReleaseGateEvaluation,
        ReleaseGateStorageFailed,
        ReleaseGateRepository
    >
    /** Pre-flip assertion for runners/workflows: fails typed unless the latest run passed. */
    readonly assertGatePassed: (
        deploymentId: string
    ) => Effect.Effect<
        ReleaseGateRun,
        SmokeGateFailed | SmokeGateNotRun | ReleaseGateStorageFailed,
        ReleaseGateRepository
    >
}

function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message
    return String(error)
}

function detailOf(
    kind: 'http' | 'tcp' | 'script',
    observation:
        HttpProbeObservation | TcpProbeObservation | ScriptProbeObservation
): Record<string, unknown> {
    if (kind === 'http') {
        const http = observation as HttpProbeObservation
        return {
            status: http.status,
            timedOut: http.timedOut,
            error: http.error,
        }
    }
    if (kind === 'tcp') {
        const tcp = observation as TcpProbeObservation
        return {
            connected: tcp.connected,
            timedOut: tcp.timedOut,
            error: tcp.error,
        }
    }
    const script = observation as ScriptProbeObservation
    return {
        exitCode: script.exitCode,
        timedOut: script.timedOut,
        error: script.error,
        dependency: script.dependency ?? null,
        manualPath: script.manualPath ?? null,
    }
}

/**
 * Verify-before-flip smoke gate.
 *
 * The gate executes real HTTP/TCP/script probes against the private candidate
 * lane through injected adapters and persists every verdict on the deployment.
 * An empty check plan is `not_configured` (never a silent pass), and the
 * pre-flip assertion rejects anything except a `passed` latest run.
 */
export class ReleaseGateService extends Context.Service<
    ReleaseGateService,
    ReleaseGateServiceShape
>()('runtime/ReleaseGateService') {
    static readonly live = class ReleaseGateServiceImpl implements ReleaseGateServiceShape {
        private assertProjectAccess(
            projectId: string,
            requesterId: string,
            roles: readonly ProjectRole[],
            requesterPlatformRole: PlatformRole | null
        ): Effect.Effect<
            void,
            RuntimeForbidden | RuntimeNotFound | RuntimeInvalid,
            ProjectAccessService | ProjectAccessRepository
        > {
            return Effect.gen(function* () {
                if (
                    requesterPlatformRole !== null &&
                    PLATFORM_OPERATOR_ROLES.includes(requesterPlatformRole)
                ) {
                    return
                }
                const access = yield* ProjectAccessService
                yield* access
                    .assertProjectAccess(projectId, requesterId, roles)
                    .pipe(
                        Effect.asVoid,
                        Effect.mapError((error: unknown) => {
                            if (error instanceof ProjectAccessDenied) {
                                return new RuntimeForbidden({
                                    reason: error.message,
                                })
                            }
                            if (error instanceof ProjectNotFound) {
                                return new RuntimeNotFound({
                                    reason: `Project '${projectId}' not found`,
                                })
                            }
                            return new RuntimeInvalid({
                                reason: `Project access check failed: ${messageOf(error)}`,
                            })
                        })
                    )
            })
        }

        private validateScope(
            scope: {
                readonly serviceId: string
                readonly environment: string
            },
            input: {
                readonly serviceId: string
                readonly environment: string
            }
        ): Effect.Effect<void, ReleaseGateRefused> {
            if (
                input.serviceId !== scope.serviceId ||
                input.environment !== scope.environment
            ) {
                return Effect.fail(
                    releaseGateRefused(
                        'deployment_scope_mismatch',
                        `Candidate target names service '${input.serviceId}' environment '${input.environment}', but the stored deployment belongs to service '${scope.serviceId}' environment '${scope.environment}'`
                    )
                )
            }
            return Effect.void
        }

        private withDefaultPort(
            candidate: ReleaseGateRunRequest['candidate'],
            servicePort: number | null
        ): ReleaseGateRunRequest['candidate'] {
            if (candidate.port !== undefined || servicePort === null) {
                return candidate
            }
            return { ...candidate, port: servicePort }
        }

        private runWithRetries<Observation>(input: {
            readonly retries: number
            readonly run: () => Effect.Effect<Observation, never>
            readonly judge: (observation: Observation) => CheckJudgement
        }): Effect.Effect<
            {
                readonly judgement: CheckJudgement
                readonly observation: Observation
                readonly attempts: number
            },
            never
        > {
            return Effect.gen(function* () {
                let attempt = 0
                for (;;) {
                    attempt += 1
                    const observation = yield* input.run()
                    const judgement = input.judge(observation)
                    if (
                        judgement.status !== 'failed' ||
                        attempt > input.retries
                    ) {
                        return { judgement, observation, attempts: attempt }
                    }
                }
            })
        }

        private executeCheck(
            adapters: SmokeAdapters,
            check: PlannedSmokeCheck
        ): Effect.Effect<ReleaseGateCheckResult, never> {
            return Effect.gen({ self: this }, function* () {
                const started = new Date()
                if (check.kind === 'http') {
                    const httpCheck: PlannedHttpCheck = check
                    const outcome = yield* this.runWithRetries({
                        retries: check.retries,
                        run: () =>
                            adapters.http
                                .request({
                                    url: check.url,
                                    method: check.method,
                                    headers: check.headers,
                                    body: check.body,
                                    timeoutMs: check.timeoutMs,
                                })
                                .pipe(
                                    Effect.timeoutOrElse({
                                        duration: check.timeoutMs,
                                        orElse: () =>
                                            Effect.succeed({
                                                status: null,
                                                body: '',
                                                timedOut: true,
                                                error: `HTTP check '${check.name}' timed out after ${String(check.timeoutMs)}ms`,
                                            }),
                                    })
                                ),
                        judge: (observation) =>
                            judgeHttpCheck(httpCheck, observation),
                    })
                    const finished = new Date()
                    return {
                        name: check.name,
                        kind: check.kind,
                        status: outcome.judgement.status,
                        attempts: outcome.attempts,
                        durationMs: Math.max(
                            0,
                            finished.getTime() - started.getTime()
                        ),
                        startedAt: started.toISOString(),
                        finishedAt: finished.toISOString(),
                        message: outcome.judgement.message,
                        refusalCode: outcome.judgement.refusalCode,
                        detail: detailOf('http', outcome.observation),
                    }
                }
                if (check.kind === 'tcp') {
                    const tcpCheck: PlannedTcpCheck = check
                    const outcome = yield* this.runWithRetries({
                        retries: check.retries,
                        run: () =>
                            adapters.tcp
                                .connect({
                                    host: check.host,
                                    port: check.port,
                                    timeoutMs: check.timeoutMs,
                                })
                                .pipe(
                                    Effect.timeoutOrElse({
                                        duration: check.timeoutMs,
                                        orElse: () =>
                                            Effect.succeed({
                                                connected: false,
                                                timedOut: true,
                                                error: `TCP check '${check.name}' timed out after ${String(check.timeoutMs)}ms`,
                                            }),
                                    })
                                ),
                        judge: (observation) =>
                            judgeTcpCheck(tcpCheck, observation),
                    })
                    const finished = new Date()
                    return {
                        name: check.name,
                        kind: check.kind,
                        status: outcome.judgement.status,
                        attempts: outcome.attempts,
                        durationMs: Math.max(
                            0,
                            finished.getTime() - started.getTime()
                        ),
                        startedAt: started.toISOString(),
                        finishedAt: finished.toISOString(),
                        message: outcome.judgement.message,
                        refusalCode: outcome.judgement.refusalCode,
                        detail: detailOf('tcp', outcome.observation),
                    }
                }
                const scriptCheck: PlannedScriptCheck = check
                const outcome = yield* this.runWithRetries({
                    retries: check.retries,
                    run: () =>
                        adapters.script
                            .run({
                                name: check.name,
                                argv: check.argv,
                                containerName: check.containerName,
                                swarmServiceName: check.swarmServiceName,
                                timeoutMs: check.timeoutMs,
                            })
                            .pipe(
                                Effect.timeoutOrElse({
                                    duration: check.timeoutMs,
                                    orElse: () =>
                                        Effect.succeed({
                                            exitCode: null,
                                            timedOut: true,
                                            error: `Script check '${check.name}' timed out after ${String(check.timeoutMs)}ms`,
                                        }),
                                })
                            ),
                    judge: (observation) =>
                        judgeScriptCheck(scriptCheck, observation),
                })
                const finished = new Date()
                return {
                    name: check.name,
                    kind: check.kind,
                    status: outcome.judgement.status,
                    attempts: outcome.attempts,
                    durationMs: Math.max(
                        0,
                        finished.getTime() - started.getTime()
                    ),
                    startedAt: started.toISOString(),
                    finishedAt: finished.toISOString(),
                    message: outcome.judgement.message,
                    refusalCode: outcome.judgement.refusalCode,
                    detail: detailOf('script', outcome.observation),
                }
            })
        }

        run(
            input: RunReleaseGateInput
        ): ReturnType<ReleaseGateServiceShape['run']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ReleaseGateRepository
                const scope = yield* repository.findDeploymentScope(
                    input.deploymentId
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Deployment '${input.deploymentId}' not found`,
                        })
                    )
                }
                yield* this.validateScope(scope, input)
                if (input.requesterId !== undefined) {
                    yield* this.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        WRITE_ROLES,
                        input.requesterPlatformRole ?? null
                    )
                }

                const id = randomUUID()
                const startedAt = new Date()
                const candidate = this.withDefaultPort(
                    input.candidate,
                    scope.servicePort
                )
                const plan = planSmokeChecks(candidate, input.checks)
                if (!plan.ok) {
                    const status =
                        plan.code === 'not_configured'
                            ? 'not_configured'
                            : 'refused'
                    const finishedAt = new Date()
                    return yield* repository.insertRun({
                        id,
                        organizationId: scope.organizationId,
                        projectId: scope.projectId,
                        deploymentId: scope.deploymentId,
                        serviceId: scope.serviceId,
                        environment: scope.environment,
                        status,
                        candidate,
                        checks: [],
                        refusalCode: plan.code,
                        error: plan.reason,
                        startedAt,
                        finishedAt,
                        durationMs: Math.max(
                            0,
                            finishedAt.getTime() - startedAt.getTime()
                        ),
                        actorId: input.requesterId ?? null,
                    })
                }

                const http = yield* SmokeHttpTransport
                const tcp = yield* SmokeTcpProbe
                const script = yield* SmokeScriptAdapter
                yield* repository.insertRun({
                    id,
                    organizationId: scope.organizationId,
                    projectId: scope.projectId,
                    deploymentId: scope.deploymentId,
                    serviceId: scope.serviceId,
                    environment: scope.environment,
                    status: 'running',
                    candidate,
                    checks: [],
                    refusalCode: null,
                    error: null,
                    startedAt,
                    finishedAt: null,
                    durationMs: null,
                    actorId: input.requesterId ?? null,
                })

                const results: ReleaseGateCheckResult[] = []
                for (const check of plan.planned) {
                    const result = yield* this.executeCheck(
                        { http, tcp, script },
                        check
                    )
                    results.push(result)
                }
                const status = aggregateGateStatus(results)
                const failed = results.filter(
                    (result) => result.status !== 'passed'
                )
                const refusalCode =
                    status === 'passed'
                        ? null
                        : status === 'failed'
                          ? 'smoke_checks_failed'
                          : (results.find(
                                (result) => result.status === 'refused'
                            )?.refusalCode ?? 'check_refused')
                const error =
                    failed.length === 0
                        ? null
                        : failed
                              .map(
                                  (result) =>
                                      `${result.name}: ${result.message ?? result.status}`
                              )
                              .join('; ')
                const finishedAt = new Date()
                return yield* repository.finishRun({
                    id,
                    organizationId: scope.organizationId,
                    status,
                    checks: results,
                    refusalCode,
                    error,
                    finishedAt,
                    durationMs: Math.max(
                        0,
                        finishedAt.getTime() - startedAt.getTime()
                    ),
                })
            })
        }

        preview(
            input: PreviewReleaseGateInput
        ): ReturnType<ReleaseGateServiceShape['preview']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ReleaseGateRepository
                const scope = yield* repository.findDeploymentScope(
                    input.deploymentId
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Deployment '${input.deploymentId}' not found`,
                        })
                    )
                }
                yield* this.validateScope(scope, input)
                if (input.requesterId !== undefined) {
                    yield* this.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        READ_ROLES,
                        input.requesterPlatformRole ?? null
                    )
                }
                const candidate = this.withDefaultPort(
                    input.candidate,
                    scope.servicePort
                )
                const plan = planSmokeChecks(candidate, input.checks)
                if (!plan.ok) {
                    return {
                        deploymentId: scope.deploymentId,
                        serviceId: scope.serviceId,
                        environment: scope.environment,
                        ready: false,
                        status:
                            plan.code === 'not_configured'
                                ? ('not_configured' as const)
                                : ('refused' as const),
                        refusalCode: plan.code,
                        reason: plan.reason,
                        checks: [],
                    }
                }
                return {
                    deploymentId: scope.deploymentId,
                    serviceId: scope.serviceId,
                    environment: scope.environment,
                    ready: true,
                    status: 'ready' as const,
                    refusalCode: null,
                    reason: null,
                    checks: plan.planned.map(plannedCheckSummary),
                }
            })
        }

        getLatest(
            input: GetReleaseGateInput
        ): ReturnType<ReleaseGateServiceShape['getLatest']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ReleaseGateRepository
                const scope = yield* repository.findDeploymentScope(
                    input.deploymentId
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Deployment '${input.deploymentId}' not found`,
                        })
                    )
                }
                if (input.requesterId !== undefined) {
                    yield* this.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        READ_ROLES,
                        input.requesterPlatformRole ?? null
                    )
                }
                return yield* repository.findLatestRun(
                    scope.organizationId,
                    scope.deploymentId
                )
            })
        }

        list(
            input: ListReleaseGateInput
        ): ReturnType<ReleaseGateServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ReleaseGateRepository
                const scope = yield* repository.findDeploymentScope(
                    input.deploymentId
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Deployment '${input.deploymentId}' not found`,
                        })
                    )
                }
                if (input.requesterId !== undefined) {
                    yield* this.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        READ_ROLES,
                        input.requesterPlatformRole ?? null
                    )
                }
                const limit = Math.max(
                    1,
                    Math.min(100, Math.trunc(input.limit ?? 20))
                )
                return yield* repository.listRuns(
                    scope.organizationId,
                    scope.deploymentId,
                    limit
                )
            })
        }

        evaluateGate(
            deploymentId: string
        ): ReturnType<ReleaseGateServiceShape['evaluateGate']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ReleaseGateRepository
                const scope =
                    yield* repository.findDeploymentScope(deploymentId)
                if (scope === null) {
                    const reason = `Deployment '${deploymentId}' not found; no smoke gate run exists`
                    return {
                        allowed: false,
                        code: 'smoke_gate_not_run',
                        status: 'not_run',
                        runId: null,
                        refusalCode: null,
                        failedChecks: [],
                        reason,
                        refusal: smokeGateNotRun({
                            deploymentId,
                            status: 'not_run',
                            refusalCode: null,
                            reason,
                        }),
                    } satisfies ReleaseGateEvaluation
                }
                const latest = yield* repository.findLatestRun(
                    scope.organizationId,
                    deploymentId
                )
                if (latest === null) {
                    const reason = `No smoke gate run has been recorded for deployment '${deploymentId}'; run the gate before flipping traffic weight`
                    return {
                        allowed: false,
                        code: 'smoke_gate_not_run',
                        status: 'not_run',
                        runId: null,
                        refusalCode: null,
                        failedChecks: [],
                        reason,
                        refusal: smokeGateNotRun({
                            deploymentId,
                            status: 'not_run',
                            refusalCode: null,
                            reason,
                        }),
                    } satisfies ReleaseGateEvaluation
                }
                if (latest.status === 'passed') {
                    return {
                        allowed: true,
                        run: latest,
                    } satisfies ReleaseGateEvaluation
                }
                if (latest.status === 'failed') {
                    const failedChecks = latest.checks
                        .filter((check) => check.status === 'failed')
                        .map((check) => check.name)
                    const refusalCode =
                        latest.refusalCode ?? 'smoke_checks_failed'
                    const reason =
                        latest.error ??
                        `Smoke gate run '${latest.id}' failed${failedChecks.length === 0 ? '' : ` (${failedChecks.join(', ')})`}`
                    return {
                        allowed: false,
                        code: 'smoke_gate_failed',
                        status: 'failed',
                        runId: latest.id,
                        refusalCode,
                        failedChecks,
                        reason,
                        refusal: smokeGateFailed({
                            deploymentId,
                            runId: latest.id,
                            failedChecks,
                            reason,
                        }),
                    } satisfies ReleaseGateEvaluation
                }
                if (latest.status === 'not_configured') {
                    const refusalCode = latest.refusalCode ?? 'not_configured'
                    const reason =
                        latest.error ??
                        `Smoke gate run '${latest.id}' is not configured; add checks before flipping traffic weight`
                    return {
                        allowed: false,
                        code: 'smoke_gate_not_run',
                        status: 'not_configured',
                        runId: latest.id,
                        refusalCode,
                        failedChecks: [],
                        reason,
                        refusal: smokeGateNotRun({
                            deploymentId,
                            runId: latest.id,
                            status: 'not_configured',
                            refusalCode,
                            reason,
                        }),
                    } satisfies ReleaseGateEvaluation
                }
                if (latest.status === 'refused') {
                    const failedChecks = latest.checks
                        .filter((check) => check.status === 'refused')
                        .map((check) => check.name)
                    const refusalCode = latest.refusalCode ?? 'check_refused'
                    const reason =
                        latest.error ??
                        `Smoke gate run '${latest.id}' was refused (${refusalCode})`
                    return {
                        allowed: false,
                        code: 'smoke_gate_not_run',
                        status: 'refused',
                        runId: latest.id,
                        refusalCode,
                        failedChecks,
                        reason,
                        refusal: smokeGateNotRun({
                            deploymentId,
                            runId: latest.id,
                            status: 'refused',
                            refusalCode,
                            reason,
                        }),
                    } satisfies ReleaseGateEvaluation
                }
                const reason = `The latest smoke gate run '${latest.id}' is still ${latest.status}`
                return {
                    allowed: false,
                    code: 'smoke_gate_not_run',
                    status: latest.status,
                    runId: latest.id,
                    refusalCode: latest.refusalCode,
                    failedChecks: [],
                    reason,
                    refusal: smokeGateNotRun({
                        deploymentId,
                        runId: latest.id,
                        status: latest.status,
                        refusalCode: latest.refusalCode,
                        reason,
                    }),
                } satisfies ReleaseGateEvaluation
            })
        }

        assertGatePassed(
            deploymentId: string
        ): ReturnType<ReleaseGateServiceShape['assertGatePassed']> {
            return Effect.gen({ self: this }, function* () {
                const evaluation = yield* this.evaluateGate(deploymentId)
                if (evaluation.allowed) return evaluation.run
                return yield* Effect.fail(evaluation.refusal)
            })
        }
    }
}
