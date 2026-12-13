import { describe, expect, it } from 'vitest'

import {
    LOOPBACK_HOST,
    PeerDoorRefusedError,
    plaintextPeerDoorAllowed,
    resolvePeerDoorBind,
} from './peer-door'

/**
 * F-04: the peer door is only as private as the interface it binds. These cases are the whole policy, so a change to it
 * fails here before it reaches a node that trusted the old answer.
 */
describe('resolvePeerDoorBind', () => {
    it('serves loopback when the deployment pinned nothing, so a hand-started agent exposes nothing', () => {
        expect(
            resolvePeerDoorBind({
                dataplane: 'wireguard',
                allowPlaintext: false,
            })
        ).toEqual({ host: LOOPBACK_HOST, exposure: 'loopback' })
    })

    it("pins this host's LAN address when the deployment allows plaintext, never the wildcard", () => {
        expect(
            resolvePeerDoorBind({
                dataplane: 'wireguard',
                allowPlaintext: true,
                lanAddress: '10.1.2.3',
            })
        ).toEqual({ host: '10.1.2.3', exposure: 'plaintext' })
    })

    it('falls back to loopback when it is allowed to expose but the host has no LAN address', () => {
        expect(
            resolvePeerDoorBind({
                dataplane: 'observe',
                allowPlaintext: true,
                lanAddress: null,
            })
        ).toEqual({ host: LOOPBACK_HOST, exposure: 'loopback' })
    })

    it('accepts any loopback spelling without an opt-in: another host cannot reach it', () => {
        for (const host of ['127.0.0.1', '127.9.8.7', '::1', '[::1]']) {
            expect(
                resolvePeerDoorBind({
                    bindAddress: host,
                    dataplane: 'observe',
                    allowPlaintext: false,
                })
            ).toEqual({ host, exposure: 'loopback' })
        }
    })

    it('binds the overlay address when this agent converges the interface that holds it', () => {
        expect(
            resolvePeerDoorBind({
                bindAddress: '10.88.4.2',
                dataplane: 'wireguard',
                allowPlaintext: false,
            })
        ).toEqual({ host: '10.88.4.2', exposure: 'overlay' })
    })

    it('refuses an overlay bind when no interface holds the address, naming the switch and the fallback', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: '10.88.4.2',
                dataplane: 'observe',
                allowPlaintext: false,
            })

        expect(resolve).toThrow(PeerDoorRefusedError)
        expect(resolve).toThrow(/MESH_AGENT_DATAPLANE=observe/)
        expect(resolve).toThrow(/NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true/)
    })

    it('refuses a plaintext non-loopback address unless the deployment explicitly allows it', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: '203.0.113.7',
                dataplane: 'wireguard',
                allowPlaintext: false,
            })

        expect(resolve).toThrow(PeerDoorRefusedError)
        expect(resolve).toThrow(/plaintext outside the WireGuard overlay/)
        // The refusal names the fix, not only the problem.
        expect(resolve).toThrow(/NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true/)
    })

    it('takes the explicit allow on a pinned address', () => {
        expect(
            resolvePeerDoorBind({
                bindAddress: '203.0.113.7',
                dataplane: 'wireguard',
                allowPlaintext: true,
            })
        ).toEqual({ host: '203.0.113.7', exposure: 'plaintext' })
    })

    it('refuses the wildcard even with an overlay: "every interface" is never the answer', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: '0.0.0.0',
                dataplane: 'wireguard',
                allowPlaintext: false,
            })

        expect(resolve).toThrow(PeerDoorRefusedError)
        expect(resolve).toThrow(/EVERY interface/)
    })

    it('still refuses a wildcard spelled as an empty or blank value', () => {
        expect(
            resolvePeerDoorBind({
                bindAddress: '   ',
                dataplane: 'wireguard',
                allowPlaintext: false,
            })
        ).toEqual({ host: LOOPBACK_HOST, exposure: 'loopback' })
    })

    it('treats a hostname as a wildcard in disguise unless it is explicitly allowed', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: 'node-a.example',
                dataplane: 'wireguard',
                allowPlaintext: false,
            })

        expect(resolve).toThrow(/hostname/)
        expect(
            resolvePeerDoorBind({
                bindAddress: 'node-a.example',
                dataplane: 'wireguard',
                allowPlaintext: true,
            })
        ).toEqual({ host: 'node-a.example', exposure: 'plaintext' })
    })

    it('never answers with the wildcard unless the operator wrote it and allowed it', () => {
        const plans = [
            resolvePeerDoorBind({
                dataplane: 'wireguard',
                allowPlaintext: false,
            }),
            resolvePeerDoorBind({
                bindAddress: '10.88.4.2',
                dataplane: 'wireguard',
                allowPlaintext: false,
            }),
            resolvePeerDoorBind({
                dataplane: 'wireguard',
                allowPlaintext: true,
                lanAddress: '192.168.1.20',
            }),
        ]

        expect(plans.map((plan) => plan.host)).not.toContain('0.0.0.0')
    })
})

describe('plaintextPeerDoorAllowed', () => {
    it('reads only the two spellings that mean yes', () => {
        expect(
            plaintextPeerDoorAllowed({
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
            })
        ).toBe(true)
        expect(
            plaintextPeerDoorAllowed({
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: '1',
            })
        ).toBe(true)
        expect(plaintextPeerDoorAllowed({})).toBe(false)
        expect(
            plaintextPeerDoorAllowed({
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'yes',
            })
        ).toBe(false)
    })
})
