import { describe, expect, it } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import {
    EVENT_REGISTRY,
    TOGGLABLE_EVENT_TYPES,
    eventDefinition,
} from '../events.registry'
import { NOTIFIABLE_EVENT_TYPES, RECOVERY_EVENT_TYPES } from '../types'

import { buildNotificationMessage } from './event-message'

const envelope = (
    eventType: string,
    overrides: Partial<CoreDomainEventEnvelope> = {}
): CoreDomainEventEnvelope => ({
    eventId: 'evt-1',
    aggregateType: 'deployment',
    aggregateId: 'run-1',
    eventType,
    version: '1',
    occurredAt: '2026-11-17T10:00:00.000Z',
    payload: {
        deploymentId: 'run-1',
        service: 'api',
        projectId: 'p-1',
    },
    ...overrides,
})

describe('EVENT_REGISTRY', () => {
    it('is the single vocabulary the constants derive from', () => {
        expect(NOTIFIABLE_EVENT_TYPES).toEqual(
            EVENT_REGISTRY.map((event) => event.type)
        )
        expect(RECOVERY_EVENT_TYPES).toEqual([
            'deployment.recovered',
            'service.up',
            'node.up',
            'mesh.link.up',
            'certificate.renewed',
            'platform.health.up',
            'heartbeat.recovered',
        ])
    })

    it('offers a switch only for a type with a producer', () => {
        expect(TOGGLABLE_EVENT_TYPES).toContain('node.down')
        expect(TOGGLABLE_EVENT_TYPES).toContain('node.up')
        expect(TOGGLABLE_EVENT_TYPES).toContain('approval.requested')
        expect(TOGGLABLE_EVENT_TYPES).not.toContain('service.down')
        expect(TOGGLABLE_EVENT_TYPES).not.toContain('approval.expiring')
    })

    it('keeps the platform registry out of the deployed-service type', () => {
        expect(eventDefinition('service.down')?.title('svc')).toBe(
            'Service down — svc'
        )
        expect(eventDefinition('platform.health.down')?.title('db')).toBe(
            'Platform dependency down — db'
        )
    })
})

describe('buildNotificationMessage', () => {
    it('builds every type with a template and a working deep link', () => {
        for (const event of EVENT_REGISTRY) {
            const message = buildNotificationMessage(
                envelope(event.type, {
                    aggregateType: event.type.startsWith('platform')
                        ? 'platform'
                        : event.type.startsWith('node')
                          ? 'node'
                          : event.type.startsWith('approval')
                            ? 'approval'
                            : 'deployment',
                    aggregateId: 'subject-1',
                })
            )
            expect(message, event.type).not.toBeNull()
            expect(message?.title).not.toContain('undefined')
            // Some screens live under /settings instead of the legacy /dashboard prefix.
            expect(message?.link, event.type).toMatch(
                /^\/(dashboard|settings)\//
            )
        }
    })

    it('names the service, not the run id, in a deployment alert', () => {
        const message = buildNotificationMessage(
            envelope('deployment.status.updated')
        )
        // Unknown types are not notifiable: the mapper owns the status vocabulary.
        expect(message).toBeNull()

        const failed = buildNotificationMessage(envelope('deployment.failed'))
        expect(failed?.title).toBe('Deployment failed — api')
        expect(failed?.link).toBe('/dashboard/deployments?deploymentId=run-1')
    })

    it('addresses an approval so the sheet can open from the notification', () => {
        const message = buildNotificationMessage(
            envelope('approval.requested', {
                aggregateType: 'approval',
                aggregateId: 'req-1',
                payload: { approvalId: 'req-1', permission: 'user:delete' },
            })
        )

        expect(message?.title).toBe('Approval requested — req-1')
        expect(message?.link).toBe('/dashboard/operations?approval=req-1')
        expect(message?.severity).toBe('warning')
    })

    it('marks a recovery as resolved so the dispatcher closes its incident', () => {
        const message = buildNotificationMessage(
            envelope('deployment.recovered')
        )

        expect(message?.severity).toBe('resolved')
    })
})
