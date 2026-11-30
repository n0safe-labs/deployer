import { describe, expect, it } from 'vitest'

import { validateSettings } from '@deployer/capabilities'

import type { CapabilityFacts } from '@deployer/capabilities'

import { SETTING_SPECS } from '../entities/settings/specs'

const FACTS: CapabilityFacts = {
    runner: 'swarm',
    builder: 'dockerfile',
    stack: 'compose',
    primitive: 'api',
    environmentKind: 'production',
    swarm: true,
    tls: true,
    traefikVersion: '3.6.10',
    nodeCount: 1,
    providers: ['github'],
    requesterRole: 'owner',
    soleMember: false,
}

const validate = (values: Record<string, unknown>) =>
    validateSettings({
        specs: SETTING_SPECS,
        values: values as never,
        context: { values: {}, facts: FACTS },
    }).filter((issue) => issue.key.startsWith('observability.'))

describe('observability.metrics settings', () => {
    it('refuses enabled scraping with no port', () => {
        const issues = validate({ 'observability.metrics.enabled': true })

        expect(issues).toContainEqual(
            expect.objectContaining({
                path: 'observability.metrics.port',
                code: 'check',
                message: 'Metrics scraping needs a port.',
            })
        )
    })

    it('refuses a port the service does not declare', () => {
        const issues = validate({
            'observability.metrics.enabled': true,
            'observability.metrics.port': 9000,
            'runtime.port': 8080,
        })

        expect(
            issues.find((issue) => issue.key === 'observability.metrics.port')
                ?.message
        ).toContain('not one the service publishes (8080)')
    })

    it('accepts a port the service declares, including an extra port', () => {
        const issues = validate({
            'observability.metrics.enabled': true,
            'observability.metrics.port': 9100,
            'runtime.ports.entries': [{ containerPort: 9100 }],
        })

        expect(issues).toEqual([])
    })

    it('refuses a relative metrics path', () => {
        const issues = validate({
            'observability.metrics.enabled': true,
            'observability.metrics.path': 'metrics',
            'observability.metrics.port': 9100,
        })

        expect(
            issues.find((issue) => issue.key === 'observability.metrics.path')
                ?.message
        ).toContain('must start with "/"')
    })
})
