import { createSocket } from 'node:dgram'

import { describe, expect, it } from 'vitest'

import {
    chooseEndpoint,
    declaredAddresses,
    discoverReflexiveEndpoint,
    isAskedServer,
    judgeDeclaredAddresses,
    reflexiveCandidate,
} from './endpoint-discovery'

const NO_SOURCES = {
    advertisedUrl: undefined,
    declared: [],
    lan: [],
    reflexive: null,
    listenPort: 51820,
} as const

/** A trusted answer: the NAT's mapping for the WireGuard port, agreeing across every server asked. */
const TRUSTED = {
    address: '198.51.100.9',
    port: 51820,
    portTrusted: true,
} as const

describe('declaredAddresses', () => {
    it('parses a comma separated list and drops what is not an IPv4 address', () => {
        expect(
            declaredAddresses(
                ' 203.0.113.7 , nope, 10.0.0.5 , 300.1.1.1, , 203.0.113.7 '
            )
        ).toEqual(['203.0.113.7', '10.0.0.5', '203.0.113.7'])
    })

    it('has nothing declared when the value is empty', () => {
        expect(declaredAddresses('')).toEqual([])
    })
})

/**
 * NET-057: a declared address is the operator's word, and a stale one makes peers dial another machine. The judgement
 * decides between "this host", "this host's NAT", "nothing can tell" and "not this node".
 */
describe('judgeDeclaredAddresses', () => {
    it('accepts an address that is on one of this host interfaces, whatever STUN would say', () => {
        expect(
            judgeDeclaredAddresses({
                declared: ['203.0.113.7'],
                lan: ['203.0.113.7'],
                reflexive: '198.51.100.9',
            })
        ).toEqual([
            { address: '203.0.113.7', accepted: true, reason: 'interface' },
        ])
    })

    it('accepts a 1:1-NAT public address that STUN reports for this node', () => {
        expect(
            judgeDeclaredAddresses({
                declared: ['203.0.113.7'],
                lan: ['10.0.0.5'],
                reflexive: '203.0.113.7',
            })
        ).toEqual([
            { address: '203.0.113.7', accepted: true, reason: 'reflexive' },
        ])
    })

    it('refuses an address STUN proves belongs to another host, so the caller can fall back', () => {
        expect(
            judgeDeclaredAddresses({
                declared: ['203.0.113.7'],
                lan: ['10.0.0.5'],
                reflexive: '198.51.100.9',
            })
        ).toEqual([
            { address: '203.0.113.7', accepted: false, reason: 'not-on-node' },
        ])
    })

    it('keeps an unconfirmed address instead of taking a node offline when STUN answered nothing', () => {
        // No STUN server configured (or every one timed out): nothing proves it wrong, so it stays and says so.
        expect(
            judgeDeclaredAddresses({
                declared: ['203.0.113.7'],
                lan: ['10.0.0.5'],
                reflexive: null,
            })
        ).toEqual([
            { address: '203.0.113.7', accepted: true, reason: 'unverified' },
        ])
    })
})

describe('isAskedServer', () => {
    it('accepts a binding response only from the server that was asked', () => {
        const asked = { address: '203.0.113.9', port: 3478 }

        expect(
            isAskedServer(asked, { address: '203.0.113.9', port: 3478 })
        ).toBe(true)
        // A stray datagram from anywhere else must not be able to name this node's address.
        expect(
            isAskedServer(asked, { address: '198.51.100.1', port: 3478 })
        ).toBe(false)
        expect(
            isAskedServer(asked, { address: '203.0.113.9', port: 3479 })
        ).toBe(false)
    })
})

describe('reflexiveCandidate', () => {
    it('uses the mapped port when the question left the WireGuard port and every server agrees', () => {
        // The NAT answers with 51234 for the listener's port: peers dial 51234, not the local 51820.
        expect(
            reflexiveCandidate({
                answers: [
                    { address: '198.51.100.9', port: 51234 },
                    { address: '198.51.100.9', port: 51234 },
                ],
                listenPort: 51820,
                boundToListenPort: true,
            })
        ).toEqual({
            address: '198.51.100.9',
            port: 51234,
            portTrusted: true,
        })
    })

    it('keeps the listen port and marks it untrusted when the servers disagree (symmetric NAT)', () => {
        // A per-destination mapping only works for the server that answered: neither port is dialable by a peer.
        expect(
            reflexiveCandidate({
                answers: [
                    { address: '198.51.100.9', port: 51234 },
                    { address: '198.51.100.9', port: 51235 },
                ],
                listenPort: 51820,
                boundToListenPort: true,
            })
        ).toEqual({
            address: '198.51.100.9',
            port: 51820,
            portTrusted: false,
        })
    })

    it('keeps the listen port untrusted when the socket could not take the WireGuard port', () => {
        // The interface already held 51820, so this mapping describes the ephemeral socket's port, not the listener's.
        expect(
            reflexiveCandidate({
                answers: [{ address: '198.51.100.9', port: 40222 }],
                listenPort: 51820,
                boundToListenPort: false,
            })
        ).toEqual({
            address: '198.51.100.9',
            port: 51820,
            portTrusted: false,
        })
    })

    it('has no candidate when no server answered', () => {
        expect(
            reflexiveCandidate({
                answers: [],
                listenPort: 51820,
                boundToListenPort: true,
            })
        ).toBeNull()
    })
})

describe('chooseEndpoint', () => {
    it('prefers the host in the advertised URL over every discovered source', () => {
        expect(
            chooseEndpoint({
                advertisedUrl: 'ws://node.example:7000/mesh/ws',
                declared: ['203.0.113.7'],
                lan: ['192.168.1.20'],
                reflexive: TRUSTED,
                listenPort: 51820,
            })
        ).toBe('node.example:51820')
    })

    it('falls to the first declared address when the advertised URL names no host', () => {
        expect(
            chooseEndpoint({
                ...NO_SOURCES,
                advertisedUrl: 'not-a-url',
                declared: ['203.0.113.7', '10.0.0.5'],
                lan: ['192.168.1.20'],
                reflexive: TRUSTED,
            })
        ).toBe('203.0.113.7:51820')
    })

    it('falls to the first LAN address when nothing is declared', () => {
        expect(
            chooseEndpoint({
                ...NO_SOURCES,
                lan: ['10.0.0.5', '192.168.1.20'],
                reflexive: TRUSTED,
            })
        ).toBe('10.0.0.5:51820')
    })

    it('falls to the reflexive address last, at the port the candidate carries', () => {
        expect(
            chooseEndpoint({
                ...NO_SOURCES,
                reflexive: {
                    address: '198.51.100.9',
                    port: 51234,
                    portTrusted: true,
                },
            })
        ).toBe('198.51.100.9:51234')
        // An untrusted candidate keeps the listen port: the honest assumption when the NAT rewrote it.
        expect(
            chooseEndpoint({
                ...NO_SOURCES,
                reflexive: {
                    address: '198.51.100.9',
                    port: 51820,
                    portTrusted: false,
                },
            })
        ).toBe('198.51.100.9:51820')
    })

    it('brackets an IPv6 host', () => {
        expect(chooseEndpoint({ ...NO_SOURCES, lan: ['2001:db8::1'] })).toBe(
            '[2001:db8::1]:51820'
        )
        expect(
            chooseEndpoint({
                ...NO_SOURCES,
                advertisedUrl: 'ws://[2001:db8::1]:7000/mesh/ws',
            })
        ).toBe('[2001:db8::1]:51820')
    })

    it('has no endpoint when no source has one', () => {
        expect(chooseEndpoint(NO_SOURCES)).toBeNull()
    })
})

describe('discoverReflexiveEndpoint', () => {
    it('asks nothing and has no endpoint when no server is configured', async () => {
        // The no-external-STUN option: no socket is opened and the probe resolves immediately.
        await expect(
            discoverReflexiveEndpoint([], 51820, 20)
        ).resolves.toBeNull()
    })

    it('has no endpoint when no server answers within the timeout', async () => {
        const silent = createSocket('udp4')
        await new Promise<void>((resolve) =>
            silent.bind(0, '127.0.0.1', resolve)
        )
        try {
            const { port } = silent.address()
            // The bind to 51820 may succeed or fail (another process may hold it); either way no server answers.
            await expect(
                discoverReflexiveEndpoint(
                    [`127.0.0.1:${String(port)}`],
                    51820,
                    30
                )
            ).resolves.toBeNull()
        } finally {
            silent.close()
        }
    })

    it('has no endpoint when the server name does not resolve', async () => {
        await expect(
            discoverReflexiveEndpoint(
                ['does-not-exist.invalid:3478'],
                51820,
                50
            )
        ).resolves.toBeNull()
    })
})
