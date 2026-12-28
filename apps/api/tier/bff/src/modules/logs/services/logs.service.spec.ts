import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { LogsExplorerQuery } from '@deployer/bff-contracts/modules/logs'

import {
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.clients.port'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { LogsClientsPort } from '../logs.clients.port'

import { LogsService } from './logs.service'

import type { ScreenReadServiceShape } from '../../../shared/screen-read/services/screen-read.service'

const VISIBLE = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

const SERVICES = [{ id: VISIBLE, name: 'api', projectId: 'p-1' }]

function run(
    explore: ReturnType<typeof vi.fn>,
    services: readonly { id: string; name: string; projectId: string }[],
    query: Partial<LogsExplorerQuery> = {},
    findService: ReturnType<typeof vi.fn> = vi.fn(() => Effect.succeed(null))
) {
    const clients = {
        bindEffect: vi.fn(() => ({ explore })),
    } as unknown as never
    const reads = {
        listServices: vi.fn(() =>
            Effect.succeed({
                data: services,
                meta: { limit: 200, hasMore: false },
            })
        ),
        listProjectServices: vi.fn(() =>
            Effect.succeed({
                data: services,
                meta: { limit: 200, hasMore: false },
            })
        ),
        listDeployments: vi.fn(() =>
            Effect.succeed({ data: [], meta: { limit: 100, hasMore: false } })
        ),
        findService,
    } as unknown as ScreenReadServiceShape

    return Effect.runPromise(
        new LogsService.live()
            .explore({ limit: 300, ...query })
            .pipe(
                Effect.provideService(LogsClientsPort, clients),
                Effect.provideService(ScreenReadService, reads),
                Effect.provideService(ProjectReadsPort, {} as never),
                Effect.provideService(RuntimeReadsPort, {} as never)
            )
    )
}

describe('the log explorer screen read', () => {
    it('sends only the services the caller can see to the runtime', async () => {
        const explore = vi.fn((_input: unknown) =>
            Effect.succeed({
                lines: [
                    {
                        id: 'line-1',
                        containerId: 'c-1',
                        containerName: 'api-1',
                        serviceId: VISIBLE,
                        deploymentId: null,
                        projectId: null,
                        environment: 'production',
                        occurredAt: '2026-12-09T10:00:00.000Z',
                        stream: 'stdout',
                        level: 'info',
                        message: 'hello',
                    },
                ],
                nextCursor: null,
                truncated: false,
                retentionFrom: '2026-12-02T10:00:00.000Z',
                generatedAt: '2026-12-09T10:00:01.000Z',
            })
        )

        const page = await run(explore, SERVICES)

        expect(explore).toHaveBeenCalledTimes(1)
        expect(explore.mock.calls[0]?.[0]).toMatchObject({
            query: { serviceIds: [VISIBLE] },
        })
        expect(page.lines[0]).toMatchObject({
            serviceName: 'api',
            message: 'hello',
        })
    })

    it('drops a service id the caller cannot see instead of forwarding it', async () => {
        const explore = vi.fn(() => Effect.succeed({}))

        const page = await run(explore, SERVICES, { serviceIds: [OTHER] })

        expect(page.services.map((service) => service.id)).toEqual([VISIBLE])
        expect(page.denied).toEqual(['services'])
        expect(explore).not.toHaveBeenCalled()
    })

    it('does not call the runtime when no service is visible', async () => {
        const explore = vi.fn(() => Effect.succeed({}))
        const page = await run(explore, [])

        expect(explore).not.toHaveBeenCalled()
        expect(page.lines).toEqual([])
        expect(page.denied).toEqual([])
        expect(page.retentionFrom).toBe(new Date(0).toISOString())
    })

    it('resolves a visible service that is not in the first visible page', async () => {
        const explore = vi.fn((_input: unknown) => Effect.succeed({}))
        const findService = vi.fn(() =>
            Effect.succeed({ id: OTHER, name: 'worker', projectId: 'p-2' })
        )

        const page = await run(
            explore,
            SERVICES,
            { serviceIds: [VISIBLE, OTHER] },
            findService
        )

        expect(findService).toHaveBeenCalledWith(OTHER)
        expect(page.services.map((service) => service.id)).toEqual([
            VISIBLE,
            OTHER,
        ])
        expect(page.denied).toEqual([])
        expect(explore.mock.calls[0]?.[0]).toMatchObject({
            query: { serviceIds: [VISIBLE, OTHER] },
        })
    })

    it('marks a requested id denied only when it still does not resolve', async () => {
        const findService = vi.fn(() => Effect.fail(new Error('forbidden')))

        const page = await run(
            vi.fn(() => Effect.succeed({})),
            SERVICES,
            { serviceIds: [OTHER] },
            findService
        )

        expect(page.services.map((service) => service.id)).toEqual([VISIBLE])
        expect(page.denied).toEqual(['services'])
    })

    it('reports no retention when the runtime read failed', async () => {
        const explore = vi.fn(() => Effect.fail(new Error('runtime down')))

        const page = await run(explore, SERVICES)

        expect(page.retentionFrom).toBe(new Date(0).toISOString())
        expect(page.notChecked).toEqual(['logs'])
    })
})
