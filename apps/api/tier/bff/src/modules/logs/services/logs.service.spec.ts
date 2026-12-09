import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { LogsExplorerQuery } from '@deployer/bff-contracts/modules/logs'

import {
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.ports'

import { ScreenReadService } from '../../shared/services/screen-read.service'
import { LogsClientsPort } from '../logs.ports'
import { LogsService } from './logs.service'

import type { ScreenReadServiceShape } from '../../shared/services/screen-read.service'

const VISIBLE = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

const SERVICES = [{ id: VISIBLE, name: 'api', projectId: 'p-1' }]

function run(
    explore: ReturnType<typeof vi.fn>,
    services: readonly { id: string; name: string; projectId: string }[],
    query: Partial<LogsExplorerQuery> = {}
) {
    const clients = {
        effectFor: vi.fn(() => ({ explore })),
    } as unknown as never
    const reads = {
        listServices: vi.fn(() =>
            Effect.succeed({
                data: services,
                meta: { limit: 100, hasMore: false },
            })
        ),
        listProjectServices: vi.fn(() =>
            Effect.succeed({
                data: services,
                meta: { limit: 100, hasMore: false },
            })
        ),
        listDeployments: vi.fn(() =>
            Effect.succeed({ data: [], meta: { limit: 100, hasMore: false } })
        ),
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
    })
})
