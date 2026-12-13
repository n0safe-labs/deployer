import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'

import { ObservabilityScrapeService } from './observability-scrape.service'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = 'user-1'

function setup(input: {
    projectId?: string | null
    settings?: Record<string, unknown>
}) {
    const assertProjectAccess = vi.fn(() => Effect.void)
    const repository = {
        getServiceProjectId: vi.fn(() =>
            Promise.resolve(
                input.projectId === undefined ? PROJECT_ID : input.projectId
            )
        ),
        getRuntimeConfigurationSeed: vi.fn(() =>
            Promise.resolve({
                projectId: PROJECT_ID,
                projectSettings: null,
                settings: input.settings ?? {},
                service: { providerId: 'github' },
            })
        ),
    }

    const effect = () =>
        Effect.gen(function* () {
            const scrape = yield* ObservabilityScrapeService
            return yield* scrape.resolve({
                serviceId: SERVICE_ID,
                requesterId: USER_ID,
            })
        }).pipe(
            Effect.provideService(
                ObservabilityScrapeService,
                new ObservabilityScrapeService.live()
            ),
            Effect.provideService(
                DeploymentRepositoryPort,
                repository as never
            ),
            Effect.provideService(ProjectAccessService, {
                assertProjectAccess,
            } as never),
            // The real service reads collaborators through the repository; the fake
            // asserts directly, so an empty stub satisfies the channel.
            Effect.provideService(ProjectAccessRepository, {} as never)
        )

    const run = () => Effect.runPromiseExit(effect())

    return { run, effect, assertProjectAccess, repository }
}

describe('ObservabilityScrapeService', () => {
    it('resolves the saved settings row into a scrape descriptor', async () => {
        const { run, assertProjectAccess } = setup({
            settings: {
                'observability.metrics.enabled': true,
                'observability.metrics.path': '/metrics',
                'observability.metrics.port': 9100,
                'observability.metrics.intervalSeconds': 30,
                'observability.metrics.scheme': 'https',
            },
        })

        const exit = await run()
        if (!Exit.isSuccess(exit)) throw new Error('a descriptor is a result')

        expect(exit.value).toEqual({
            ok: true,
            descriptor: {
                enabled: true,
                path: '/metrics',
                port: 9100,
                scheme: 'https',
                intervalSeconds: 30,
                labels: {
                    service: SERVICE_ID,
                    service_id: SERVICE_ID,
                    project_id: PROJECT_ID,
                },
            },
        })
        expect(assertProjectAccess).toHaveBeenCalledWith(PROJECT_ID, USER_ID, [
            'owner',
            'maintainer',
            'deployer',
            'member',
        ])
    })

    it('refuses enabled scraping whose settings row has no port, with the reason', async () => {
        const { run } = setup({
            settings: { 'observability.metrics.enabled': true },
        })

        const exit = await run()
        if (!Exit.isSuccess(exit)) {
            throw new Error('a refusal is a result, not a failure')
        }

        expect(exit.value.ok).toBe(false)
        if (exit.value.ok) return
        expect(exit.value.reason).toContain('observability.metrics.port')
        expect(exit.value.reason).toContain('no port')
    })

    it('answers enabled: false when scraping is off', async () => {
        const { run } = setup({ settings: {} })

        const exit = await run()
        if (!Exit.isSuccess(exit)) throw new Error('a descriptor is a result')
        expect(exit.value).toMatchObject({
            ok: true,
            descriptor: { enabled: false },
        })
    })

    it('does not read settings for a missing service', async () => {
        const { effect, repository } = setup({ projectId: null })

        const error = await Effect.runPromise(Effect.flip(effect()))
        expect(error).toMatchObject({ _tag: 'RuntimeNotFound' })
        expect(repository.getRuntimeConfigurationSeed).not.toHaveBeenCalled()
    })
})
