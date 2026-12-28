import { createHmac } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { serializeChannelSecrets } from '../channel-config'
import { signWebhookPayload } from '../channels/adapters/adapters'
import { NotificationChannelNotFound } from '../errors'

import { maskTarget, NotificationChannelsService } from './channels-service'

import type { NotificationDispatcherShape } from '../dispatcher/dispatcher'
import type {
    NewChannelInput,
    NotificationChannelRow,
    NotificationRepositoryShape,
} from '../repository'

const NOW = new Date('2026-11-16T10:00:00.000Z')

const row = (
    input: Partial<NotificationChannelRow> = {}
): NotificationChannelRow => ({
    id: 'channel-1',
    scope: 'platform',
    projectId: null,
    kind: 'slack',
    name: 'ops',
    target: 'https://hooks.slack.com/services/T000/B000/SUPERSECRET',
    signingSecret: null,
    secrets: null,
    config: {},
    eventTypes: [],
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...input,
})

function makeService() {
    const rows: NotificationChannelRow[] = []
    const repository: NotificationRepositoryShape = {
        listChannels: () => Effect.succeed(rows),
        findChannel: (id) =>
            Effect.succeed(rows.find((item) => item.id === id) ?? null),
        createChannel: (input: NewChannelInput) =>
            Effect.sync(() => {
                const created = row({
                    ...input,
                    projectId: input.projectId,
                    target: input.target,
                    secrets: serializeChannelSecrets(input.secrets),
                    config: {
                        ...input.config,
                        ...(input.config.userIds === undefined
                            ? {}
                            : { userIds: [...input.config.userIds] }),
                        ...(input.config.recipients === undefined
                            ? {}
                            : {
                                  recipients: [...input.config.recipients],
                              }),
                    },
                    eventTypes: [...input.eventTypes],
                })
                rows.push(created)
                return created
            }),
        updateChannel: (id, patch) =>
            Effect.sync(() => {
                const index = rows.findIndex((item) => item.id === id)
                const current = rows[index]
                if (current === undefined) return null
                const next: NotificationChannelRow = {
                    ...current,
                    ...patch,
                    secrets:
                        patch.secrets === undefined
                            ? current.secrets
                            : serializeChannelSecrets(patch.secrets),
                    config: patch.config ?? current.config,
                    eventTypes:
                        patch.eventTypes === undefined
                            ? current.eventTypes
                            : [...patch.eventTypes],
                }
                rows[index] = next
                return next
            }),
        deleteChannel: () => Effect.succeed(false),
        findChannelsForEvent: () => Effect.succeed([]),
        findOpenIncident: () => Effect.succeed(null),
        openIncident: () => Effect.die('unused'),
        touchIncident: () => Effect.void,
        resolveIncident: () => Effect.void,
        findDelivery: () => Effect.succeed(null),
        recordDelivery: () => Effect.void,
        listDeliveries: () => Effect.succeed([]),
        resolveEventContext: () =>
            Effect.succeed({
                projectId: null,
                serviceId: null,
                environment: null,
                environmentId: null,
                serviceName: null,
                alertConfig: null,
            }),
        syncAlertRules: () => Effect.succeed({ emailRecipients: 0 }),
    }
    const dispatcher: NotificationDispatcherShape = {
        handle: () => Effect.void,
        dispatchAlert: () => Effect.void,
        testChannel: () => Effect.succeed({ delivered: true, statusCode: 200 }),
        deliverToChannel: () =>
            Effect.succeed({ delivered: true, statusCode: 200 }),
    }
    return {
        service: new NotificationChannelsService.live(repository, dispatcher),
        rows,
    }
}

describe('NotificationChannelsService', () => {
    it('never returns the target secret, only a mask', async () => {
        const { service } = makeService()
        const created = await Effect.runPromise(
            service.create({
                scope: 'platform',
                kind: 'slack',
                name: 'ops',
                url: 'https://hooks.slack.com/services/T000/B000/SUPERSECRET',
            })
        )

        expect(created.maskedTarget).toBe('https://hooks.slack.com/…CRET')
        expect(JSON.stringify(created)).not.toContain('SUPERSECRET')
    })

    it('refuses a non-https URL at write time', async () => {
        const { service } = makeService()
        const result = await Effect.runPromise(
            service
                .create({
                    scope: 'platform',
                    kind: 'webhook',
                    name: 'hook',
                    url: 'http://example.com/hook',
                })
                .pipe(Effect.exit)
        )

        expect(result._tag).toBe('Failure')
    })

    it('requires a project id for a project channel', async () => {
        const { service } = makeService()
        const result = await Effect.runPromise(
            service
                .create({
                    scope: 'project',
                    kind: 'slack',
                    name: 'ops',
                    url: 'https://hooks.slack.com/services/x',
                })
                .pipe(Effect.exit)
        )

        expect(result._tag).toBe('Failure')
    })

    it('requires recipients for a push channel', async () => {
        const { service } = makeService()
        const result = await Effect.runPromise(
            service
                .create({ scope: 'platform', kind: 'push', name: 'devices' })
                .pipe(Effect.exit)
        )

        expect(result._tag).toBe('Failure')
    })

    it('stores email recipients in non-secret config and rejects invalid ones', async () => {
        const { service, rows } = makeService()
        const created = await Effect.runPromise(
            service.create({
                scope: 'platform',
                kind: 'email',
                name: 'on-call',
                recipients: ['ops@example.com', ' OPS@example.com '],
            })
        )

        expect(created.kind).toBe('email')
        expect(rows[0]?.config.recipients).toEqual(['ops@example.com'])

        const invalid = await Effect.runPromise(
            service
                .create({
                    scope: 'platform',
                    kind: 'email',
                    name: 'broken',
                    recipients: ['not-an-address'],
                })
                .pipe(Effect.exit)
        )
        expect(invalid._tag).toBe('Failure')
    })

    it('requires at least one recipient for an email channel', async () => {
        const { service } = makeService()
        const result = await Effect.runPromise(
            service
                .create({ scope: 'platform', kind: 'email', name: 'empty' })
                .pipe(Effect.exit)
        )

        expect(result._tag).toBe('Failure')
    })

    it('refuses an unknown event filter', async () => {
        const { service } = makeService()
        const result = await Effect.runPromise(
            service
                .create({
                    scope: 'platform',
                    kind: 'slack',
                    name: 'ops',
                    url: 'https://hooks.slack.com/services/x',
                    eventTypes: ['deployment.exploded'],
                })
                .pipe(Effect.exit)
        )

        expect(result._tag).toBe('Failure')
    })

    it('stores ntfy configuration and never exposes the sealed token', async () => {
        const { service } = makeService()
        const created = await Effect.runPromise(
            service.create({
                scope: 'platform',
                kind: 'ntfy',
                name: 'phone',
                url: 'https://ntfy.example.com',
                config: { topic: 'deployer', priority: 5 },
                secrets: { token: 'ntfy-super-secret' },
            })
        )

        expect(created).toMatchObject({
            kind: 'ntfy',
            configured: true,
            notConfiguredReason: null,
        })
        expect(created.config).toMatchObject({ topic: 'deployer', priority: 5 })
        expect(JSON.stringify(created)).not.toContain('ntfy-super-secret')
    })

    it('refuses a transport whose required credential is absent', async () => {
        const { service } = makeService()
        const result = await Effect.runPromise(
            service
                .create({
                    scope: 'platform',
                    kind: 'gotify',
                    name: 'gotify',
                    url: 'https://gotify.example.com',
                })
                .pipe(Effect.exit)
        )

        expect(result._tag).toBe('Failure')
    })

    it('validates transport-specific values server-side', async () => {
        const { service } = makeService()
        const badPriority = await Effect.runPromise(
            service
                .create({
                    scope: 'platform',
                    kind: 'pushover',
                    name: 'push',
                    config: { priority: 9 },
                    secrets: { token: 't', userKey: 'u' },
                })
                .pipe(Effect.exit)
        )
        expect(badPriority._tag).toBe('Failure')

        const badTopic = await Effect.runPromise(
            service
                .create({
                    scope: 'platform',
                    kind: 'ntfy',
                    name: 'ntfy',
                    url: 'https://ntfy.example.com',
                    config: { topic: 'has spaces' },
                })
                .pipe(Effect.exit)
        )
        expect(badTopic._tag).toBe('Failure')
    })

    it('validates and stores the event matrix', async () => {
        const { service, rows } = makeService()
        const created = await Effect.runPromise(
            service.create({
                scope: 'platform',
                kind: 'slack',
                name: 'ops',
                url: 'https://hooks.slack.com/services/x',
                eventRules: {
                    'deployment.failed': {
                        enabled: false,
                        minSeverity: 'critical',
                    },
                },
                severityThreshold: 'warning',
            })
        )

        expect(created.eventRules).toEqual([
            {
                type: 'deployment.failed',
                enabled: false,
                minSeverity: 'critical',
            },
        ])
        expect(created.severityThreshold).toBe('warning')
        expect(rows[0]?.config.eventRules?.['deployment.failed']).toEqual({
            enabled: false,
            minSeverity: 'critical',
        })

        const unknown = await Effect.runPromise(
            service
                .update(created.id, {
                    eventRules: {
                        'deployment.exploded': { enabled: true },
                    },
                })
                .pipe(Effect.exit)
        )
        expect(unknown._tag).toBe('Failure')
    })

    it('reports a missing channel on update instead of creating one', async () => {
        const { service } = makeService()
        const error = await Effect.runPromise(
            service.update('missing', { name: 'renamed' }).pipe(Effect.flip)
        )

        expect(error).toBeInstanceOf(NotificationChannelNotFound)
    })

    it('seals Apprise destination URLs and never returns them', async () => {
        const { service, rows } = makeService()
        const created = await Effect.runPromise(
            service.create({
                scope: 'platform',
                kind: 'apprise',
                name: 'pager',
                url: 'https://apprise.example.com/notify/deployer',
                config: { tag: 'ops' },
                secrets: { urls: ['pagerduty://token'] },
            })
        )

        expect(created.config).toEqual({ tag: 'ops' })
        expect(JSON.stringify(created)).not.toContain('pagerduty://token')
        expect(rows[0]?.secrets).toContain('pagerduty://token')
        expect(rows[0]?.config).not.toHaveProperty('urls')
    })

    it('does not return a legacy config.urls value on read', async () => {
        const { service, rows } = makeService()
        rows.push(
            row({
                kind: 'apprise',
                target: 'https://apprise.example.com/notify/deployer',
                config: {
                    tag: 'ops',
                    urls: ['pagerduty://legacy-token'],
                },
            })
        )

        const list = await Effect.runPromise(service.list(null))

        expect(list[0]?.config).not.toHaveProperty('urls')
        expect(JSON.stringify(list)).not.toContain('pagerduty://legacy-token')
    })
})

describe('maskTarget', () => {
    it('keeps the origin and the last four characters only', () => {
        expect(maskTarget('https://discord.com/api/webhooks/1/abcdef')).toBe(
            'https://discord.com/…cdef'
        )
        expect(maskTarget(null)).toBeNull()
        expect(maskTarget('not a url')).toBe('…')
    })
})

describe('signWebhookPayload', () => {
    it('signs timestamp + body with HMAC-SHA256', () => {
        const timestamp = '2026-11-16T10:00:00.000Z'
        const body = '{"eventType":"service.down"}'
        const expected = createHmac('sha256', 'secret')
            .update(`${timestamp}.${body}`)
            .digest('hex')

        expect(signWebhookPayload('secret', timestamp, body)).toBe(expected)
        expect(signWebhookPayload('secret', timestamp, `${body} `)).not.toBe(
            expected
        )
    })
})
