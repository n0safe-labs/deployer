import { describe, expect, it } from 'vitest'

import { DRAFTS_KEY, parseLegacyServiceDrafts } from './drafts-store'

describe('legacy drafts-store migration parser', () => {
    it('keeps the legacy localStorage key stable', () => {
        expect(DRAFTS_KEY).toBe('deployer:service-drafts:v1')
    })

    it('parses valid legacy entries without dropping setup/intent', () => {
        const parsed = parseLegacyServiceDrafts({
            'svc-1': {
                unmet: ['group.backed', 42],
                intent: {
                    kind: 'service',
                    primitive: 'container',
                    source: 'git',
                    publicPorts: true,
                },
                at: '2026-12-01T00:00:00.000Z',
            },
        })
        expect(parsed['svc-1']).toEqual({
            unmet: ['group.backed'],
            intent: {
                kind: 'service',
                primitive: 'container',
                source: 'git',
                publicPorts: true,
            },
            at: '2026-12-01T00:00:00.000Z',
        })
    })

    it('drops malformed entries rather than losing other drafts', () => {
        const parsed = parseLegacyServiceDrafts({
            bad: { unmet: 'nope', intent: {}, at: 'x' },
            nul: { unmet: [], intent: null, at: 'x' },
            good: {
                unmet: [],
                intent: { kind: 'any-service' },
                at: '2026-12-01T00:00:00.000Z',
            },
        })
        expect(Object.keys(parsed)).toEqual(['good'])
        expect(parseLegacyServiceDrafts(null)).toEqual({})
        expect(parseLegacyServiceDrafts([])).toEqual({})
    })
})
