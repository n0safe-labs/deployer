import { describe, expect, it } from 'vitest'

import { FRESH_LINK_MS, deriveMeshLink, type MeshLinkFacts } from './mesh-link'

const NOW = 1_700_000_000_000

const facts = (overrides: Partial<MeshLinkFacts> = {}): MeshLinkFacts => ({
    self: false,
    relayed: false,
    hasOverlay: true,
    latestHandshakeAt: NOW - 60_000,
    now: NOW,
    ...overrides,
})

describe('deriveMeshLink', () => {
    it('answers self for the member serving the request, whatever the kernel says', () => {
        expect(
            deriveMeshLink(
                facts({
                    self: true,
                    relayed: true,
                    hasOverlay: false,
                    latestHandshakeAt: null,
                })
            )
        ).toBe('self')
    })

    it('reports a fresh direct handshake as direct', () => {
        expect(deriveMeshLink(facts({ latestHandshakeAt: NOW }))).toBe('direct')
        expect(
            deriveMeshLink(facts({ latestHandshakeAt: NOW - FRESH_LINK_MS }))
        ).toBe('direct')
    })

    it('does not call an older handshake a live link', () => {
        expect(
            deriveMeshLink(
                facts({ latestHandshakeAt: NOW - FRESH_LINK_MS - 1 })
            )
        ).toBe('trying')
    })

    it('never reports a relayed peer as direct, even with a fresh handshake', () => {
        // The handshake is with the relay's endpoint, not evidence of an end-to-end path.
        expect(deriveMeshLink(facts({ relayed: true }))).toBe('relay')
        expect(
            deriveMeshLink(
                facts({
                    relayed: true,
                    latestHandshakeAt: NOW - FRESH_LINK_MS - 1,
                })
            )
        ).toBe('relay')
        expect(
            deriveMeshLink(facts({ relayed: true, latestHandshakeAt: null }))
        ).toBe('relay')
    })

    it('reports a peer that has not dialled us as passive, with and without an overlay', () => {
        expect(deriveMeshLink(facts({ latestHandshakeAt: null }))).toBe(
            'passive'
        )
        expect(
            deriveMeshLink(
                facts({ hasOverlay: false, latestHandshakeAt: null })
            )
        ).toBe('passive')
    })
})
