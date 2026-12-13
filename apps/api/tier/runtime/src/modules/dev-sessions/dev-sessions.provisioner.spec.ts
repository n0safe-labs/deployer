import { Cause, Context, Effect, Exit, Layer } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from '../runners/runtime-runner.interface'

import {
    DevSessionProvisioningFailed,
    DevSessionRefused,
} from './dev-sessions.errors'
import { InMemoryDevSessionRepository } from './dev-sessions.in-memory'
import {
    allowAllDevSessionAccess,
    DevSessionAccessPort,
    DevSessionClockPort,
    DevSessionIdPort,
    DevSessionRepositoryPort,
    DevSessionRunnerProbePort,
    DevSessionServiceResolverPort,
    DevSessionTokenGeneratorPort,
    DevSessionWorkloadProvisionerPort,
    type ProvisionDevWorkloadInput,
} from './dev-sessions.ports'
import {
    assertCanDeployBeforeDispatch,
    bindDeploymentRunner,
    buildDevSessionRuntimeExecutionInput,
    createRunnerDevSessionProvisioner,
    devSessionContainerName,
    dockerEngineLogTail,
    dockerEngineStopWorkload,
} from './dev-sessions.provisioner'
import {
    createDevSessionRunnerProbeShape,
    createSelectedDevSessionRunnerProbeShape,
    probeRunnerDevSessionCapability,
} from './dev-sessions.probe'
import { DevSessionsService } from './dev-sessions.service'
import type { ServiceEnvironmentCapability } from './dev-sessions.types'

const T0 = new Date('2026-01-01T00:00:00.000Z')
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'

function makeResult(
    overrides: Partial<RuntimeExecutionResult> = {}
): RuntimeExecutionResult {
    return {
        containerId: 'container-123',
        containerName: 'deployer-dev-111111111111-dev-ab12cd34',
        containerImage: 'ghcr.io/acme/api-dev-dev-ab12cd34',
        routeVerification: {
            applied: false,
            syncResult: {
                configId: SERVICE_ID,
                configName: SERVICE_ID,
                action: 'skipped_no_ingress',
                message:
                    'network.egress=none: the workload is not attached to the platform network, so no route is published',
                syncedAt: null,
            },
            healthSummary: null,
            attempts: 0,
            verifiedAt: T0.toISOString(),
        },
        healthGate: {
            passed: true,
            mode: 'container_running',
            containerId: 'container-123',
            healthCheckUrl: null,
            healthCheckPath: null,
            maxRetries: 10,
            retryIntervalMs: 2_000,
            verifiedAt: T0.toISOString(),
        },
        ...overrides,
    }
}

type FakeRunnerOptions = {
    readonly capabilities?: DeploymentRuntimeRunner['capabilities']
    readonly failWith?: unknown
    readonly routeApplied?: boolean
    readonly containerId?: string
    readonly containerName?: string
}

/** A fake implementing the real `DeploymentRuntimeRunner` interface. */
function makeFakeRunner(options: FakeRunnerOptions = {}) {
    const calls: RuntimeExecutionInput[] = []
    const runner: DeploymentRuntimeRunner = {
        runnerType: 'docker',
        ...(options.capabilities === undefined
            ? {}
            : { capabilities: options.capabilities }),
        executeRuntime: (input) => {
            calls.push(input)
            if (options.failWith !== undefined) {
                return Effect.fail(options.failWith)
            }
            return Effect.succeed(
                makeResult({
                    ...(options.containerId === undefined
                        ? {}
                        : { containerId: options.containerId }),
                    ...(options.containerName === undefined
                        ? {}
                        : { containerName: options.containerName }),
                    ...(options.routeApplied === true
                        ? {
                              routeVerification: {
                                  ...makeResult().routeVerification,
                                  applied: true,
                                  syncResult: {
                                      ...makeResult().routeVerification
                                          .syncResult,
                                      action: 'updated',
                                      message: 'route published',
                                      syncedAt: T0.toISOString(),
                                  },
                                  attempts: 1,
                              },
                          }
                        : {}),
                })
            )
        },
    }
    return { runner, calls }
}

const provisionInput = (
    overrides: Partial<ProvisionDevWorkloadInput> = {}
): ProvisionDevWorkloadInput => ({
    sessionId: 'session-1',
    serviceId: SERVICE_ID,
    projectId: 'project-1',
    environmentSuffix: 'dev-ab12cd34',
    imageTag: 'ghcr.io/acme/api-dev-dev-ab12cd34',
    noProductionTraffic: true,
    ...overrides,
})

async function failureOf<A>(
    effect: Effect.Effect<A, unknown>
): Promise<unknown> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) {
        throw new Error('expected failure, got success')
    }
    return Cause.squash(exit.cause)
}

describe('buildDevSessionRuntimeExecutionInput', () => {
    it('passes the isolated image tag, suffix-scoped environment and egress=none (no production traffic)', () => {
        const input = provisionInput()
        const built = buildDevSessionRuntimeExecutionInput(input)

        expect(built.artifact.containerImage).toBe(input.imageTag)
        expect(built.deployment.deploymentContainerImage).toBe(input.imageTag)
        expect(built.deployment.environment).toBe(input.environmentSuffix)
        expect(built.deployment.deploymentId).toBe(input.sessionId)
        expect(built.deployment.serviceId).toBe(input.serviceId)
        expect(built.deployment.projectId).toBe(input.projectId)
        expect(built.deployment.network?.egress.mode).toBe('none')
        expect(built.deployment.network?.egress.staticDestinations).toEqual([])
        expect(built.deployment.healthCheckUrl).toBeNull()
        expect(built.healthCheck).toBeNull()
        // Nothing that publishes production traffic or host ports.
        expect(built.deployment.portMappings).toBeUndefined()
        expect(built.deployment.servicePort).toBeUndefined()
        expect(built.deployment.replicas).toBeUndefined()
        expect(built.deployment.deploymentStrategy).toBeUndefined()
        expect(built.deployment.networkMode).toBeUndefined()
        expect(built.artifact.containerName).toBe(
            devSessionContainerName(input)
        )
        expect(built.deployment.deploymentContainerName).toBe(
            built.artifact.containerName
        )
        expect(built.executorOptions?.environmentVariables).toMatchObject({
            DEPLOYER_DEV_SESSION: 'true',
            DEPLOYER_DEV_SESSION_SUFFIX: 'dev-ab12cd34',
        })
    })

    it('derives a container name carrying service and suffix, sanitized', () => {
        expect(devSessionContainerName(provisionInput())).toBe(
            'deployer-dev-111111111111-dev-ab12cd34'
        )
        expect(
            devSessionContainerName(
                provisionInput({
                    serviceId: 'svc/with odd chars!!',
                    environmentSuffix: 'dev/../escape',
                })
            )
        ).toBe('deployer-dev-svcwithoddch-dev-escape')
    })
})

describe('createRunnerDevSessionProvisioner', () => {
    it('starts through the fake runner with the isolated input and maps workloadRef from containerId', async () => {
        const { runner, calls } = makeFakeRunner()
        const provisioner = createRunnerDevSessionProvisioner({ runner })

        const answer = await Effect.runPromise(
            provisioner.provision(provisionInput())
        )

        expect(answer).toEqual({ workloadRef: 'container-123' })
        expect(calls).toHaveLength(1)
        expect(calls[0]?.artifact.containerImage).toBe(
            'ghcr.io/acme/api-dev-dev-ab12cd34'
        )
        expect(calls[0]?.deployment.environment).toBe('dev-ab12cd34')
        expect(calls[0]?.deployment.network?.egress.mode).toBe('none')
        expect(calls[0]?.deployment.portMappings).toBeUndefined()
    })

    it('falls back to containerName when the runner returns no containerId', async () => {
        const { runner } = makeFakeRunner({ containerId: '  ' })
        const provisioner = createRunnerDevSessionProvisioner({ runner })

        const answer = await Effect.runPromise(
            provisioner.provision(provisionInput())
        )

        expect(answer.workloadRef).toBe(
            'deployer-dev-111111111111-dev-ab12cd34'
        )
    })

    it('maps a runner failure to a typed DevSessionProvisioningFailed with the reason', async () => {
        const { runner } = makeFakeRunner({
            failWith: new Error('docker daemon unreachable'),
        })
        const provisioner = createRunnerDevSessionProvisioner({ runner })

        const error = await failureOf(provisioner.provision(provisionInput()))

        expect(error).toBeInstanceOf(DevSessionProvisioningFailed)
        expect((error as DevSessionProvisioningFailed).reason).toContain(
            'docker daemon unreachable'
        )
        expect((error as DevSessionProvisioningFailed).reason).toContain(
            "runner 'docker'"
        )
        expect((error as DevSessionProvisioningFailed).reason).toContain(
            'ghcr.io/acme/api-dev-dev-ab12cd34'
        )
    })

    it('refuses a result that applied a production route despite noProductionTraffic', async () => {
        const { runner } = makeFakeRunner({ routeApplied: true })
        const stopped: string[] = []
        const provisioner = createRunnerDevSessionProvisioner({
            runner,
            stopWorkload: (workloadRef) =>
                Effect.sync(() => {
                    stopped.push(workloadRef)
                }),
        })

        const error = await failureOf(provisioner.provision(provisionInput()))

        expect(error).toBeInstanceOf(DevSessionProvisioningFailed)
        expect((error as DevSessionProvisioningFailed).reason).toContain(
            'applied a production route'
        )
        expect((error as DevSessionProvisioningFailed).reason).toContain(
            'noProductionTraffic=true'
        )
        // The misrouted workload is stopped best-effort, not left running.
        expect(stopped).toEqual(['container-123'])
    })

    it('refuses empty imageTag/suffix before calling the runner', async () => {
        const { runner, calls } = makeFakeRunner()
        const provisioner = createRunnerDevSessionProvisioner({ runner })

        const error = await failureOf(
            provisioner.provision(provisionInput({ imageTag: ' ' }))
        )

        expect(error).toBeInstanceOf(DevSessionProvisioningFailed)
        expect(calls).toHaveLength(0)
    })

    it('stopWorkload delegates when bound, and fails typed naming the missing binding when not', async () => {
        const { runner } = makeFakeRunner()
        const stopped: string[] = []
        const bound = createRunnerDevSessionProvisioner({
            runner,
            stopWorkload: (workloadRef) =>
                Effect.sync(() => {
                    stopped.push(workloadRef)
                }),
        })
        await Effect.runPromise(bound.stopWorkload('container-123'))
        expect(stopped).toEqual(['container-123'])

        const unbound = createRunnerDevSessionProvisioner({ runner })
        const error = await failureOf(unbound.stopWorkload('container-123'))
        expect(error).toBeInstanceOf(DevSessionProvisioningFailed)
        expect((error as DevSessionProvisioningFailed).reason).toContain(
            'no stop binding'
        )
        expect((error as DevSessionProvisioningFailed).reason).toContain(
            'executeRuntime'
        )
    })

    it('stopWorkload maps a stop failure to a typed provisioning failure', async () => {
        const { runner } = makeFakeRunner()
        const provisioner = createRunnerDevSessionProvisioner({
            runner,
            stopWorkload: () => Effect.fail(new Error('daemon gone')),
        })

        const error = await failureOf(provisioner.stopWorkload('container-9'))

        expect(error).toBeInstanceOf(DevSessionProvisioningFailed)
        expect((error as DevSessionProvisioningFailed).reason).toContain(
            'daemon gone'
        )
    })

    it('getLogTail maps real lines when bound, and answers [] (never fabricated) otherwise', async () => {
        const { runner } = makeFakeRunner()
        const readRefs: (string | null)[] = []
        const bound = createRunnerDevSessionProvisioner({
            runner,
            readLogTail: (workloadRef) =>
                Effect.sync(() => {
                    readRefs.push(workloadRef)
                    return ['dev boot ok', 'listening on internal bridge']
                }),
        })
        expect(
            await Effect.runPromise(bound.getLogTail('container-123'))
        ).toEqual(['dev boot ok', 'listening on internal bridge'])
        expect(readRefs).toEqual(['container-123'])

        const unbound = createRunnerDevSessionProvisioner({ runner })
        expect(
            await Effect.runPromise(unbound.getLogTail('container-123'))
        ).toEqual([])
        expect(await Effect.runPromise(bound.getLogTail(null))).toEqual([])

        const failing = createRunnerDevSessionProvisioner({
            runner,
            readLogTail: () => Effect.fail(new Error('no such container')),
        })
        expect(
            await Effect.runPromise(failing.getLogTail('container-123'))
        ).toEqual([])
    })
})

describe('docker engine stop/log adapters', () => {
    function fakeEngine() {
        const remove = vi.fn((_ref: string) => Effect.void)
        const read = vi.fn((_ref: string, _opts: unknown) =>
            Effect.succeed('first line\nsecond line\n')
        )
        const engine = {
            containers: { remove },
            logs: { read },
        } as unknown as DockerEngineShape
        return { engine, remove, read }
    }

    it('stopWorkload removes the workload container through the engine', async () => {
        const { engine, remove } = fakeEngine()
        await Effect.runPromise(
            dockerEngineStopWorkload(engine)('container-123')
        )
        expect(remove).toHaveBeenCalledWith('container-123')
    })

    it('log tail reads real engine logs with the tail bound and splits lines', async () => {
        const { engine, read } = fakeEngine()
        const tail = dockerEngineLogTail(engine, 50)

        expect(await Effect.runPromise(tail('container-123'))).toEqual([
            'first line',
            'second line',
        ])
        expect(read).toHaveBeenCalledWith('container-123', {
            stdout: true,
            stderr: true,
            tail: 50,
        })
    })
})

class ProbeTag extends Context.Service<ProbeTag, { readonly label: string }>()(
    'test/ProbeTag'
) {}

describe('bindDeploymentRunner', () => {
    it('provides the runner requirements so the bound runner runs with R=never', async () => {
        const runner: DeploymentRuntimeRunner<ProbeTag> = {
            runnerType: 'docker',
            executeRuntime: () =>
                Effect.gen(function* () {
                    const tag = yield* ProbeTag
                    return makeResult({ containerId: tag.label })
                }),
        }
        const bound = bindDeploymentRunner(
            runner,
            Layer.succeed(ProbeTag, { label: 'bound-container' })
        )

        const provisioner = createRunnerDevSessionProvisioner({
            runner: bound,
        })
        const answer = await Effect.runPromise(
            provisioner.provision(provisionInput())
        )

        expect(answer.workloadRef).toBe('bound-container')
    })
})

describe('dev-session runner probe binding', () => {
    it('derives supported=true only from measured capabilities on the runner', async () => {
        const { runner } = makeFakeRunner({
            capabilities: { execSupported: true, isolationSupported: true },
        })
        expect(probeRunnerDevSessionCapability(runner)).toEqual({
            supported: true,
            reason: null,
            execSupported: true,
            isolationSupported: true,
        })
        const shape = createDevSessionRunnerProbeShape(runner)
        expect((await Effect.runPromise(shape.probe())).supported).toBe(true)
    })

    it('defaults to false when the runner reports no capabilities (every runner today)', async () => {
        const { runner } = makeFakeRunner()
        const probe = probeRunnerDevSessionCapability(runner)
        expect(probe.supported).toBe(false)
        expect(probe.execSupported).toBe(false)
        expect(probe.isolationSupported).toBe(false)
        expect(probe.reason).toContain('missing fact')
        expect(probe.reason).toContain('execSupported')

        const shape = createDevSessionRunnerProbeShape(runner)
        expect((await Effect.runPromise(shape.probe())).supported).toBe(false)
    })

    it('honours explicit false facts and a missing runner', () => {
        const { runner } = makeFakeRunner({
            capabilities: {
                execSupported: false,
                isolationSupported: true,
            },
        })
        const probe = probeRunnerDevSessionCapability(runner)
        expect(probe.supported).toBe(false)
        expect(probe.reason).toContain('execSupported=false')

        for (const missing of [null, undefined] as const) {
            const absent = probeRunnerDevSessionCapability(missing)
            expect(absent.supported).toBe(false)
            expect(absent.reason).toContain('No runtime runner')
        }
    })

    it('selector variant resolves the runner on every probe', async () => {
        const capable = makeFakeRunner({
            capabilities: { execSupported: true, isolationSupported: true },
        }).runner
        const incapable = makeFakeRunner().runner
        let selected: DeploymentRuntimeRunner | null = incapable
        const shape = createSelectedDevSessionRunnerProbeShape(() => selected)

        expect((await Effect.runPromise(shape.probe())).supported).toBe(false)
        selected = capable
        expect((await Effect.runPromise(shape.probe())).supported).toBe(true)
        selected = null
        expect((await Effect.runPromise(shape.probe())).supported).toBe(false)
    })
})

describe('assertCanDeployBeforeDispatch', () => {
    // The fake service answers assertCanDeploy itself, so the port
    // requirements its declared effect carries are provided as dummies.
    function provideFakeDevSessions<A>(
        effect: Effect.Effect<A, unknown, unknown>,
        fake: unknown
    ): Effect.Effect<A, unknown> {
        return (effect as Effect.Effect<A, unknown>).pipe(
            Effect.provideService(DevSessionsService, fake as never),
            Effect.provideService(DevSessionRepositoryPort, {} as never),
            Effect.provideService(
                DevSessionWorkloadProvisionerPort,
                {} as never
            ),
            Effect.provideService(DevSessionServiceResolverPort, {} as never),
            Effect.provideService(DevSessionRunnerProbePort, {} as never),
            Effect.provideService(DevSessionClockPort, {} as never),
            Effect.provideService(DevSessionIdPort, {} as never),
            Effect.provideService(DevSessionTokenGeneratorPort, {} as never),
            Effect.provideService(DevSessionAccessPort, {} as never)
        )
    }

    function dispatchEffect(dispatched: string[]) {
        return Effect.gen(function* () {
            yield* assertCanDeployBeforeDispatch(SERVICE_ID, 'production')
            dispatched.push('dispatch')
        })
    }

    it('propagates an assertCanDeploy refusal and never reaches dispatch', async () => {
        const dispatched: string[] = []
        const fake = {
            assertCanDeploy: (_serviceId: string, environment: string) =>
                Effect.fail(
                    new DevSessionRefused({
                        code: 'environment_not_found',
                        reason: `Environment '${environment}' has no capability row for service '${SERVICE_ID}'.`,
                    })
                ),
        }

        const exit = await Effect.runPromiseExit(
            provideFakeDevSessions(dispatchEffect(dispatched), fake)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = Cause.squash(exit.cause)
            expect(error).toBeInstanceOf(DevSessionRefused)
            expect((error as DevSessionRefused).code).toBe(
                'environment_not_found'
            )
        }
        expect(dispatched).toEqual([])
    })

    it('reaches dispatch when assertCanDeploy allows the deployment', async () => {
        const dispatched: string[] = []
        const fake = {
            assertCanDeploy: () =>
                Effect.succeed({
                    serviceId: SERVICE_ID,
                    environment: 'production',
                    kind: 'standard',
                    enabled: true,
                    allowDeployment: true,
                    allowPreview: false,
                    allowDevSession: false,
                    enabledBy: 'admin-1',
                    enabledAt: T0.toISOString(),
                    updatedBy: 'admin-1',
                    updatedAt: T0.toISOString(),
                }),
        }

        await Effect.runPromise(
            provideFakeDevSessions(dispatchEffect(dispatched), fake)
        )

        expect(dispatched).toEqual(['dispatch'])
    })
})

describe('service integration through the real provisioner and probe bindings', () => {
    function capabilityRow(): ServiceEnvironmentCapability {
        return {
            serviceId: SERVICE_ID,
            environment: 'development',
            kind: 'development',
            enabled: true,
            allowDeployment: false,
            allowPreview: true,
            allowDevSession: true,
            enabledBy: 'admin-1',
            enabledAt: T0,
            updatedBy: 'admin-1',
            updatedAt: T0,
        }
    }

    function makeHarness(runner: DeploymentRuntimeRunner) {
        const repository = new InMemoryDevSessionRepository()
        repository.capabilities.set(
            `${SERVICE_ID}::development`,
            capabilityRow()
        )
        let idCounter = 0
        let tokenCounter = 0
        const provisioner = createRunnerDevSessionProvisioner({
            runner,
            readLogTail: () => Effect.succeed(['dev boot ok']),
        })
        const probe = createDevSessionRunnerProbeShape(runner)
        const service = new DevSessionsService.live()
        const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
            (effect as Effect.Effect<A, E>).pipe(
                Effect.provideService(
                    DevSessionRepositoryPort,
                    repository as unknown as DevSessionRepositoryPort['Service']
                ),
                Effect.provideService(
                    DevSessionWorkloadProvisionerPort,
                    provisioner as unknown as DevSessionWorkloadProvisionerPort['Service']
                ),
                Effect.provideService(DevSessionServiceResolverPort, {
                    resolveService: () =>
                        Effect.succeed({
                            projectId: 'project-1',
                            baseImageTag: 'ghcr.io/acme/api',
                        }),
                } as unknown as DevSessionServiceResolverPort['Service']),
                Effect.provideService(
                    DevSessionRunnerProbePort,
                    probe as unknown as DevSessionRunnerProbePort['Service']
                ),
                Effect.provideService(DevSessionClockPort, {
                    now: () => Effect.succeed(T0),
                } as unknown as DevSessionClockPort['Service']),
                Effect.provideService(DevSessionIdPort, {
                    newId: () => Effect.succeed(`id-${(idCounter += 1)}`),
                } as unknown as DevSessionIdPort['Service']),
                Effect.provideService(DevSessionTokenGeneratorPort, {
                    generate: () => {
                        tokenCounter += 1
                        return Effect.succeed({
                            token: `token-${tokenCounter}`,
                            tokenId: `tok-${tokenCounter}`,
                        })
                    },
                } as unknown as DevSessionTokenGeneratorPort['Service']),
                Effect.provideService(
                    DevSessionAccessPort,
                    allowAllDevSessionAccess as unknown as DevSessionAccessPort['Service']
                )
            )
        return {
            service,
            repository,
            run: <A, E>(effect: Effect.Effect<A, E, unknown>): Promise<A> =>
                Effect.runPromise(provide(effect)),
            exit: <A, E>(
                effect: Effect.Effect<A, E, unknown>
            ): Promise<Exit.Exit<A, E>> =>
                Effect.runPromise(Effect.exit(provide(effect))),
        }
    }

    it('start provisions through the fake runner and returns the mapped workloadRef and logs', async () => {
        const { runner, calls } = makeFakeRunner({
            capabilities: { execSupported: true, isolationSupported: true },
        })
        const h = makeHarness(runner)

        const answer = await h.run(
            h.service.start({ serviceId: SERVICE_ID, actor: 'user-1' })
        )

        expect(answer.alreadyRunning).toBe(false)
        expect(answer.token).toBe('token-1')
        expect(answer.session.state).toBe('running')
        expect(answer.session.workloadRef).toBe('container-123')
        expect(answer.session.logTail).toEqual(['dev boot ok'])
        expect(answer.session.imageTag).toBe(
            `ghcr.io/acme/api-dev-${answer.session.environmentSuffix}`
        )
        expect(calls).toHaveLength(1)
        expect(calls[0]?.artifact.containerImage).toBe(answer.session.imageTag)
        expect(calls[0]?.deployment.environment).toBe(
            answer.session.environmentSuffix
        )
        expect(calls[0]?.deployment.network?.egress.mode).toBe('none')
    })

    it('start refuses dev_sessions_unsupported and never calls the runner when it reports no facts', async () => {
        const { runner, calls } = makeFakeRunner()
        const h = makeHarness(runner)

        const exit = await h.exit(
            h.service.start({ serviceId: SERVICE_ID, actor: 'user-1' })
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = Cause.squash(exit.cause)
            expect(error).toBeInstanceOf(DevSessionRefused)
            expect((error as DevSessionRefused).code).toBe(
                'dev_sessions_unsupported'
            )
            expect((error as DevSessionRefused).reason).toContain(
                'missing fact'
            )
        }
        expect(calls).toHaveLength(0)
        expect(h.repository.sessions.size).toBe(0)
    })
})
