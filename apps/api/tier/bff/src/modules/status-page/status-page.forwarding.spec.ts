import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    StatusCheckPublicView,
    StatusCheckRefreshResult,
    StatusCheckService,
    StatusCheckView,
} from '@deployer/fleet-contracts'

import { FleetStatusPageChecksRepository } from './repositories/status-page-checks.repository'
import { StatusPageService } from './services/status-page.service'
import {
    StatusPageChecksPort,
    StatusPageClientsPort,
    type StatusPageChecksReads,
} from './status-page.port'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'

const row: StatusCheckService = {
    serviceId: SERVICE_ID,
    serviceName: 'Web',
    serviceActive: true,
    enabled: true,
    state: 'operational',
    availability: 'available',
    availabilityReason: null,
    target: {
        host: 'app.example.com',
        path: null,
        url: 'https://app.example.com/',
    },
    last: null,
    uptime: {
        day: { percentage: null, samples: 0, state: 'unknown' },
        week: { percentage: null, samples: 0, state: 'unknown' },
        month: { percentage: null, samples: 0, state: 'unknown' },
    },
    certificate: {
        state: 'unknown',
        issuer: null,
        expiresAt: null,
        checkedAt: null,
    },
    reasons: [],
}

const view: StatusCheckView = {
    services: [row],
    generatedAt: '2026-12-08T12:00:00.000Z',
}

const accepted: StatusCheckRefreshResult = {
    accepted: true,
    running: true,
    startedAt: '2026-12-08T12:00:00.000Z',
}

const publicViewResult: StatusCheckPublicView = {
    services: [
        {
            serviceId: SERVICE_ID,
            state: 'operational',
            uptime: {
                day: { percentage: null, samples: 0, state: 'unknown' },
                week: { percentage: null, samples: 0, state: 'unknown' },
                month: { percentage: null, samples: 0, state: 'unknown' },
            },
            certificate: { state: 'unknown', expiresAt: null },
        },
    ],
    generatedAt: '2026-12-08T12:00:00.000Z',
}

function fakes(): {
    fake: StatusPageChecksReads
    publicView: ReturnType<typeof vi.fn>
    list: ReturnType<typeof vi.fn>
    refresh: ReturnType<typeof vi.fn>
    setEnabled: ReturnType<typeof vi.fn>
} {
    const publicView = vi.fn(() => Effect.succeed(publicViewResult))
    const list = vi.fn(() => Effect.succeed(view))
    const refresh = vi.fn(() => Effect.succeed(accepted))
    const setEnabled = vi.fn(() => Effect.succeed(row))
    return {
        publicView,
        list,
        refresh,
        setEnabled,
        fake: {
            publicView,
            list,
            refresh,
            setEnabled,
        },
    }
}

function run<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    fake: StatusPageChecksReads
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(StatusPageChecksPort, fake)
        ) as Effect.Effect<A, E>
    )
}

describe('the status page forwards checks to fleet', () => {
    it('sends the published service ids on the read', async () => {
        const { fake, list } = fakes()
        const service = new StatusPageService.live()
        await run(service.checks([SERVICE_ID]), fake)
        expect(list).toHaveBeenCalledWith([SERVICE_ID])
    })

    it('sends the ids on a manual refresh, or none to refresh every enabled check', async () => {
        const { fake, refresh } = fakes()
        const service = new StatusPageService.live()
        await run(service.refreshChecks([SERVICE_ID]), fake)
        await run(service.refreshChecks(), fake)
        expect(refresh).toHaveBeenNthCalledWith(1, [SERVICE_ID])
        expect(refresh).toHaveBeenNthCalledWith(2, undefined)
    })

    it('forwards a switch as a service id and a boolean, never a URL', async () => {
        const { fake, setEnabled } = fakes()
        const service = new StatusPageService.live()
        await run(service.setCheck(SERVICE_ID, true), fake)
        expect(setEnabled).toHaveBeenCalledWith(SERVICE_ID, true)
    })

    it('does not ask fleet for every check when the page has no service', async () => {
        const publicRead = vi.fn()
        const repository = new FleetStatusPageChecksRepository.live()
        const result = await Effect.runPromise(
            repository.publicView([]).pipe(
                Effect.provideService(StatusPageClientsPort, {
                    bindEffect: () => ({ public: publicRead }),
                } as never)
            ) as Effect.Effect<StatusCheckPublicView>
        )
        expect(result.services).toEqual([])
        expect(publicRead).not.toHaveBeenCalled()
    })

    it('reads the redacted public projection for the anonymous page', async () => {
        const publicRead = vi.fn(() => Effect.succeed(publicViewResult))
        const bindEffect = vi.fn(() => ({ public: publicRead }))
        const repository = new FleetStatusPageChecksRepository.live()
        const result = await Effect.runPromise(
            repository.publicView([SERVICE_ID]).pipe(
                Effect.provideService(StatusPageClientsPort, {
                    bindEffect,
                } as never)
            ) as Effect.Effect<StatusCheckPublicView>
        )
        expect(result.services).toHaveLength(1)
        expect(publicRead).toHaveBeenCalledWith({
            serviceIds: [SERVICE_ID],
        })
    })
})
