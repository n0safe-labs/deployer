import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { postJson } from '../http/http'

import {
    discordAdapter,
    slackAdapter,
    signWebhookPayload,
    webhookAdapter,
} from './adapters'

import type { ChannelTarget, NotificationMessage } from '../../types'

vi.mock('../http/http', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../http/http')>()
    return {
        ...actual,
        postJson: vi.fn(() =>
            Promise.resolve({ delivered: true, statusCode: 200 })
        ),
    }
})

const message: NotificationMessage = {
    eventId: '11111111-1111-4111-8111-111111111111',
    eventType: 'service.down',
    severity: 'critical',
    title: 'Service down — api',
    body: 'service.down (environment: production)',
    resourceKey: 'service:api',
    projectId: null,
    occurredAt: '2026-11-16T10:00:00.000Z',
    link: 'https://deployer.example.com/dashboard/services/api',
}

const target = (overrides: Partial<ChannelTarget> = {}): ChannelTarget => ({
    kind: 'slack',
    url: 'https://hooks.slack.com/services/T/B/SECRET',
    signingSecret: null,
    config: {},
    secrets: {},
    userIds: [],
    recipients: [],
    ...overrides,
})

describe('chat adapters', () => {
    beforeEach(() => {
        vi.mocked(postJson).mockClear()
    })

    it('slack sends mrkdwn text and a link, never an embed', async () => {
        await Effect.runPromise(slackAdapter.send(target(), message))

        const [url, payload] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(url).toBe(target().url)
        expect(payload).toMatchObject({
            text: expect.stringContaining('*Service down — api*') as unknown,
        })
        expect(JSON.stringify(payload)).toContain(
            'https://deployer.example.com/dashboard/services/api'
        )
    })

    it('discord sends content plus a severity-coloured embed', async () => {
        await Effect.runPromise(
            discordAdapter.send(
                target({
                    kind: 'discord',
                    url: 'https://discord.com/api/webhooks/1/x',
                }),
                message
            )
        )

        const [, payload] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(payload).toMatchObject({
            content: expect.stringContaining(
                '**Service down — api**'
            ) as unknown,
            embeds: [
                expect.objectContaining({
                    title: 'service.down',
                    color: 0xd93025,
                    timestamp: message.occurredAt,
                }) as unknown,
            ],
        })
    })

    it('refuses to send without a target URL', async () => {
        const outcome = await Effect.runPromise(
            slackAdapter.send(target({ url: null }), message)
        )

        expect(outcome.delivered).toBe(false)
        expect(postJson).not.toHaveBeenCalled()
    })

    it('forwards the test send budget to the transport', async () => {
        await Effect.runPromise(
            slackAdapter.send(target(), message, {
                maxAttempts: 1,
                budgetMs: 40,
            })
        )

        const [, , , retry] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(retry).toEqual({ maxAttempts: 1, timeoutMs: 40 })
    })
})

describe('webhook adapter', () => {
    beforeEach(() => {
        vi.mocked(postJson).mockClear()
    })

    it('signs timestamp + body when a secret is configured', async () => {
        await Effect.runPromise(
            webhookAdapter.send(
                target({
                    kind: 'webhook',
                    url: 'https://example.com/hook',
                    signingSecret: 'a-signing-secret',
                }),
                message
            )
        )

        const [, payload, rawHeaders] = vi.mocked(postJson).mock.calls[0] ?? []
        const headers: Record<string, string> = rawHeaders ?? {}
        const timestamp = headers['x-deployer-timestamp'] ?? ''
        const expected = signWebhookPayload(
            'a-signing-secret',
            timestamp,
            JSON.stringify(payload)
        )
        expect(headers).toMatchObject({
            'x-deployer-event': 'service.down',
            'x-deployer-signature': `sha256=${expected}`,
        })
    })

    it('omits the signature header when no secret is stored', async () => {
        await Effect.runPromise(
            webhookAdapter.send(
                target({ kind: 'webhook', url: 'https://example.com/hook' }),
                message
            )
        )

        const [, , headers] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(headers).not.toHaveProperty('x-deployer-signature')
    })
})
