import { afterEach, describe, expect, it, vi } from 'vitest'

import { OfflineQueuedError, sendOrQueueMutation } from './queue'

const payload = {
    projectId: 'proj-1',
    resourceKind: 'service' as const,
    resourceId: 'svc-1',
    body: 'Queue gating check',
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('sendOrQueueMutation gating', () => {
    it('never sends and queues a safe action while offline', async () => {
        vi.stubGlobal('navigator', { onLine: false })
        const send = vi.fn(async () => 'sent')
        await expect(
            sendOrQueueMutation('comment.create', payload, send)
        ).rejects.toBeInstanceOf(OfflineQueuedError)
        expect(send).not.toHaveBeenCalled()
    })

    it('queues when an online send gets the typed offline refusal', async () => {
        vi.stubGlobal('navigator', { onLine: true })
        const send = vi.fn(async () => {
            throw { code: 'offline_read_only', message: 'offline' }
        })
        await expect(
            sendOrQueueMutation(
                'comment.create',
                { ...payload, body: 'Dropped while offline' },
                send
            )
        ).rejects.toBeInstanceOf(OfflineQueuedError)
        expect(send).toHaveBeenCalledTimes(1)
    })

    it('sends online and does not queue non-offline server refusals', async () => {
        vi.stubGlobal('navigator', { onLine: true })
        await expect(
            sendOrQueueMutation(
                'comment.create',
                { ...payload, body: 'Online success' },
                async () => 'sent'
            )
        ).resolves.toBe('sent')

        const failure = new Error('COMMENT_MENTION_UNKNOWN')
        await expect(
            sendOrQueueMutation(
                'comment.create',
                { ...payload, body: 'Online refusal' },
                async () => {
                    throw failure
                }
            )
        ).rejects.toBe(failure)
    })
})
