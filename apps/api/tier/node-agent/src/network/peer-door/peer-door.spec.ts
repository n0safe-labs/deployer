import { describe, expect, it } from 'vitest'

import {
    LOOPBACK_HOST,
    PeerDoorRefusedError,
    plaintextPeerDoorAllowed,
    resolvePeerDoorBind,
} from './peer-door'

const DEVELOPMENT = 'development'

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
                nodeEnv: 'production',
            })
        ).toEqual({ host: LOOPBACK_HOST, exposure: 'loopback' })
    })

    it("pins this host's LAN address when development allows plaintext, never the wildcard", () => {
        expect(
            resolvePeerDoorBind({
                dataplane: 'wireguard',
                allowPlaintext: true,
                nodeEnv: DEVELOPMENT,
                lanAddress: '10.1.2.3',
            })
        ).toEqual({ host: '10.1.2.3', exposure: 'plaintext' })
    })

    it('falls back to loopback when development allows plaintext but the host has no LAN address', () => {
        expect(
            resolvePeerDoorBind({
                dataplane: 'observe',
                allowPlaintext: true,
                nodeEnv: DEVELOPMENT,
                lanAddress: null,
            })
        ).toEqual({ host: LOOPBACK_HOST, exposure: 'loopback' })
    })

    it('returns loopback for an unset bind in development when plaintext is not allowed', () => {
        expect(
            resolvePeerDoorBind({
                dataplane: 'wireguard',
                allowPlaintext: false,
                nodeEnv: DEVELOPMENT,
                lanAddress: '10.1.2.3',
            })
        ).toEqual({ host: LOOPBACK_HOST, exposure: 'loopback' })
    })

    it('accepts any loopback spelling without an opt-in in every environment', () => {
        for (const nodeEnv of [
            'production',
            'development',
            'staging',
            undefined,
        ]) {
            for (const host of ['127.0.0.1', '127.9.8.7', '::1', '[::1]']) {
                expect(
                    resolvePeerDoorBind({
                        bindAddress: host,
                        dataplane: 'observe',
                        allowPlaintext: true,
                        nodeEnv,
                    })
                ).toEqual({ host, exposure: 'loopback' })
            }
        }
    })

    it('binds the overlay address when this agent converges the interface that holds it, in every environment', () => {
        for (const nodeEnv of [
            'production',
            'development',
            'staging',
            undefined,
        ]) {
            expect(
                resolvePeerDoorBind({
                    bindAddress: '10.88.4.2',
                    dataplane: 'wireguard',
                    allowPlaintext: true,
                    nodeEnv,
                })
            ).toEqual({ host: '10.88.4.2', exposure: 'overlay' })
        }
    })

    it('refuses an overlay bind when no interface holds the address, naming the switch and the fallback', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: '10.88.4.2',
                dataplane: 'observe',
                allowPlaintext: false,
                nodeEnv: DEVELOPMENT,
            })

        expect(resolve).toThrow(PeerDoorRefusedError)
        expect(resolve).toThrow(/MESH_AGENT_DATAPLANE=observe/)
        expect(resolve).toThrow(/NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true/)
        expect(resolve).toThrow(/NODE_ENV=development/)
        expect(resolve).toThrow(/docs\/runbooks\/firewall\.md/)
    })

    it('refuses a plaintext non-loopback address unless development explicitly allows it', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: '203.0.113.7',
                dataplane: 'wireguard',
                allowPlaintext: false,
                nodeEnv: DEVELOPMENT,
            })

        expect(resolve).toThrow(PeerDoorRefusedError)
        expect(resolve).toThrow(/plaintext outside the WireGuard overlay/)
        // The refusal names the fix, not only the problem.
        expect(resolve).toThrow(/NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true/)
        expect(resolve).toThrow(/NODE_ENV=development/)
        expect(resolve).toThrow(/docs\/runbooks\/firewall\.md/)
    })

    it('takes the explicit allow on a pinned address only in development', () => {
        expect(
            resolvePeerDoorBind({
                bindAddress: '203.0.113.7',
                dataplane: 'wireguard',
                allowPlaintext: true,
                nodeEnv: DEVELOPMENT,
            })
        ).toEqual({ host: '203.0.113.7', exposure: 'plaintext' })
    })

    it('refuses the wildcard even with an overlay: "every interface" is never the answer', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: '0.0.0.0',
                dataplane: 'wireguard',
                allowPlaintext: false,
                nodeEnv: 'production',
            })

        expect(resolve).toThrow(PeerDoorRefusedError)
        expect(resolve).toThrow(/EVERY interface/)
    })

    it('allows an explicit wildcard only in development with the opt-in', () => {
        expect(
            resolvePeerDoorBind({
                bindAddress: '0.0.0.0',
                dataplane: 'wireguard',
                allowPlaintext: true,
                nodeEnv: DEVELOPMENT,
            })
        ).toEqual({ host: '0.0.0.0', exposure: 'plaintext' })
    })

    it('still refuses a wildcard spelled as an empty or blank value', () => {
        expect(
            resolvePeerDoorBind({
                bindAddress: '   ',
                dataplane: 'wireguard',
                allowPlaintext: false,
                nodeEnv: 'production',
            })
        ).toEqual({ host: LOOPBACK_HOST, exposure: 'loopback' })
    })

    it('treats a hostname as a wildcard in disguise unless development explicitly allows it', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: 'node-a.example',
                dataplane: 'wireguard',
                allowPlaintext: false,
                nodeEnv: 'production',
            })

        expect(resolve).toThrow(PeerDoorRefusedError)
        expect(resolve).toThrow(/hostname/)
        expect(
            resolvePeerDoorBind({
                bindAddress: 'node-a.example',
                dataplane: 'wireguard',
                allowPlaintext: true,
                nodeEnv: DEVELOPMENT,
            })
        ).toEqual({ host: 'node-a.example', exposure: 'plaintext' })
    })

    it('refuses plaintext LAN, wildcard and hostname binds outside development even with ALLOW=true', () => {
        const hosts = [
            '10.1.2.3',
            '203.0.113.7',
            '0.0.0.0',
            'node-a.example',
        ]
        for (const nodeEnv of ['production', 'staging', undefined]) {
            for (const bindAddress of hosts) {
                const resolve = () =>
                    resolvePeerDoorBind({
                        bindAddress,
                        dataplane: 'wireguard',
                        allowPlaintext: true,
                        nodeEnv,
                    })

                expect(resolve).toThrow(PeerDoorRefusedError)
                expect(resolve).toThrow(/NODE_ENV=development/)
                expect(resolve).toThrow(/development-only/)
                expect(resolve).toThrow(/WireGuard overlay/)
                expect(resolve).toThrow(/docs\/runbooks\/firewall\.md/)
            }
        }
    })

    it('refuses the default plaintext LAN selection outside development even with ALLOW=true', () => {
        for (const nodeEnv of ['production', 'staging', undefined]) {
            const resolve = () =>
                resolvePeerDoorBind({
                    dataplane: 'wireguard',
                    allowPlaintext: true,
                    nodeEnv,
                    lanAddress: '10.1.2.3',
                })

            expect(resolve).toThrow(PeerDoorRefusedError)
            expect(resolve).toThrow(/NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true/)
            expect(resolve).toThrow(/NODE_ENV=development/)
            expect(resolve).toThrow(/development-only/)
        }
    })

    it('fails closed when nodeEnv is missing even with ALLOW=true', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: '10.1.2.3',
                dataplane: 'wireguard',
                allowPlaintext: true,
            })

        expect(resolve).toThrow(PeerDoorRefusedError)
        expect(resolve).toThrow(/NODE_ENV=unset/)
        expect(resolve).toThrow(/NODE_ENV=development/)
        expect(resolve).toThrow(/docs\/runbooks\/firewall\.md/)
    })

    it('reports the reason and runbook in refusal messages without echoing secrets', () => {
        const resolve = () =>
            resolvePeerDoorBind({
                bindAddress: '203.0.113.7',
                dataplane: 'wireguard',
                allowPlaintext: true,
                nodeEnv: 'production',
            })
        let message = ''
        try {
            resolve()
        } catch (error) {
            message = error instanceof Error ? error.message : String(error)
        }

        expect(message).toMatch(/development-only/)
        expect(message).toMatch(/docs\/runbooks\/firewall\.md/)
        expect(message).not.toMatch(
            /NODE_AGENT_SECRET|MESH_SEEDS|Bearer |join-token=/i
        )
    })

    it('never answers with the wildcard unless the operator wrote it and allowed it in development', () => {
        const plans = [
            resolvePeerDoorBind({
                dataplane: 'wireguard',
                allowPlaintext: false,
                nodeEnv: 'production',
            }),
            resolvePeerDoorBind({
                bindAddress: '10.88.4.2',
                dataplane: 'wireguard',
                allowPlaintext: false,
                nodeEnv: 'production',
            }),
            resolvePeerDoorBind({
                dataplane: 'wireguard',
                allowPlaintext: true,
                nodeEnv: DEVELOPMENT,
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
