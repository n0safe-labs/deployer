import { describe, expect, it } from 'vitest'

import type { AlertSilence } from '@deployer/bff-contracts/modules/alerts'

import { conditionWords, silenceTargetWords } from './alert-words'

describe('conditionWords', () => {
    it('renders an event condition and a sustained comparison', () => {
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
                comparator: 'gte',
                threshold: 1000,
                durationSeconds: 300,
            })
        ).toBe('metric service.latency.p95 ≥ 1000 for 300s')
    })
})

describe('silenceTargetWords', () => {
    const silence = (overrides: Partial<AlertSilence>): AlertSilence => ({
        id: 'silence-1',
        name: 'Working on it',
        scope: 'platform',
        projectId: null,
        serviceId: null,
        ruleId: null,
        labelKey: null,
        labelValue: null,
        startsAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2026-01-01T01:00:00.000Z',
        reason: 'migration',
        createdBy: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        active: true,
        until: '2026-01-01T01:00:00.000Z',
        ...overrides,
    })

    it('names the scoped subject, including a label value', () => {
        expect(silenceTargetWords(silence({}))).toBe('Platform')
        expect(
            silenceTargetWords(
                silence({
                    scope: 'service',
                    serviceId: 'service-1',
                })
            )
        ).toBe('Service service-1')
        expect(
            silenceTargetWords(
                silence({
                    scope: 'label',
                    labelKey: 'team',
                    labelValue: 'database',
                })
            )
        ).toBe('Label team=database')
    })
})
