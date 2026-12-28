import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { NotificationChannel } from '@deployer/identity-contracts'

import { IntegrationsClientsPort } from '../integrations.clients.port'

import { NotificationsService } from './notifications.service'

const channel = (
    overrides: Partial<NotificationChannel> = {}
): NotificationChannel => ({
    id: 'channel-1',
    scope: 'platform',
    projectId: null,
    kind: 'gotify',
    name: 'Ops Gotify',
    maskedTarget: 'https://gotify.example.com/…cret',
    config: { priority: 5 },
    eventRules: [
        {
            type: 'deployment.failed',
            enabled: false,
            minSeverity: 'critical',
        },
    ],
    severityThreshold: 'warning',
    configured: true,
    notConfiguredReason: null,
    eventTypes: ['deployment.failed'],
    enabled: true,
    createdAt: new Date('2026-12-08T10:00:00.000Z'),
    updatedAt: new Date('2026-12-08T10:00:00.000Z'),
    ...overrides,
})

function harness(list: NotificationChannel[] = []) {
    const created: unknown[] = []
    const updated: unknown[] = []
    const client = {
        channels: {
            list: () => Effect.succeed({ channels: list }),
            deliveries: () =>
                Effect.succeed({
                    deliveries: [
                        {
                            id: 'd1',
                            channelId: 'channel-1',
                            channelName: 'Ops Gotify',
                            kind: 'alert',
                            eventType: 'deployment.failed',
                            status: 'failed',
                            statusCode: 500,
                            error: 'HTTP 500',
                            attempts: 3,
                            createdAt: new Date('2026-12-08T10:00:00.000Z'),
                        },
                    ],
                    nextCursor: null,
                }),
            create: (input: unknown) =>
                Effect.sync(() => {
                    created.push(input)
                    return channel()
                }),
            update: (input: unknown) =>
                Effect.sync(() => {
                    updated.push(input)
                    return channel()
                }),
            delete: () => Effect.succeed({ deleted: true as const }),
            test: () =>
                Effect.succeed({
                    delivered: true,
                    statusCode: 200,
                }),
        },
    }
    const port = {
        bindEffect: () => client,
    }
    const service = new NotificationsService.live()
    const provide = <A, E>(
        effect: Effect.Effect<A, E, IntegrationsClientsPort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    IntegrationsClientsPort,
                    port as unknown as Context.Service.Shape<
                        typeof IntegrationsClientsPort
                    >
                )
            )
        )
    return { service, provide, created, updated }
}

describe('the BFF notifications service', () => {
    it('carries the matrix and readiness without leaking a credential', async () => {
        const { service, provide } = harness([channel()])
        const view = await provide(service.channels())

        expect(view.channels).toHaveLength(1)
        expect(view.channels[0]).toMatchObject({
            kind: 'gotify',
            configured: true,
            severityThreshold: 'warning',
            eventRules: [
                {
                    type: 'deployment.failed',
                    enabled: false,
                    minSeverity: 'critical',
                },
            ],
            config: { priority: 5 },
        })
        // The read model has no write-only field to leak: the target is a mask,
        // and `secrets`/`url` are not part of an identity channel read.
        expect(view.channels[0]).not.toHaveProperty('secrets')
        expect(view.channels[0]).not.toHaveProperty('url')
    })

    it('forwards Apprise destinations as sealed secrets, never readable config', async () => {
        const { service, provide, created } = harness()
        await provide(
            service.createChannel({
                kind: 'apprise',
                name: 'Pager',
                url: 'https://apprise.example.com/notify/deployer',
                config: { tag: 'ops' },
                secrets: { urls: ['pagerduty://token'] },
                events: ['deployment.failed'],
                enabled: true,
            })
        )

        expect(created[0]).toMatchObject({
            config: { tag: 'ops' },
            secrets: { urls: ['pagerduty://token'] },
        })
        expect(
            (created[0] as { config: Record<string, unknown> }).config
        ).not.toHaveProperty('urls')
    })

    it('hides the SMTP email kind the integrations editor does not own', async () => {
        const { service, provide } = harness([
            channel({ kind: 'email', name: 'Email alerts' }),
        ])
        const view = await provide(service.channels())

        expect(view.channels).toHaveLength(0)
    })

    it('forwards a new channel with secrets, config and the event matrix', async () => {
        const { service, provide, created } = harness()
        const saved = await provide(
            service.createChannel({
                kind: 'gotify',
                name: 'Ops Gotify',
                url: 'https://gotify.example.com',
                secrets: { token: 'app-token' },
                config: { priority: 5 },
                events: ['deployment.failed'],
                eventRules: {
                    'deployment.failed': {
                        enabled: false,
                        minSeverity: null,
                    },
                },
                severityThreshold: 'warning',
                enabled: true,
            })
        )

        expect(saved).toMatchObject({
            id: 'channel-1',
            name: 'Ops Gotify',
            kind: 'gotify',
        })
        expect(created[0]).toMatchObject({
            scope: 'platform',
            kind: 'gotify',
            eventTypes: ['deployment.failed'],
            secrets: { token: 'app-token' },
            config: { priority: 5 },
            eventRules: {
                'deployment.failed': { enabled: false },
            },
            severityThreshold: 'warning',
        })
        expect(JSON.stringify(saved)).not.toContain('app-token')
    })

    it('forwards an event-only matrix update', async () => {
        const { service, provide, updated } = harness()
        await provide(
            service.updateChannel('channel-1', {
                eventRules: {
                    'node.down': { enabled: true, minSeverity: 'warning' },
                },
            })
        )

        expect(updated[0]).toMatchObject({
            params: { id: 'channel-1' },
            body: {
                eventRules: {
                    'node.down': { enabled: true, minSeverity: 'warning' },
                },
            },
        })
    })

    it('carries the attempt count into the delivery ledger view', async () => {
        const { service, provide } = harness([channel()])
        const page = await provide(
            service.deliveries({ channelId: 'channel-1' })
        )

        expect(page.deliveries[0]).toMatchObject({
            status: 'failed',
            attempts: 3,
            eventLabel: 'Release failed',
        })
    })
})
