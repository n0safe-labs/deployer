import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type { HostnameService } from '@deployer/shared/core/modules/platform-ingress/services/hostname/hostname.service'
import type { PlatformConfigServiceShape } from '@deployer/shared/core/modules/platform-ingress/services/platform-config.service'

import { SetupHostnamePort, SetupPlatformConfigPort } from '../setup.ports'

import { PostSetupDestinationService } from './post-setup-destination.service'

/**
 * The destination the wizard's final click uses.
 *
 * This replaced a CLIENT-side guess (`window.location`), which sent operators to
 * `web.<host>` on an "API only" install — a hostname with no router, so a 404 on
 * the last click of a successful setup. The two cases below are the contract.
 */
function makeService(options: {
    enabled?: boolean
    enabledThrows?: boolean
    origin?: string | null
}) {
    const isManagedWebAppEnabled = vi.fn(() =>
        options.enabledThrows === true
            ? Effect.die(new Error('relation does not exist'))
            : Effect.succeed(options.enabled ?? false)
    )
    const getManagedWebOrigin = vi.fn(() =>
        Effect.succeed(options.origin ?? null)
    )

    // The ports are plain objects: each carries only the members this unit exercises, and the cast states the narrowing.
    const service = provideTo(
        new PostSetupDestinationService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(SetupHostnamePort, {
                    webOrigin: () => 'http://web.deployer.localhost',
                    apiOrigin: () => 'http://api.deployer.localhost',
                } as unknown as HostnameService),
                Effect.provideService(SetupPlatformConfigPort, {
                    isManagedWebAppEnabled,
                    getManagedWebOrigin,
                } as unknown as PlatformConfigServiceShape)
            )
    )
    return { service, isManagedWebAppEnabled, getManagedWebOrigin }
}

describe('PostSetupDestinationService', () => {
    it('sends the operator to the dashboard when it is enabled', async () => {
        const { service } = makeService({ enabled: true })

        const result = await Effect.runPromise(service.resolve())

        expect(result.kind).toBe('dashboard')
        expect(result.url).toBe('http://web.deployer.localhost')
        expect(result.managedWebEnabled).toBe(true)
    })

    it('prefers an explicit operator origin over the derived hostname', async () => {
        // The ingress publishes the web router for this origin too, so the URL and
        // the route cannot disagree — which is why it wins here as well.
        const { service } = makeService({
            enabled: true,
            origin: 'app.example.com',
        })

        expect((await Effect.runPromise(service.resolve())).url).toBe(
            'http://app.example.com'
        )
    })

    it('sends the operator to the API console when no dashboard is enabled', async () => {
        const { service } = makeService({ enabled: false })

        const result = await Effect.runPromise(service.resolve())

        // The API's own page — it cannot 404 the way an unrouted web host would,
        // and it is where a dashboard can be turned on.
        expect(result.kind).toBe('api-console')
        expect(result.url).toBe('http://api.deployer.localhost/setup/done')
        expect(result.managedWebEnabled).toBe(false)
    })

    it('falls back to the API console when the flag cannot be read', async () => {
        // The flag lives in a table setup provisions, so a read can legitimately
        // fail. The operator must still have somewhere to go, and the console is
        // the answer that also lets them enable a dashboard.
        const { service } = makeService({ enabledThrows: true })

        const result = await Effect.runPromise(service.resolve())

        expect(result.kind).toBe('api-console')
        expect(result.managedWebEnabled).toBe(false)
    })

    it('adds a scheme to a stored bare host', async () => {
        // `getManagedWebOrigin` stores hosts without a scheme (it normalizes them
        // away), so navigating to it verbatim would be a relative URL.
        const { service } = makeService({
            enabled: true,
            origin: 'app.example.com',
        })

        expect((await Effect.runPromise(service.resolve())).url).toMatch(
            /^http:\/\//
        )
    })
})
