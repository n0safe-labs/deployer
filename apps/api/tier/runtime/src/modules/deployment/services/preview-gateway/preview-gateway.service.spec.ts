import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import { PreviewGatewayService } from './preview-gateway.service'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT_ID = '22222222-2222-4222-8222-222222222222'
const REPLAY_ID = '33333333-3333-4333-8333-333333333333'

const SLEEP_STATE = {
    at: new Date().toISOString(),
    image: 'app:latest',
    containerName: 'api-production',
    port: null,
}

function deployment(overrides: Record<string, unknown> = {}) {
    return {
        id: DEPLOYMENT_ID,
        serviceId: SERVICE_ID,
        environment: 'production',
        containerName: 'api-production',
        status: 'success',
        triggeredBy: 'user-1',
        createdAt: new Date(),
        metadata: { previewSleep: SLEEP_STATE },
        ...overrides,
    }
}

/**
 * A service lane (`<serviceId>-<environment>.<lane>`) is resolved to the newest
 * successful release. While that release is asleep the gateway must answer
 * `sleeping` with a token; after a wake the replay is still in flight, so it
 * answers `starting` and the lane keeps the starting page.
 */
function setup(
    options: {
        resolved?: Record<string, unknown> | null
        latest?: Record<string, unknown> | null
    } = {}
) {
    const resolved =
        options.resolved === undefined ? deployment() : options.resolved
    const latest = options.latest === undefined ? deployment() : options.latest
    const repository = {
        findLatestSuccessfulDeploymentForServiceEnvironment: vi.fn(() =>
            Promise.resolve(resolved)
        ),
        touchAutoSleepAccess: vi.fn(() => Promise.resolve()),
        findServiceName: vi.fn(() => Promise.resolve('api')),
        findLatestDeploymentForServiceEnvironment: vi.fn(() =>
            Promise.resolve(latest)
        ),
        findById: vi.fn(() => Promise.resolve(resolved)),
        findPreviewDeploymentById: vi.fn(() => Promise.resolve(null)),
        findPreviewDeploymentByHost: vi.fn(() => Promise.resolve(null)),
        touchPreviewAccessById: vi.fn(() => Promise.resolve()),
        touchPreviewAccess: vi.fn(() => Promise.resolve()),
        setPreviewSleep: vi.fn(() => Promise.resolve(null)),
        reattachPreviewDeployments: vi.fn(() => Promise.resolve()),
    }
    const refresher = { refresh: vi.fn() }

    const run = (host: string) =>
        Effect.runPromise(
            Effect.gen(function* () {
                const gateway = yield* PreviewGatewayService
                return yield* gateway.state(host)
            }).pipe(
                Effect.provideService(
                    PreviewGatewayService,
                    new PreviewGatewayService.live()
                ),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(
                    TraefikConfigRefresher,
                    refresher as never
                )
            )
        )

    return { run, repository, refresher }
}

describe('PreviewGatewayService service lane', () => {
    it('resolves the service+environment and returns sleeping with a wake token', async () => {
        const { run, repository } = setup()

        const answer = await run(`${SERVICE_ID}-production.deployer.localhost`)

        expect(
            repository.findLatestSuccessfulDeploymentForServiceEnvironment
        ).toHaveBeenCalledWith(SERVICE_ID, 'production')
        expect(answer).toMatchObject({
            state: 'sleeping',
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            serviceName: 'api',
            host: `${SERVICE_ID}-production.deployer.localhost`,
        })
        expect(answer.wakeToken).not.toBeNull()
        // The visit is a real access; the stable idle clock lives on the
        // deployment row, not on a preview row.
        expect(repository.touchAutoSleepAccess).toHaveBeenCalledWith(
            DEPLOYMENT_ID
        )
        expect(repository.touchPreviewAccess).not.toHaveBeenCalled()
    })

    it('keeps the starting semantics while a wake replay is in flight', async () => {
        const { run } = setup({
            latest: deployment({
                id: REPLAY_ID,
                status: 'queued',
                metadata: null,
            }),
        })

        const answer = await run(`${SERVICE_ID}-production.deployer.localhost`)

        expect(answer).toMatchObject({
            state: 'starting',
            deploymentId: REPLAY_ID,
            serviceId: SERVICE_ID,
            wakeToken: null,
        })
    })

    it('reports awake and issues no token once the newest success is running', async () => {
        const { run } = setup({
            resolved: deployment({ metadata: null }),
        })

        const answer = await run(`${SERVICE_ID}-production.deployer.localhost`)

        expect(answer).toMatchObject({
            state: 'awake',
            deploymentId: DEPLOYMENT_ID,
            wakeToken: null,
        })
    })

    it('answers unknown when no successful release exists for the lane', async () => {
        const { run } = setup({ resolved: null })

        const answer = await run(`${SERVICE_ID}-staging.deployer.localhost`)

        expect(answer.state).toBe('unknown')
        expect(answer.deploymentId).toBeNull()
    })
})
