import { describe, expect, it } from 'vitest'

import {
    identityNotificationsChannelRowSchema,
    identityNotificationsDeliverToChannelInputSchema,
    identityNotificationsDispatchAlertInputSchema,
    identityNotificationsMaintenanceWindowRowSchema,
    identityNotificationsOnCallPolicyViewSchema,
} from './internal'

const NOW = new Date('2026-12-16T10:00:00.000Z')

describe('identity notifications internal schemas', () => {
    it('coerces stored dates and preserves nullable/JSON channel fields', () => {
        const parsed = identityNotificationsChannelRowSchema.parse({
            id: '11111111-1111-4111-8111-111111111111',
            scope: 'project',
            projectId: '22222222-2222-4222-8222-222222222222',
            kind: 'slack',
            name: 'Ops',
            target: 'https://hooks.slack.com/services/secret',
            signingSecret: null,
            secrets: '{"token":"x"}',
            config: {
                eventRules: { 'service.down': { enabled: true } },
                severityThreshold: 'warning',
            },
            eventTypes: ['service.down'],
            enabled: true,
            createdAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
        })
        expect(parsed.createdAt).toBeInstanceOf(Date)
        expect(parsed.config.eventRules?.['service.down']?.enabled).toBe(true)
        expect(parsed.signingSecret).toBeNull()
    })

    it('preserves maintenance window nullable intervals and write timestamps', () => {
        const parsed = identityNotificationsMaintenanceWindowRowSchema.parse({
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Release',
            scope: 'platform',
            projectId: null,
            serviceId: null,
            nodeId: null,
            scheduleKind: 'recurring',
            startsAt: null,
            endsAt: null,
            days: [0, 6],
            fromTime: '02:00',
            toTime: '03:00',
            timezone: 'UTC',
            suppressNotifications: true,
            deploymentAction: 'block',
            enabled: true,
            reason: null,
            createdBy: null,
            createdAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
        })
        expect(parsed.startsAt).toBeNull()
        expect(parsed.days).toEqual([0, 6])
    })

    it('parses on-call policies with numeric anchors and steps', () => {
        const parsed = identityNotificationsOnCallPolicyViewSchema.parse({
            policy: {
                id: '11111111-1111-4111-8111-111111111111',
                name: 'Default',
                description: null,
                enabled: true,
                isDefault: true,
                scheduleId: null,
                repeatCount: 1,
                repeatAfterMinutes: 30,
                createdAt: NOW.toISOString(),
                updatedAt: NOW.toISOString(),
            },
            steps: [
                {
                    id: '22222222-2222-4222-8222-222222222222',
                    policyId: '11111111-1111-4111-8111-111111111111',
                    position: 0,
                    afterMinutes: 5,
                    channelIds: ['channel-1'],
                    userIds: [],
                    createdAt: NOW.toISOString(),
                },
            ],
        })
        expect(parsed.policy.isDefault).toBe(true)
        expect(parsed.steps[0]?.position).toBe(0)
    })

    it('parses dispatcher alert and delivery inputs', () => {
        const message = {
            eventId: '11111111-1111-4111-8111-111111111111',
            eventType: 'service.down',
            severity: 'critical',
            title: 'Service down',
            body: 'api is down',
            resourceKey: 'service:22222222-2222-4222-8222-222222222222',
            projectId: null,
            occurredAt: NOW.toISOString(),
            link: '/dashboard/operations',
        }
        expect(
            identityNotificationsDispatchAlertInputSchema.parse({
                message,
                channelIds: ['channel-1'],
                cooldownMs: 60_000,
            }).message.eventType
        ).toBe('service.down')
        expect(
            identityNotificationsDeliverToChannelInputSchema.parse({
                channelId: 'channel-1',
                eventId: message.eventId,
                incidentId: null,
                message,
            }).incidentId
        ).toBeNull()
    })
})
