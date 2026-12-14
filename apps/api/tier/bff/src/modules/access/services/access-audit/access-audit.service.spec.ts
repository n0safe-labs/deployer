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
    const list = vi.fn(() =>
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

    it('omits blank filters so identity applies only what the caller set', async () => {
        const { service, exportRows } = makeService()

        await Effect.runPromise(
            service.export({ action: '', actorId: 'u1', targetId: '' })
        )

        expect(exportRows).toHaveBeenCalledWith({ query: { actorId: 'u1' } })
    })
})
