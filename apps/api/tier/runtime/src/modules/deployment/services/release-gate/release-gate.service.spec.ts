import { Effect, Result } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectAccessService,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import type {
    ReleaseGateCheckInput,
    ReleaseGateRun,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'

import { ReleaseGateRepository } from './release-gate.repository'
import { ReleaseGateService } from './release-gate.service'
import { SmokeHttpTransport } from './transports/http-smoke.adapter'
import { SmokeScriptAdapter } from './transports/script-smoke.adapter'
import { SmokeTcpProbe } from './transports/tcp-smoke.adapter'

function either<A, E, R>(effect: Effect.Effect<A, E, R>) {
    return Effect.map(effect.pipe(Effect.result), (result) =>
        Result.isFailure(result)
            ? { _tag: 'Left' as const, left: result.failure }
            : { _tag: 'Right' as const, right: result.success }
    )
}

const DEPLOYMENT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const ORG_ID = 'org-1'

const scope = {
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    deploymentId: DEPLOYMENT_ID,
    serviceId: SERVICE_ID,
    environment: 'production',
    servicePort: 8080,
}

const candidate = {
    host: 'candidate.internal',
    containerName: 'candidate-canary',
    port: 8080,
}

function httpCheck(
    overrides: Record<string, unknown> = {}
): ReleaseGateCheckInput {
    return {
        kind: 'http',
        name: 'health',
        method: 'GET',
        path: '/health',
        headers: {},
        body: null,
        expectedStatus: { min: 200, max: 299 },
        expectedBodyContains: null,
        expectedBodyNotContains: null,
        timeoutMs: 1_000,
        retries: 0,
        ...overrides,
    } as unknown as ReleaseGateCheckInput
}

function tcpCheck(
    overrides: Record<string, unknown> = {}
): ReleaseGateCheckInput {
    return {
        kind: 'tcp',
        name: 'port',
        timeoutMs: 1_000,
        retries: 0,
        ...overrides,
    } as unknown as ReleaseGateCheckInput
}

function scriptCheck(
    overrides: Record<string, unknown> = {}
): ReleaseGateCheckInput {
    return {
        kind: 'script',
        name: 'migrate',
        command: ['true'],
        expectedExitCode: 0,
        timeoutMs: 1_000,
        retries: 0,
        ...overrides,
    } as unknown as ReleaseGateCheckInput
}

function makeFakeRepository() {
    const runs: ReleaseGateRun[] = []
    const insertRun = vi.fn(
        (input: {
            id: string
            organizationId: string
            projectId: string
            deploymentId: string
            serviceId: string
            environment: string
            status: ReleaseGateRun['status']
            candidate: ReleaseGateRun['candidate']
            checks: readonly ReleaseGateRun['checks'][number][]
            refusalCode: string | null
            error: string | null
            startedAt: Date
            finishedAt: Date | null
            durationMs: number | null
            actorId: string | null
        }) => {
            const now = new Date().toISOString()
            const run: ReleaseGateRun = {
                id: input.id,
                organizationId: input.organizationId,
                projectId: input.projectId,
                deploymentId: input.deploymentId,
                serviceId: input.serviceId,
                environment: input.environment,
                status: input.status,
                candidate: input.candidate,
                checks: [...input.checks],
                refusalCode: input.refusalCode,
                error: input.error,
                startedAt: input.startedAt.toISOString(),
                finishedAt: input.finishedAt?.toISOString() ?? null,
                durationMs: input.durationMs,
                actorId: input.actorId,
                createdAt: now,
                updatedAt: now,
            }
            runs.push(run)
            return Effect.succeed(run)
        }
    )
    const finishRun = vi.fn(
        (input: {
            id: string
            status: ReleaseGateRun['status']
            checks: ReleaseGateRun['checks']
            refusalCode: string | null
            error: string | null
            finishedAt: Date
            durationMs: number
        }) => {
            const index = runs.findIndex((run) => run.id === input.id)
            if (index < 0) {
                return Effect.die(new Error(`run ${input.id} not found`))
            }
            const updated: ReleaseGateRun = {
                ...runs[index]!,
                status: input.status,
                checks: [...input.checks],
                refusalCode: input.refusalCode,
                error: input.error,
                finishedAt: input.finishedAt.toISOString(),
                durationMs: input.durationMs,
                updatedAt: new Date().toISOString(),
            }
            runs[index] = updated
            return Effect.succeed(updated)
        }
    )
    const repository = {
        findDeploymentScope: vi.fn(() => Effect.succeed(scope)),
        insertRun,
        finishRun,
        findLatestRun: vi.fn((organizationId: string, deploymentId: string) =>
            Effect.succeed(
                [...runs]
                    .reverse()
                    .find(
                        (run) =>
                            run.organizationId === organizationId &&
                            run.deploymentId === deploymentId
                    ) ?? null
            )
        ),
        listRuns: vi.fn(
            (organizationId: string, deploymentId: string, limit: number) =>
                Effect.succeed(
                    [...runs]
                        .reverse()
                        .filter(
                            (run) =>
                                run.organizationId === organizationId &&
                                run.deploymentId === deploymentId
                        )
                        .slice(0, limit)
                )
        ),
    }
    return { runs, repository }
}

function makeHarness(options?: {
    readonly http?: ReturnType<typeof vi.fn>
    readonly tcp?: ReturnType<typeof vi.fn>
    readonly script?: ReturnType<typeof vi.fn>
    readonly access?: ReturnType<typeof vi.fn>
}) {
    const { runs, repository } = makeFakeRepository()
    const httpRequest =
        options?.http ??
        vi.fn(() =>
            Effect.succeed({
                status: 200,
                body: 'ok',
                timedOut: false,
                error: null,
            })
        )
    const tcpConnect =
        options?.tcp ??
        vi.fn(() =>
            Effect.succeed({
                connected: true,
                timedOut: false,
                error: null,
            })
        )
    const scriptRun =
        options?.script ??
        vi.fn(() =>
            Effect.succeed({
                exitCode: 0,
                timedOut: false,
                error: null,
            })
        )
    const assertProjectAccess =
        options?.access ??
        vi.fn(() => Effect.succeed({ id: PROJECT_ID, ownerId: 'user-1' }))
    const service = new ReleaseGateService.live()
    const provide = <A, E, R>(
        effect: Effect.Effect<A, E, R>
    ): Effect.Effect<A, E, never> => {
        return effect.pipe(
            Effect.provideService(ReleaseGateRepository, repository as never),
            Effect.provideService(SmokeHttpTransport, {
                request: httpRequest,
            } as never),
            Effect.provideService(SmokeTcpProbe, {
                connect: tcpConnect,
            } as never),
            Effect.provideService(SmokeScriptAdapter, {
                run: scriptRun,
            } as never),
            Effect.provideService(ProjectAccessService, {
                assertProjectAccess,
            } as never),
            Effect.provideService(ProjectAccessRepository, {} as never)
        ) as Effect.Effect<A, E, never>
    }
    const run = (input: Parameters<typeof service.run>[0]) =>
        Effect.runPromise(provide(service.run(input)))
    const preview = (input: Parameters<typeof service.preview>[0]) =>
        Effect.runPromise(provide(service.preview(input)))
    const evaluate = (deploymentId = DEPLOYMENT_ID) =>
        Effect.runPromise(provide(service.evaluateGate(deploymentId)))
    const assertPassed = (deploymentId = DEPLOYMENT_ID) =>
        Effect.runPromise(provide(service.assertGatePassed(deploymentId)))
    const getLatest = (input: Parameters<typeof service.getLatest>[0]) =>
        Effect.runPromise(provide(service.getLatest(input)))
    const list = (input: Parameters<typeof service.list>[0]) =>
        Effect.runPromise(provide(service.list(input)))
    return {
        runs,
        repository,
        service,
        provide,
        run,
        preview,
        evaluate,
        assertPassed,
        getLatest,
        list,
        httpRequest,
        tcpConnect,
        scriptRun,
        assertProjectAccess,
    }
}

describe('ReleaseGateService', () => {
    it('runs HTTP, TCP and script checks and persists a passed result', async () => {
        const harness = makeHarness()
        const result = await harness.run({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            candidate,
            checks: [httpCheck(), tcpCheck(), scriptCheck()],
            requesterId: 'user-1',
        })

        expect(result.status).toBe('passed')
        expect(
            result.checks.map((check) => [check.kind, check.status])
        ).toEqual([
            ['http', 'passed'],
            ['tcp', 'passed'],
            ['script', 'passed'],
        ])
        expect(result.refusalCode).toBeNull()
        expect(harness.runs).toHaveLength(1)
        expect(harness.httpRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'http://candidate.internal:8080/health',
                method: 'GET',
            })
        )
        expect(harness.tcpConnect).toHaveBeenCalledWith(
            expect.objectContaining({
                host: 'candidate.internal',
                port: 8080,
            })
        )
        expect(harness.assertProjectAccess).toHaveBeenCalledWith(
            PROJECT_ID,
            'user-1',
            ['owner', 'maintainer', 'deployer']
        )

        const evaluation = await harness.evaluate()
        expect(evaluation).toMatchObject({
            allowed: true,
            run: { id: result.id, status: 'passed' },
        })
        await expect(harness.assertPassed()).resolves.toMatchObject({
            id: result.id,
        })
        const latest = await harness.getLatest({
            deploymentId: DEPLOYMENT_ID,
            requesterId: 'user-1',
        })
        expect(latest?.id).toBe(result.id)
        const listed = await harness.list({
            deploymentId: DEPLOYMENT_ID,
            requesterId: 'user-1',
        })
        expect(listed).toHaveLength(1)
    })

    it('marks failed checks failed and blocks the weight flip with SmokeGateFailed', async () => {
        const harness = makeHarness({
            http: vi.fn(() =>
                Effect.succeed({
                    status: 503,
                    body: 'down',
                    timedOut: false,
                    error: null,
                })
            ),
            tcp: vi.fn(() =>
                Effect.succeed({
                    connected: false,
                    timedOut: false,
                    error: 'ECONNREFUSED',
                })
            ),
            script: vi.fn(() =>
                Effect.succeed({
                    exitCode: 2,
                    timedOut: false,
                    error: null,
                })
            ),
        })
        const result = await harness.run({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            candidate,
            checks: [httpCheck(), tcpCheck(), scriptCheck()],
        })

        expect(result.status).toBe('failed')
        expect(result.refusalCode).toBe('smoke_checks_failed')
        expect(result.checks.every((check) => check.status === 'failed')).toBe(
            true
        )
        expect(result.error).toContain('health')
        expect(result.error).toContain('port')
        expect(result.error).toContain('migrate')

        const evaluation = await harness.evaluate()
        expect(evaluation).toMatchObject({
            allowed: false,
            code: 'smoke_gate_failed',
            status: 'failed',
            failedChecks: ['health', 'port', 'migrate'],
        })
        const outcome = await Effect.runPromise(
            either(
                harness.provide(harness.service.assertGatePassed(DEPLOYMENT_ID))
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'SmokeGateFailed',
                code: 'smoke_gate_failed',
                deploymentId: DEPLOYMENT_ID,
                runId: result.id,
                failedChecks: ['health', 'port', 'migrate'],
            })
        }
    })

    it('retries a check and records the attempts', async () => {
        const http = vi
            .fn()
            .mockReturnValueOnce(
                Effect.succeed({
                    status: null,
                    body: '',
                    timedOut: true,
                    error: 'timeout',
                })
            )
            .mockReturnValueOnce(
                Effect.succeed({
                    status: 204,
                    body: '',
                    timedOut: false,
                    error: null,
                })
            )
        const harness = makeHarness({ http })
        const result = await harness.run({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            candidate,
            checks: [
                httpCheck({
                    expectedBodyContains: null,
                    retries: 1,
                }),
            ],
        })
        expect(result.status).toBe('passed')
        expect(http).toHaveBeenCalledTimes(2)
        expect(result.checks[0]).toMatchObject({
            name: 'health',
            status: 'passed',
            attempts: 2,
        })
    })

    it('enforces the service timeout even when an adapter never answers', async () => {
        const harness = makeHarness({
            http: vi.fn(() => Effect.never),
        })
        const result = await harness.run({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            candidate,
            checks: [
                httpCheck({
                    expectedBodyContains: null,
                    timeoutMs: 100,
                    retries: 0,
                }),
            ],
        })
        expect(result.status).toBe('failed')
        expect(result.checks[0]?.status).toBe('failed')
        expect(result.checks[0]?.message).toContain('timed out')
        expect(result.checks[0]?.detail).toMatchObject({ timedOut: true })
    })

    it('refuses when the script adapter fails and records refusal', async () => {
        const harness = makeHarness({
            script: vi.fn(() =>
                Effect.succeed({
                    exitCode: null,
                    timedOut: false,
                    error: 'Docker exec failed',
                    refusalCode: 'script_adapter_failed',
                    dependency: 'DockerEngine',
                    manualPath: 'fix docker',
                })
            ),
        })
        const result = await harness.run({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            candidate,
            checks: [scriptCheck()],
        })
        expect(result.status).toBe('refused')
        expect(result.checks[0]).toMatchObject({
            status: 'refused',
            refusalCode: 'script_adapter_failed',
        })
        const outcome = await Effect.runPromise(
            either(
                harness.provide(harness.service.assertGatePassed(DEPLOYMENT_ID))
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'SmokeGateNotRun',
                status: 'refused',
                refusalCode: 'script_adapter_failed',
            })
        }
    })

    it('persists not_configured for an empty check list instead of passing', async () => {
        const harness = makeHarness()
        const result = await harness.run({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            candidate,
            checks: [],
        })
        expect(result.status).toBe('not_configured')
        expect(result.refusalCode).toBe('not_configured')
        expect(result.checks).toEqual([])
        expect(harness.httpRequest).not.toHaveBeenCalled()
        expect(harness.repository.insertRun).toHaveBeenCalledTimes(1)

        const evaluation = await harness.evaluate()
        expect(evaluation).toMatchObject({
            allowed: false,
            code: 'smoke_gate_not_run',
            status: 'not_configured',
            refusalCode: 'not_configured',
        })
    })

    it('persists refused for an invalid target plan and validates candidate scope', async () => {
        const harness = makeHarness()
        const invalid = await harness.run({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            candidate: { host: 'bad host' } as never,
            checks: [httpCheck()],
        })
        expect(invalid.status).toBe('refused')
        expect(invalid.refusalCode).toBe('candidate_target_invalid')

        const outcome = await Effect.runPromise(
            either(
                harness.provide(
                    harness.service.run({
                        deploymentId: DEPLOYMENT_ID,
                        serviceId: SERVICE_ID,
                        environment: 'staging',
                        candidate,
                        checks: [httpCheck()],
                    })
                )
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'ReleaseGateRefused',
                code: 'deployment_scope_mismatch',
            })
        }
    })

    it('previews the normalized plan without executing or persisting', async () => {
        const harness = makeHarness()
        const preview = await harness.preview({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            candidate,
            checks: [httpCheck(), tcpCheck(), scriptCheck()],
        })
        expect(preview).toMatchObject({
            ready: true,
            status: 'ready',
            checks: [
                { name: 'health', kind: 'http' },
                { name: 'port', kind: 'tcp' },
                { name: 'migrate', kind: 'script' },
            ],
        })
        expect(harness.httpRequest).not.toHaveBeenCalled()
        expect(harness.repository.insertRun).not.toHaveBeenCalled()

        const empty = await harness.preview({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            candidate,
            checks: [],
        })
        expect(empty).toMatchObject({
            ready: false,
            status: 'not_configured',
            refusalCode: 'not_configured',
        })
    })

    it('reports not_run before any gate run', async () => {
        const harness = makeHarness()
        expect(await harness.evaluate()).toMatchObject({
            allowed: false,
            code: 'smoke_gate_not_run',
            status: 'not_run',
            runId: null,
        })
        const outcome = await Effect.runPromise(
            either(
                harness.provide(harness.service.assertGatePassed(DEPLOYMENT_ID))
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'SmokeGateNotRun',
                status: 'not_run',
            })
        }
    })

    it('refuses cross-tenant/unauthorized callers before persisting', async () => {
        const access = vi.fn(() =>
            Effect.fail(
                new ProjectAccessDenied({
                    message:
                        'You do not have permission to perform this action',
                    projectId: PROJECT_ID,
                })
            )
        )
        const harness = makeHarness({ access })
        const outcome = await Effect.runPromise(
            either(
                harness.provide(
                    harness.service.run({
                        deploymentId: DEPLOYMENT_ID,
                        serviceId: SERVICE_ID,
                        environment: 'production',
                        candidate,
                        checks: [httpCheck()],
                        requesterId: 'stranger',
                    })
                )
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({ _tag: 'RuntimeForbidden' })
        }
        expect(harness.repository.insertRun).not.toHaveBeenCalled()
        expect(harness.httpRequest).not.toHaveBeenCalled()

        const previewOutcome = await Effect.runPromise(
            either(
                harness.provide(
                    harness.service.preview({
                        deploymentId: DEPLOYMENT_ID,
                        serviceId: SERVICE_ID,
                        environment: 'production',
                        candidate,
                        checks: [httpCheck()],
                        requesterId: 'stranger',
                    })
                )
            )
        )
        expect(previewOutcome._tag).toBe('Left')
        expect(access).toHaveBeenCalled()
    })
})
