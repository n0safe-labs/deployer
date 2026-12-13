import { describe, expect, it } from 'vitest'

import {
    describeEnvironmentConfigIssues,
    environmentRulesIssues,
    serviceEnvironmentLinkIssues,
} from './environment-config-validation'

const canonicalRules = {
    profiles: [],
    autoDeployEnabled: true,
    deploymentStrategy: 'rolling',
    healthGate: 'strict',
    startupMode: 'parallel',
    replicas: { min: 1, max: 1 },
    trafficPolicy: {
        maxErrorRatePercent: 5,
        maxLatencyMs: 1000,
        allowCrossRegionFailover: false,
    },
}

describe('environmentRulesIssues (PROJ-061)', () => {
    it('accepts a canonical rule set', () => {
        expect(environmentRulesIssues(canonicalRules)).toEqual([])
    })

    it('treats an absent rule set as "no rules in this write"', () => {
        expect(environmentRulesIssues(undefined)).toEqual([])
        expect(environmentRulesIssues(null)).toEqual([])
    })

    it('refuses a replica range whose max is below its min', () => {
        const issues = environmentRulesIssues({
            ...canonicalRules,
            replicas: { min: 3, max: 1 },
        })
        expect(issues).toEqual([
            {
                field: 'rules',
                issues: [
                    'replicas.max must be greater than or equal to replicas.min',
                ],
            },
        ])
    })

    it('refuses an error-rate budget outside 0..100', () => {
        for (const maxErrorRatePercent of [-1, 101]) {
            const issues = environmentRulesIssues({
                ...canonicalRules,
                trafficPolicy: {
                    ...canonicalRules.trafficPolicy,
                    maxErrorRatePercent,
                },
            })
            expect(issues).toEqual([
                {
                    field: 'rules',
                    issues: [
                        'trafficPolicy.maxErrorRatePercent must be between 0 and 100',
                    ],
                },
            ])
        }
    })

    it('refuses an unknown rule key instead of dropping it', () => {
        const issues = environmentRulesIssues({
            ...canonicalRules,
            autoscaler: 'on',
        })
        expect(issues).toHaveLength(1)
        expect(issues[0]?.field).toBe('rules')
        expect(issues[0]?.issues.join(' ')).toContain('Unrecognized key')
    })

    it('refuses a rule set that is not an object', () => {
        const issues = environmentRulesIssues('rolling')
        expect(issues).toHaveLength(1)
        expect(issues[0]?.field).toBe('rules')
    })
})

describe('serviceEnvironmentLinkIssues (PROJ-061)', () => {
    it('accepts a link with no overrides', () => {
        expect(
            serviceEnvironmentLinkIssues({ isEnabled: true, overrides: null })
        ).toEqual([])
    })

    it('accepts overrides that agree with a disabled link', () => {
        expect(
            serviceEnvironmentLinkIssues({
                isEnabled: false,
                overrides: { disabled: true },
            })
        ).toEqual([])
    })

    it('refuses an enabled link whose overrides say disabled', () => {
        expect(
            serviceEnvironmentLinkIssues({
                isEnabled: true,
                overrides: { disabled: true },
            })
        ).toEqual([
            {
                field: 'overrides',
                issues: [
                    'overrides.disabled cannot be true while the link is enabled; set isEnabled to false instead',
                ],
            },
        ])
    })

    it('refuses an inverted override replica range', () => {
        const issues = serviceEnvironmentLinkIssues({
            isEnabled: false,
            overrides: { replicas: { min: 2, max: 1 } },
        })
        expect(issues).toHaveLength(1)
        expect(issues[0]?.field).toBe('overrides')
        expect(issues[0]?.issues.join(' ')).toContain(
            'replicas.max must be greater than or equal to replicas.min'
        )
    })
})

describe('describeEnvironmentConfigIssues (PROJ-061)', () => {
    it('names the field and every issue in the refusal reason', () => {
        expect(
            describeEnvironmentConfigIssues([
                {
                    field: 'rules',
                    issues: [
                        'replicas.max must be greater than or equal to replicas.min',
                    ],
                },
                { field: 'overrides', issues: ['unknown key'] },
            ])
        ).toBe(
            'rules is invalid (replicas.max must be greater than or equal to replicas.min) | overrides is invalid (unknown key)'
        )
    })
})
