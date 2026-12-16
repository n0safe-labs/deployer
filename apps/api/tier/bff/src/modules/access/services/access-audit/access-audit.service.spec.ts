import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { AccessAuditService } from './access-audit.service'

function makeService() {
    const exportRows = vi.fn(() =>
        Effect.succeed({
            csv: 'id,createdAt\n1,2026-12-01T00:00:00.000Z',
            rows: 1,
            truncated: true,
        })
    )
    const list = vi.fn(
        (
            _input?: unknown
        ): Effect.Effect<{
            data: Record<string, unknown>[]
            meta: { limit: number; hasMore: boolean }
        }> =>
            Effect.succeed({
                data: [],
                meta: { limit: 50, hasMore: false },
            })
    )
    const service = provideTo(new AccessAuditService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(IdentityReadsPort, {
                effect: { audit: { list, export: exportRows } },
            } as unknown as IdentityReadsPort['Service'])
        )
    )
    return { service, exportRows, list }
}

const filters = {
    action: 'role-change',
    actorId: 'admin-1',
    targetId: 'user-1',
    group: 'changed',
    resource: 'roles',
    outcome: 'refused',
    from: '2026-11-01T00:00:00.000Z',
    to: '2026-11-30T23:59:59.000Z',
    correlationId: 'corr-1',
    requestId: 'req-1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
} as const

describe('AccessAuditService.export', () => {
    it('passes the server cap answer through instead of claiming a complete export', async () => {
        const { service, exportRows } = makeService()

        const answer = await Effect.runPromise(
            service.export({ action: 'role-change' })
        )

        expect(exportRows).toHaveBeenCalledWith({
            query: { action: 'role-change' },
        })
        expect(answer).toEqual({
            csv: 'id,createdAt\n1,2026-12-01T00:00:00.000Z',
            rows: 1,
            truncated: true,
        })
    })

    it('forwards every filter to the identity export', async () => {
        const { service, exportRows } = makeService()

        await Effect.runPromise(service.export(filters))

        expect(exportRows).toHaveBeenCalledWith({ query: filters })
    })

    it('omits blank filters so identity applies only what the caller set', async () => {
        const { service, exportRows } = makeService()

        await Effect.runPromise(
            service.export({
                action: '',
                actorId: 'u1',
                targetId: '',
                from: '',
                correlationId: '',
                requestId: '',
                traceparent: '',
            })
        )

        expect(exportRows).toHaveBeenCalledWith({ query: { actorId: 'u1' } })
    })
})

describe('AccessAuditService.list', () => {
    it('forwards every filter and maps the correlation fields', async () => {
        const { service, list } = makeService()
        list.mockImplementation(() =>
            Effect.succeed({
                data: [
                    {
                        id: 7,
                        action: 'role-change',
                        actorId: 'admin-1',
                        targetId: 'user-1',
                        result: 'success' as const,
                        ip: null,
                        userAgent: null,
                        detail: {},
                        correlationId: 'corr-1',
                        requestId: 'req-1',
                        traceparent:
                            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                        createdAt: new Date('2026-12-01T00:00:00.000Z'),
                    },
                ],
                meta: { limit: 25, hasMore: false },
            })
        )

        const answer = await Effect.runPromise(
            service.list({ ...filters, beforeId: 9, limit: 25 })
        )

        expect(list).toHaveBeenCalledWith({
            query: { ...filters, beforeId: 9, limit: 25 },
        })
        expect(answer.items[0]).toMatchObject({
            correlationId: 'corr-1',
            requestId: 'req-1',
            traceparent:
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        })
    })
})
