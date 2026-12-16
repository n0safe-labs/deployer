import { describe, expect, it } from 'vitest'

import {
    attemptsState,
    githubInstallUrl,
    inboundWebhookUrl,
    latestAttempts,
    toBitbucketAccount,
    toChannel,
    toGiteaAccount,
    toGithubApp,
    toGitlabAccount,
    toPushDevice,
    type DeliveryRow,
} from './mappers'

const delivery = (over: Partial<DeliveryRow>): DeliveryRow => ({
    id: 'd1',
    channelId: 'c1',
    channelName: 'Ops',
    kind: 'alert',
    eventType: 'node.down',
    status: 'delivered',
    statusCode: 200,
    error: null,
    createdAt: '2026-01-02T10:00:00.000Z',
    ...over,
})

describe('toGithubApp', () => {
    it('tells a stored token from an app, and hides the placeholder app id', () => {
        const base = {
            id: 'a',
            name: 'x',
            isActive: true,
            createdAt: 'c',
            updatedAt: 'u',
        }
        expect(toGithubApp({ ...base, appId: 'pat' })).toMatchObject({
            kind: 'token',
            appId: null,
        })
        expect(toGithubApp({ ...base, appId: '123' })).toMatchObject({
            kind: 'app',
            appId: '123',
        })
    })
})

describe('toGitlabAccount', () => {
    it('carries webhook status and defaults absent fields to "not configured"', () => {
        const base = {
            id: 'g',
            name: 'GitLab',
            url: 'https://gitlab.example.com',
            isActive: true,
            createdAt: 'c',
            updatedAt: 'u',
        }
        expect(toGitlabAccount(base)).toMatchObject({
            webhookConfigured: false,
            webhookUrl: null,
            lastDelivery: null,
            lastPreviewUrl: null,
        })
        expect(
            toGitlabAccount({
                ...base,
                webhookConfigured: true,
                webhookUrl: 'https://deploy.example.com/webhooks/gitlab',
                lastDelivery: {
                    deliveryId: 'e1',
                    event: 'merge_request',
                    receivedAt: '2026-12-04T10:00:00.000Z',
                },
                lastPreviewUrl: 'https://preview-pr-7.example.com',
            })
        ).toMatchObject({
            webhookConfigured: true,
            lastDelivery: { event: 'merge_request' },
            lastPreviewUrl: 'https://preview-pr-7.example.com',
        })
    })
})

describe('toGiteaAccount', () => {
    it('carries the validated login and webhook status', () => {
        expect(
            toGiteaAccount({
                id: 'g',
                name: 'Gitea',
                url: 'https://gitea.example.com',
                username: 'acme',
                isActive: true,
                webhookConfigured: true,
                webhookUrl: 'https://deploy.example.com/webhooks/gitea',
                lastDelivery: null,
                lastPreviewUrl: null,
                createdAt: 'c',
                updatedAt: 'u',
            })
        ).toEqual({
            id: 'g',
            name: 'Gitea',
            url: 'https://gitea.example.com',
            username: 'acme',
            isActive: true,
            webhookConfigured: true,
            webhookUrl: 'https://deploy.example.com/webhooks/gitea',
            lastDelivery: null,
            lastPreviewUrl: null,
            createdAt: 'c',
            updatedAt: 'u',
        })
    })

    it('defaults a missing login and webhook fields safely', () => {
        expect(
            toGiteaAccount({
                id: 'g',
                name: 'Gitea',
                url: 'https://gitea.example.com',
                isActive: true,
                createdAt: 'c',
                updatedAt: 'u',
            })
        ).toMatchObject({
            username: null,
            webhookConfigured: false,
            webhookUrl: null,
            lastDelivery: null,
            lastPreviewUrl: null,
        })
    })
})

describe('toBitbucketAccount', () => {
    it('copies the public account fields and never invents credentials', () => {
        expect(
            toBitbucketAccount({
                id: 'bb-1',
                name: 'Acme',
                workspace: 'acme',
                username: 'bot',
                authType: 'app_password',
                isActive: true,
                status: 'webhook_missing',
                webhookConfigured: false,
                webhookUrl: null,
                lastDelivery: null,
                lastPreviewUrl: null,
                createdAt: 'c',
                updatedAt: 'u',
            })
        ).toEqual({
            id: 'bb-1',
            name: 'Acme',
            workspace: 'acme',
            username: 'bot',
            authType: 'app_password',
            isActive: true,
            status: 'webhook_missing',
            webhookConfigured: false,
            webhookUrl: null,
            lastDelivery: null,
            lastPreviewUrl: null,
            createdAt: 'c',
            updatedAt: 'u',
        })
    })
})

describe('githubInstallUrl / inboundWebhookUrl', () => {
    it('builds the install page from the slug and says nothing without one', () => {
        expect(githubInstallUrl('my-app')).toBe(
            'https://github.com/apps/my-app/installations/new'
        )
        expect(githubInstallUrl(null)).toBeNull()
        expect(githubInstallUrl('')).toBeNull()
    })

    it('appends the webhook route to the public address, once', () => {
        expect(inboundWebhookUrl('https://deploy.example.com/')).toBe(
            'https://deploy.example.com/webhooks/github'
        )
        expect(inboundWebhookUrl(null)).toBeNull()
        expect(inboundWebhookUrl('  ')).toBeNull()
    })
})

describe('latestAttempts', () => {
    it('keeps the first (newest) row of each channel', () => {
        const latest = latestAttempts([
            delivery({ id: '1', status: 'failed', statusCode: 500 }),
            delivery({ id: '2', status: 'delivered' }),
            delivery({ id: '3', channelId: 'c2' }),
        ])
        expect(latest.get('c1')?.status).toBe('failed')
        expect(latest.has('c2')).toBe(true)
    })
})

describe('attemptsState', () => {
    it('separates a complete window, a partial one and a failed read', () => {
        expect(attemptsState(null)).toBe('unavailable')
        expect(attemptsState({ rows: [], nextCursor: null })).toBe('complete')
        expect(attemptsState({ rows: [], nextCursor: 'abc' })).toBe('partial')
    })
})

describe('toChannel', () => {
    const row = {
        id: 'c1',
        kind: 'slack' as const,
        name: 'Ops',
        maskedTarget: 'https://hooks.slack.com/…',
        config: {},
        eventRules: [],
        severityThreshold: null,
        configured: true,
        notConfiguredReason: null,
        eventTypes: [],
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-03T00:00:00.000Z',
    }

    it('resolves an empty filter to every switchable event', () => {
        const channel = toChannel(row, null)
        expect(channel.allEvents).toBe(true)
        expect(channel.receives).toContain('deployment.failed')
        expect(channel.receives).not.toContain('service.down')
    })

    it('flags an attempt older than the last edit', () => {
        const attempt = latestAttempts([delivery({})]).get('c1') ?? null
        expect(toChannel(row, attempt).changedSinceAttempt).toBe(true)
        expect(
            toChannel(
                { ...row, updatedAt: '2026-01-01T00:00:00.000Z' },
                attempt
            ).changedSinceAttempt
        ).toBe(false)
        expect(toChannel(row, null).changedSinceAttempt).toBe(false)
    })

    it('applies an explicit matrix rule to the received summary', () => {
        const channel = toChannel(
            {
                ...row,
                eventTypes: ['node.down'],
                eventRules: [
                    {
                        type: 'deployment.failed',
                        enabled: true,
                        minSeverity: null,
                    },
                    { type: 'node.down', enabled: false, minSeverity: null },
                ],
            },
            null
        )

        expect(channel.receives).toEqual(['deployment.failed'])
    })

    it('names stored types nothing knows', () => {
        const channel = toChannel(
            { ...row, eventTypes: ['node.down', 'mystery.event'] },
            null
        )
        expect(channel.allEvents).toBe(false)
        expect(channel.receives).toEqual(['node.down'])
        expect(channel.unknownEventTypes).toEqual(['mystery.event'])
    })
})

describe('toPushDevice', () => {
    it('keeps a device that never sent anything as null, not as a date', () => {
        const device = toPushDevice({
            id: 'p',
            endpoint: 'https://push.example/1',
            deviceName: null,
            userAgent: null,
            isActive: true,
            createdAt: '2026-01-01T00:00:00.000Z',
            lastUsedAt: null,
        })
        expect(device.lastUsedAt).toBeNull()
        expect(device.name).toBeNull()
    })
})
