import { describe, expect, it } from 'vitest'

import type { MaintenanceDeploymentDecision } from '@deployer/shared/core/modules/notifications/index'

import {
    evaluateDeploymentReleaseGuard,
    releaseGuardMetadata,
} from './deployment-release-guard.policy'

import type { FreezePolicyDecision } from '../deployment-freeze/deployment-freeze.policy'

const freeze = (
    overrides: Partial<FreezePolicyDecision> = {}
): FreezePolicyDecision => ({ decision: 'allow', ...overrides })

const maintenance = (
    overrides: Partial<MaintenanceDeploymentDecision> = {}
): MaintenanceDeploymentDecision => ({
    decision: 'allow',
    window: null,
    until: null,
    reason: null,
    ...overrides,
})

describe('evaluateDeploymentReleaseGuard', () => {
    it('allows when neither hold is active', () => {
        const guard = evaluateDeploymentReleaseGuard({
            freeze: freeze(),
            maintenance: maintenance(),
        })

        expect(guard).toMatchObject({
            decision: 'allow',
            source: null,
            until: null,
            reason: null,
            label: null,
        })
        expect(releaseGuardMetadata(guard)).toEqual({})
    })

    it('keeps a freeze block when maintenance would only queue', () => {
        const guard = evaluateDeploymentReleaseGuard({
            freeze: freeze({
                decision: 'block',
                code: 'freeze_window',
                window: {
                    name: 'Change freeze',
                    days: [],
                    from: '09:00',
                    to: '17:00',
                    timezone: 'UTC',
                    action: 'block',
                    enabled: true,
                },
                reason: 'Release window blocks deployments',
                until: '2026-12-09T17:00:00.000Z',
            }),
            maintenance: maintenance({
                decision: 'queue',
                until: '2026-12-09T18:00:00.000Z',
            }),
        })

        expect(guard.decision).toBe('block')
        expect(guard.source).toBe('freeze')
        expect(guard.code).toBe('freeze_window')
        expect(guard.label).toBe('Change freeze')
    })

    it('lets a maintenance block stop a release the freeze calendar allowed', () => {
        const guard = evaluateDeploymentReleaseGuard({
            freeze: freeze(),
            maintenance: maintenance({
                decision: 'block',
                until: '2026-12-09T18:00:00.000Z',
                reason: "Maintenance window 'DB migration' blocks deployments.",
                window: {
                    id: 'window-1',
                    name: 'DB migration',
                    scope: 'service',
                    projectId: null,
                    serviceId: 'service-1',
                    nodeId: null,
                    scheduleKind: 'one_off',
                    startsAt: null,
                    endsAt: null,
                    days: [],
                    from: '00:00',
                    to: '00:00',
                    timezone: 'UTC',
                    suppressNotifications: false,
                    deploymentAction: 'block',
                    enabled: true,
                },
            }),
        })

        expect(guard.decision).toBe('block')
        expect(guard.source).toBe('maintenance')
        expect(guard.code).toBe('maintenance_window')
        expect(guard.label).toBe('DB migration')
        expect(guard.until).toBe('2026-12-09T18:00:00.000Z')
    })

    it('queues until the latest close when both holds queue', () => {
        const guard = evaluateDeploymentReleaseGuard({
            freeze: freeze({
                decision: 'queue',
                until: '2026-12-09T17:00:00.000Z',
                window: {
                    name: 'Release quiet hours',
                    days: [],
                    from: '09:00',
                    to: '17:00',
                    timezone: 'UTC',
                    action: 'queue',
                    enabled: true,
                },
            }),
            maintenance: maintenance({
                decision: 'queue',
                until: '2026-12-09T19:00:00.000Z',
                reason: 'Maintenance queues deployments.',
            }),
        })

        expect(guard.decision).toBe('queue')
        expect(guard.until).toBe('2026-12-09T19:00:00.000Z')
        expect(guard.source).toBe('maintenance')
    })

    it('passes a break-glass audit event through an allowed freeze', () => {
        const auditEvent = {
            action: 'deployment.break_glass' as const,
            scope: 'freeze' as const,
            deploymentId: 'deploy-1',
            actorId: 'user-1',
            reason: "Release window 'Change freeze' was bypassed",
            at: '2026-12-09T12:00:00.000Z',
        }
        const guard = evaluateDeploymentReleaseGuard({
            freeze: freeze({ decision: 'allow', auditEvent }),
            maintenance: maintenance(),
        })

        expect(guard.decision).toBe('allow')
        expect(guard.auditEvent).toEqual(auditEvent)
        // An allow records no hold on the row; the audit event is a separate column.
        expect(releaseGuardMetadata(guard)).toEqual({})
    })

    it('records the deciding source on a queued release', () => {
        const guard = evaluateDeploymentReleaseGuard({
            freeze: freeze(),
            maintenance: maintenance({
                decision: 'queue',
                until: '2026-12-09T19:00:00.000Z',
                reason: 'Maintenance queues deployments.',
            }),
        })

        expect(releaseGuardMetadata(guard)).toEqual({
            releaseGuard: {
                decision: 'queue',
                source: 'maintenance',
                until: '2026-12-09T19:00:00.000Z',
                reason: 'Maintenance queues deployments.',
                label: null,
            },
        })
    })
})
