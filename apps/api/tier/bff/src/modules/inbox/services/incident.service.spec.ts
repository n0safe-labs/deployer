import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AttentionClientsPort } from '../../attention/attention.ports'
import { IncidentRepository } from '../repositories/incident.repository'

import { IncidentService } from './incident.service'

import type { IncidentRowView } from '../incident-read-model'

const SERVICE_A = '11111111-1111-4111-8111-111111111111'
const SERVICE_B = '22222222-2222-4222-8222-222222222222'

const row = (resourceKey: string, id: string): IncidentRowView => ({
    id,
    channelId: 'channel-1',
    resourceKey,
    eventType: 'deployment.failed',
    state: 'open',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    notifyCount: 1,
})

const rows: readonly IncidentRowView[] = [
    row(`service:${SERVICE_A}`, 'row-a'),
    row(`service:${SERVICE_B}`, 'row-b'),
]

/**
 * A repository that filters exactly as the SQL does: an undefined `serviceIds` is the whole
 * tenant, an empty list is nothing, and otherwise the page's `service:<id>` keys are kept.
 */
function makeRepository() {
    const listRows = vi.fn(
        (input: {
            readonly since: string | null
            readonly serviceIds?: readonly string[]
        }) =>
            Effect.succeed(
                input.serviceIds === undefined
                    ? [...rows]
                    : input.serviceIds.length === 0
                      ? []
                      : rows.filter((candidate) =>
                            input.serviceIds?.some(
                                (id) =>
                                    candidate.resourceKey === `service:${id}`
                            )
                        )
            )
    )
    return {
        listRows,
        listAuditEntries: () => Effect.succeed([]),
    }
}

const list = (
    repository: ReturnType<typeof makeRepository>,
    filter: Parameters<IncidentService['Service']['list']>[0]
) =>
    Effect.runPromise(
        new IncidentService.live()
            .list(filter)
            .pipe(
                Effect.provideService(IncidentRepository, repository as never),
                Effect.provideService(AttentionClientsPort, {} as never),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
    )

describe('IncidentService.list service scope', () => {
    it('reads only the page’s own service when a status page names one', async () => {
        const repository = makeRepository()

        const result = await list(repository, {
            serviceIds: [SERVICE_A],
            limit: 10,
            offset: 0,
        })

        expect(repository.listRows).toHaveBeenCalledWith(
            expect.objectContaining({ serviceIds: [SERVICE_A] })
        )
        expect(result.items.map((incident) => incident.key)).toEqual([
            `service:${SERVICE_A}`,
        ])
    })

    it('shows nothing for a page with no services, passing the empty scope down', async () => {
        const repository = makeRepository()

        const result = await list(repository, {
            serviceIds: [],
            limit: 10,
            offset: 0,
        })

        expect(repository.listRows).toHaveBeenCalledWith(
            expect.objectContaining({ serviceIds: [] })
        )
        expect(result.items).toEqual([])
    })

    it('keeps the whole-tenant read when the inbox names no scope', async () => {
        const repository = makeRepository()

        const result = await list(repository, { limit: 10, offset: 0 })

        expect(repository.listRows).toHaveBeenCalledWith(
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- `expect.anything()` is the asymmetric matcher API.
            expect.not.objectContaining({ serviceIds: expect.anything() })
        )
        expect(result.items).toHaveLength(2)
    })
})
