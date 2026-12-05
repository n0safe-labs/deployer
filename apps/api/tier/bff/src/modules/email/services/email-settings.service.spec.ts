import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    NotificationRepository,
    type NotificationChannelRow,
    type NotificationRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'

import { EmailEnvPort } from '../email.ports'

import { EmailSettingsService } from './email-settings.service'

const channel = (
    patch: Partial<NotificationChannelRow> = {}
): NotificationChannelRow => ({
    id: 'channel-1',
    scope: 'platform',
    projectId: null,
    kind: 'email',
    name: 'Email alerts',
    target: null,
    signingSecret: null,
    config: { recipients: ['ops@example.com'] },
    eventTypes: [],
    enabled: true,
    createdAt: new Date('2026-12-05T10:00:00.000Z'),
    updatedAt: new Date('2026-12-05T10:00:00.000Z'),
    ...patch,
})

function harness(
    options: { configured?: boolean; rows?: NotificationChannelRow[] } = {}
) {
    const rows = options.rows ?? []
    const repository: NotificationRepositoryShape = {
        listChannels: () => Effect.succeed(rows),
        findChannel: () => Effect.succeed(null),
        createChannel: (input) =>
            Effect.sync(() => {
                const row = channel({
                    kind: input.kind,
                    name: input.name,
                    config: input.config as NotificationChannelRow['config'],
                    enabled: input.enabled,
                })
                rows.push(row)
                return row
            }),
        updateChannel: (id, patch) =>
            Effect.sync(() => {
                const index = rows.findIndex((row) => row.id === id)
                const current = rows[index]
                if (current === undefined) return null
                const next = { ...current, ...patch } as NotificationChannelRow
                rows[index] = next
                return next
            }),
        deleteChannel: () => Effect.succeed(true),
        findChannelsForEvent: () => Effect.succeed([]),
        findOpenIncident: () => Effect.succeed(null),
        openIncident: () => Effect.die(new Error('not used')),
        touchIncident: () => Effect.void,
        resolveIncident: () => Effect.void,
        findDelivery: () => Effect.succeed(null),
        recordDelivery: () => Effect.void,
        listDeliveries: () => Effect.succeed([]),
        resolveEventContext: () =>
            Effect.succeed({
                projectId: null,
                serviceId: null,
                serviceName: null,
                environment: null,
            }),
        syncAlertRules: () => Effect.succeed({ emailRecipients: 0 }),
    }
    const env = {
        get: (key: string) => {
            if (options.configured !== true) return undefined
            const values: Record<string, string> = {
                SMTP_HOST: 'smtp.example.com',
                SMTP_PORT: '587',
                SMTP_STARTTLS: 'true',
                SMTP_FROM: 'deployer@example.com',
            }
            return values[key]
        },
    }
    const service = new EmailSettingsService.live()
    const provide = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            NotificationRepository | EmailEnvPort
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(NotificationRepository, repository),
                Effect.provideService(EmailEnvPort, env as never)
            )
        )
    return { repository, service, provide, rows }
}

describe('the email settings service', () => {
    it('reports an unconfigured transport and no channel honestly', async () => {
        const { service, provide } = harness()
        const status = await provide(service.status())
        expect(status).toMatchObject({
            configured: false,
            misconfigured: false,
            recipients: [],
            enabled: false,
            channelId: null,
            lastDelivery: null,
        })
        expect(status.reason).toContain('SMTP_HOST')
    })

    it('creates the managed channel with normalized recipients', async () => {
        const { service, provide, rows } = harness({ configured: true })
        const status = await provide(
            service.update({
                recipients: ['ops@example.com', ' OPS@example.com '],
                enabled: true,
            })
        )
        expect(status).toMatchObject({
            configured: true,
            recipients: ['ops@example.com'],
            enabled: true,
        })
        expect(rows).toHaveLength(1)
        expect(rows[0]?.config.recipients).toEqual(['ops@example.com'])
    })

    it('refuses an invalid recipient without writing', async () => {
        const { service, provide, rows } = harness({ configured: true })
        await expect(
            provide(
                service.update({
                    recipients: ['not-an-address'],
                    enabled: true,
                })
            )
        ).rejects.toThrow()
        expect(rows).toHaveLength(0)
    })

    it('reports a test send without SMTP as a failure, not a success', async () => {
        const { service, provide } = harness()
        const result = await provide(service.test({}))
        expect(result.delivered).toBe(false)
        expect(result.message).toContain('SMTP_HOST')
    })
})
