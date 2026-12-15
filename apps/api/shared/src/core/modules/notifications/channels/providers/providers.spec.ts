import { createHmac } from 'node:crypto'

import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { postForm, postJson } from '../http/http'

import {
    appriseAdapter,
    gotifyAdapter,
    larkAdapter,
    mattermostAdapter,
    ntfyAdapter,
    pushoverAdapter,
    resendAdapter,
    teamsAdapter,
} from './providers'

import type { ChannelTarget, NotificationMessage } from '../../types'

vi.mock('../http/http', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../http/http')>()
    return {
        ...actual,
        postJson: vi.fn(() =>
            Promise.resolve({ delivered: true, statusCode: 200, attempts: 1 })
        ),
        postForm: vi.fn(() =>
            Promise.resolve({ delivered: true, statusCode: 200, attempts: 1 })
        ),
    }
})

const message: NotificationMessage = {
    eventId: '11111111-1111-4111-8111-111111111111',
    eventType: 'deployment.failed',
    severity: 'critical',
    title: 'Deployment failed — api',
    body: 'The release did not become healthy.',
    resourceKey: 'deployment:dep-1',
    projectId: null,
    occurredAt: '2026-12-08T10:00:00.000Z',
    link: 'https://deployer.example.com/dashboard/deployments?deploymentId=dep-1',
}

function target(overrides: Partial<ChannelTarget> = {}): ChannelTarget {
    return {
        kind: 'ntfy',
        url: 'https://notify.example.com',
        signingSecret: null,
        config: {},
        secrets: {},
        userIds: [],
        recipients: [],
        ...overrides,
    }
}

const send = (adapter: typeof ntfyAdapter, input: ChannelTarget) =>
    Effect.runPromise(adapter.send(input, message))

describe('the ntfy adapter', () => {
    beforeEach(() => {
        vi.mocked(postJson).mockClear()
    })

    it('appends the topic and sends the bearer token', async () => {
        const outcome = await send(
            ntfyAdapter,
            target({
                config: { topic: 'deployer', priority: 5, tags: ['warning'] },
                secrets: { token: 'ntfy-token' },
            })
        )

        expect(outcome.delivered).toBe(true)
        const [url, payload, headers] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(url).toBe('https://notify.example.com/deployer')
        expect(payload).toMatchObject({
            title: message.title,
            message: expect.stringContaining(message.body) as unknown,
            priority: 5,
            tags: ['warning'],
            click: message.link,
        })
        expect(headers).toMatchObject({
            authorization: 'Bearer ntfy-token',
            Markdown: 'yes',
        })
    })

    it('refuses to send without a topic', async () => {
        const outcome = await send(ntfyAdapter, target())

        expect(outcome).toMatchObject({
            delivered: false,
            error: expect.stringContaining('topic') as unknown,
        })
        expect(postJson).not.toHaveBeenCalled()
    })

    it('forwards the test send budget to the transport', async () => {
        await Effect.runPromise(
            ntfyAdapter.send(
                target({ config: { topic: 'deployer' } }),
                message,
                { maxAttempts: 1, budgetMs: 40 }
            )
        )

        const [, , , retry] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(retry).toEqual({ maxAttempts: 1, timeoutMs: 40 })
    })
})

describe('the gotify adapter', () => {
    beforeEach(() => {
        vi.mocked(postJson).mockClear()
    })

    it('posts to /message with the application token in a header', async () => {
        const outcome = await send(
            gotifyAdapter,
            target({
                kind: 'gotify',
                url: 'https://gotify.example.com',
                secrets: { token: 'app-token' },
            })
        )

        expect(outcome.delivered).toBe(true)
        const [url, payload, headers] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(url).toBe('https://gotify.example.com/message')
        expect(headers).toMatchObject({ 'x-gotify-key': 'app-token' })
        expect(payload).toMatchObject({
            title: message.title,
            message: expect.stringContaining(message.body) as unknown,
            priority: 8,
        })
    })

    it('reports a missing token instead of attempting the request', async () => {
        const outcome = await send(
            gotifyAdapter,
            target({ kind: 'gotify', url: 'https://gotify.example.com' })
        )

        expect(outcome.delivered).toBe(false)
        expect(outcome.error).toContain('application token')
        expect(postJson).not.toHaveBeenCalled()
    })
})

describe('the pushover adapter', () => {
    beforeEach(() => {
        vi.mocked(postForm).mockClear()
    })

    it('sends both credentials as form fields to the fixed endpoint', async () => {
        const outcome = await send(
            pushoverAdapter,
            target({
                kind: 'pushover',
                url: null,
                secrets: { token: 'app-token', userKey: 'user-key' },
            })
        )

        expect(outcome.delivered).toBe(true)
        const [url, fields] = vi.mocked(postForm).mock.calls[0] ?? []
        expect(url).toBe('https://api.pushover.net/1/messages.json')
        expect(fields).toMatchObject({
            token: 'app-token',
            user: 'user-key',
            title: message.title,
            priority: '1',
            url: message.link,
        })
    })

    it('requires the user key beside the application token', async () => {
        const outcome = await send(
            pushoverAdapter,
            target({
                kind: 'pushover',
                url: null,
                secrets: { token: 'app-token' },
            })
        )

        expect(outcome.delivered).toBe(false)
        expect(outcome.error).toContain('user key')
        expect(postForm).not.toHaveBeenCalled()
    })

    it('forwards the test send budget to the form transport', async () => {
        await Effect.runPromise(
            pushoverAdapter.send(
                target({
                    kind: 'pushover',
                    url: null,
                    secrets: { token: 'app-token', userKey: 'user-key' },
                }),
                message,
                { maxAttempts: 1, budgetMs: 40 }
            )
        )

        const [, , , retry] = vi.mocked(postForm).mock.calls[0] ?? []
        expect(retry).toEqual({ maxAttempts: 1, timeoutMs: 40 })
    })
})

describe('the chat-shaped adapters', () => {
    beforeEach(() => {
        vi.mocked(postJson).mockClear()
    })

    it('mattermost sends Markdown text and the channel override', async () => {
        await send(
            mattermostAdapter,
            target({
                kind: 'mattermost',
                url: 'https://mattermost.example.com/hooks/abc',
                config: { channel: 'ops', username: 'Deployer' },
            })
        )

        const [, payload] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(payload).toMatchObject({
            text: expect.stringContaining(message.title) as unknown,
            channel: 'ops',
            username: 'Deployer',
        })
    })

    it('teams wraps an adaptive card in a message envelope', async () => {
        await send(
            teamsAdapter,
            target({
                kind: 'teams',
                url: 'https://prod.logic.azure.com/workflows/abc',
            })
        )

        const [, payload] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(payload).toMatchObject({
            type: 'message',
            attachments: [
                expect.objectContaining({
                    contentType: 'application/vnd.microsoft.card.adaptive',
                    content: expect.objectContaining({
                        type: 'AdaptiveCard',
                        version: '1.4',
                    }) as unknown,
                }) as unknown,
            ],
        })
    })

    it('lark signs timestamp + secret and sends an interactive card', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)

        await send(
            larkAdapter,
            target({
                kind: 'lark',
                url: 'https://open.larksuite.com/open-apis/bot/v2/hook/xyz',
                secrets: { larkSecret: 'lark-secret' },
            })
        )

        const timestamp = '1700000000'
        const expected = createHmac('sha256', `${timestamp}\nlark-secret`)
            .update('')
            .digest('base64')
        const [, payload] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(payload).toMatchObject({
            msg_type: 'interactive',
            timestamp,
            sign: expected,
        })
        expect(payload).toMatchObject({
            card: expect.objectContaining({
                header: expect.objectContaining({
                    template: 'red',
                }) as unknown,
            }) as unknown,
        })
    })

    it('apprise sends sealed destinations when configured', async () => {
        await send(
            appriseAdapter,
            target({
                kind: 'apprise',
                url: 'https://apprise.example.com/notify/deployer',
                config: { tag: 'ops' },
                secrets: { urls: ['pagerduty://token'] },
            })
        )

        const [, payload] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(payload).toMatchObject({
            urls: ['pagerduty://token'],
            tag: 'ops',
            title: message.title,
            type: 'failure',
        })
    })
})

describe('the resend adapter', () => {
    beforeEach(() => {
        vi.mocked(postJson).mockClear()
    })

    it('posts to the fixed API with a bearer key and the verified sender', async () => {
        const outcome = await send(
            resendAdapter,
            target({
                kind: 'resend',
                url: null,
                config: { from: 'alerts@example.com' },
                secrets: { apiKey: 're_123' },
                recipients: ['ops@example.com'],
            })
        )

        expect(outcome.delivered).toBe(true)
        const [url, payload, headers] = vi.mocked(postJson).mock.calls[0] ?? []
        expect(url).toBe('https://api.resend.com/emails')
        expect(headers).toMatchObject({ authorization: 'Bearer re_123' })
        expect(payload).toMatchObject({
            from: 'alerts@example.com',
            to: ['ops@example.com'],
            subject: message.title,
        })
    })

    it('does not fabricate a send without an API key', async () => {
        const outcome = await send(
            resendAdapter,
            target({
                kind: 'resend',
                url: null,
                config: { from: 'alerts@example.com' },
                recipients: ['ops@example.com'],
            })
        )

        expect(outcome.delivered).toBe(false)
        expect(outcome.error).toContain('API key')
        expect(postJson).not.toHaveBeenCalled()
    })
})
