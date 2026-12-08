import { describe, expect, it } from 'vitest'

import type {
    IntegrationChannel,
    IntegrationEvent,
} from '@deployer/bff-contracts'

import {
    cellState,
    matrixRows,
    thresholdFor,
    withEvent,
    withThreshold,
} from './matrix'

const event = (
    overrides: Partial<IntegrationEvent> = {}
): IntegrationEvent => ({
    type: 'deployment.failed',
    label: 'Release failed',
    description: '',
    switchable: true,
    ...overrides,
})

const channel = (
    overrides: Partial<IntegrationChannel> = {}
): IntegrationChannel => ({
    id: 'channel-1',
    name: 'Ops Slack',
    kind: 'slack',
    enabled: true,
    maskedTarget: 'https://hooks.slack.com/…cret',
    config: {},
    eventRules: [],
    severityThreshold: null,
    configured: true,
    notConfiguredReason: null,
    receives: ['deployment.failed'],
    allEvents: false,
    unknownEventTypes: [],
    lastAttempt: null,
    changedSinceAttempt: false,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
})

describe('the event matrix model', () => {
    it('reads the stored allow-list when no explicit rule exists', () => {
        expect(cellState(channel(), event())).toBe('on')
        expect(cellState(channel(), event({ type: 'node.down' }))).toBe('off')
    })

    it('lets an explicit rule win over the allow-list', () => {
        const muted = channel({
            allEvents: true,
            receives: ['deployment.failed', 'node.down'],
            eventRules: [
                {
                    type: 'deployment.failed',
                    enabled: false,
                    minSeverity: null,
                },
            ],
        })

        expect(cellState(muted, event())).toBe('off')
    })

    it('reports a not-configured channel without pretending the event is off', () => {
        const unconfigured = channel({
            configured: false,
            notConfiguredReason: 'Not configured: add an access token.',
        })

        expect(cellState(unconfigured, event())).toBe('not-configured')
        expect(cellState(unconfigured, event({ switchable: false }))).toBe(
            'unavailable'
        )
    })

    it('flips one event and keeps the rest of the matrix', () => {
        const existing = channel({
            eventRules: [
                { type: 'node.down', enabled: false, minSeverity: 'critical' },
            ],
        })

        expect(withEvent(existing, 'deployment.failed', false)).toEqual({
            'node.down': { enabled: false, minSeverity: 'critical' },
            'deployment.failed': { enabled: false, minSeverity: null },
        })
    })

    it('changes one event threshold without turning the event off', () => {
        const existing = channel({ allEvents: true })

        expect(
            withThreshold(existing, 'deployment.failed', 'critical')
        ).toEqual({
            'deployment.failed': {
                enabled: true,
                minSeverity: 'critical',
            },
        })
    })

    it('falls back from an event threshold to the channel threshold', () => {
        expect(
            thresholdFor(
                channel({ severityThreshold: 'warning' }),
                'deployment.failed'
            )
        ).toBe('warning')
        expect(
            thresholdFor(
                channel({
                    severityThreshold: 'warning',
                    eventRules: [
                        {
                            type: 'deployment.failed',
                            enabled: true,
                            minSeverity: 'critical',
                        },
                    ],
                }),
                'deployment.failed'
            )
        ).toBe('critical')
    })

    it('builds one row per event with one cell per channel', () => {
        const rows = matrixRows(
            [event(), event({ type: 'node.down', switchable: false })],
            [channel(), channel({ id: 'channel-2', name: 'Push' })]
        )

        expect(rows).toHaveLength(2)
        expect(rows[1]?.cells).toEqual([
            { channelId: 'channel-1', state: 'unavailable' },
            { channelId: 'channel-2', state: 'unavailable' },
        ])
    })
})
