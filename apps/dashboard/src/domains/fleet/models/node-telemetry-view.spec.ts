import { describe, expect, it } from 'vitest'

import {
    nodeTelemetryTone,
    type NodeTelemetryPanelStateName,
} from './node-telemetry-model'

describe('nodeTelemetryTone', () => {
    it('keeps stale and unknown off live', () => {
        expect(nodeTelemetryTone('fresh')).toBe('live')
        expect(nodeTelemetryTone('stale')).toBe('fault')
        expect(nodeTelemetryTone('unknown')).toBe('idle')
        const states: readonly NodeTelemetryPanelStateName[] = [
            'fresh',
            'stale',
            'unknown',
        ]
        for (const state of states.filter((value) => value !== 'fresh')) {
            expect(nodeTelemetryTone(state)).not.toBe('live')
        }
    })
})
