import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    InboxFilter,
    InboxList,
    InboxSource,
} from '@deployer/bff-contracts'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { AttentionService } from '../../attention/services/attention.service'

import { DEFAULT_INBOX_TIMEOUT_MS, InboxService } from './inbox.service'

import type {
    AttentionListView,
    AttentionFilter,
} from '../../attention/services/attention.service'
import type { Section } from '../../shared/services/screen-read.service'

const SOURCES: readonly InboxSource[] = [
    'approvals',
    'admissions',
    'services',
    'deployments',
    'nodes',
    'ingress',
]

type FakeList = (
    userId: string,
    filter: AttentionFilter
) => Effect.Effect<AttentionListView>

function makeService(list: FakeList) {
    const attention = {
        list,
        markSeen: () => Effect.never,
        snooze: () => Effect.never,
        dismiss: () => Effect.never,
    } as unknown as AttentionService['Service']

    return provideTo(new InboxService.live(), (effect) =>
        effect.pipe(Effect.provideService(AttentionService, attention))
    ) as unknown as {
        list: (
            userId: string,
            filter: InboxFilter,
            options?: { timeoutMs?: number }
        ) => Effect.Effect<InboxList>
    }
}

describe('InboxService.list', () => {
    it('defaults the aggregation budget to 3.5 seconds', () => {
        expect(DEFAULT_INBOX_TIMEOUT_MS).toBe(3_500)
    })

    it('answers with an empty queue and names every source when the fan-out hangs', async () => {
        const list = vi.fn(
            (_userId: string, _filter: InboxFilter) => Effect.never
        )
        const service = makeService(list)

        const result = await Effect.runPromise(
            service.list('user-1', 'open', { timeoutMs: 10 })
        )

        expect(list).toHaveBeenCalledWith('user-1', 'open')
        expect(result.items).toEqual([])
        expect(result.notChecked).toEqual([...SOURCES])
        expect(result.notCheckedDetails).toEqual(
            SOURCES.map((source) => ({
                source,
                reason: 'inbox aggregation timed out after 10ms',
                timedOut: true,
            }))
        )
    })

    it('maps only the failed, contract-known sections into notCheckedDetails', async () => {
        const sections: Section[] = [
            {
                name: 'approvals',
                ok: false,
                reason: 'identity did not answer',
                latencyMs: 21,
            },
            {
                name: 'nodes',
                ok: false,
                reason: 'fleet timed out',
                latencyMs: 2_000,
                timedOut: true,
            },
            { name: 'services', ok: true, latencyMs: 3 },
            { name: 'mystery', ok: false, reason: 'not an inbox source' },
        ]
        const list = vi.fn((_userId: string, _filter: InboxFilter) =>
            Effect.succeed({
                items: [],
                sections,
                generatedAt: '2026-12-08T12:00:00.000Z',
            })
        )
        const service = makeService(list)

        const result = await Effect.runPromise(service.list('user-1', 'open'))

        expect(result.notChecked).toEqual(['approvals', 'nodes'])
        expect(result.notCheckedDetails).toEqual([
            {
                source: 'approvals',
                reason: 'identity did not answer',
                latencyMs: 21,
            },
            {
                source: 'nodes',
                reason: 'fleet timed out',
                latencyMs: 2_000,
                timedOut: true,
            },
        ])
        expect(result.generatedAt).toBe('2026-12-08T12:00:00.000Z')
    })
})

describe('InboxService quiet writes', () => {
    it('does not report ok when the attention store refused the write', async () => {
        const attention = {
            list: () => Effect.never,
            markSeen: () => Effect.never,
            snooze: () =>
                Effect.fail(
                    new StorageFailure({ cause: new Error('database is down') })
                ),
            dismiss: () => Effect.never,
            restore: () => Effect.never,
        } as unknown as AttentionService['Service']
        const service = provideTo(new InboxService.live(), (effect) =>
            effect.pipe(Effect.provideService(AttentionService, attention))
        ) as unknown as {
            snooze: (
                userId: string,
                fingerprint: string,
                until: string
            ) => Effect.Effect<{ ok: boolean }, unknown>
        }

        await expect(
            Effect.runPromise(
                service.snooze(
                    'user-1',
                    'node:n1:silent:1',
                    '2026-12-10T00:00:00.000Z'
                )
            )
        ).rejects.toMatchObject({ _tag: 'StorageFailure' })
    })
})
