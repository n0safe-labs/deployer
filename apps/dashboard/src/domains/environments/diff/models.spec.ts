import { describe, expect, it } from 'vitest'

import type { EnvironmentDiff } from './models'
import {
    ENVIRONMENT_DIFF_GROUP_LABELS,
    formatDiffValue,
    totalDifferences,
    unavailableLines,
} from './models'

function diffFixture(): EnvironmentDiff {
    return {
        left: {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'production',
            kind: 'stable',
            status: 'running',
            paused: false,
        },
        right: {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'staging',
            kind: 'stable',
            status: 'running',
            paused: true,
        },
        groups: [
            {
                kind: 'config',
                count: 1,
                items: [
                    {
                        name: 'paused',
                        left: 'active',
                        right: 'paused',
                        note: null,
                    },
                ],
            },
            {
                kind: 'secrets',
                count: 1,
                items: [
                    {
                        name: 'API_KEY',
                        left: 'secret present',
                        right: 'secret present',
                        note: 'present on both sides; secret material was not compared',
                    },
                ],
            },
        ],
        unavailable: [
            { section: 'variables', reason: 'left environment: timeout' },
        ],
        generatedAt: '2026-01-01T00:00:00.000Z',
    }
}

describe('formatDiffValue', () => {
    it('renders a missing side as an em dash', () => {
        expect(formatDiffValue(null)).toBe('—')
        expect(formatDiffValue('value')).toBe('value')
    })
})

describe('totalDifferences', () => {
    it('sums the server counts across read groups only', () => {
        expect(totalDifferences(diffFixture())).toBe(2)
        expect(totalDifferences({ groups: [] })).toBe(0)
    })
})

describe('unavailableLines', () => {
    it('names every unread section with its reason', () => {
        expect(unavailableLines(diffFixture())).toEqual([
            'variables: not read (left environment: timeout)',
        ])
    })
})

describe('ENVIRONMENT_DIFF_GROUP_LABELS', () => {
    it('labels every group kind', () => {
        expect(ENVIRONMENT_DIFF_GROUP_LABELS).toEqual({
            config: 'Configuration',
            variables: 'Variables',
            secrets: 'Secrets',
            services: 'Services',
            links: 'Service links',
        })
    })
})
