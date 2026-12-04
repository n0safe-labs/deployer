import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    ReleaseDiagnosis,
    ReleaseTriggerInput,
    ReleaseTriggerResult,
} from '@deployer/bff-contracts'
import type { Deployment } from '@deployer/contracts-entities'

import { ScreenReadService } from '../../shared/services/screen-read.service'
import {
    ReleaseNotFoundError,
    ReleaseServiceNotFoundError,
} from '../releases.errors'
import { ReleasesClientsPort } from '../releases.ports'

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
            environment: 'production',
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
            environment: 'production',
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
            service.trigger({ serviceId: SERVICE_ID, branch: 'main' })
        )

        expect(trigger).toHaveBeenCalledWith({
            serviceId: SERVICE_ID,
            environment: 'production',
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
            service.trigger({ serviceId: SERVICE_ID, branch: 'main' })
        )

        const sent = trigger.mock.calls[0]?.[0] as object
        expect(sent).not.toHaveProperty('source')
    })

    it('says the service is missing instead of asking the runtime to release nothing', async () => {
        const { service, trigger } = makeService({ service: null })

        const error = await Effect.runPromise(
            Effect.flip(service.trigger({ serviceId: SERVICE_ID }))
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
            Effect.runPromise(service.trigger({ serviceId: SERVICE_ID }))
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
