import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { InboxIncident, InboxIncidentList } from '@deployer/bff-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { AttentionClientsPort } from '../../attention/attention.clients.port'
import { IncidentRepository } from '../../inbox/repositories/incident.repository'
import { IncidentService } from '../../inbox/services/incident/incident.service'

import { StatusPageService } from './status-page.service'
import {
    StatusPageChecksPort,
    StatusPageClientsPort,
    StatusPageProjectPort,
    type StatusPageChecksReads,
} from '../status-page.port'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const SLUG = 'status'

const emptyIncidents: InboxIncidentList = {
    items: [],
    meta: { total: 0, limit: 100, offset: 0, hasMore: false },
    notChecked: [],
    generatedAt: '2026-12-08T12:00:00.000Z',
}

function checks(
    overrides: Partial<StatusPageChecksReads> = {}
): StatusPageChecksReads {
    return {
        publicView: () => Effect.fail(new Error('fleet is down')),
        list: () => Effect.die(new Error('not used')),
        refresh: () => Effect.die(new Error('not used')),
        setEnabled: () => Effect.die(new Error('not used')),
        ...overrides,
    }
}

interface PublicView {
    readonly generatedAt: string
    readonly notChecked: string[]
    readonly overall: string
    readonly services: {
        readonly name: string
        readonly state: string
        readonly uptime: {
            readonly day: number | null
            readonly week: number | null
            readonly month: number | null
        }
        readonly certificate: {
            readonly state: string
            readonly expiresAt: string | null
        }
    }[]
}

function get(checkReads: StatusPageChecksReads): Promise<PublicView> {
    const service = new StatusPageService.live()
    return Effect.runPromise(
        service.get(SLUG).pipe(
            Effect.provideService(StatusPageProjectPort, {
                read: () =>
                    Effect.succeed({
                        settings: {
                            slug: SLUG,
                            title: 'Acme status',
                            message: '',
                        },
                        settingsUpdatedAt: new Date('2026-12-08T11:55:00.000Z'),
                        services: [
                            { id: SERVICE_ID, name: 'Web', active: true },
                        ],
                    }),
                slugTaken: () => Effect.succeed(false),
            }),
            Effect.provideService(StatusPageChecksPort, checkReads),
            Effect.provideService(IncidentService, {
                list: () => Effect.succeed(emptyIncidents),
            } as never),
            Effect.provideService(IncidentRepository, {} as never),
            Effect.provideService(AttentionClientsPort, {} as never),
            Effect.provideService(StatusPageClientsPort, {} as never),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        ) as unknown as Effect.Effect<PublicView>
    )
}

describe('the public status page composes checks', () => {
    it('reads the redacted facts for every published service', async () => {
        const publicView = vi.fn(() =>
            Effect.succeed({
                services: [
                    {
                        serviceId: SERVICE_ID,
                        state: 'degraded' as const,
                        uptime: {
                            day: {
                                percentage: 95.5,
                                samples: 24,
                                state: 'known' as const,
                            },
                            week: {
                                percentage: null,
                                samples: 2,
                                state: 'unknown' as const,
                            },
                            month: {
                                percentage: null,
                                samples: 2,
                                state: 'unknown' as const,
                            },
                        },
                        certificate: {
                            state: 'expiring' as const,
                            expiresAt: '2026-12-15T00:00:00.000Z',
                        },
                    },
                ],
                generatedAt: '2026-12-08T12:00:00.000Z',
            })
        )
        const view = await get(checks({ publicView }))
        expect(publicView).toHaveBeenCalledWith([SERVICE_ID])
        expect(view.overall).toBe('degraded')
        expect(view.services).toEqual([
            {
                name: 'Web',
                state: 'degraded',
                uptime: { day: 95.5, week: null, month: null },
                certificate: {
                    state: 'expiring',
                    expiresAt: '2026-12-15T00:00:00.000Z',
                },
            },
        ])
        expect(view.notChecked).toEqual([])
        // The newest evidence is the check sample, not the read clock.
        expect(view.generatedAt).toBe('2026-12-08T12:00:00.000Z')
    })

    it('serves a burst from one composed read and re-reads after the TTL', async () => {
        let clock = new Date('2026-12-08T12:00:00.000Z').getTime()
        const projectRead = vi.fn(() =>
            Effect.succeed({
                settings: {
                    slug: SLUG,
                    title: 'Acme status',
                    message: '',
                },
                settingsUpdatedAt: new Date('2026-12-08T11:55:00.000Z'),
                services: [{ id: SERVICE_ID, name: 'Web', active: true }],
            })
        )
        const service = new StatusPageService.live(() => clock, 5_000, 8)
        const view = service.get(SLUG).pipe(
            Effect.provideService(StatusPageProjectPort, {
                read: projectRead,
                slugTaken: () => Effect.succeed(false),
            }),
            Effect.provideService(StatusPageChecksPort, checks()),
            Effect.provideService(IncidentService, {
                list: () => Effect.succeed(emptyIncidents),
            } as never),
            Effect.provideService(IncidentRepository, {} as never),
            Effect.provideService(AttentionClientsPort, {} as never),
            Effect.provideService(StatusPageClientsPort, {} as never),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        )

        await Effect.runPromise(view as unknown as Effect.Effect<PublicView>)
        await Effect.runPromise(view as unknown as Effect.Effect<PublicView>)
        expect(projectRead).toHaveBeenCalledTimes(1)

        clock += 5_001
        await Effect.runPromise(view as unknown as Effect.Effect<PublicView>)
        expect(projectRead).toHaveBeenCalledTimes(2)
    })

    it('says checks were not read instead of inventing an all-clear', async () => {
        const view = await get(checks())
        expect(view.notChecked).toEqual(['checks'])
        expect(view.overall).toBe('not-checked')
        expect(view.services).toEqual([
            {
                name: 'Web',
                state: 'not-checked',
                uptime: { day: null, week: null, month: null },
                certificate: { state: 'unknown', expiresAt: null },
            },
        ])
    })
})

const SERVICE_B = '22222222-2222-4222-8222-222222222222'

const incidentFor = (serviceId: string): InboxIncident => {
    const openedAt = '2026-12-08T12:00:00.000Z'
    return {
        id: `service:${serviceId}@${String(Date.parse(openedAt))}`,
        key: `service:${serviceId}`,
        resourceType: 'service',
        resourceId: serviceId,
        serviceId,
        severity: 'blocking',
        state: 'open',
        title: `Deployment failed on ${serviceId.slice(0, 8)}`,
        openedAt,
        closedAt: null,
        ownerId: null,
        acknowledgedAt: null,
        noteCount: 0,
        channelCount: 1,
        notifyCount: 1,
    }
}

interface PublicIncidentsView {
    readonly incidents: { readonly title: string }[]
}

/** One page, composed over a ledger that filters exactly as the repository does. */
function pageFor(
    serviceIds: readonly string[],
    incidents: readonly InboxIncident[]
): Promise<PublicIncidentsView> {
    const list = (filter: { readonly serviceIds?: readonly string[] }) =>
        Effect.succeed({
            items: incidents.filter(
                (incident) =>
                    filter.serviceIds === undefined ||
                    filter.serviceIds.includes(incident.serviceId ?? '')
            ),
            meta: {
                total: incidents.length,
                limit: 100,
                offset: 0,
                hasMore: false,
            },
            notChecked: [],
            generatedAt: '2026-12-08T12:00:00.000Z',
        })

    const service = new StatusPageService.live()
    return Effect.runPromise(
        service.get(SLUG).pipe(
            Effect.provideService(StatusPageProjectPort, {
                read: () =>
                    Effect.succeed({
                        settings: {
                            slug: SLUG,
                            title: 'Acme status',
                            message: '',
                        },
                        settingsUpdatedAt: null,
                        services: serviceIds.map((id) => ({
                            id,
                            name: id === SERVICE_ID ? 'Web' : 'API',
                            active: true,
                        })),
                    }),
                slugTaken: () => Effect.succeed(false),
            }),
            Effect.provideService(StatusPageChecksPort, checks()),
            Effect.provideService(IncidentService, { list } as never),
            Effect.provideService(IncidentRepository, {} as never),
            Effect.provideService(AttentionClientsPort, {} as never),
            Effect.provideService(StatusPageClientsPort, {} as never),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        ) as unknown as Effect.Effect<PublicIncidentsView>
    )
}

describe('the public status page scopes incidents to its own services', () => {
    it('shows the incident of the published service and not its sibling’s', async () => {
        const view = await pageFor(
            [SERVICE_ID],
            [incidentFor(SERVICE_ID), incidentFor(SERVICE_B)]
        )

        expect(view.incidents).toEqual([
            {
                title: 'Deployment failed on Web',
                severity: 'blocking',
                openedAt: '2026-12-08T12:00:00.000Z',
            },
        ])
    })

    it('shows no incident at all when the page publishes no service', async () => {
        const view = await pageFor(
            [],
            [incidentFor(SERVICE_ID), incidentFor(SERVICE_B)]
        )

        expect(view.incidents).toEqual([])
    })
})
