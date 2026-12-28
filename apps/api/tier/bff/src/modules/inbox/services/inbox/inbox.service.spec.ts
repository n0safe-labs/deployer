import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    InboxAttentionList,
    InboxFilter,
    InboxList,
    InboxSource,
} from '@deployer/bff-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { ATTENTION_SOURCES } from '../../../attention/attention-sources'
import { AttentionInboxService } from '../../../attention/services/attention-inbox/attention-inbox.service'
import { AttentionService } from '../../../attention/services/attention/attention.service'

import { DEFAULT_INBOX_TIMEOUT_MS, InboxService } from './inbox.service'

type FakeList = (
    userId: string,
    filter: InboxFilter
) => Effect.Effect<InboxAttentionList>

type FakeSnooze = (
    userId: string,
    fingerprint: string,
    until: string
) => Effect.Effect<void, unknown>

function makeService(
    options: {
        list?: FakeList
        snooze?: FakeSnooze
    } = {}
) {
    const attentionInbox = {
        list:
            options.list ??
            (() =>
                Effect.succeed({
                    items: [],
                    meta: { total: 0, limit: 100, offset: 0, hasMore: false },
                    notChecked: [],
                    generatedAt: '2026-12-08T12:00:00.000Z',
                })),
        bell: () => Effect.never,
    } as unknown as AttentionInboxService['Service']

    const attention = {
        conditions: () => Effect.never,
        list: () => Effect.never,
        markSeen: () => Effect.never,
        snooze: options.snooze ?? (() => Effect.never),
        dismiss: () => Effect.never,
        restore: () => Effect.never,
    } as unknown as AttentionService['Service']

    return provideTo(new InboxService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(AttentionInboxService, attentionInbox),
            Effect.provideService(AttentionService, attention),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        )
    ) as unknown as {
        list: (
            userId: string,
            filter: InboxFilter,
            options?: { timeoutMs?: number }
        ) => Effect.Effect<InboxList | InboxAttentionList>
        snooze: (
            userId: string,
            fingerprint: string,
            until: string
        ) => Effect.Effect<{ ok: boolean }, unknown>
    }
}

describe('InboxService.list', () => {
    it('defaults the aggregation budget to 3.5 seconds', () => {
        expect(DEFAULT_INBOX_TIMEOUT_MS).toBe(3_500)
    })

    it('answers with an empty queue and names every source when the read hangs', async () => {
        const list = vi.fn(
            (_userId: string, _filter: InboxFilter) => Effect.never
        )
        const service = makeService({ list })

        const result = await Effect.runPromise(
            service.list('user-1', 'open', { timeoutMs: 10 })
        )

        const timedOut = result as InboxList
        expect(list).toHaveBeenCalledWith('user-1', {
            state: 'open',
            limit: 100,
            offset: 0,
        })
        expect(timedOut.items).toEqual([])
        expect(timedOut.notChecked).toEqual([...ATTENTION_SOURCES])
        expect(timedOut.notCheckedDetails).toEqual(
            ATTENTION_SOURCES.map((source) => ({
                source,
                reason: 'inbox aggregation timed out after 10ms',
                timedOut: true,
            }))
        )
    })

    it('passes the persisted not-checked sources through', async () => {
        const list = vi.fn((_userId: string, _filter: InboxFilter) =>
            Effect.succeed({
                items: [],
                meta: { total: 0, limit: 100, offset: 0, hasMore: false },
                notChecked: ['approvals', 'incidents'] as InboxSource[],
                generatedAt: '2026-12-08T12:00:00.000Z',
            })
        )
        const service = makeService({ list })

        const result = await Effect.runPromise(service.list('user-1', 'open'))

        const page = result as InboxAttentionList
        expect(page.notChecked).toEqual(['approvals', 'incidents'])
        expect(page.generatedAt).toBe('2026-12-08T12:00:00.000Z')
    })
})

describe('InboxService quiet writes', () => {
    it('does not report ok when the attention store refused the write', async () => {
        const service = makeService({
            snooze: () =>
                Effect.fail(
                    new StorageFailure({ cause: new Error('database is down') })
                ),
        })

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
