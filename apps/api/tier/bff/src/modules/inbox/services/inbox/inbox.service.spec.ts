import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    InboxAttentionList,
    InboxFilter,
    InboxList,
    InboxSource,
} from '@deployer/bff-contracts'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { ATTENTION_SOURCES } from '../../../attention/attention-sources'
import { AttentionClientsPort } from '../../../attention/attention.clients.port'
import { AttentionService } from '../../../attention/services/attention/attention.service'
import { AttentionInboxService } from '../../../attention/services/attention-inbox/attention-inbox.service'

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
            Effect.provideService(AttentionService, attention)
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

describe('InboxService approval mapping', () => {
    const approval = {
        id: 'req-1',
        permission: 'role:assign',
        requesterId: 'user-1',
        requesterName: 'Requester',
        via: null,
        scope: { organizationId: 'org-1' },
        actionHash: 'a'.repeat(64),
        actionType: 'organization.role_binding.grant',
        actionId: 'org-1:b-1',
        resourceHash: 'r'.repeat(64),
        reason: 'tenant access change',
        requiredApprovals: 1,
        status: 'pending' as const,
        ttlSec: 3600,
        expiresAt: new Date(Date.now() + 3_600_000),
        consumedAt: null,
        createdAt: new Date('2026-12-16T10:00:00.000Z'),
        approvals: 0,
    }

    const makeApprovalService = (
        overrides: { list?: unknown; decide?: unknown } = {}
    ) => {
        const clients = {
            effectFor: () => ({
                list:
                    overrides.list ??
                    (() => Effect.succeed({ data: [approval] })),
                decide:
                    overrides.decide ??
                    (() =>
                        Effect.succeed({
                            ...approval,
                            status: 'approved',
                            approvals: 1,
                        })),
            }),
        } as unknown as AttentionClientsPort['Service']
        return provideTo(new InboxService.live(), (effect) =>
            effect.pipe(Effect.provideService(AttentionClientsPort, clients))
        ) as unknown as {
            listApprovals: (userId: string) => Effect.Effect<{
                items: Record<string, unknown>[]
                notChecked: string[]
            }>
            decideApproval: (
                id: string,
                decision: 'approve' | 'deny',
                reason: string | undefined
            ) => Effect.Effect<Record<string, unknown>>
        }
    }

    it('maps the bound action, status, consumption facts and decision-sheet link', async () => {
        const service = makeApprovalService()
        const list = await Effect.runPromise(service.listApprovals('user-1'))
        expect(list.notChecked).toEqual([])
        expect(list.items[0]).toMatchObject({
            id: 'req-1',
            permission: 'role:assign',
            actionType: 'organization.role_binding.grant',
            actionId: 'org-1:b-1',
            resourceHash: 'r'.repeat(64),
            status: 'pending',
            expired: false,
            consumedAt: null,
            isOwn: true,
            to: '/inbox?approval=req-1',
        })
    })

    it('marks an expired pending approval and carries action fields through decide', async () => {
        const expiredService = makeApprovalService({
            list: () =>
                Effect.succeed({
                    data: [
                        {
                            ...approval,
                            expiresAt: new Date(Date.now() - 1000),
                        },
                    ],
                }),
        })
        const expired = await Effect.runPromise(
            expiredService.listApprovals('other-user')
        )
        expect(expired.items[0]).toMatchObject({
            expired: true,
            isOwn: false,
        })

        const service = makeApprovalService()
        const decided = await Effect.runPromise(
            service.decideApproval('req-1', 'approve', 'looks good')
        )
        expect(decided).toMatchObject({
            id: 'req-1',
            status: 'approved',
            actionType: 'organization.role_binding.grant',
            actionId: 'org-1:b-1',
            resourceHash: 'r'.repeat(64),
            expired: false,
            to: '/inbox?approval=req-1',
        })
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
