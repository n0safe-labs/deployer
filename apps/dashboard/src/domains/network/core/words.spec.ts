import { describe, expect, it } from 'vitest'

import { laneMark, probeLine, providerMark } from './words'

describe('laneMark', () => {
    it('never calls an unverified lane off', () => {
        expect(laneMark({ state: 'unverified', doorFault: null }).word).toBe(
            'Not checked'
        )
    })
    it('flags a serving lane whose door is down', () => {
        expect(laneMark({ state: 'serving', doorFault: 'x' }).tone).toBe(
            'fault'
        )
    })
})

describe('probeLine', () => {
    it('says why a probe did not run', () => {
        expect(
            probeLine({
                lane: 'private',
                url: null,
                outcome: 'notChecked',
                statusCode: null,
                latencyMs: null,
                resolvedIp: null,
                detail: 'no address',
                checkedAt: '2026-11-20T10:00:00.000Z',
            })
        ).toBe('Not checked: no address')
        expect(probeLine(undefined)).toBe('Not checked')
    })
})

describe('providerMark', () => {
    it('says token rejected for a degraded account', () => {
        expect(providerMark('degraded').word).toBe('Token rejected')
    })
})
