import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AttentionClientsPort } from '../../../attention/attention.clients.port'
import { incidentIdOf } from '../../incident-read-model/incident-read-model'
import { IncidentRepository } from '../../repositories/incident.repository'

import { IncidentService } from './incident.service'

import type { IncidentRowView } from '../../incident-read-model/incident-read-model'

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
function makeRepository(overrides: { rows?: IncidentRowView[] } = {}) {
    const listRows = vi.fn(
        (input: {
            readonly since: string | null
            readonly serviceIds?: readonly string[]
        }) =>
            Effect.succeed({
                rows:
                    input.serviceIds === undefined
                        ? [...(overrides.rows ?? rows)]
                        : input.serviceIds.length === 0
                          ? []
                          : (overrides.rows ?? rows).filter((candidate) =>
                                input.serviceIds?.some(
                                    (id) =>
                                        candidate.resourceKey ===
                                        `service:${id}`
                                )
                            ),
                truncated: false,
            })
    )
    return {
        listRows,
        listAuditEntries: () => Effect.succeed([]),
        findRowsByResourceKey: vi.fn(
            (_key: string): Effect.Effect<IncidentRowView[], unknown> =>
                Effect.succeed([])
        ),
        recordAuditEntry: vi.fn(() => Effect.succeed(1)),
        acknowledgeEscalations: vi.fn(() => Effect.succeed(0)),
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

describe('IncidentService.list truncation', () => {
    it('passes the store’s truncated flag through to the screen', async () => {
        const repository = makeRepository()
        repository.listRows.mockReturnValue(
            Effect.succeed({ rows: [...rows], truncated: true })
        )

        const result = await list(repository, { limit: 10, offset: 0 })

        expect(result.truncated).toBe(true)
    })
})

describe('IncidentService.ack', () => {
    it('refuses to acknowledge a resolved incident', async () => {
        const resolved: IncidentRowView = {
            ...row(`service:${SERVICE_A}`, 'row-resolved'),
            state: 'resolved',
            updatedAt: '2026-12-01T00:05:00.000Z',
        }
        const repository = makeRepository({ rows: [resolved] })
        repository.findRowsByResourceKey.mockReturnValue(
            Effect.succeed([resolved])
        )
        const incidentId = incidentIdOf(
            resolved.resourceKey,
            resolved.createdAt
        )

        await expect(
            Effect.runPromise(
                new IncidentService.live().ack('user-1', incidentId).pipe(
                    Effect.provideService(
                        IncidentRepository,
                        repository as never
                    ),
                    Effect.provideService(DatabasePort, {
                        db: {},
                    } as never)
                )
            )
        ).rejects.toMatchObject({ _tag: 'IncidentClosedError' })
        expect(repository.recordAuditEntry).not.toHaveBeenCalled()
    })
})

describe('IncidentService.verify', () => {
    it('probes the service health URL even when no run succeeded', async () => {
        const open = row(`service:${SERVICE_A}`, 'row-open')
        const repository = makeRepository({ rows: [open] })
        repository.findRowsByResourceKey.mockReturnValue(Effect.succeed([open]))
        const probeHealth = vi.fn(() =>
            Effect.succeed({
                url: 'https://app.example.test/health',
                ok: true,
                statusCode: 200,
                checkedAt: '2026-12-09T12:00:00.000Z',
                error: null,
                refused: false,
            })
        )
        const runtime = {
            list: () =>
                Effect.succeed({
                    data: [
                        {
                            id: 'run-failed',
                            serviceId: SERVICE_A,
                            status: 'failed',
                            environment: 'production',
                            createdAt: '2026-12-09T11:00:00.000Z',
                            errorMessage: 'health check failed',
                            healthCheckUrl: 'https://app.example.test/health',
                            metadata: null,
                        },
                    ],
                    meta: { total: 1, limit: 100, offset: 0 },
                }),
            probeHealth,
            containers: {
                list: () =>
                    Effect.succeed({
                        data: [{ status: 'running' }, { status: 'running' }],
                        meta: { total: 2, limit: 500, offset: 0 },
                    }),
            },
        }

        const result = await Effect.runPromise(
            new IncidentService.live()
                .verify(incidentIdOf(open.resourceKey, open.createdAt))
                .pipe(
                    Effect.provideService(
                        IncidentRepository,
                        repository as never
                    ),
                    Effect.provideService(AttentionClientsPort, {
                        effectFor: () => runtime,
                    } as never),
                    Effect.provideService(DatabasePort, { db: {} } as never)
                )
        )

        expect(probeHealth).toHaveBeenCalledWith({
            params: { id: 'run-failed' },
        })
        expect(result).toMatchObject({
            verified: true,
            replicas: { running: 2, total: 2 },
        })
    })
})
