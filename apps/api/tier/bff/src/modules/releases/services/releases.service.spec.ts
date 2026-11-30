import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    ReleaseTriggerInput,
    ReleaseTriggerResult,
} from '@deployer/bff-contracts'

import { ScreenReadService } from '../../shared/services/screen-read.service'
import { ReleaseServiceNotFoundError } from '../releases.errors'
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
            service.trigger({ serviceId: SERVICE_ID, environmentId: ENVIRONMENT_ID })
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
            service.trigger({ serviceId: SERVICE_ID, environmentId: ENVIRONMENT_ID })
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
