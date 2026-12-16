import { Cause, Effect, Exit, Fiber, Stream } from 'effect'
import { Observable } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    ReleaseDecisionResult,
    ReleaseDiagnosis,
    ReleasePassport,
    ReleaseQueueDeadLetters,
    ReleaseQueueSnapshot,
    ReleaseStarted,
    ReleaseTimeline,
    ReleaseTriggerInput,
    ReleaseTriggerResult,
} from '@deployer/bff-contracts'
import type { Deployment } from '@deployer/contracts-entities'
import type { DeploymentProgressEvent } from '@deployer/runtime-contracts/modules/deployment/stream'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { ReleasesClientsPort } from '../releases.clients.port'
import {
    ReleaseNotFoundError,
    ReleaseServiceNotFoundError,
} from '../releases.errors'

import { ReleasesService } from './releases.service'

/**
 * Starting a release: what the BFF asks of the runtime.
 *
 * The runtime resolves the repository, builder and image from the saved service and decides the
 * gates (role, production approval). These cases pin the reshaping only: which ref is named, for
 * which provider, and that a refusal from the runtime is not swallowed.
 */
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT_ID = '22222222-2222-4222-8222-222222222222'
const RELEASE_ID = '33333333-3333-4333-8333-333333333333'

type SavedService = {
    providerId: string
    providerConfig: { sourceUrl: string } | null
}

const GIT_SERVICE: SavedService = {
    providerId: 'github',
    providerConfig: { sourceUrl: 'https://github.com/acme/api' },
}

function makeService(
    options: {
        service?: SavedService | null
        trigger?: ReturnType<typeof vi.fn>
    } = {}
) {
    const trigger =
        options.trigger ??
        vi.fn(() =>
            Effect.succeed({
                deploymentId: RELEASE_ID,
                status: 'queued' as const,
                message: 'Deployment queued successfully',
            })
        )
    const findService = vi.fn(() =>
        Effect.succeed(
            options.service === undefined ? GIT_SERVICE : options.service
        )
    )
    const service = provideTo(new ReleasesService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ScreenReadService, {
                findService,
            } as unknown as ScreenReadService['Service']),
            Effect.provideService(ReleasesClientsPort, {
                effectFor: () => ({ trigger }),
            } as unknown as ReleasesClientsPort['Service'])
        )
    )
    // `provideTo` leaves the tier clients' own requirements in the effect's type; the fakes above stand in for
    // all of them, so the handle is typed by what a test may call and what it gets back.
    const handle = service as unknown as {
        trigger: (
            input: ReleaseTriggerInput
        ) => Effect.Effect<ReleaseTriggerResult, unknown>
    }
    return { service: handle, trigger, findService }
}

describe('trigger', () => {
    it('names no source when the person named no ref, so the saved one is used', async () => {
        const { service, trigger } = makeService()

        const answer = await Effect.runPromise(
            service.trigger({
                serviceId: SERVICE_ID,
                environmentId: ENVIRONMENT_ID,
            })
        )

        expect(trigger).toHaveBeenCalledWith({
            serviceId: SERVICE_ID,
            environmentId: ENVIRONMENT_ID,
        })
        expect(answer).toEqual({
            releaseId: RELEASE_ID,
            status: 'queued',
            message: 'Deployment queued successfully',
        })
    })

    it('names a github ref with the saved repository for a github service', async () => {
        const { service, trigger } = makeService()

        await Effect.runPromise(
            service.trigger({
                serviceId: SERVICE_ID,
                environmentId: ENVIRONMENT_ID,
                branch: 'release/2.0',
                commitSha: 'abc1234',
            })
        )

        expect(trigger).toHaveBeenCalledWith({
            serviceId: SERVICE_ID,
            environmentId: ENVIRONMENT_ID,
            source: {
                sourceType: 'github',
                repositoryUrl: 'https://github.com/acme/api',
                branch: 'release/2.0',
                commitSha: 'abc1234',
            },
        })
    })

    it('uses the gitlab source kind for a gitlab service, the only kind the runtime honours there', async () => {
        const { service, trigger } = makeService({
            service: {
                providerId: 'gitlab',
                providerConfig: { sourceUrl: 'https://gitlab.com/acme/api' },
            },
        })

        await Effect.runPromise(
            service.trigger({
                serviceId: SERVICE_ID,
                environmentId: ENVIRONMENT_ID,
                branch: 'main',
            })
        )

        expect(trigger).toHaveBeenCalledWith({
            serviceId: SERVICE_ID,
            environmentId: ENVIRONMENT_ID,
            source: {
                sourceType: 'gitlab',
                repositoryUrl: 'https://gitlab.com/acme/api',
                branch: 'main',
            },
        })
    })

    it('sends no ref for an image service, which always deploys its saved image', async () => {
        const { service, trigger } = makeService({
            service: {
                providerId: 'container-registry',
                providerConfig: { sourceUrl: 'registry.example.com/api' },
            },
        })

        await Effect.runPromise(
            service.trigger({
                serviceId: SERVICE_ID,
                environmentId: ENVIRONMENT_ID,
                branch: 'main',
            })
        )

        const sent = trigger.mock.calls[0]?.[0] as object
        expect(sent).not.toHaveProperty('source')
    })

    it('says the service is missing instead of asking the runtime to release nothing', async () => {
        const { service, trigger } = makeService({ service: null })

        const error = await Effect.runPromise(
            Effect.flip(
                service.trigger({
                    serviceId: SERVICE_ID,
                    environmentId: ENVIRONMENT_ID,
                })
            )
        )

        expect(error).toBeInstanceOf(ReleaseServiceNotFoundError)
        expect(trigger).not.toHaveBeenCalled()
    })

    it('hands a parked production release back with its status so the page can say it is waiting', async () => {
        const { service } = makeService({
            trigger: vi.fn(() =>
                Effect.succeed({
                    deploymentId: RELEASE_ID,
                    status: 'awaiting_approval' as const,
                    message: 'Deployment is waiting for production approval',
                })
            ),
        })

        const answer = await Effect.runPromise(
            service.trigger({
                serviceId: SERVICE_ID,
                environmentId: ENVIRONMENT_ID,
            })
        )

        expect(answer.status).toBe('awaiting_approval')
    })

    it('does not swallow the runtime refusing the release', async () => {
        const { service } = makeService({
            trigger: vi.fn(() =>
                Effect.fail(new Error('Only a project deployer can release'))
            ),
        })

        await expect(
            Effect.runPromise(
                service.trigger({
                    serviceId: SERVICE_ID,
                    environmentId: ENVIRONMENT_ID,
                })
            )
        ).rejects.toThrow()
    })
})

/**
 * Diagnosing a failed release: the BFF reads the release and its newest log with
 * the caller's own credentials, then hands the bounded facts to the pure rules.
 * These cases pin the wiring, not the rules (those live in release-diagnosis.spec.ts).
 */
const FAILED_DEPLOYMENT: Deployment = {
    id: RELEASE_ID,
    serviceId: SERVICE_ID,
    triggeredBy: null,
    status: 'failed',
    environment: 'production',
    sourceType: 'github',
    sourceConfig: { branch: 'main', commitSha: 'abcdef1234567890' },
    containerName: null,
    containerImage: 'ghcr.io/acme/api:1',
    imageDigest: null,
    domainUrl: null,
    healthCheckUrl: null,
    errorMessage: 'Missing required environment variable: DATABASE_URL',
    observability: null,
    progress: null,
    connectivityStatus: null,
    buildStartedAt: '2026-12-01T10:00:10.000Z',
    buildCompletedAt: '2026-12-01T10:00:40.000Z',
    deployStartedAt: null,
    deployCompletedAt: null,
    metadata: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:40.000Z',
}

function makeDiagnosisService(
    options: {
        run?: Deployment | null
        total?: number
        logs?: readonly Record<string, unknown>[]
    } = {}
) {
    const findById = vi.fn(() =>
        Effect.succeed(
            options.run === undefined ? FAILED_DEPLOYMENT : options.run
        )
    )
    const getLogs = vi.fn(() =>
        Effect.succeed({
            logs: options.logs ?? [],
            total: options.total ?? options.logs?.length ?? 0,
            hasMore: false,
        })
    )
    const service = provideTo(new ReleasesService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ScreenReadService, {
                findService: vi.fn(),
            } as unknown as ScreenReadService['Service']),
            Effect.provideService(ReleasesClientsPort, {
                effectFor: () => ({ findById, getLogs }),
            } as unknown as ReleasesClientsPort['Service'])
        )
    )
    const handle = service as unknown as {
        diagnose: (id: string) => Effect.Effect<ReleaseDiagnosis, unknown>
    }
    return { service: handle, findById, getLogs }
}

describe('diagnose', () => {
    it('reads the newest bounded log window and returns the rules verdict', async () => {
        const { service, getLogs } = makeDiagnosisService()

        const answer = await Effect.runPromise(service.diagnose(RELEASE_ID))

        expect(getLogs).toHaveBeenCalledWith({
            params: { id: RELEASE_ID },
            query: {
                limit: 200,
                offset: 0,
                tail: true,
                includeRetrySummary: false,
            },
        })
        expect(answer.releaseId).toBe(RELEASE_ID)
        expect(answer.status).toBe('failed')
        expect(answer.findings.map((finding) => finding.code)).toEqual([
            'env_missing',
        ])
        expect(answer.scannedLines).toBe(0)
        expect(answer.logsTruncated).toBe(false)
        expect(Date.parse(answer.generatedAt)).not.toBeNaN()
    })

    it('says the log is truncated when the runtime has more lines than the window', async () => {
        const { service } = makeDiagnosisService({
            run: { ...FAILED_DEPLOYMENT, errorMessage: null },
            total: 900,
        })

        const answer = await Effect.runPromise(service.diagnose(RELEASE_ID))

        expect(answer.findings).toEqual([])
        expect(answer.logsTruncated).toBe(true)
        expect(answer.scannedLines).toBe(0)
        expect(answer.note).toContain('the log is longer')
    })

    it('reads the structured error a generic failure log row carries', async () => {
        const { service } = makeDiagnosisService({
            run: { ...FAILED_DEPLOYMENT, errorMessage: null },
            logs: [
                {
                    id: '55555555-5555-4555-8555-555555555555',
                    deploymentId: RELEASE_ID,
                    level: 'error',
                    message: 'Deployment execution failed (queue exhausted)',
                    phase: 'failed',
                    step: 'execution_fail',
                    service: null,
                    stage: 'build',
                    correlationId: null,
                    traceId: null,
                    spanId: null,
                    metadata: {
                        errorMessage: 'npm ERR! Failed at the build script',
                    },
                    timestamp: new Date('2026-12-01T10:00:39.000Z'),
                },
            ],
        })

        const answer = await Effect.runPromise(service.diagnose(RELEASE_ID))
        const evidence = answer.findings
            .flatMap((finding) => finding.evidence)
            .map((item) => item.text)
            .join('\n')

        expect(answer.findings.map((finding) => finding.code)).toContain(
            'build_failed'
        )
        expect(evidence).toContain('Deployment execution failed')
        expect(evidence).toContain('npm ERR!')
    })

    it('answers 404 when the runtime does not know the release', async () => {
        const { service } = makeDiagnosisService({ run: null })

        const exit = await Effect.runPromiseExit(service.diagnose(RELEASE_ID))

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(Cause.squash(exit.cause)).toBeInstanceOf(
                ReleaseNotFoundError
            )
        }
    })
})

/**
 * The release log stream is a FORWARDER: the runtime emits the deployment's log events,
 * this service filters/maps them to screen lines. These cases fake that upstream bus and
 * pin the three promises the screen relies on — no poll, cursor resume, one row once.
 */
describe('logStream forwarding', () => {
    const LOG_TIMESTAMP = '2026-12-08T10:00:00.000Z'

    const log = (id: string, index: number) => ({
        id,
        deploymentId: RELEASE_ID,
        level: 'info' as const,
        message: `line ${String(index)}`,
        phase: 'building',
        step: null,
        service: null,
        stage: null,
        correlationId: null,
        traceId: null,
        spanId: null,
        metadata: null,
        timestamp: new Date(
            Date.parse(LOG_TIMESTAMP) + index * 1_000
        ).toISOString(),
    })

    const sourceOf = (
        events: readonly DeploymentProgressEvent[],
        onUnsubscribe?: () => void
    ) =>
        new Observable<DeploymentProgressEvent>((subscriber) => {
            for (const event of events) subscriber.next(event)
            if (onUnsubscribe === undefined) subscriber.complete()
            return onUnsubscribe
        })

    function makeStreamService(source: Observable<DeploymentProgressEvent>) {
        const stream = vi.fn(() => Effect.succeed(source))
        const getLogs = vi.fn()
        const effectFor = vi.fn(() => ({
            stream,
            getLogs,
        }))
        const service = provideTo(new ReleasesService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(ReleasesClientsPort, {
                    effectFor,
                } as unknown as ReleasesClientsPort['Service'])
            )
        )
        return {
            service: service as unknown as {
                logStream: (
                    id: string,
                    query: {
                        level?: 'debug' | 'info' | 'warn' | 'error'
                        phase?: string
                        afterId?: string
                    },
                    cursors: { lastEventId: string | null }
                ) => Effect.Effect<Stream.Stream<{ id: string }>, unknown>
            },
            stream,
            getLogs,
            effectFor,
        }
    }

    it('follows the runtime observable instead of polling the log read', async () => {
        const { service, stream, getLogs, effectFor } = makeStreamService(
            sourceOf([
                { type: 'logAppended', log: log('log-1', 1) },
                { type: 'logAppended', log: log('log-2', 2) },
                {
                    type: 'statusChanged',
                    status: 'success',
                    replayed: false,
                },
            ])
        )

        const lines = await Effect.runPromise(
            Effect.flatMap(
                service.logStream(RELEASE_ID, {}, { lastEventId: null }),
                (events) => Stream.runCollect(events)
            )
        )

        expect([...lines].map((line) => line.id)).toEqual(['log-1', 'log-2'])
        expect(stream).toHaveBeenCalledWith({
            params: { id: RELEASE_ID },
            query: { replay: true, replayLimit: 500 },
        })
        expect(getLogs).not.toHaveBeenCalled()
        // The client is resolved per call, so the registry's per-call headers apply.
        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
    })

    it('resumes after Last-Event-ID inside the replayed window', async () => {
        const { service } = makeStreamService(
            sourceOf([
                {
                    type: 'logAppended',
                    log: log('log-1', 1),
                    replayed: true,
                },
                {
                    type: 'logAppended',
                    log: log('log-2', 2),
                    replayed: true,
                },
                {
                    type: 'logAppended',
                    log: log('log-3', 3),
                    replayed: true,
                },
            ])
        )

        const lines = await Effect.runPromise(
            Effect.flatMap(
                service.logStream(RELEASE_ID, {}, { lastEventId: 'log-2' }),
                (events) => Stream.runCollect(events)
            )
        )

        expect([...lines].map((line) => line.id)).toEqual(['log-3'])
    })

    it('applies the level and phase filters without a second read', async () => {
        const { service, getLogs } = makeStreamService(
            sourceOf([
                { type: 'logAppended', log: log('log-1', 1) },
                {
                    type: 'logAppended',
                    log: {
                        ...log('log-2', 2),
                        level: 'error' as const,
                        phase: 'failed',
                    },
                },
            ])
        )

        const lines = await Effect.runPromise(
            Effect.flatMap(
                service.logStream(
                    RELEASE_ID,
                    { level: 'error', phase: 'failed' },
                    { lastEventId: null }
                ),
                (events) => Stream.runCollect(events)
            )
        )

        expect([...lines].map((line) => line.id)).toEqual(['log-2'])
        expect(getLogs).not.toHaveBeenCalled()
    })

    it('unsubscribes from the runtime stream when the caller cancels', async () => {
        const unsubscribe = vi.fn()
        const { service } = makeStreamService(
            sourceOf(
                [{ type: 'logAppended', log: log('log-1', 1) }],
                unsubscribe
            )
        )

        const stream = await Effect.runPromise(
            service.logStream(RELEASE_ID, {}, { lastEventId: null })
        )
        const fiber = Effect.runFork(Stream.runDrain(stream))
        await new Promise((resolve) => setTimeout(resolve, 10))
        await Effect.runPromise(Fiber.interrupt(fiber))

        expect(unsubscribe).toHaveBeenCalled()
    })
})

/**
 * The queue screen's slots: the runtime's live concurrency read fills them, and a
 * read that failed says `queue` was not checked instead of inventing a limit.
 */
describe('queue snapshot slots', () => {
    const PROJECT_ID = '44444444-4444-4444-8444-444444444444'

    type QueueConcurrency = {
        globalMax: number
        perProject: number
        projects: {
            projectId: string
            limit: number
            queued: number
            running: number
        }[]
    }

    function makeQueueService(
        options: {
            concurrency?: () => Effect.Effect<QueueConcurrency, Error>
            listJobs?: (input: {
                query: { status: string; limit: number }
            }) => Effect.Effect<
                { items: never[]; total: number; hasMore: boolean },
                Error
            >
        } = {}
    ) {
        const queueListJobs = vi.fn(
            options.listJobs ??
                (() =>
                    Effect.succeed({
                        items: [],
                        total: 0,
                        hasMore: false,
                    }))
        )
        const listRetryPolicies = vi.fn(() => Effect.succeed({ policies: [] }))
        const queueConcurrency = vi.fn(
            options.concurrency ??
                (() =>
                    Effect.succeed({
                        globalMax: 2,
                        perProject: 3,
                        projects: [
                            {
                                projectId: PROJECT_ID,
                                limit: 3,
                                queued: 0,
                                running: 0,
                            },
                        ],
                    }))
        )
        const effectFor = vi.fn(() => ({
            queueListJobs,
            listRetryPolicies,
            queueConcurrency,
        }))
        const service = provideTo(new ReleasesService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(ScreenReadService, {
                    findService: vi.fn(),
                    findProject: vi.fn(),
                } as unknown as ScreenReadService['Service']),
                Effect.provideService(ReleasesClientsPort, {
                    effectFor,
                } as unknown as ReleasesClientsPort['Service'])
            )
        )
        const handle = service as unknown as {
            queueSnapshot: (query: {
                limit: number
            }) => Effect.Effect<ReleaseQueueSnapshot, unknown>
        }
        return {
            service: handle,
            queueListJobs,
            listRetryPolicies,
            queueConcurrency,
        }
    }

    it('maps the persisted policy revision and update result', async () => {
        const updateRetryPolicy = vi.fn(() =>
            Effect.succeed({
                id: 'deploy-default',
                label: 'Default deploy execution retry',
                jobType: 'deploy' as const,
                taskType: 'execute' as const,
                maxAttempts: 2,
                strategy: 'fixed' as const,
                initialBackoffMs: 250,
                maxBackoffMs: 500,
                multiplier: 1,
                jitterRatio: 0,
                retryableErrorCodes: ['NETWORK'],
                nonRetryableErrorCodes: ['VALIDATION'],
                enabled: true,
                metadata: null,
                revision: 2,
            })
        )
        const effectFor = vi.fn(() => ({ updateRetryPolicy }))
        const service = provideTo(new ReleasesService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(ScreenReadService, {
                    findService: vi.fn(),
                    findProject: vi.fn(),
                } as unknown as ScreenReadService['Service']),
                Effect.provideService(ReleasesClientsPort, {
                    effectFor,
                } as unknown as ReleasesClientsPort['Service'])
            )
        ) as unknown as {
            queueUpdateRetryPolicy: (
                policyId: string,
                body: Record<string, unknown>
            ) => Effect.Effect<
                {
                    id: string
                    maxAttempts: number
                    revision: number | null
                },
                unknown
            >
        }
        const body = {
            label: 'Default deploy execution retry',
            maxAttempts: 2,
            strategy: 'fixed',
            initialBackoffMs: 250,
            maxBackoffMs: 500,
            multiplier: 1,
            jitterRatio: 0,
            enabled: true,
            metadata: null,
            expectedRevision: 1,
        }
        const updated = await Effect.runPromise(
            service.queueUpdateRetryPolicy('deploy-default', body)
        )
        expect(updateRetryPolicy).toHaveBeenCalledWith({
            params: { policyId: 'deploy-default' },
            body,
        })
        expect(updated).toMatchObject({
            id: 'deploy-default',
            maxAttempts: 2,
            revision: 2,
        })
    })

    it('fills globalMax and perProject from the concurrency read', async () => {
        const { service, queueConcurrency, queueListJobs } = makeQueueService()

        const snapshot = await Effect.runPromise(
            service.queueSnapshot({ limit: 50 })
        )

        expect(snapshot.slots).toEqual({
            globalMax: 2,
            perProject: 3,
            running: 0,
            waiting: 0,
        })
        expect(snapshot.notChecked).toEqual([])
        // One list read per in-flight status; empty pages keep the name reads out.
        expect(queueListJobs).toHaveBeenCalledTimes(3)
        expect(queueConcurrency).toHaveBeenCalledWith({ query: {} })
    })

    it('leaves both limits null and names the queue source when the concurrency read fails', async () => {
        const { service } = makeQueueService({
            concurrency: () =>
                Effect.fail(new Error('concurrency unavailable')),
        })

        const snapshot = await Effect.runPromise(
            service.queueSnapshot({ limit: 50 })
        )

        expect(snapshot.slots.globalMax).toBeNull()
        expect(snapshot.slots.perProject).toBeNull()
        expect(snapshot.notChecked).toContain('queue')
    })

    it('reports running and waiting as null when the queue pages were not read', async () => {
        const { service } = makeQueueService({
            listJobs: () => Effect.fail(new Error('queue unavailable')),
        })

        const snapshot = await Effect.runPromise(
            service.queueSnapshot({ limit: 50 })
        )

        // An unread queue is not an idle one: no page answered, so no count exists.
        expect(snapshot.counts.running).toBeNull()
        expect(snapshot.slots.running).toBeNull()
        expect(snapshot.slots.waiting).toBeNull()
        expect(snapshot.notChecked).toContain('queue')
    })

    it('reports running as null when only one of the two status pages answered', async () => {
        const { service } = makeQueueService({
            listJobs: ({ query }) =>
                query.status === 'claimed'
                    ? Effect.fail(new Error('claimed page unavailable'))
                    : Effect.succeed({
                          items: [],
                          total: query.status === 'queued' ? 2 : 3,
                          hasMore: false,
                      }),
        })

        const snapshot = await Effect.runPromise(
            service.queueSnapshot({ limit: 50 })
        )

        // The running total needs BOTH status pages; the queued total still stands.
        expect(snapshot.counts.running).toBeNull()
        expect(snapshot.slots.running).toBeNull()
        expect(snapshot.slots.waiting).toBe(2)
        expect(snapshot.notChecked).toContain('queue')
    })

    it('fills running and waiting counts when the queue pages answered', async () => {
        const { service } = makeQueueService({
            listJobs: ({ query }) =>
                Effect.succeed({
                    items: [],
                    total:
                        query.status === 'queued'
                            ? 2
                            : query.status === 'claimed'
                              ? 1
                              : 3,
                    hasMore: false,
                }),
        })

        const snapshot = await Effect.runPromise(
            service.queueSnapshot({ limit: 50 })
        )

        expect(snapshot.counts).toEqual({
            waiting: 2,
            running: 4,
            blocked: 0,
        })
        expect(snapshot.slots.running).toBe(4)
        expect(snapshot.slots.waiting).toBe(2)
        expect(snapshot.notChecked).toEqual([])
    })
})

/**
 * The dead-letter list forwards every filter the contract accepts; the BFF does not filter
 * or re-page in memory.
 */
describe('queue dead letters', () => {
    it('forwards reason, type, offset and limit to the runtime', async () => {
        const queueListDeadLetterJobs = vi.fn(() =>
            Effect.succeed({ items: [], total: 0, hasMore: false })
        )
        const effectFor = vi.fn(() => ({ queueListDeadLetterJobs }))
        const service = provideTo(new ReleasesService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(ScreenReadService, {
                    findService: vi.fn(),
                    findProject: vi.fn(),
                } as unknown as ScreenReadService['Service']),
                Effect.provideService(ReleasesClientsPort, {
                    effectFor,
                } as unknown as ReleasesClientsPort['Service'])
            )
        ) as unknown as {
            queueDeadLetters: (query: {
                limit: number
                offset: number
                reason?: 'expired'
                type?: 'deploy'
            }) => Effect.Effect<ReleaseQueueDeadLetters, unknown>
        }

        await Effect.runPromise(
            service.queueDeadLetters({
                limit: 50,
                offset: 100,
                reason: 'expired',
                type: 'deploy',
            })
        )

        expect(queueListDeadLetterJobs).toHaveBeenCalledWith({
            query: {
                limit: 50,
                offset: 100,
                reason: 'expired',
                type: 'deploy',
            },
        })
    })
})

/**
 * Break glass: the BFF forwards the reason and reshapes the runtime's decision exactly
 * like approve/reject. Whether this caller may bypass the gate is the runtime's rule.
 */ describe('breakGlass', () => {
    function makeBreakGlassService(
        decide: () => Effect.Effect<unknown, Error> = () =>
            Effect.succeed({
                deployment: { status: 'queued' as const },
                approval: { status: 'approved' as const },
            })
    ) {
        const breakGlass = vi.fn(decide)
        const effectFor = vi.fn(() => ({ breakGlass }))
        const service = provideTo(new ReleasesService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(ReleasesClientsPort, {
                    effectFor,
                } as unknown as ReleasesClientsPort['Service'])
            )
        )
        const handle = service as unknown as {
            breakGlass: (
                id: string,
                reason: string
            ) => Effect.Effect<ReleaseDecisionResult, unknown>
        }
        return { service: handle, breakGlass, effectFor }
    }

    it('forwards the id and the reason and answers with the decision', async () => {
        const { service, breakGlass, effectFor } = makeBreakGlassService()

        const answer = await Effect.runPromise(
            service.breakGlass(RELEASE_ID, 'incident 4711')
        )

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(breakGlass).toHaveBeenCalledWith({
            params: { id: RELEASE_ID },
            body: { reason: 'incident 4711' },
        })
        expect(answer).toEqual({
            id: RELEASE_ID,
            approvalStatus: 'approved',
            releaseStatus: 'queued',
        })
    })

    it('does not swallow the runtime refusing the break glass', async () => {
        const { service } = makeBreakGlassService(() =>
            Effect.fail(new Error('Break glass needs the owner role'))
        )

        await expect(
            Effect.runPromise(service.breakGlass(RELEASE_ID, 'incident 4711'))
        ).rejects.toThrow('Break glass needs the owner role')
    })
})

/**
 * The deployment passport: the runtime owns the seal; the BFF composes it with the
 * release detail's comparison/approval/scan and reshapes only the manifest blocks.
 *
 * These cases pin three promises: a verified seal is shown as verified, a refusal is
 * null AND named (never a fabricated manifest), and replay/rollback-from-manifest
 * forward exactly the id, manifest id and reason the person gave.
 */
const MANIFEST_ID = '66666666-6666-4666-8666-666666666666'
const USER_ID = '77777777-7777-4777-8777-777777777777'
const PROJECT_ID = '88888888-8888-4888-8888-888888888888'
const REPLAY_ID = '99999999-9999-4999-8999-999999999999'

const PASSPORT_DEPLOYMENT: Deployment = {
    ...FAILED_DEPLOYMENT,
    status: 'success',
    errorMessage: null,
    containerImage: 'ghcr.io/acme/api:2',
    imageDigest: 'sha256:2222',
    releaseManifest: {
        planHash: 'plan-2',
        environmentVariables: {
            DATABASE_URL: { ref: 'secret:db', hash: 'hash-2' },
        },
    },
}

const PREVIOUS_DEPLOYMENT: Deployment = {
    ...PASSPORT_DEPLOYMENT,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    containerImage: 'ghcr.io/acme/api:1',
    imageDigest: 'sha256:1111',
    sourceConfig: { branch: 'release/1.9', commitSha: '1111111' },
    releaseManifest: {
        planHash: 'plan-1',
        environmentVariables: {
            DATABASE_URL: { ref: 'secret:db', hash: 'hash-1' },
            LEGACY_FLAG: { ref: 'secret:legacy', hash: 'hash-l' },
        },
    },
    createdAt: '2026-11-30T10:00:00.000Z',
}

function passportFixture(overrides: Record<string, unknown> = {}) {
    return {
        deploymentId: RELEASE_ID,
        serviceId: SERVICE_ID,
        environment: 'production',
        status: 'success',
        actor: { userId: USER_ID, systemActor: null },
        outcome: {
            status: 'success',
            startedAt: '2026-12-01T10:00:00.000Z',
            completedAt: '2026-12-01T10:00:40.000Z',
            errorMessage: null,
        },
        manifest: {
            id: MANIFEST_ID,
            integrityHash: 'sha256:manifest',
            verified: true,
            schemaVersion: 1,
            sealedAt: '2026-12-01T10:00:05.000Z',
            imageRef: 'ghcr.io/acme/api:2',
            imageDigest: 'sha256:2222',
            sourceType: 'github',
            sourceRef: 'main@abcdef1',
            configHash: 'sha256:config',
            planHash: 'plan-2',
            scanVerdict: 'passed',
            actor: { userId: USER_ID, systemActor: null },
            runnerOptions: { cpus: 2, memory: '2g' },
        },
        manifestRefusal: null,
        plan: {
            planHash: 'plan-2',
            builder: 'nixpacks',
            runner: 'docker',
            runtimeRunnerOptions: {},
            securityScan: null,
        },
        approvals: null,
        scan: null,
        attempts: [
            {
                attempt: 1,
                status: 'success',
                workerId: 'worker-1',
                startedAt: '2026-12-01T10:00:06.000Z',
                completedAt: '2026-12-01T10:00:39.000Z',
                error: null,
            },
        ],
        steps: [
            {
                at: '2026-12-01T10:00:10.000Z',
                kind: 'build',
                title: 'Build started',
                detail: null,
                status: 'success',
            },
            {
                at: '2026-12-01T10:00:30.000Z',
                kind: 'deploy',
                title: 'Deploy was slow',
                detail: 'health check took 20s',
                status: 'warning',
            },
            {
                at: '2026-12-01T10:00:40.000Z',
                kind: 'outcome',
                title: 'Outcome recorded',
                detail: 'released',
                status: 'error',
            },
        ],
        replayOfDeploymentId: null,
        generatedAt: '2026-12-01T10:01:00.000Z',
        ...overrides,
    }
}

function makePassportService(
    options: {
        run?: Deployment | null
        previous?: Deployment | null
        passport?: Record<string, unknown>
        approval?: Record<string, unknown> | null
        operator?: (id: string) => Effect.Effect<{ name: string } | null, Error>
        replay?: ReturnType<typeof vi.fn>
        rollbackFromManifest?: ReturnType<typeof vi.fn>
    } = {}
) {
    const run = options.run === undefined ? PASSPORT_DEPLOYMENT : options.run
    const previous = options.previous ?? null
    const findById = vi.fn(() => Effect.succeed(run))
    const getApproval = vi.fn(() => Effect.succeed(options.approval ?? null))
    const list = vi.fn(() =>
        Effect.succeed({
            data: previous === null ? [] : [previous],
            meta: { total: previous === null ? 0 : 1 },
        })
    )
    const getRollbackHistory = vi.fn(() => Effect.succeed({ rollbacks: [] }))
    const getPassport = vi.fn(() =>
        Effect.succeed(options.passport ?? passportFixture())
    )
    const replay =
        options.replay ??
        vi.fn(() =>
            Effect.succeed({
                deploymentId: REPLAY_ID,
                message: 'Replay queued',
            })
        )
    const rollbackFromManifest =
        options.rollbackFromManifest ??
        vi.fn(() =>
            Effect.succeed({
                rollbackDeploymentId: REPLAY_ID,
                message: 'Rollback queued',
            })
        )
    const listPendingApprovals = vi.fn(() => Effect.succeed({ items: [] }))
    const listProjects = vi.fn(() =>
        Effect.succeed({ data: [], meta: { total: 0 } })
    )
    const effectFor = vi.fn(() => ({
        findById,
        getApproval,
        list,
        getRollbackHistory,
        getPassport,
        replay,
        rollbackFromManifest,
        listPendingApprovals,
        listProjects,
    }))
    const findOperator =
        options.operator ?? (() => Effect.succeed({ name: 'Ada Lovelace' }))
    const service = provideTo(new ReleasesService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ScreenReadService, {
                findService: vi.fn(() =>
                    Effect.succeed({
                        name: 'api',
                        projectId: PROJECT_ID,
                    })
                ),
                findProject: vi.fn(() => Effect.succeed({ name: 'Acme' })),
                findOperator,
                listProjects,
            } as unknown as ScreenReadService['Service']),
            Effect.provideService(ReleasesClientsPort, {
                effectFor,
            } as unknown as ReleasesClientsPort['Service'])
        )
    )
    const handle = service as unknown as {
        getPassport: (
            id: string,
            userId: string
        ) => Effect.Effect<ReleasePassport, unknown>
        get: (id: string, userId: string) => Effect.Effect<unknown, unknown>
        replay: (
            id: string,
            reason?: string
        ) => Effect.Effect<ReleaseStarted, unknown>
        rollbackFromManifest: (
            id: string,
            manifestId: string,
            reason?: string
        ) => Effect.Effect<ReleaseStarted, unknown>
        approvals: (
            userId: string
        ) => Effect.Effect<{ items: { canApprove: boolean }[] }, unknown>
    }
    return {
        service: handle,
        findById,
        getPassport,
        getApproval,
        replay,
        rollbackFromManifest,
        listPendingApprovals,
        listProjects,
    }
}

describe('approval canApprove mapping', () => {
    it('forwards the runtime canApprove answer on release detail', async () => {
        const { service } = makePassportService({
            approval: {
                id: 'approval-1',
                status: 'pending',
                requestedBy: USER_ID,
                requestedBySystem: null,
                requiredRole: 'maintainer',
                requiredApprovals: 1,
                approvals: 0,
                rejected: false,
                breakGlassAllowed: true,
                canApprove: true,
                votes: [],
                decidedBy: null,
                decidedAt: null,
                comment: null,
                expiresAt: new Date('2026-12-01T10:10:00.000Z'),
                createdAt: new Date('2026-12-01T10:00:00.000Z'),
            },
        })

        const detail = (await Effect.runPromise(
            service.get(RELEASE_ID, USER_ID)
        )) as { approval: { canApprove: boolean; requestedByYou: boolean } }
        expect(detail.approval.requestedByYou).toBe(true)
        expect(detail.approval.canApprove).toBe(true)
    })

    it('forwards canApprove on pending approvals', async () => {
        const { service, listPendingApprovals, listProjects } =
            makePassportService()
        listProjects.mockReturnValue(
            Effect.succeed({
                data: [{ id: PROJECT_ID }],
                meta: { total: 1 },
            }) as never
        )
        listPendingApprovals.mockReturnValue(
            Effect.succeed({
                items: [
                    {
                        id: 'approval-1',
                        deploymentId: RELEASE_ID,
                        serviceId: SERVICE_ID,
                        environment: 'production',
                        serviceName: null,
                        requestedBy: USER_ID,
                        requestedBySystem: null,
                        requiredRole: 'maintainer',
                        requiredApprovals: 1,
                        approvals: 0,
                        rejected: false,
                        canApprove: true,
                        votes: [],
                        decidedBy: null,
                        decidedAt: null,
                        comment: null,
                        expiresAt: new Date('2026-12-01T10:10:00.000Z'),
                        createdAt: new Date('2026-12-01T10:00:00.000Z'),
                    },
                ],
            }) as never
        )
        const approvals = await Effect.runPromise(service.approvals(USER_ID))
        expect(approvals.items[0]?.canApprove).toBe(true)
    })
})

describe('getPassport', () => {
    it('maps a verified seal, the actor name and the detail comparison', async () => {
        const { service, getPassport } = makePassportService({
            previous: PREVIOUS_DEPLOYMENT,
            approval: {
                id: 'approval-1',
                status: 'approved',
                requestedBy: USER_ID,
                requestedBySystem: null,
                requiredRole: 'deployer',
                requiredApprovals: 1,
                approvals: 1,
                rejected: false,
                breakGlassAllowed: false,
                canApprove: true,
                votes: [],
                decidedBy: USER_ID,
                decidedAt: new Date('2026-12-01T10:00:04.000Z'),
                comment: null,
                expiresAt: new Date('2026-12-01T10:10:00.000Z'),
                createdAt: new Date('2026-12-01T10:00:00.000Z'),
            },
        })

        const answer = await Effect.runPromise(
            service.getPassport(RELEASE_ID, USER_ID)
        )

        expect(getPassport).toHaveBeenCalledWith({ params: { id: RELEASE_ID } })
        expect(answer.releaseId).toBe(RELEASE_ID)
        expect(answer.status).toBe('success')
        expect(answer.manifest).toMatchObject({
            id: MANIFEST_ID,
            integrity: 'verified',
            integrityHash: 'sha256:manifest',
            sealedAt: '2026-12-01T10:00:05.000Z',
            imageRef: 'ghcr.io/acme/api:2',
            imageDigest: 'sha256:2222',
            sourceType: 'github',
            sourceRef: 'main@abcdef1',
            configHash: 'sha256:config',
            planHash: 'plan-2',
            scanVerdict: 'passed',
            actorName: 'Ada Lovelace',
            systemActor: null,
            runnerSummary: 'cpus=2, memory=2g',
        })
        expect(answer.refusal).toBeNull()
        expect(answer.degraded).toEqual([])
        expect(answer.plan).toEqual({
            planHash: 'plan-2',
            builder: 'nixpacks',
            runner: 'docker',
        })
        expect(answer.approval?.id).toBe('approval-1')
        expect(answer.approval?.requestedByYou).toBe(true)
        expect(answer.approval?.canApprove).toBe(true)
        expect(answer.attempts).toEqual([
            {
                attempt: 1,
                status: 'success',
                workerId: 'worker-1',
                startedAt: '2026-12-01T10:00:06.000Z',
                completedAt: '2026-12-01T10:00:39.000Z',
                error: null,
            },
        ])
        // The seal's own event comes first, then the runtime's steps in time order.
        expect(answer.timeline.map((entry) => entry.kind)).toEqual([
            'manifest',
            'build',
            'deploy',
            'outcome',
        ])
        expect(answer.timeline.map((entry) => entry.tone)).toEqual([
            'success',
            'success',
            'warning',
            'error',
        ])
        // Comparison is the release detail's own shape, not re-derived here.
        expect(answer.comparison).toMatchObject({
            previousReleaseId: PREVIOUS_DEPLOYMENT.id,
            image: { from: 'sha256:1111', to: 'sha256:2222', changed: true },
            planHash: {
                from: 'plan-1',
                to: 'plan-2',
                changed: true,
            },
        })
        expect(answer.comparison?.environment).toMatchObject({
            removed: ['LEGACY_FLAG'],
            changed: ['DATABASE_URL'],
        })
    })

    it('leaves a refused manifest null and names it instead of fabricating one', async () => {
        const { service } = makePassportService({
            passport: passportFixture({
                manifest: null,
                plan: null,
                manifestRefusal: {
                    code: 'manifest_tampered',
                    reason: 'The seal does not match the recorded digest',
                },
                steps: [],
                attempts: [],
            }),
        })

        const answer = await Effect.runPromise(
            service.getPassport(RELEASE_ID, USER_ID)
        )

        expect(answer.manifest).toBeNull()
        expect(answer.refusal).toEqual({
            code: 'manifest_tampered',
            reason: 'The seal does not match the recorded digest',
        })
        expect(answer.plan).toBeNull()
        expect(answer.timeline).toEqual([])
        expect(answer.degraded).toContain('manifest')
    })

    it('names a manifest refusal even when the detail read has its own gaps', async () => {
        const { service } = makePassportService({
            passport: passportFixture({
                manifest: null,
                manifestRefusal: {
                    code: 'manifest_missing',
                    reason: 'No sealed manifest was recorded',
                },
            }),
            operator: () => Effect.fail(new Error('identity unavailable')),
        })

        const answer = await Effect.runPromise(
            service.getPassport(RELEASE_ID, USER_ID)
        )

        expect(answer.manifest).toBeNull()
        expect(answer.degraded).toContain('manifest')
    })

    it('leaves a failed actor name read unnamed without calling the section degraded', async () => {
        const { service } = makePassportService({
            operator: () => Effect.fail(new Error('identity unavailable')),
        })

        const answer = await Effect.runPromise(
            service.getPassport(RELEASE_ID, USER_ID)
        )

        expect(answer.manifest?.actorName).toBeNull()
        expect(answer.degraded).toEqual([])
    })
})

describe('replay', () => {
    it('forwards the reason and answers with the started release id', async () => {
        const { service, replay } = makePassportService()

        const answer = await Effect.runPromise(
            service.replay(RELEASE_ID, 'incident 4711')
        )

        expect(replay).toHaveBeenCalledWith({
            params: { id: RELEASE_ID },
            body: { reason: 'incident 4711' },
        })
        expect(answer).toEqual({
            id: REPLAY_ID,
            message: 'Replay queued',
        })
    })

    it('sends no reason when the person gave none', async () => {
        const { service, replay } = makePassportService()

        await Effect.runPromise(service.replay(RELEASE_ID, undefined))

        expect(replay).toHaveBeenCalledWith({
            params: { id: RELEASE_ID },
            body: {},
        })
    })
})

describe('rollbackFromManifest', () => {
    it('forwards the manifest id and reason and maps the rollback deployment', async () => {
        const { service, rollbackFromManifest } = makePassportService()

        const answer = await Effect.runPromise(
            service.rollbackFromManifest(
                RELEASE_ID,
                MANIFEST_ID,
                'restore the known-good seal'
            )
        )

        expect(rollbackFromManifest).toHaveBeenCalledWith({
            params: { id: RELEASE_ID },
            body: {
                manifestId: MANIFEST_ID,
                reason: 'restore the known-good seal',
            },
        })
        expect(answer).toEqual({
            id: REPLAY_ID,
            message: 'Rollback queued',
        })
    })
})

/**
 * E04 depth: the BFF renames `deploymentId`→`releaseId` on the runtime timeline
 * and passes stages and counts through unchanged.
 */
describe('timeline (E04 depth)', () => {
    it('maps deploymentId to releaseId and round-trips stages', async () => {
        const stage = {
            key: 'queued' as const,
            label: 'Queued',
            state: 'recorded' as const,
            startedAt: '2026-12-01T10:00:00.000Z',
            endedAt: '2026-12-01T10:00:10.000Z',
            durationMs: 10_000,
            evidence: ['createdAt'],
            detail: null,
        }
        const timeline = vi.fn(() =>
            Effect.succeed({
                deploymentId: RELEASE_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
                environmentId: ENVIRONMENT_ID,
                status: 'success' as const,
                commit: 'abcdef1234567890',
                createdAt: '2026-12-01T10:00:00.000Z',
                completedAt: '2026-12-01T10:01:00.000Z',
                wallClockMs: 60_000,
                stages: [stage],
                recordedStages: 1,
                unrecordedStages: 1,
                generatedAt: '2026-12-01T10:01:00.000Z',
            })
        )
        const service = provideTo(new ReleasesService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(ReleasesClientsPort, {
                    effectFor: () => ({ timeline }),
                } as unknown as ReleasesClientsPort['Service'])
            )
        ) as unknown as {
            timeline: (id: string) => Effect.Effect<ReleaseTimeline, unknown>
        }

        const answer = await Effect.runPromise(service.timeline(RELEASE_ID))

        expect(timeline).toHaveBeenCalledWith({ params: { id: RELEASE_ID } })
        expect(answer.releaseId).toBe(RELEASE_ID)
        expect(answer.stages).toEqual([stage])
        expect(answer).toMatchObject({
            serviceId: SERVICE_ID,
            status: 'success',
            commit: 'abcdef1234567890',
            wallClockMs: 60_000,
            recordedStages: 1,
            unrecordedStages: 1,
        })
    })
})
