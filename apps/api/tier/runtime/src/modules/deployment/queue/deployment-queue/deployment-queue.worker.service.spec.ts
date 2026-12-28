import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { Cause, Context, Deferred, Effect, Exit, Fiber, Queue, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BadRequestError } from '@n0safe-labs/errors'

import type { DeploymentQueueJob } from '@deployer/contracts-entities'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { GitServiceShape } from '@deployer/shared/core/modules/git/services/git.service'
import { GitService } from '@deployer/shared/core/modules/git/services/git.service'

import { BuilderGitPort } from '../../builders/builders.ports'
import { DeploymentArtifactBuilder } from '../../builders/deployment-artifact-builder/deployment-artifact-builder.service'
import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import { PROJECT_CONCURRENCY_ENV } from '../deployment-queue-concurrency/deployment-queue-concurrency'
import { DeploymentJobConflict } from '../deployment-job-ledger/deployment-job-ledger'
import {
    DeploymentQueueWorker,
    isLostLease,
    type DeploymentQueueWorkerShape,
} from './deployment-queue.worker.service'

describe('DeploymentQueueWorker (typed, Bull-free)', () => {
    const claimedJob = {
        id: 'queue-job-1',
        idempotencyKey: 'deploy:job:1',
        lockToken: 'lock-token-1',
    }

    let deploymentService: {
        claimQueueJobByIdempotencyKey: ReturnType<typeof vi.fn>
        heartbeatQueueJob: ReturnType<typeof vi.fn>
        completeQueueJob: ReturnType<typeof vi.fn>
        failQueueJob: ReturnType<typeof vi.fn>
    }
    let deploymentArtifactBuilderService: {
        buildContainerizedArtifact: ReturnType<
            typeof vi.fn<(input: any) => Effect.Effect<string | null, unknown>>
        >
    }
    let deploymentRepository: {
        insertLog: ReturnType<typeof vi.fn>
        findById: ReturnType<typeof vi.fn>
    }
    let queueLifecycle: {
        jobQueued: Stream.Stream<DeploymentQueueJob>
        jobCancelled: Stream.Stream<DeploymentQueueJob>
    }
    let deploymentEvents: { emit: ReturnType<typeof vi.fn> }
    let worker: DeploymentQueueWorkerShape

    /** The builder the jobs run against: the Effect-returning mock. */
    const builder = () => ({
        buildContainerizedArtifact: (input: unknown) =>
            deploymentArtifactBuilderService.buildContainerizedArtifact(
                input
            ) as Effect.Effect<string | null, unknown>,
    })
    const builderContext = (extra?: Context.Context<never>) => {
        const base = Context.make(DeploymentArtifactBuilder, builder()).pipe(
            Context.add(DeploymentRepositoryPort, deploymentRepository as never),
            Context.add(DatabasePort, { db: {} } as never)
        )
        return extra === undefined ? base : Context.merge(base, extra)
    }

    /** Runs a worker program with the fake builder; a failure is thrown as the original error. */
    const run = async <A>(
        effect: Effect.Effect<A, unknown, DeploymentArtifactBuilder>
    ): Promise<A> => {
        const exit = await Effect.runPromiseExit(
            Effect.provide(effect, builderContext())
        )
        if (Exit.isFailure(exit)) throw Cause.squash(exit.cause)
        return exit.value
    }

    /** The same, with Effect's clock replaced by `TestClock`: sleeps are test-controlled. */
    const runWithClock = async <A>(
        effect: Effect.Effect<A, unknown, DeploymentArtifactBuilder>
    ): Promise<A> => {
        const exit = await Effect.runPromiseExit(
            Effect.provide(
                Effect.provide(effect, TestClock.layer()),
                builderContext()
            )
        )
        if (Exit.isFailure(exit)) throw Cause.squash(exit.cause)
        return exit.value
    }

    const makeWorker = (
        extra: { heartbeatEveryMs?: number } = {},
        context?: Context.Context<never>
    ) =>
        new DeploymentQueueWorker.live(
            deploymentService as never,
            queueLifecycle,
            {
                context: () =>
                    Promise.resolve(builderContext(context) as never),
            },
            deploymentEvents as never,
            extra.heartbeatEveryMs === undefined
                ? {}
                : { heartbeatEveryMs: extra.heartbeatEveryMs }
        )

    beforeEach(() => {
        // Effect's scheduler and sleeps run on real timers; the heartbeat cadence is shortened per test instead.
        deploymentService = {
            claimQueueJobByIdempotencyKey: vi.fn(() =>
                Effect.succeed(null)
            ),
            heartbeatQueueJob: vi.fn(() =>
                Effect.succeed({ acknowledged: true })
            ),
            completeQueueJob: vi.fn(() =>
                Effect.succeed({ updated: true })
            ),
            failQueueJob: vi.fn(() => Effect.succeed(undefined)),
        }
        deploymentArtifactBuilderService = {
            buildContainerizedArtifact: vi.fn<
                (input: any) => Effect.Effect<string | null, unknown>
            >(() => Effect.succeed(null)),
        }
        deploymentRepository = {
            // Mirrors the real repository: the inserted row is the payload of the `logAppended` event.
            insertLog: vi.fn(
                (deploymentId: string, entry: Record<string, unknown>) =>
                    Effect.succeed({
                        id: 'log-1',
                        deploymentId,
                        ...entry,
                    })
            ),
            // DEPLOY-040: a row is looked up to decide whether the workspace may go; absent in most tests,
            // which is the "not terminal, keep it" answer the guard needs.
            findById: vi.fn(() => Effect.succeed(null)),
        }
        queueLifecycle = {
            jobQueued: Stream.empty,
            jobCancelled: Stream.empty,
        }
        deploymentEvents = { emit: vi.fn() }
        worker = makeWorker()
    })

    afterEach(() => {
        vi.clearAllMocks()
    })

    it('claims the matching lifecycle job by idempotency key and completes it', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )

        await run(
            worker.processQueueJob(createQueueJob('job-1', 'deploy:job:1'))
        )

        expect(
            deploymentService.claimQueueJobByIdempotencyKey
        ).toHaveBeenCalledWith(
            'deploy:job:1',
            expect.objectContaining({
                limit: 1,
                leaseDurationSec: 60,
                types: ['deploy'],
            })
        )
        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                lockToken: 'lock-token-1',
                result: expect.objectContaining({
                    queueSource: 'typed-worker',
                    jobType: 'deploy',
                    runtimeRunner: 'docker',
                }),
            })
        )
    })

    it('does nothing when no lifecycle job matches the typed delivery', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(null)
        )

        await run(
            worker.processQueueJob(createQueueJob('job-2', 'deploy:job:2'))
        )

        expect(deploymentService.completeQueueJob).not.toHaveBeenCalled()
        expect(deploymentService.failQueueJob).not.toHaveBeenCalled()
        expect(deploymentService.heartbeatQueueJob).not.toHaveBeenCalled()
    })

    it('sends heartbeats while the lifecycle job is still running', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )

        const completion = Effect.runSync(
            Deferred.make<{ updated: boolean }>()
        )
        const resolveCompletion = () => {
            Effect.runSync(Deferred.succeed(completion, { updated: true }))
        }
        deploymentService.completeQueueJob.mockReturnValue(
            Deferred.await(completion)
        )

        worker = makeWorker({ heartbeatEveryMs: 20 })

        await runWithClock(
            Effect.gen(function* () {
                const processing = yield* Effect.forkChild(
                    worker.processQueueJob(
                        createQueueJob('job-3', 'deploy:job:1')
                    )
                )
                // Let the job fiber claim, start the build/heartbeat, and register
                // its sleeps before the clock moves.
                yield* Effect.yieldNow
                yield* TestClock.adjust('120 millis')

                expect(
                    deploymentService.heartbeatQueueJob
                ).toHaveBeenCalledWith(
                    'queue-job-1',
                    expect.objectContaining({
                        lockToken: 'lock-token-1',
                        extendLeaseSec: 60,
                    })
                )

                resolveCompletion?.()
                yield* Fiber.join(processing)
            })
        )
    })

    it('fails the lifecycle job when completion throws', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        deploymentService.completeQueueJob.mockReturnValue(
            Effect.fail(new Error('runtime exploded'))
        )

        await expect(
            run(
                worker.processQueueJob(
                    createQueueJob('job-4', 'deploy:job:1') as never
                )
            )
        ).rejects.toThrow('runtime exploded')

        expect(deploymentService.failQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                lockToken: 'lock-token-1',
                error: 'runtime exploded',
                retryable: true,
            })
        )
    })

    it('marks permanent configuration errors as NON-retryable (W-Queue Q5)', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        deploymentService.completeQueueJob.mockReturnValue(
            Effect.fail(
                new BadRequestError(
                    'Builder image missing required build label'
                )
            )
        )

        await expect(
            run(
                worker.processQueueJob(
                    createQueueJob('job-q5', 'deploy:job:1') as never
                )
            )
        ).rejects.toThrow('Builder image missing')

        expect(deploymentService.failQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                error: 'Builder image missing required build label',
                retryable: false,
            })
        )
    })

    it('re-queues a transient failure with the policy backoff, not a fixed 5 s (DEPLOY-020)', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        deploymentService.completeQueueJob.mockReturnValue(
            Effect.fail({
                code: 'ECONNRESET',
                message: 'socket hang up',
            })
        )

        await expect(
            run(
                worker.processQueueJob(
                    createQueueJob('job-backoff', 'deploy:job:1') as never
                )
            )
        ).rejects.toMatchObject({ code: 'ECONNRESET' })

        const [, failInput] = deploymentService.failQueueJob.mock.calls[0] ?? []
        expect(failInput).toMatchObject({ retryable: true })
        // The first retry waits the deploy policy's initial backoff (1 s +/- 20%), so the job is
        // claimable again on the policy's schedule instead of the old fixed delay.
        const retryDelayMs =
            new Date(String(failInput.retryAt)).getTime() - Date.now()
        expect(retryDelayMs).toBeGreaterThan(0)
        expect(retryDelayMs).toBeLessThanOrEqual(1_200)
    })

    it('forwards storageBinding from the typed payload context into completion result', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-5', 'deploy:job:1', {
                    context: {
                        storageBinding: {
                            storageType: 'volume',
                            autoRedeployOnUpdate: true,
                            updateStrategy: 'auto_redeploy',
                            mountPath: '/workspace/storage',
                            metadata: {
                                volumeName: 'deployer-test-volume',
                                driver: 'local',
                            },
                        },
                    },
                })
            )
        )

        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                lockToken: 'lock-token-1',
                result: expect.objectContaining({
                    storageBinding: expect.objectContaining({
                        storageType: 'volume',
                        mountPath: '/workspace/storage',
                        updateStrategy: 'auto_redeploy',
                    }),
                }),
            })
        )
    })

    it('forwards runtime runner and typed options from source checkout context', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-6', 'deploy:job:1', {
                    context: {
                        sourceCheckout: {
                            provider: 'custom',
                            containerImage: 'ghcr.io/acme/api:latest',
                            runtimeRunner: 'buildpack',
                            runtimeRunnerOptions: {
                                runner: 'buildpack',
                                memoryLimitBytes: 1024 * 1024 * 1024,
                                healthCheckMaxRetries: 6,
                                healthCheckRetryIntervalMs: 500,
                                buildpack: {
                                    memoryLimitBytes: 768 * 1024 * 1024,
                                    builder:
                                        'paketo-buildpacks/builder-jammy-base',
                                },
                            },
                        },
                    },
                })
            )
        )

        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                result: expect.objectContaining({
                    runtimeRunner: 'buildpack',
                    runtimeRunnerOptions: expect.objectContaining({
                        memoryLimitBytes: 1024 * 1024 * 1024,
                        healthCheckMaxRetries: 6,
                        healthCheckRetryIntervalMs: 500,
                        buildpack: {
                            memoryLimitBytes: 768 * 1024 * 1024,
                            builder: 'paketo-buildpacks/builder-jammy-base',
                        },
                    }),
                }),
            })
        )
    })

    it('hydrates runtime runner network mode from runtime configuration when absent from source options', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-6b', 'deploy:job:1', {
                    context: {
                        sourceCheckout: {
                            provider: 'custom',
                            containerImage: 'ghcr.io/acme/api:latest',
                            runtimeRunner: 'docker',
                        },
                        runtimeConfiguration: {
                            environmentDomains: {
                                network: {
                                    DEPLOYER_NETWORK_MODE: 'bridge',
                                },
                            },
                        },
                    },
                })
            )
        )

        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                result: expect.objectContaining({
                    runtimeRunnerOptions: expect.objectContaining({
                        networkMode: 'bridge',
                    }),
                }),
            })
        )
    })

    it('keeps runtime environment values out of the job result (DEPLOY-023)', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-6c', 'deploy:job:1', {
                    context: {
                        sourceCheckout: {
                            provider: 'custom',
                            containerImage: 'ghcr.io/acme/api:latest',
                            runtimeRunner: 'docker',
                        },
                        runtimeConfiguration: {
                            environment: {
                                NODE_ENV: 'production',
                                API_URL: 'https://api.example.test',
                            },
                        },
                    },
                })
            )
        )

        const completion: unknown =
            deploymentService.completeQueueJob.mock.calls[0]?.[1]
        const result = (
            completion as { result?: Record<string, unknown> } | undefined
        )?.result
        // The result is persisted on the queue row (`metadata.result`); it must carry no value.
        expect(result).toBeDefined()
        expect(result).not.toHaveProperty('runtimeEnvironmentVariables')
        expect(JSON.stringify(result)).not.toContain('https://api.example.test')
    })

    it('retries build phase according to execution plan build health policy', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-upload-retry-build-')
        )
        deploymentArtifactBuilderService.buildContainerizedArtifact
            .mockReturnValueOnce(Effect.fail(new Error('build attempt 1 failed')))
            .mockReturnValueOnce(Effect.fail(new Error('build attempt 2 failed')))
            .mockReturnValueOnce(
                Effect.succeed(
                    'deployer/service-job-10:deployment-job-10-dockerfile'
                )
            )

        const processing = run(
            worker.processQueueJob(
                createQueueJob('job-10', 'deploy:job:1', {
                    context: {
                        sourceCheckout: {
                            provider: 'upload',
                            uploadId: 'upload-10',
                            uploadPath: uploadDir,
                        },
                        executionPlan: {
                            builder: 'dockerfile',
                            healthChecks: {
                                build: {
                                    maxRetries: 3,
                                    retryIntervalMs: 100,
                                },
                            },
                        },
                    },
                })
            )
        )

        await processing

        expect(
            deploymentArtifactBuilderService.buildContainerizedArtifact
        ).toHaveBeenCalledTimes(3)
        expect(deploymentService.completeQueueJob).toHaveBeenCalled()
        expect(deploymentService.failQueueJob).not.toHaveBeenCalled()
    })

    it('fails queue job when build health policy retries are exhausted', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-upload-retry-fail-')
        )
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockReturnValue(
            Effect.fail(new Error('build failed permanently'))
        )

        const processing = run(
            worker.processQueueJob(
                createQueueJob('job-11', 'deploy:job:1', {
                    context: {
                        sourceCheckout: {
                            provider: 'upload',
                            uploadId: 'upload-11',
                            uploadPath: uploadDir,
                        },
                        executionPlan: {
                            builder: 'dockerfile',
                            healthChecks: {
                                build: {
                                    maxRetries: 2,
                                    retryIntervalMs: 100,
                                },
                            },
                        },
                    },
                })
            )
        )

        const rejectionAssertion = expect(processing).rejects.toThrow(
            'build failed permanently'
        )

        await rejectionAssertion
        expect(
            deploymentArtifactBuilderService.buildContainerizedArtifact
        ).toHaveBeenCalledTimes(2)
        expect(deploymentService.failQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                error: 'build failed permanently',
                retryable: true,
            })
        )
    })

    it('forwards container image and container name from source checkout context', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockReturnValue(
            Effect.succeed('ghcr.io/acme/web:sha-123')
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-7', 'deploy:job:1', {
                    context: {
                        sourceCheckout: {
                            provider: 'upload',
                            uploadId: 'upload-1',
                            containerImage: 'ghcr.io/acme/web:sha-123',
                            containerName: 'web-runtime-1',
                            runtimeRunner: 'dockerfile',
                        },
                    },
                })
            )
        )

        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                result: expect.objectContaining({
                    runtimeRunner: 'dockerfile',
                    containerImage: 'ghcr.io/acme/web:sha-123',
                    containerName: 'web-runtime-1',
                }),
            })
        )
    })

    it('prefers execution plan runner/options over provider checkout hints', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        const uploadDir = mkdtempSync(path.join('/tmp', 'deployer-upload-'))
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockReturnValue(
            Effect.succeed(
                'deployer/service-job-8:deployment-job-8-nixpacks'
            )
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-8', 'deploy:job:1', {
                    context: {
                        sourceCheckout: {
                            provider: 'upload',
                            uploadId: 'upload-1',
                            uploadPath: uploadDir,
                            runtimeRunner: 'dockerfile',
                            runtimeRunnerOptions: {
                                runner: 'dockerfile',
                                healthCheckMaxRetries: 2,
                                healthCheckRetryIntervalMs: 100,
                            },
                        },
                        executionPlan: {
                            builder: 'nixpacks',
                            runner: 'buildpack',
                            runtimeRunnerOptions: {
                                runner: 'buildpack',
                                memoryLimitBytes: 1024,
                            },
                            healthChecks: {
                                build: {
                                    maxRetries: 3,
                                    retryIntervalMs: 600,
                                },
                                deploy: {
                                    maxRetries: 4,
                                    retryIntervalMs: 900,
                                },
                                runtime: {
                                    maxRetries: 9,
                                    retryIntervalMs: 750,
                                },
                            },
                        },
                    },
                })
            )
        )

        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                result: expect.objectContaining({
                    runtimeRunner: 'buildpack',
                    buildRunner: 'nixpacks',
                    runtimeRunnerOptions: expect.objectContaining({
                        memoryLimitBytes: 1024,
                    }),
                    containerImage: expect.stringContaining('deployer/'),
                    buildHealthCheckMaxRetries: 3,
                    buildHealthCheckRetryIntervalMs: 600,
                    deployHealthCheckMaxRetries: 4,
                    deployHealthCheckRetryIntervalMs: 900,
                    healthCheckMaxRetries: 9,
                    healthCheckRetryIntervalMs: 750,
                }),
            })
        )
        expect(
            deploymentArtifactBuilderService.buildContainerizedArtifact
        ).toHaveBeenCalledWith(
            expect.objectContaining({
                builder: 'nixpacks',
                fallbackContainerImage: null,
            })
        )
    })

    it('forwards custom build/run commands and cli policy from execution plan', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-upload-custom-')
        )
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockReturnValue(
            Effect.succeed(
                'deployer/service-job-9:deployment-job-9-buildpack'
            )
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-9', 'deploy:job:1', {
                    context: {
                        sourceCheckout: {
                            provider: 'upload',
                            uploadId: 'upload-9',
                            uploadPath: uploadDir,
                        },
                        executionPlan: {
                            builder: 'buildpack',
                            runner: 'docker',
                            customCommands: {
                                cli: {
                                    node: true,
                                    npm: true,
                                    bun: false,
                                },
                                buildCommand: 'npm ci && npm run build',
                                runCommand: 'node dist/server.js',
                            },
                            buildArgs: { PUBLIC_FLAG: '1' },
                            buildSecrets: { NPM_TOKEN: 's3cret-value' },
                        },
                    },
                })
            )
        )

        expect(
            deploymentArtifactBuilderService.buildContainerizedArtifact
        ).toHaveBeenCalledWith(
            expect.objectContaining({
                customCommands: expect.objectContaining({
                    buildCommand: 'npm ci && npm run build',
                    runCommand: 'node dist/server.js',
                    cli: expect.objectContaining({
                        node: true,
                        npm: true,
                        bun: false,
                    }),
                }),
                // DEPLOY-048: build inputs survive the payload hop into the builder.
                buildArgs: { PUBLIC_FLAG: '1' },
                buildSecrets: { NPM_TOKEN: 's3cret-value' },
            })
        )

        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                result: expect.objectContaining({
                    customRunCommand: 'node dist/server.js',
                }),
            })
        )
    })

    /** Build a TYPED job payload (the Zod-shaped DeploymentQueueJob), no Bull. */
    it('runs a replay by asking the executor to replay, with no builder work at all', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-replay', 'deploy:job:1', {
                    context: {
                        replay: true,
                        replayOf: 'deploy-source',
                    },
                })
            )
        )

        expect(
            deploymentArtifactBuilderService.buildContainerizedArtifact
        ).not.toHaveBeenCalled()
        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                result: expect.objectContaining({
                    queueSource: 'typed-worker',
                    jobType: 'deploy',
                    replay: true,
                    replayOf: 'deploy-source',
                }),
            })
        )
        expect(deploymentService.failQueueJob).not.toHaveBeenCalled()
    })

    it('treats a typed ledger conflict as a lost lease and never records success', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        deploymentService.completeQueueJob.mockReturnValue(
            Effect.fail(
                new DeploymentJobConflict(
                    'Queue job is no longer held; the result was not recorded'
                )
            )
        )

        await run(
            worker.processQueueJob(createQueueJob('job-stale', 'deploy:job:1'))
        )

        expect(deploymentService.completeQueueJob).toHaveBeenCalled()
        expect(deploymentService.failQueueJob).not.toHaveBeenCalled()
    })

    it('recognizes the typed ledger conflict as a lost lease (pure)', () => {
        expect(isLostLease(new DeploymentJobConflict('stale'))).toBe(true)
    })

    it('runs a rollback job without a build; the executor in completeQueueJob does the revert (DEPLOY-074)', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-rollback', 'rollback:job:1', {
                    type: 'rollback',
                    context: {
                        targetDeploymentId: 'deploy-2',
                        rollbackId: 'rb-1',
                        fromDeploymentId: 'deploy-1',
                    },
                })
            )
        )

        // A rollback redeploys the target's image; it must never re-run a build.
        expect(
            deploymentArtifactBuilderService.buildContainerizedArtifact
        ).not.toHaveBeenCalled()
        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                result: expect.objectContaining({ rollback: true }),
            })
        )
        expect(deploymentService.failQueueJob).not.toHaveBeenCalled()
    })

    it('persists build output lines into the deployment logs (DEPLOY-044)', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        // The builder is an Effect port; its progress callback is synchronous.
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockImplementation(
            (input: { onProgressLine?: (line: string) => void }) => {
                input.onProgressLine?.(
                    '#1 [internal] load build definition from Dockerfile'
                )
                input.onProgressLine?.('npm ERR! token=super-secret-value')
                return Effect.succeed('deployer/service:tag')
            }
        )

        await run(
            worker.processQueueJob(
                createQueueJob('job-build-log', 'deploy:job:1', {
                    context: {
                        sourceCheckout: {
                            provider: 'custom',
                            containerImage: 'ghcr.io/acme/api:latest',
                        },
                        runtimeConfiguration: {
                            environment: {
                                API_TOKEN: 'super-secret-value',
                            },
                        },
                    },
                })
            )
        )

        expect(deploymentRepository.insertLog).toHaveBeenCalled()
        const [deploymentId, log] =
            deploymentRepository.insertLog.mock.calls[0] ?? []
        expect(deploymentId).toBe('deployment-job-build-log')
        expect(log).toMatchObject({
            phase: 'building',
            step: 'build_output',
            stage: 'build',
            metadata: expect.objectContaining({ stream: 'build' }),
        })
        expect(log.message).toContain('load build definition')
        expect(log.message).not.toContain('super-secret-value')
        // The row is also published, so the live log panel sees builder output while the build runs.
        expect(deploymentEvents.emit).toHaveBeenCalledWith(
            'logAppended',
            { deploymentId: 'deployment-job-build-log' },
            expect.objectContaining({
                deploymentId: 'deployment-job-build-log',
                step: 'build_output',
            })
        )
    })

    function createQueueJob(
        id: string,
        idempotencyKey: string,
        overrides?: {
            context?: Record<string, unknown>
            type?: DeploymentQueueJob['type']
            /** The deployment row this job acts on; `GitService` names its checkout `deployment-<deploymentId>`. */
            deploymentId?: string
        }
    ): DeploymentQueueJob {
        return {
            id,
            type: overrides?.type ?? 'deploy',
            status: 'queued',
            idempotencyKey,
            workerId: null,
            lockToken: null,
            payload: {
                deploymentId: overrides?.deploymentId ?? `deployment-${id}`,
                serviceId: `service-${id}`,
                projectId: 'proj-1',
                environment: 'production',
                context: overrides?.context ?? {},
            },
            attempts: 0,
            maxAttempts: 5,
            availableAt: '2026-01-01T00:00:00.000Z',
            lastHeartbeatAt: null,
            leaseExpiresAt: null,
            connectivityStatus: null,
            startedAt: null,
            completedAt: null,
            lastError: null,
            metadata: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        }
    }

    it('cancelling the job aborts the build it is running and writes no completion or failure', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
            Effect.succeed(claimedJob)
        )
        let aborted = false
        const buildStarted = Effect.runSync(Deferred.make<void>())
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockImplementation(
            () =>
                Effect.callback<string | null, unknown>(() => {
                    Effect.runSync(Deferred.succeed(buildStarted, undefined))
                    return Effect.sync(() => {
                        aborted = true
                    })
                })
        )

        const processing = run(
            worker.processQueueJob(
                createQueueJob('job-cancel', 'deploy:job:1', {
                    context: { executionPlan: { builder: 'dockerfile' } },
                })
            )
        )
        await Effect.runPromise(Deferred.await(buildStarted))

        expect(await run(worker.cancelRunningJob('queue-job-1'))).toBe(true)
        await processing

        expect(aborted).toBe(true)
        expect(deploymentService.completeQueueJob).not.toHaveBeenCalled()
        expect(deploymentService.failQueueJob).not.toHaveBeenCalled()
        expect(await run(worker.cancelRunningJob('queue-job-1'))).toBe(false)
    })

    describe('workspace cleanup (DEPLOY-040)', () => {
        const workspaceRoot = () =>
            mkdtempSync(path.join('/tmp', 'deployer-workspace-'))

        /** A checkout directory exactly where `GitService` puts it, so the real removal is exercised. */
        const seedWorkspace = (root: string, deploymentId: string): string => {
            const workspace = path.join(root, `deployment-${deploymentId}`)
            mkdirSync(workspace, { recursive: true })
            writeFileSync(path.join(workspace, 'Dockerfile'), 'FROM scratch')
            return workspace
        }

        const gitContext = (root: string) =>
            Context.make(BuilderGitPort, new GitService.live(root))

        /**
         * The worker reads its collaborators from the host context, not from the effect it runs,
         * so the checkout port must be on the INSTANCE built for this test.
         */
        const workerWithGit = (context: Context.Context<never>) =>
            makeWorker({}, context)

        it('removes the workspace once the attempt reached a terminal status', async () => {
            const root = workspaceRoot()
            const workspace = seedWorkspace(root, 'job-cleanup')
            worker = workerWithGit(gitContext(root))
            deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
                Effect.succeed(claimedJob)
            )
            deploymentRepository.findById.mockReturnValue(
                Effect.succeed({
                    id: 'job-cleanup',
                    status: 'success',
                })
            )

            await run(
                worker.processQueueJob(
                    createQueueJob('job-cleanup', 'deploy:job:1', {
                        deploymentId: 'job-cleanup',
                    })
                )
            )

            expect(existsSync(workspace)).toBe(false)
        })

        it('keeps the workspace when the attempt is not terminal (lease lost, retry re-queued)', async () => {
            const root = workspaceRoot()
            const workspace = seedWorkspace(root, 'job-live')
            worker = workerWithGit(gitContext(root))
            deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
                Effect.succeed(claimedJob)
            )
            deploymentRepository.findById.mockReturnValue(
                Effect.succeed({
                    id: 'job-live',
                    status: 'building',
                })
            )

            await run(
                worker.processQueueJob(
                    createQueueJob('job-live', 'deploy:job:1', {
                        deploymentId: 'job-live',
                    })
                )
            )

            expect(existsSync(workspace)).toBe(true)
        })

        it('leaves the retry attempt workspace alone when the failed one is cleaned', async () => {
            const root = workspaceRoot()
            const failedWorkspace = seedWorkspace(root, 'job-prev')
            // A retry is a NEW deployment id, so its checkout lives beside the failed one, not on top of it.
            const retryWorkspace = seedWorkspace(root, 'job-next')
            worker = workerWithGit(gitContext(root))
            deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
                Effect.succeed(claimedJob)
            )
            deploymentRepository.findById.mockReturnValue(
                Effect.succeed({
                    id: 'job-prev',
                    status: 'failed',
                })
            )

            await run(
                worker.processQueueJob(
                    createQueueJob('job-prev', 'deploy:job:1', {
                        deploymentId: 'job-prev',
                    })
                )
            )

            expect(existsSync(failedWorkspace)).toBe(false)
            expect(existsSync(retryWorkspace)).toBe(true)
        })

        it('logs a cleanup failure instead of failing the deployment', async () => {
            const root = workspaceRoot()
            seedWorkspace(root, 'job-busy')
            const failingGit = {
                cleanupDeployment: () => Effect.die(new Error('disk busy')),
            } as unknown as GitServiceShape
            worker = workerWithGit(Context.make(BuilderGitPort, failingGit))
            deploymentService.claimQueueJobByIdempotencyKey.mockReturnValue(
                Effect.succeed(claimedJob)
            )
            deploymentRepository.findById.mockReturnValue(
                Effect.succeed({
                    id: 'job-busy',
                    status: 'success',
                })
            )

            await expect(
                run(
                    worker.processQueueJob(
                        createQueueJob('job-busy', 'deploy:job:1', {
                            deploymentId: 'job-busy',
                        })
                    )
                )
            ).resolves.toBeUndefined()

            expect(deploymentService.completeQueueJob).toHaveBeenCalled()
        })
    })

    describe('concurrency', () => {
        it('starts ONE build for a duplicate delivery of the same idempotency key', async () => {
            // The durable queue dedupes on the key; the second claim finds nothing to claim.
            let claims = 0
            deploymentService.claimQueueJobByIdempotencyKey.mockImplementation(
                () =>
                    Effect.succeed(claims++ === 0 ? claimedJob : null)
            )
            deploymentArtifactBuilderService.buildContainerizedArtifact.mockReturnValue(
                Effect.succeed('deployer/service:dup')
            )

            await Promise.all([
                run(
                    worker.processQueueJob(
                        createQueueJob('dup-a', 'deploy:dup:1')
                    )
                ),
                run(
                    worker.processQueueJob(
                        createQueueJob('dup-b', 'deploy:dup:1')
                    )
                ),
            ])

            expect(
                deploymentArtifactBuilderService.buildContainerizedArtifact
            ).toHaveBeenCalledTimes(1)
            expect(deploymentService.completeQueueJob).toHaveBeenCalledTimes(1)
            expect(deploymentService.failQueueJob).not.toHaveBeenCalled()
        })

        /** Delivers three jobs and reports the highest number of builds that were running at once. */
        const peakParallelBuilds = async (
            options: {
                concurrency?: number
                projectConcurrency?: number
                sameService?: boolean
            } = {}
        ): Promise<number> => {
            const jobs = Effect.runSync(Queue.unbounded<DeploymentQueueJob>())
            queueLifecycle = {
                jobQueued: Stream.fromQueue(jobs),
                jobCancelled: Stream.empty,
            }
            const previousConcurrency =
                process.env.DEPLOYMENT_WORKER_CONCURRENCY
            if (options.concurrency !== undefined) {
                process.env.DEPLOYMENT_WORKER_CONCURRENCY = String(
                    options.concurrency
                )
            }
            const previousProjectConcurrency =
                process.env[PROJECT_CONCURRENCY_ENV]
            if (options.projectConcurrency !== undefined) {
                process.env[PROJECT_CONCURRENCY_ENV] = String(
                    options.projectConcurrency
                )
            }
            const instance = makeWorker()
            let running = 0
            let peak = 0
            let started = 0
            let completed = 0

            const releases = Effect.runSync(Deferred.make<void>())
            const releaseBuilds = () => {
                Effect.runSync(Deferred.succeed(releases, undefined))
            }
            const expectedPeak =
                options.sameService === true
                    ? 1
                    : Math.min(
                          3,
                          options.concurrency ?? 1,
                          options.projectConcurrency ?? Number.POSITIVE_INFINITY
                      )
            const concurrentSlotFilled =
                Effect.runSync(Deferred.make<void>())
            const drained = Effect.runSync(Deferred.make<void>())

            deploymentService.claimQueueJobByIdempotencyKey.mockImplementation(
                (key: string) =>
                    Effect.succeed({
                        ...claimedJob,
                        id: key,
                        idempotencyKey: key,
                    })
            )
            deploymentArtifactBuilderService.buildContainerizedArtifact.mockImplementation(
                () =>
                    Effect.gen(function* () {
                        running += 1
                        peak = Math.max(peak, running)
                        started += 1
                        if (started === expectedPeak)
                            yield* Deferred.succeed(
                                concurrentSlotFilled,
                                undefined
                            )
                        yield* Deferred.await(releases)
                        running -= 1
                        completed += 1
                        if (completed === 3)
                            yield* Deferred.succeed(drained, undefined)
                        return null
                    })
            )
            const worker = Effect.runFork(instance.run())
            // The reader attaches on its first pull; offering before that would publish into nothing.
            await Effect.runPromise(Effect.yieldNow)
            for (const id of ['a', 'b', 'c']) {
                const job = createQueueJob(`job-${id}`, `key-${id}`)
                Queue.offerUnsafe(
                    jobs,
                    options.sameService === true
                        ? {
                              ...job,
                              payload: {
                                  ...job.payload,
                                  serviceId: 'service-shared',
                              },
                          }
                        : job
                )
            }

            // Every runnable build starts and blocks on `releases`; one macrotask
            // turn lets the worker's fibers reach their slots, so `peak` is the
            // concurrency the worker actually allowed.
            await Effect.runPromise(
                Deferred.await(concurrentSlotFilled)
            )
            await new Promise<void>((resolve) => setImmediate(resolve))
            const observedPeak = peak

            releaseBuilds()
            await Effect.runPromise(Deferred.await(drained))
            await Effect.runPromise(Fiber.interrupt(worker))
            if (previousConcurrency === undefined) {
                delete process.env.DEPLOYMENT_WORKER_CONCURRENCY
            } else {
                process.env.DEPLOYMENT_WORKER_CONCURRENCY = previousConcurrency
            }
            if (previousProjectConcurrency === undefined) {
                Reflect.deleteProperty(process.env, PROJECT_CONCURRENCY_ENV)
            } else {
                process.env[PROJECT_CONCURRENCY_ENV] =
                    previousProjectConcurrency
            }
            return observedPeak
        }

        it('runs one job at a time when the cap is one', async () => {
            expect(await peakParallelBuilds({ concurrency: 1 })).toBe(1)
        })

        it('runs independent services in parallel when the operator raises the cap', async () => {
            expect(await peakParallelBuilds({ concurrency: 2 })).toBe(2)
        })

        it('never runs two jobs of the SAME service at once, even above one slot', async () => {
            // Two deployments of one service race the same container, route and image tag: the
            // per-service permit is what makes a raised cap safe.
            expect(
                await peakParallelBuilds({
                    concurrency: 2,
                    sameService: true,
                })
            ).toBe(1)
        })

        it('caps ONE project even when the global cap is higher (worker-side safety net)', async () => {
            // The enqueue gate is the primary enforcement; older queue rows must still not make a
            // process run more than the project's limit.
            expect(
                await peakParallelBuilds({
                    concurrency: 2,
                    projectConcurrency: 1,
                })
            ).toBe(1)
        })
    })

    it('keeps its in-memory bookkeeping flat across many jobs (DEPLOY-022)', async () => {
        const jobs = Effect.runSync(Queue.unbounded<DeploymentQueueJob>())
        queueLifecycle = {
            jobQueued: Stream.fromQueue(jobs),
            jobCancelled: Stream.empty,
        }
        const instance = makeWorker()
        deploymentService.claimQueueJobByIdempotencyKey.mockImplementation(
            (key: string) =>
                Effect.succeed({
                    ...claimedJob,
                    id: key,
                    idempotencyKey: key,
                })
        )
        // Half the jobs fail, so the per-job failure map is exercised too.
        deploymentService.failQueueJob.mockReturnValue(
            Effect.succeed({
                transition: { job: { status: 'failed' } },
            })
        )
        let builds = 0
        const buildsDone = Effect.runSync(Deferred.make<void>())
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockImplementation(
            () => {
                builds += 1
                if (builds === 20)
                    Effect.runSync(
                        Deferred.succeed(buildsDone, undefined)
                    )
                return builds % 2 === 0
                    ? Effect.fail(new Error('build failed'))
                    : Effect.succeed(null)
            }
        )

        const fiber = Effect.runFork(instance.run())
        await Effect.runPromise(Effect.yieldNow)
        for (let index = 0; index < 20; index += 1) {
            const job = createQueueJob(
                `job-many-${String(index)}`,
                `key-many-${String(index)}`
            )
            Queue.offerUnsafe(jobs, {
                ...job,
                payload: { ...job.payload, serviceId: 'service-shared' },
            })
        }
        // The queue is drained when every delivery has run to completion.
        await Effect.runPromise(Deferred.await(buildsDone))
        await Effect.runPromise(Fiber.interrupt(fiber))

        const internals = instance as unknown as {
            failures: Map<string, unknown>
            scheduled: Set<string>
            keySlots: Map<string, unknown>
            projectSlots: Map<string, unknown>
        }
        expect(builds).toBe(20)
        // Nothing per-job survives: no parked failure, no scheduled id, and ONE permit each for the
        // one service and the one project.
        expect(internals.failures.size).toBe(0)
        expect(internals.scheduled.size).toBe(0)
        expect(internals.keySlots.size).toBe(1)
        expect(internals.projectSlots.size).toBe(1)
    })
})
