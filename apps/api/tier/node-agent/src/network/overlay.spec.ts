import { describe, expect, it } from 'vitest'

import {
    MAX_ADDRESS_ATTEMPTS,
    admitOverlayAddress,
    overlayAddressFor,
    overlayEndpoint,
    parseOverlaySelf,
    settleOverlayAddress,
} from './overlay'

describe('overlayAddressFor', () => {
    it('is deterministic and stays inside 10.88/16 with a usable host', () => {
        for (const nodeId of ['a', 'node-1', 'node-self', 'abcdef0123456789']) {
            for (let salt = 0; salt < 40; salt += 1) {
                const address = overlayAddressFor(nodeId, salt)
                expect(overlayAddressFor(nodeId, salt)).toBe(address)
                expect(address).toMatch(/^10\.88\.\d+\.\d+$/)
                const fourth = Number(address.split('.')[3])
                expect(fourth).not.toBe(0)
                expect(fourth).not.toBe(255)
            }
        }
    })
})

describe('settleOverlayAddress', () => {
    const self = 'node-self'

    it('keeps its address when nobody holds it', () => {
        const settled = settleOverlayAddress(self, 0, new Map())
        expect(settled).toEqual({
            salt: 0,
            address: overlayAddressFor(self, 0),
        })
    })

    it('moves when a node with a lower id holds the address', () => {
        const held = overlayAddressFor(self, 0)
        const settled = settleOverlayAddress(self, 0, new Map([['aaa', held]]))

        expect(settled.address).not.toBe(held)
        expect(settled.salt).toBeGreaterThan(0)
    })

    it('keeps the address when a node with a higher id holds it', () => {
        const held = overlayAddressFor(self, 0)
        const settled = settleOverlayAddress(self, 0, new Map([['zzz', held]]))

        expect(settled).toEqual({ salt: 0, address: held })
    })

    it('is stable on repeat with the same salt and roster', () => {
        const taken = new Map([['aaa', overlayAddressFor(self, 0)]])
        const first = settleOverlayAddress(self, 0, taken)
        const second = settleOverlayAddress(self, first.salt, taken)

        expect(second).toEqual(first)
    })

    it('keeps its address when only a higher id holds it, and retries past a lower one', () => {
        const taken = new Map([
            ['zzz', overlayAddressFor(self, 0)],
            ['aaa', overlayAddressFor(self, 1)],
        ])

        const settled = settleOverlayAddress(self, 0, taken)

        // zzz is higher, so salt 0 is ours; aaa's salt-1 address never wins a
        // contest against a free salt 0.
        expect(settled).toEqual({
            salt: 0,
            address: overlayAddressFor(self, 0),
        })
    })

    it('walks past every contested address rather than stopping at the first collision', () => {
        const contested = new Map(
            [0, 1, 2, 3, 4].map(
                (salt) =>
                    [`aaa-${String(salt)}`, overlayAddressFor(self, salt)] as [
                        string,
                        string,
                    ]
            )
        )

        const settled = settleOverlayAddress(self, 0, contested)

        expect(settled.salt).toBe(5)
        expect(settled.address).toBe(overlayAddressFor(self, 5))
        expect([...contested.values()]).not.toContain(settled.address)
    })

    it('keeps the starting address after the attempt bound is exhausted', () => {
        const contested = new Map(
            Array.from(
                { length: 64 },
                (_, salt) =>
                    [`aaa-${String(salt)}`, overlayAddressFor(self, salt)] as [
                        string,
                        string,
                    ]
            )
        )

        // A bound, never a loop: the node must still report an address instead of searching forever.
        expect(settleOverlayAddress(self, 0, contested)).toEqual({
            salt: 0,
            address: overlayAddressFor(self, 0),
        })
    })

    it('settles the same way whatever order the peer addresses arrived in', () => {
        const entries: [string, string][] = [
            ['aaa-0', overlayAddressFor(self, 0)],
            ['aaa-1', overlayAddressFor(self, 1)],
        ]

        expect(settleOverlayAddress(self, 0, new Map(entries))).toEqual(
            settleOverlayAddress(self, 0, new Map([...entries].reverse()))
        )
    })
})

describe('admitOverlayAddress (NET-059)', () => {
    const self = 'node-self'

    it('admits on the first salt when the address is free, and says so', () => {
        expect(admitOverlayAddress(self, 0, new Map())).toEqual({
            salt: 0,
            address: overlayAddressFor(self, 0),
            attempts: 1,
            admitted: true,
        })
    })

    it('retries the next salt on a collision, then succeeds — and reports how many it tried', () => {
        // A member with a lower id holds this node's first address: the higher id moves, exactly once.
        const held = overlayAddressFor(self, 0)
        const admission = admitOverlayAddress(self, 0, new Map([['aaa', held]]))

        expect(admission.admitted).toBe(true)
        expect(admission.salt).toBeGreaterThan(0)
        expect(admission.address).not.toBe(held)
        expect(admission.address).toBe(overlayAddressFor(self, admission.salt))
        expect(admission.attempts).toBe(admission.salt + 1)
    })

    it('keeps the address when only a higher id holds it: no retry is spent', () => {
        const held = overlayAddressFor(self, 0)
        const admission = admitOverlayAddress(self, 0, new Map([['zzz', held]]))

        expect(admission).toEqual({
            salt: 0,
            address: held,
            attempts: 1,
            admitted: true,
        })
    })

    it('gives up at the attempt bound and reports the exhausted outcome instead of silence', () => {
        // Every salt in the window is held by a lower id: a hostile or fully-packed roster.
        const taken = new Map(
            Array.from(
                { length: MAX_ADDRESS_ATTEMPTS },
                (_, salt) =>
                    [`aaa-${String(salt)}`, overlayAddressFor(self, salt)] as [
                        string,
                        string,
                    ]
            )
        )
        const admission = admitOverlayAddress(self, 0, taken)

        expect(admission.admitted).toBe(false)
        expect(admission.attempts).toBe(MAX_ADDRESS_ATTEMPTS)
        expect(admission.salt).toBe(0)
        expect(admission.address).toBe(overlayAddressFor(self, 0))
    })

    it('starts from the salt it is told to, so a retry abandons the contested one', () => {
        expect(admitOverlayAddress(self, 4, new Map())).toMatchObject({
            salt: 4,
            attempts: 1,
            admitted: true,
        })

        const held = overlayAddressFor(self, 4)
        const moved = admitOverlayAddress(self, 4, new Map([['aaa', held]]))

        expect(moved.salt).toBeGreaterThan(4)
        expect(moved.attempts).toBe(moved.salt - 4 + 1)
    })
})

describe('overlayEndpoint', () => {
    it('turns an advertised websocket address into a dialable host:port', () => {
        expect(overlayEndpoint('ws://node.example:7000/mesh/ws', 51820)).toBe(
            'node.example:51820'
        )
        expect(overlayEndpoint('ws://10.0.0.5:7000/mesh/ws', 51820)).toBe(
            '10.0.0.5:51820'
        )
    })

    it('returns null when the address names no host', () => {
        expect(overlayEndpoint('not-a-url', 51820)).toBeNull()
        expect(overlayEndpoint('', 51820)).toBeNull()
        expect(overlayEndpoint('ws://:7000/mesh/ws', 51820)).toBeNull()
    })
})

describe('parseOverlaySelf', () => {
    const self = {
        wireguardKey: 'pub',
        meshAddress: '10.88.1.2',
        endpoint: 'node.example:51820',
        listenPort: 51820,
    }

    it('round-trips what the tick stored', () => {
        expect(parseOverlaySelf(JSON.stringify(self))).toEqual(self)
    })

    it('returns null for a missing or malformed value', () => {
        expect(parseOverlaySelf(undefined)).toBeNull()
        expect(parseOverlaySelf('not json')).toBeNull()
        expect(parseOverlaySelf('[]')).toBeNull()
        expect(parseOverlaySelf('{"meshAddress":"10.88.1.2"}')).toBeNull()
        expect(
            parseOverlaySelf(
                '{"wireguardKey":"pub","meshAddress":"10.88.1.2","endpoint":"h:1","listenPort":1.5}'
            )
        ).toBeNull()
    })
})
