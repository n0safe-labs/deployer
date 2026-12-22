import { describe, expect, it, vi } from 'vitest'

import {
    OUTBOX_DEFAULT_TTL_MS,
    OUTBOX_EXPIRED_MESSAGE,
    OUTBOX_MAX_ATTEMPTS,
    OUTBOX_MAX_ITEMS,
    OUTBOX_STATUSES,
    OUTBOX_STORAGE_KEY,
    clearSucceededOutbox,
    enqueueOutbox,
    expireOutbox,
    loadOutbox,
    outboxIdempotencyKey,
    parseOutbox,
    removeOutboxItem,
    replayOutbox,
    retryDelayMs,
    retryOutboxItem,
    saveOutbox,
    serializeOutbox,
    type OutboxItem,
    type OutboxRevalidateResult,
    type OutboxStorage,
} from './outbox'

const NOW = Date.parse('2026-12-22T10:00:00.000Z')

const commentPayload = {
    projectId: 'proj-1',
    resourceKind: 'service' as const,
    resourceId: 'svc-1',
    body: 'Ship it',
}

function enqueueComment(
    items: readonly OutboxItem[],
    body = 'Ship it',
    now = NOW
) {
    const result = enqueueOutbox(items, {
        kind: 'comment.create',
        payload: { ...commentPayload, body },
        now,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected queued comment')
    return result
}

function memoryStorage(
    options: { failGet?: boolean; failSet?: boolean } = {}
): OutboxStorage & { data: Map<string, string> } {
    const data = new Map<string, string>()
    return {
        data,
        getItem(key) {
            if (options.failGet === true) throw new Error('blocked')
            return data.get(key) ?? null
        },
        setItem(key, value) {
            if (options.failSet === true) {
                throw new Error('QuotaExceededError')
            }
            data.set(key, value)
        },
        removeItem(key) {
            data.delete(key)
        },
    }
}

describe('the outbox allowlist and typed refusals', () => {
    it('queues only the closed safe allowlist with idempotency metadata', () => {
        const result = enqueueComment([])
        expect(result.duplicate).toBe(false)
        expect(result.items).toHaveLength(1)
        expect(result.item).toMatchObject({
            kind: 'comment.create',
            payload: commentPayload,
            attempts: 0,
            status: 'queued',
            lastError: null,
        })
        expect(result.item.idempotencyKey).toMatch(/^idem_[0-9a-f]{16}$/)
        expect(Date.parse(result.item.createdAt)).toBe(NOW)
        expect(Date.parse(result.item.expiresAt)).toBe(
            NOW + OUTBOX_DEFAULT_TTL_MS['comment.create']
        )
    })

    it('refuses deploy, rollback and delete with the online-only typed refusal', () => {
        for (const kind of [
            'deploy',
            'rollback',
            'delete',
            'deployment.deploy',
            'release.rollback',
            'comment.delete',
            'service.delete',
        ]) {
            const result = enqueueOutbox([], { kind, payload: {}, now: NOW })
            expect(result.ok).toBe(false)
            if (result.ok) continue
            expect(result.code).toBe('offline_online_only')
            expect(result.message).toMatch(/online-only/i)
            expect(result.message).toMatch(/never queued/i)
        }
    })

    it('refuses unknown action kinds and invalid payloads without queueing', () => {
        const unknown = enqueueOutbox([], {
            kind: 'secrets.reveal',
            payload: { id: 's1' },
            now: NOW,
        })
        expect(unknown.ok).toBe(false)
        if (!unknown.ok) {
            expect(unknown.code).toBe('offline_action_not_queueable')
        }

        const invalid = enqueueOutbox([], {
            kind: 'incident.ack',
            payload: { incidentId: '', extraSecret: 'token' } as never,
            now: NOW,
        })
        expect(invalid.ok).toBe(false)
        if (!invalid.ok) expect(invalid.code).toBe('offline_action_invalid')

        const extraCommentField = enqueueOutbox([], {
            kind: 'comment.create',
            payload: {
                ...commentPayload,
                token: 'not-allowed',
            } as never,
            now: NOW,
        })
        expect(extraCommentField.ok).toBe(false)

        const emptyReason = enqueueOutbox([], {
            kind: 'approval.decide',
            payload: { approvalId: 'a1', decision: 'approve', reason: '  ' },
            now: NOW,
        })
        expect(emptyReason.ok).toBe(false)
    })

    it('keeps keys stable per logical action and deduplicates active/sent items', () => {
        const first = outboxIdempotencyKey('comment.create', commentPayload)
        const reordered = outboxIdempotencyKey('comment.create', {
            resourceKind: 'service',
            resourceId: 'svc-1',
            body: 'Ship it',
            projectId: 'proj-1',
        })
        expect(first).toBe(reordered)
        expect(
            outboxIdempotencyKey('comment.create', {
                ...commentPayload,
                body: 'Ship it later',
            })
        ).not.toBe(first)
        expect(
            outboxIdempotencyKey('incident.ack', { incidentId: 'i1' })
        ).not.toBe(outboxIdempotencyKey('incident.ack', { incidentId: 'i2' }))

        const queued = enqueueComment([])
        const duplicate = enqueueComment(queued.items)
        expect(duplicate.duplicate).toBe(true)
        expect(duplicate.item.id).toBe(queued.item.id)
        expect(duplicate.items).toHaveLength(1)

        const explicitA = enqueueOutbox([], {
            kind: 'incident.ack',
            payload: { incidentId: 'inc-1' },
            idempotencyKey: 'key-1',
            now: NOW,
        })
        const explicitB = enqueueOutbox([], {
            kind: 'incident.ack',
            payload: { incidentId: 'inc-2' },
            idempotencyKey: 'key-1',
            now: NOW,
        })
        expect(explicitA.ok && explicitB.ok).toBe(true)
        if (explicitA.ok && explicitB.ok) {
            expect(explicitB.item.idempotencyKey).toBe('key-1')
            expect(explicitB.duplicate).toBe(false)
        }
    })

    it('expires queued items at their deadline and never resurrects expired ones', () => {
        const queued = enqueueOutbox([], {
            kind: 'incident.ack',
            payload: { incidentId: 'inc-1' },
            ttlMs: 1_000,
            now: NOW,
        })
        expect(queued.ok).toBe(true)
        if (!queued.ok) return
        expect(expireOutbox(queued.items, NOW + 999)).toBe(queued.items)
        const expired = expireOutbox(queued.items, NOW + 1_000)
        expect(expired[0]).toMatchObject({
            status: 'expired',
            lastError: OUTBOX_EXPIRED_MESSAGE,
        })
        expect(
            enqueueOutbox(expired, {
                kind: 'incident.ack',
                payload: { incidentId: 'inc-1' },
                now: NOW + 1_000,
            }).ok
        ).toBe(true)
    })

    it('bounds the ledger and refuses when only active items fill it', () => {
        let items: readonly OutboxItem[] = []
        for (let index = 0; index < OUTBOX_MAX_ITEMS; index += 1) {
            const result = enqueueOutbox(items, {
                kind: 'incident.ack',
                payload: { incidentId: `inc-${String(index)}` },
                now: NOW + index,
            })
            expect(result.ok).toBe(true)
            if (!result.ok) return
            items = result.items
        }
        expect(items).toHaveLength(OUTBOX_MAX_ITEMS)

        const full = enqueueOutbox(items, {
            kind: 'incident.ack',
            payload: { incidentId: 'overflow' },
            now: NOW + 1_000,
        })
        expect(full.ok).toBe(false)
        if (!full.ok) expect(full.code).toBe('outbox_full')

        const first = items[0]
        if (first === undefined) throw new Error('missing first item')
        const withSent = items.map((item) =>
            item.id === first.id
                ? ({ ...item, status: 'succeeded' } as OutboxItem)
                : item
        )
        const next = enqueueOutbox(withSent, {
            kind: 'incident.ack',
            payload: { incidentId: 'overflow' },
            now: NOW + 1_000,
        })
        expect(next.ok).toBe(true)
        if (!next.ok) return
        expect(next.items).toHaveLength(OUTBOX_MAX_ITEMS)
        expect(next.items.some((item) => item.id === first.id)).toBe(false)
        expect(
            next.items.some(
                (item) =>
                    item.kind === 'incident.ack' &&
                    item.payload.incidentId === 'overflow'
            )
        ).toBe(true)
    })
})

describe('outbox persistence and corruption handling', () => {
    it('roundtrips a versioned envelope and saves/loads through storage', () => {
        const queued = enqueueComment([])
        const raw = serializeOutbox(queued.items)
        expect(JSON.parse(raw)).toMatchObject({ version: 1 })
        const parsed = parseOutbox(raw)
        expect(parsed.dropped).toBe(0)
        expect(parsed.items).toEqual(queued.items)

        const storage = memoryStorage()
        expect(saveOutbox(storage, queued.items)).toBe(true)
        expect(storage.data.has(OUTBOX_STORAGE_KEY)).toBe(true)
        const loaded = loadOutbox(storage)
        expect(loaded).toMatchObject({ readable: true, dropped: 0 })
        expect(loaded.items).toEqual(queued.items)

        expect(saveOutbox(storage, [])).toBe(true)
        expect(storage.data.has(OUTBOX_STORAGE_KEY)).toBe(false)
        expect(loadOutbox(storage).items).toEqual([])
    })

    it('drops malformed JSON, wrong versions, bad entries and duplicate ids', () => {
        expect(parseOutbox(null)).toEqual({ items: [], dropped: 0 })
        expect(parseOutbox('{not json')).toEqual({ items: [], dropped: 1 })
        expect(parseOutbox(JSON.stringify({ version: 99, items: [] }))).toEqual(
            { items: [], dropped: 1 }
        )

        const valid = enqueueComment([]).item
        const parsed = parseOutbox(
            JSON.stringify({
                version: 1,
                items: [
                    valid,
                    valid,
                    { ...valid, id: 'ob_bad', kind: 'deploy', payload: {} },
                    { ...valid, id: 'ob_bad2', payload: { body: 'x' } },
                    { ...valid, id: 'ob_bad3', expiresAt: 'not-a-date' },
                    'garbage',
                ],
            })
        )
        expect(parsed.items).toEqual([valid])
        expect(parsed.dropped).toBe(5)

        const inflight = { ...valid, status: 'inflight' }
        const normalized = parseOutbox(
            JSON.stringify({ version: 1, items: [inflight] })
        )
        expect(normalized.items[0]?.status).toBe('retrying')

        const tooMany = parseOutbox(
            JSON.stringify({
                version: 1,
                items: Array.from(
                    { length: OUTBOX_MAX_ITEMS + 2 },
                    (_, index) => ({
                        ...valid,
                        id: `ob_${String(index)}`,
                    })
                ),
            })
        )
        expect(tooMany.items).toHaveLength(OUTBOX_MAX_ITEMS)
        expect(tooMany.dropped).toBe(2)
    })

    it('handles quota and blocked-storage failures honestly', () => {
        const queued = enqueueComment([])
        const quota = memoryStorage({ failSet: true })
        expect(saveOutbox(quota, queued.items)).toBe(false)
        expect(loadOutbox(quota).items).toEqual([])

        const blocked = memoryStorage({ failGet: true })
        expect(loadOutbox(blocked)).toEqual({
            items: [],
            dropped: 0,
            readable: false,
        })
        expect(loadOutbox(null)).toEqual({
            items: [],
            dropped: 0,
            readable: false,
        })
    })
})

describe('online replay with revalidation', () => {
    it('does nothing when offline, even with queued items', async () => {
        const queued = enqueueComment([])
        const revalidate = vi.fn(async (): Promise<OutboxRevalidateResult> => ({
            ok: true,
        }))
        const execute = vi.fn(async () => undefined)
        const result = await replayOutbox(queued.items, {
            online: false,
            now: () => NOW,
            revalidate,
            execute,
        })
        expect(result.items).toEqual(queued.items)
        expect(result.outcomes).toEqual([])
        expect(revalidate).not.toHaveBeenCalled()
        expect(execute).not.toHaveBeenCalled()
    })

    it('revalidates first, replays with the stored idempotency key, then records success', async () => {
        const queued = enqueueComment([])
        const order: string[] = []
        const statuses: string[] = []
        const execute = vi.fn(async (item: OutboxItem) => {
            order.push(`execute:${item.idempotencyKey}`)
        })
        const result = await replayOutbox(queued.items, {
            online: true,
            now: () => NOW + 1_000,
            revalidate: async (item) => {
                order.push(`revalidate:${item.idempotencyKey}`)
                return { ok: true }
            },
            execute,
            onChange: (items) => {
                const status = items[0]?.status
                if (status !== undefined) statuses.push(status)
            },
        })
        expect(order).toEqual([
            `revalidate:${queued.item.idempotencyKey}`,
            `execute:${queued.item.idempotencyKey}`,
        ])
        expect(result.items[0]).toMatchObject({
            status: 'succeeded',
            attempts: 1,
            lastError: null,
        })
        expect(result.outcomes).toEqual([
            {
                id: queued.item.id,
                kind: 'comment.create',
                status: 'succeeded',
                reason: null,
            },
        ])
        expect(statuses).toContain('inflight')
        expect(statuses.at(-1)).toBe('succeeded')
    })

    it('turns a stale/missing target into conflict without executing', async () => {
        const queued = enqueueComment([])
        const execute = vi.fn(async () => undefined)
        const result = await replayOutbox(queued.items, {
            online: true,
            now: () => NOW + 1_000,
            revalidate: async () => ({
                ok: false,
                reason: 'Target changed since queued.',
            }),
            execute,
        })
        expect(execute).not.toHaveBeenCalled()
        expect(result.items[0]).toMatchObject({
            status: 'conflict',
            attempts: 1,
            lastError: 'Target changed since queued.',
        })
        expect(result.outcomes[0]).toMatchObject({
            status: 'conflict',
            reason: 'Target changed since queued.',
        })
    })

    it('bounds automatic retries and then marks the item failed', async () => {
        let items = enqueueComment([]).items
        const revalidate = vi.fn(async (): Promise<OutboxRevalidateResult> => ({
            ok: true,
        }))
        const execute = vi.fn(async () => {
            throw new Error('Network unreachable')
        })
        for (let attempt = 1; attempt <= OUTBOX_MAX_ATTEMPTS; attempt += 1) {
            const result = await replayOutbox(items, {
                online: true,
                now: () => NOW + attempt * 1_000,
                revalidate,
                execute,
            })
            items = result.items
            expect(items[0]?.attempts).toBe(attempt)
            expect(items[0]?.status).toBe(
                attempt < OUTBOX_MAX_ATTEMPTS ? 'retrying' : 'failed'
            )
            expect(items[0]?.lastError).toBe('Network unreachable')
        }
        const afterBound = await replayOutbox(items, {
            online: true,
            now: () => NOW + 10_000,
            revalidate,
            execute,
        })
        expect(afterBound.outcomes).toEqual([])
        expect(execute).toHaveBeenCalledTimes(OUTBOX_MAX_ATTEMPTS)
        expect(retryDelayMs(1)).toBe(5_000)
        expect(retryDelayMs(2)).toBe(10_000)
        expect(retryDelayMs(50)).toBe(120_000)
    })

    it('turns a revalidation read failure into retrying, and expiry during revalidation into expired', async () => {
        const queued = enqueueComment([])
        const execute = vi.fn(async () => undefined)
        const retried = await replayOutbox(queued.items, {
            online: true,
            now: () => NOW + 1_000,
            revalidate: async () => {
                throw new Error('Fresh read failed')
            },
            execute,
        })
        expect(execute).not.toHaveBeenCalled()
        expect(retried.items[0]).toMatchObject({
            status: 'retrying',
            attempts: 1,
            lastError: 'Fresh read failed',
        })

        let clock = NOW
        const expires = enqueueOutbox([], {
            kind: 'incident.ack',
            payload: { incidentId: 'inc-1' },
            ttlMs: 1_000,
            now: NOW,
        })
        if (!expires.ok) throw new Error('expected queued incident ack')
        const expired = await replayOutbox(expires.items, {
            online: true,
            now: () => clock,
            revalidate: async () => {
                clock = NOW + 2_000
                return { ok: true }
            },
            execute,
        })
        expect(execute).not.toHaveBeenCalled()
        expect(expired.items[0]?.status).toBe('expired')
    })

    it('can retry failed/conflict items and removes/clears terminal records', async () => {
        const queued = enqueueComment([])
        const conflict = await replayOutbox(queued.items, {
            online: true,
            now: () => NOW + 1_000,
            revalidate: async () => ({ ok: false, reason: 'Already changed' }),
            execute: async () => undefined,
        })
        expect(conflict.items[0]?.status).toBe('conflict')
        const retried = retryOutboxItem(
            conflict.items,
            queued.item.id,
            NOW + 2_000
        )
        expect(retried[0]).toMatchObject({
            status: 'queued',
            attempts: 0,
            lastError: null,
        })
        const succeeded = await replayOutbox(retried, {
            online: true,
            now: () => NOW + 3_000,
            revalidate: async () => ({ ok: true }),
            execute: async () => undefined,
        })
        expect(succeeded.items[0]?.status).toBe('succeeded')
        expect(removeOutboxItem(succeeded.items, queued.item.id)).toEqual([])
        expect(clearSucceededOutbox(succeeded.items)).toEqual([])
        expect(clearSucceededOutbox(conflict.items)).toEqual(conflict.items)
    })

    it('covers every declared status in the status vocabulary', () => {
        expect([...OUTBOX_STATUSES]).toEqual([
            'queued',
            'inflight',
            'retrying',
            'failed',
            'expired',
            'conflict',
            'succeeded',
        ])
    })
})
