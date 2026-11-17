import { mkdtempSync } from 'node:fs'
import path from 'node:path'

import { Cause, Context, Effect, Exit, Fiber, Queue, Stream } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BadRequestError } from '@n0safe-labs/errors'

import type { DeploymentQueueJob } from '@deployer/contracts-entities'

import { DeploymentArtifactBuilder } from '../builders/deployment-artifact-builder.service'
import { DeploymentRepositoryPort } from '../deployment.ports'

import {
    DeploymentQueueWorker,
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
        buildContainerizedArtifact: ReturnType<typeof vi.fn>
    }
    let deploymentRepository: {
        insertLog: ReturnType<typeof vi.fn>
    }
    let queueLifecycle: {
        jobQueued: Stream.Stream<DeploymentQueueJob>
        jobCancelled: Stream.Stream<DeploymentQueueJob>
    }
    let worker: DeploymentQueueWorkerShape

    /** The builder the jobs run against: the promise-based mock, behind the Effect shape (its signal is the fiber's). */
    const builder = () => ({
        buildContainerizedArtifact: (input: unknown) =>
            Effect.tryPromise({
                try: (signal) =>
                    (
                        deploymentArtifactBuilderService.buildContainerizedArtifact as (
                            i: unknown
                        ) => Promise<string | null>
                    )({ ...(input as object), signal }),
                catch: (error: unknown) => error,
            }),
    })
    const builderContext = () =>
        Context.make(DeploymentArtifactBuilder, builder()).pipe(
            Context.add(DeploymentRepositoryPort, deploymentRepository as never)
        )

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

    const makeWorker = (extra: { heartbeatEveryMs?: number } = {}) =>
        new DeploymentQueueWorker.live(
            // The deployment service answers Effects; this suite fakes it with Promise spies and lifts them here.
            Object.fromEntries(
                Object.entries(deploymentService).map(([name, fn]) => [
                    name,
                    (...args: unknown[]) =>
                        Effect.tryPromise({
                            try: () =>
                                Promise.resolve(
                                    (fn as (...a: unknown[]) => unknown)(
                                        ...args
                                    )
                                ),
                            catch: (cause) => cause,
                        }),
                ])
            ) as never,
            queueLifecycle,
            {
                context: () => Promise.resolve(builderContext() as never),
            },
            extra.heartbeatEveryMs === undefined
                ? {}
                : { heartbeatEveryMs: extra.heartbeatEveryMs }
        )

    beforeEach(() => {
        // Effect's scheduler and sleeps run on real timers; the heartbeat cadence is shortened per test instead.
        deploymentService = {
            claimQueueJobByIdempotencyKey: vi.fn(),
            heartbeatQueueJob: vi.fn().mockReturnValue({ acknowledged: true }),
            completeQueueJob: vi.fn().mockResolvedValue({ updated: true }),
            failQueueJob: vi.fn(),
        }
        deploymentArtifactBuilderService = {
            buildContainerizedArtifact: vi.fn().mockResolvedValue(null),
        }
        deploymentRepository = {
            insertLog: vi.fn().mockResolvedValue(undefined),
        }
        queueLifecycle = {
            jobQueued: Stream.empty,
            jobCancelled: Stream.empty,
        }
        worker = makeWorker()
    })

    afterEach(() => {
        vi.clearAllMocks()
    })

    it('claims the matching lifecycle job by idempotency key and completes it', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(null)

        await run(
            worker.processQueueJob(createQueueJob('job-2', 'deploy:job:2'))
        )

        expect(deploymentService.completeQueueJob).not.toHaveBeenCalled()
        expect(deploymentService.failQueueJob).not.toHaveBeenCalled()
        expect(deploymentService.heartbeatQueueJob).not.toHaveBeenCalled()
    })

    it('sends heartbeats while the lifecycle job is still running', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )

        let resolveCompletion: (() => void) | undefined
        const completionPromise = new Promise<{ updated: boolean }>(
            (resolve) => {
                resolveCompletion = () => {
                    resolve({ updated: true })
                }
            }
        )
        deploymentService.completeQueueJob.mockReturnValue(completionPromise)

        worker = makeWorker({ heartbeatEveryMs: 20 })

        const processing = run(
            worker.processQueueJob(createQueueJob('job-3', 'deploy:job:1'))
        )

        await new Promise((resolve) => setTimeout(resolve, 120))

        expect(deploymentService.heartbeatQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                lockToken: 'lock-token-1',
                extendLeaseSec: 60,
            })
        )

        if (resolveCompletion) {
            resolveCompletion()
        }
        await processing
    })

    it('fails the lifecycle job when completion throws', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )
        deploymentService.completeQueueJob.mockRejectedValue(
            new Error('runtime exploded')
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )
        deploymentService.completeQueueJob.mockRejectedValue(
            new BadRequestError('Builder image missing required build label')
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

    it('forwards storageBinding from the typed payload context into completion result', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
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

    it('forwards runtime environment variables from runtime configuration context', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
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

        expect(deploymentService.completeQueueJob).toHaveBeenCalledWith(
            'queue-job-1',
            expect.objectContaining({
                result: expect.objectContaining({
                    runtimeEnvironmentVariables: {
                        NODE_ENV: 'production',
                        API_URL: 'https://api.example.test',
                    },
                }),
            })
        )
    })

    it('retries build phase according to execution plan build health policy', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-upload-retry-build-')
        )
        deploymentArtifactBuilderService.buildContainerizedArtifact
            .mockRejectedValueOnce(new Error('build attempt 1 failed'))
            .mockRejectedValueOnce(new Error('build attempt 2 failed'))
            .mockResolvedValueOnce(
                'deployer/service-job-10:deployment-job-10-dockerfile'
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-upload-retry-fail-')
        )
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockRejectedValue(
            new Error('build failed permanently')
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockResolvedValue(
            'ghcr.io/acme/web:sha-123'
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )
        const uploadDir = mkdtempSync(path.join('/tmp', 'deployer-upload-'))
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockResolvedValue(
            'deployer/service-job-8:deployment-job-8-nixpacks'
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-upload-custom-')
        )
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockResolvedValue(
            'deployer/service-job-9:deployment-job-9-buildpack'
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
    it('runs a rollback job without a build; the executor in completeQueueJob does the revert (DEPLOY-074)', async () => {
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )
        // The builder is a Promise boundary; `vi.fn()` types the mock's return loosely, so the async body is intended.
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockImplementation(
            // eslint-disable-next-line @typescript-eslint/no-misused-promises
            (input: { onProgressLine?: (line: string) => void }) => {
                input.onProgressLine?.(
                    '#1 [internal] load build definition from Dockerfile'
                )
                input.onProgressLine?.('npm ERR! token=super-secret-value')
                return Promise.resolve('deployer/service:tag')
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
    })

    function createQueueJob(
        id: string,
        idempotencyKey: string,
        overrides?: {
            context?: Record<string, unknown>
            type?: DeploymentQueueJob['type']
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
                deploymentId: `deployment-${id}`,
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
        deploymentService.claimQueueJobByIdempotencyKey.mockResolvedValue(
            claimedJob
        )
        let aborted = false
        deploymentArtifactBuilderService.buildContainerizedArtifact.mockImplementation(
            // eslint-disable-next-line @typescript-eslint/no-misused-promises
            (input: { signal?: AbortSignal }) =>
                new Promise((_resolve, reject) => {
                    input.signal?.addEventListener('abort', () => {
                        aborted = true
                        reject(new Error('aborted'))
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
        await new Promise((resolve) => setTimeout(resolve, 50))

        const cancelledAt = Date.now()
        expect(await run(worker.cancelRunningJob('queue-job-1'))).toBe(true)
        await processing

        expect(Date.now() - cancelledAt).toBeLessThan(1000)
        expect(aborted).toBe(true)
        expect(deploymentService.completeQueueJob).not.toHaveBeenCalled()
        expect(deploymentService.failQueueJob).not.toHaveBeenCalled()
        expect(await run(worker.cancelRunningJob('queue-job-1'))).toBe(false)
    })

    describe('concurrency', () => {
        const peerClaimedJob = {
            id: 'queue-job-peer',
            idempotencyKey: 'deploy:peer:1',
            lockToken: 'lock-token-peer',
        }

        it('starts ONE build for a duplicate delivery of the same idempotency key', async () => {
            // The durable queue dedupes on the key; the second claim finds nothing to claim.
            let claims = 0
            deploymentService.claimQueueJobByIdempotencyKey.mockImplementation(
                () =>
                    Promise.resolve(
                        claims++ === 0 ? claimedJob : null
                    )
            )
            deploymentArtifactBuilderService.buildContainerizedArtifact.mockResolvedValue(
                'deployer/service:dup'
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
        const peakParallelBuilds = async (options: {
            concurrency?: number
            sameService?: boolean
        } = {}): Promise<number> => {
            const jobs = Effect.runSync(Queue.unbounded<DeploymentQueueJob>())
            queueLifecycle = {
                jobQueued: Stream.fromQueue(jobs),
                jobCancelled: Stream.empty,
            }
            const previousConcurrency = process.env.DEPLOYMENT_WORKER_CONCURRENCY
            if (options.concurrency !== undefined) {
                process.env.DEPLOYMENT_WORKER_CONCURRENCY = String(
                    options.concurrency
                )
            }
            const instance = makeWorker()
            let running = 0
            let peak = 0
            deploymentService.claimQueueJobByIdempotencyKey.mockImplementation(
                // eslint-disable-next-line @typescript-eslint/no-misused-promises
                (key: string) =>
                    Promise.resolve({
                        ...claimedJob,
                        id: key,
                        idempotencyKey: key,
                    })
            )
            deploymentArtifactBuilderService.buildContainerizedArtifact.mockImplementation(
                // eslint-disable-next-line @typescript-eslint/no-misused-promises
                async () => {
                    running += 1
                    peak = Math.max(peak, running)
                    await new Promise((resolve) => setTimeout(resolve, 60))
                    running -= 1
                    return null
                }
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
            await new Promise((resolve) => setTimeout(resolve, 500))
            await Effect.runPromise(Fiber.interrupt(worker))
            if (previousConcurrency === undefined) {
                delete process.env.DEPLOYMENT_WORKER_CONCURRENCY
            } else {
                process.env.DEPLOYMENT_WORKER_CONCURRENCY = previousConcurrency
            }
            return peak
        }

        it('runs one job at a time by default', async () => {
            expect(await peakParallelBuilds()).toBe(1)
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
    })
})
