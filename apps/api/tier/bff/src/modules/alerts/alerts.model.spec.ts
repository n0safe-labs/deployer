import { describe, expect, it } from 'vitest'

import type { PlatformAlert } from '@deployer/bff-contracts'

import {
    PLATFORM_ALERT_EVENT_BUCKET_MS,
    PLATFORM_ALERT_METRIC_PREFIX,
    alertRuleMatchViewOfSnapshot,
    conditionWords,
    platformAlertCodeOfResourceKey,
    platformAlertEventId,
    platformAlertEventType,
    platformAlertMessage,
    platformAlertRecoveryType,
    platformAlertResourceKey,
    platformAlertSignal,
    toAlertRuleView,
    toAlertSilenceView,
} from './alerts.model'

const alert: PlatformAlert = {
    code: 'slo-burn-rate',
    severity: 'action',
    subject: 'checkout',
    message: 'The checkout service is burning its error budget quickly.',
    since: '2026-01-01T00:00:00.000Z',
}

describe('platform alert mapping', () => {
    it('names a signal in the platform namespace and keeps the alert severity', () => {
        const signal = platformAlertSignal(
            alert,
            new Date('2026-01-01T00:10:00.000Z')
        )

        expect(signal.kind).toBe('slo')
        expect(signal.name).toBe(`${PLATFORM_ALERT_METRIC_PREFIX}slo-burn-rate`)
        expect(signal.severity).toBe('warning')
        expect(signal.subjectKey).toBe(platformAlertResourceKey(alert))
    })

    it('maps blocking to critical for an engine alert', () => {
        const signal = platformAlertSignal(
            { ...alert, code: 'node-down', severity: 'blocking' },
            new Date()
        )
        expect(signal.kind).toBe('engine')
        expect(signal.severity).toBe('critical')
    })

    it('maps backup/certificate/token alerts to the health signal kind', () => {
        const at = new Date()
        expect(
            platformAlertSignal({ ...alert, code: 'backup-failed' }, at).kind
        ).toBe('health')
        expect(
            platformAlertSignal({ ...alert, code: 'certificate-expiring' }, at)
                .kind
        ).toBe('health')
        expect(
            platformAlertSignal({ ...alert, code: 'api-token-expired' }, at)
                .kind
        ).toBe('health')
    })

    it('decodes the resource key back to its code and rejects a foreign key', () => {
        expect(
            platformAlertCodeOfResourceKey(platformAlertResourceKey(alert))
        ).toBe('slo-burn-rate')
        expect(platformAlertCodeOfResourceKey('service:checkout')).toBeNull()
    })

    it('builds a message on a registry event type with a deterministic id per bucket', () => {
        const now = new Date('2026-01-01T00:10:00.000Z')
        const first = platformAlertEventId(alert, now)
        const sameBucket = platformAlertEventId(
            alert,
            new Date(now.getTime() + 1000)
        )
        const nextBucket = platformAlertEventId(
            alert,
            new Date(now.getTime() + PLATFORM_ALERT_EVENT_BUCKET_MS)
        )
        const message = platformAlertMessage({
            alert,
            eventId: first,
            now,
        })

        expect(first).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        )
        expect(sameBucket).toBe(first)
        expect(nextBucket).not.toBe(first)
        expect(message.eventType).toBe('platform.health.down')
        expect(message.severity).toBe('warning')
        expect(message.resourceKey).toBe(platformAlertResourceKey(alert))
    })

    it('maps each code to a recovery type', () => {
        expect(platformAlertRecoveryType('node.down')).toBe('node.up')
        expect(
            platformAlertRecoveryType(platformAlertEventType('node-down'))
        ).toBe('node.up')
        expect(platformAlertRecoveryType('unknown.event')).toBe(
            'platform.health.up'
        )
    })
})

describe('conditionWords', () => {
    it('renders an event and a compared, sustained signal', () => {
        expect(
            conditionWords({
                kind: 'event',
                eventType: 'deployment.failed',
                metric: null,
                comparator: null,
                threshold: null,
                durationSeconds: 0,
            })
        ).toBe('event deployment.failed')
        expect(
            conditionWords({
                kind: 'metric',
                eventType: null,
                metric: 'service.latency.p95',
                comparator: 'gt',
                threshold: 1000,
                durationSeconds: 600,
            })
        ).toBe('metric service.latency.p95 > 1000 for 600s')
    })
})

describe('toAlertRuleView', () => {
    it('maps the AND list and the escalation binding without dropping the legacy condition', () => {
        const row = {
            id: 'rule-1',
            name: 'CPU and memory',
            description: null,
            scope: 'service' as const,
            projectId: 'project-1',
            serviceId: 'service-1',
            environmentId: null,
            conditionKind: 'metric' as const,
            eventType: null,
            metric: 'cpu.percent',
            comparator: 'gt' as const,
            threshold: 90,
            durationSeconds: 0,
            severity: 'critical' as const,
            routing: { channelIds: [], allChannels: true },
            labels: { team: 'platform' },
            cooldownSeconds: 900,
            enabled: true,
            createdBy: null,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        }
        const view = toAlertRuleView(
            row,
            true,
            [
                {
                    id: 'condition-1',
                    ruleId: 'rule-1',
                    position: 0,
                    kind: 'metric',
                    metric: 'cpu.percent',
                    comparator: 'gt',
                    threshold: 90,
                    durationSeconds: 30,
                    enabled: true,
                    createdAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            'policy-1'
        )

        expect(view.conditions).toEqual([
            {
                id: 'condition-1',
                position: 0,
                kind: 'metric',
                metric: 'cpu.percent',
                comparator: 'gt',
                threshold: 90,
                durationSeconds: 30,
                enabled: true,
            },
        ])
        expect(view.escalationPolicyId).toBe('policy-1')
        expect(view.condition.metric).toBe('cpu.percent')
        expect(view.firing).toBe(true)
    })
})

describe('alertRuleMatchViewOfSnapshot', () => {
    it('accepts a persisted view and rejects a malformed row', () => {
        const match = {
            ruleId: 'rule-1',
            ruleName: 'CPU high',
            severity: 'critical',
            condition: 'metric cpu.percent > 90',
            subject: 'metric-rule:rule-1',
            title: 'CPU high',
            message: 'cpu.percent is 95',
            since: '2026-01-01T00:00:00.000Z',
            fired: true,
        }

        expect(alertRuleMatchViewOfSnapshot(match)).toEqual(match)
        expect(
            alertRuleMatchViewOfSnapshot({ ...match, fired: 'yes' })
        ).toBeNull()
        expect(alertRuleMatchViewOfSnapshot(null)).toBeNull()
    })
})

describe('toAlertSilenceView', () => {
    it('reports active inside the half-open interval and the end instant', () => {
        const row = {
            id: 'silence-1',
            name: 'Working on it',
            scope: 'platform' as const,
            projectId: null,
            serviceId: null,
            ruleId: null,
            labelKey: null,
            labelValue: null,
            startsAt: new Date('2026-01-01T00:00:00.000Z'),
            endsAt: new Date('2026-01-01T01:00:00.000Z'),
            reason: 'migration',
            createdBy: null,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        }

        expect(
            toAlertSilenceView(row, new Date('2026-01-01T00:30:00.000Z'))
        ).toMatchObject({ active: true, until: '2026-01-01T01:00:00.000Z' })
        expect(
            toAlertSilenceView(row, new Date('2026-01-01T01:00:00.000Z'))
        ).toMatchObject({ active: false })
    })
})
