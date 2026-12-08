import { describe, expect, it } from 'vitest'

import type { PlatformSloObjective } from '@deployer/bff-contracts'

import {
    alertHref,
    alertLabel,
    countLabel,
    isAlertSource,
    sloBudgetLabel,
    sloBurnLabel,
    sloKindLabel,
    sloObjectiveLabel,
    sloObservedLabel,
    sloStateLabel,
    sloStateTone,
    sourceLabel,
} from './model'

describe('the metrics presentation', () => {
    it('links every alert code to the page that can act on it', () => {
        expect(alertLabel('node-down')).toBe('Node down')
        expect(alertHref('node-down')).toBe('/fleet/nodes')
        expect(alertHref('backup-overdue')).toBe('/backups')
        expect(alertHref('certificate-expiring')).toBe('/network/certificates')
        expect(alertHref('api-token-expiring')).toBe('/access/keys')
        expect(alertHref('scanner-gate-blocked')).toBe('/releases')
    })

    it('names a source in the sentence the page shows', () => {
        expect(sourceLabel('deployments')).toBe('release counts')
        expect(sourceLabel('deploymentAlerts')).toBe(
            'the recent releases used for alerts'
        )
        expect(sourceLabel('inventory')).toBe('groups, projects and services')
        expect(sourceLabel('apiTokens')).toBe('your API keys')
    })

    it('does not treat missing release counts as missing alert sources', () => {
        expect(isAlertSource('deploymentAlerts')).toBe(true)
        expect(isAlertSource('engine')).toBe(true)
        expect(isAlertSource('deployments')).toBe(false)
        expect(isAlertSource('inventory')).toBe(false)
    })

    it('never prints an unchecked count as zero', () => {
        expect(countLabel(0, false)).toBe('Not checked')
        expect(countLabel(null, true)).toBe('Not checked')
        expect(countLabel(0, true)).toBe('0')
        expect(countLabel(3, true)).toBe('3')
    })
})

function objective(
    overrides: Partial<PlatformSloObjective> = {}
): PlatformSloObjective {
    return {
        key: 'service:svc:availability',
        kind: 'availability',
        scope: 'service',
        serviceId: '11111111-1111-4111-8111-111111111111',
        projectId: '22222222-2222-4222-8222-222222222222',
        subject: 'api',
        target: 0.999,
        windowSeconds: 2_592_000,
        thresholdMs: null,
        samples: 1_000,
        good: 999,
        observedRatio: 0.999,
        observedP95Ms: 55,
        errorBudget: {
            allowed: 1,
            consumed: 1,
            remaining: 0,
            remainingRatio: 0,
            exhausted: true,
        },
        burnRate: { oneHour: 1, sixHours: 2, day: 3 },
        state: 'meeting',
        ...overrides,
    }
}

describe('the SLO presentation', () => {
    it('shows the ratio for a success objective even when a p95 also travelled', () => {
        expect(sloObservedLabel(objective())).toBe('99.9%')
        expect(sloObjectiveLabel(objective())).toBe('99.9%')
    })

    it('shows the target percentage and the p95 for a latency objective', () => {
        const latency = objective({
            kind: 'latency',
            target: 0.95,
            thresholdMs: 1_000,
        })
        expect(sloObjectiveLabel(latency)).toBe('95% ≤ 1000 ms')
        expect(sloObservedLabel(latency)).toBe('p95 55 ms')
    })

    it('renders a missing burn window as not checked, never zero', () => {
        expect(sloBurnLabel(null)).toBe('—')
        expect(sloBurnLabel(2.34)).toBe('2.3×')
        expect(sloBudgetLabel(objective())).toBe('0%')
    })

    it('maps every state to a word and one design-system tone', () => {
        expect(sloStateLabel('at-risk')).toBe('At risk')
        expect(sloStateTone('exhausted')).toBe('fault')
        expect(sloKindLabel('deployment-latency')).toBe('Deployment duration')
    })
})
