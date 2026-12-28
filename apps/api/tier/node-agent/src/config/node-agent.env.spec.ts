import { afterEach, describe, expect, it, vi } from 'vitest'

import { apiServicePort } from '@deployer/env'

import {
    DEFAULT_SECRETS_DIR,
    MAX_RELAY_MAX_HOPS,
    dataplaneWarning,
    doorImageWarning,
    parseNodeAgentEnv,
    productionImageWarning,
    resolveAdvertisedAddress,
    resolveDataplane,
    resolveDoorImage,
    resolveRelaySettings,
    resolveSecretsDir,
    resolveSocketOwnership,
    resolveStunServers,
} from './node-agent.env'

import type { NetworkInterfaceInfo } from 'node:os'

/** The interfaces the mocked `node:os` reports: a host with a LAN interface, or one with loopback only. */
const host = vi.hoisted(() => ({ interfaces: {} }))

vi.mock('node:os', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:os')>()
    return {
        ...actual,
        networkInterfaces: () => host.interfaces,
        // The container id: what a host-network container sees as its own name, and what no peer can dial.
        hostname: () => 'container-id',
    }
})

const lan = (address: string): NetworkInterfaceInfo => ({
    address,
    family: 'IPv4',
    internal: false,
    netmask: '255.255.255.0',
    mac: '00:00:00:00:00:00',
    cidr: `${address}/24`,
})

const port = apiServicePort('node-agent')

afterEach(() => {
    host.interfaces = {}
})

describe('resolveAdvertisedAddress', () => {
    it('keeps an explicit advertise URL authoritative', () => {
        host.interfaces = { eth0: [lan('10.1.2.3')] }

        expect(
            resolveAdvertisedAddress({
                MESH_ADVERTISE_URL: 'ws://node-a.example:3106/mesh/ws',
            })
        ).toBe('ws://node-a.example:3106/mesh/ws')
    })

    it("falls back to the host's LAN address, never to a host-network container's own name", () => {
        host.interfaces = {
            eth0: [lan('10.1.2.3')],
            docker0: [lan('172.17.0.1')],
        }

        expect(resolveAdvertisedAddress({})).toBe(
            `ws://10.1.2.3:${String(port)}/mesh/ws`
        )
    })

    it('falls back to the host name only when the node has no LAN address at all', () => {
        host.interfaces = { lo: [lan('127.0.0.1')] }

        expect(resolveAdvertisedAddress({})).toBe(
            `ws://container-id:${String(port)}/mesh/ws`
        )
    })
})

describe('resolveSocketOwnership', () => {
    it("defaults to root, and takes the deployment's user when it names one", () => {
        expect(resolveSocketOwnership({})).toEqual({ uid: 0, gid: 0 })
        expect(
            resolveSocketOwnership({
                NODE_AGENT_SOCKET_UID: 1000,
                NODE_AGENT_SOCKET_GID: 1000,
            })
        ).toEqual({ uid: 1000, gid: 1000 })
    })
})

describe('resolveRelaySettings', () => {
    it("clamps the hop count to the contract's bound instead of trusting a written value", () => {
        expect(resolveRelaySettings({ MESH_RELAY_MAX_HOPS: 99 }).maxHops).toBe(
            MAX_RELAY_MAX_HOPS
        )
        expect(resolveRelaySettings({ MESH_RELAY_MAX_HOPS: 3 }).maxHops).toBe(3)
        // Zero disables forwarding and stays zero: clamping must not turn "off" into "on".
        expect(resolveRelaySettings({ MESH_RELAY_MAX_HOPS: 0 }).maxHops).toBe(0)
        expect(resolveRelaySettings({}).maxHops).toBe(2)
    })
})

describe('resolveStunServers', () => {
    it('accepts an operator-hosted server, with or without an explicit port', () => {
        expect(
            resolveStunServers({
                MESH_STUN_SERVERS: ' stun.internal:3479 , 10.0.0.2 ',
            })
        ).toEqual(['stun.internal:3479', '10.0.0.2'])
    })

    it('is empty by default and when emptied, so no external STUN is ever asked', () => {
        expect(resolveStunServers({})).toEqual([])
        expect(resolveStunServers({ MESH_STUN_SERVERS: '' })).toEqual([])
        expect(resolveStunServers({ MESH_STUN_SERVERS: ' , ' })).toEqual([])
    })
})

describe('resolveSecretsDir', () => {
    it("defaults to the projection mount point and takes the deployment's directory", () => {
        expect(resolveSecretsDir({})).toBe(DEFAULT_SECRETS_DIR)
        expect(resolveSecretsDir({})).toBe('/var/lib/deployer/node-secrets')
        expect(
            resolveSecretsDir({ NODE_AGENT_SECRETS_DIR: '/run/secrets' })
        ).toBe('/run/secrets')
    })
})

describe('parseNodeAgentEnv', () => {
    it('declares the engine socket and accepts the state dir, so both are validated rather than raw', () => {
        const env = parseNodeAgentEnv({
            NODE_AGENT_STATE_DIR: '/run/agent',
            NODE_AGENT_SECRETS_DIR: '/run/node-secrets',
        })

        expect(env.NODE_AGENT_DOCKER_SOCKET).toBe('/var/run/docker.sock')
        expect(env.NODE_AGENT_STATE_DIR).toBe('/run/agent')
        expect(env.NODE_AGENT_SECRETS_DIR).toBe('/run/node-secrets')
    })

    it('requires MESH_AGENT_DATAPLANE in production, so an unset var cannot boot a no-mesh node', () => {
        expect(() => parseNodeAgentEnv({ NODE_ENV: 'production' })).toThrow(
            /MESH_AGENT_DATAPLANE is required in production/
        )
    })

    it('refuses observe in production with the reason and the fix', () => {
        expect(() =>
            parseNodeAgentEnv({
                NODE_ENV: 'production',
                MESH_AGENT_DATAPLANE: 'observe',
            })
        ).toThrow(/observe is refused in production.*wireguard/)
    })

    it('accepts wireguard in production and the observe override outside it', () => {
        expect(
            parseNodeAgentEnv({
                NODE_ENV: 'production',
                MESH_AGENT_DATAPLANE: 'wireguard',
            }).MESH_AGENT_DATAPLANE
        ).toBe('wireguard')
        expect(
            parseNodeAgentEnv({
                NODE_ENV: 'development',
                MESH_AGENT_DATAPLANE: 'observe',
            }).MESH_AGENT_DATAPLANE
        ).toBe('observe')
    })

    it('rejects a value that is neither dataplane instead of guessing one', () => {
        expect(() =>
            parseNodeAgentEnv({ MESH_AGENT_DATAPLANE: 'on' })
        ).toThrow()
    })

    it('accepts production with the default loopback peer door and with an overlay + wireguard bind', () => {
        expect(
            parseNodeAgentEnv({
                NODE_ENV: 'production',
                MESH_AGENT_DATAPLANE: 'wireguard',
            }).NODE_AGENT_BIND_ADDRESS
        ).toBeUndefined()
        expect(
            parseNodeAgentEnv({
                NODE_ENV: 'production',
                MESH_AGENT_DATAPLANE: 'wireguard',
                NODE_AGENT_BIND_ADDRESS: '127.0.0.1',
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
            }).NODE_AGENT_BIND_ADDRESS
        ).toBe('127.0.0.1')
        expect(
            parseNodeAgentEnv({
                NODE_ENV: 'production',
                MESH_AGENT_DATAPLANE: 'wireguard',
                NODE_AGENT_BIND_ADDRESS: '10.88.4.2',
            }).NODE_AGENT_BIND_ADDRESS
        ).toBe('10.88.4.2')
        expect(
            parseNodeAgentEnv({
                NODE_ENV: 'production',
                MESH_AGENT_DATAPLANE: 'wireguard',
                NODE_AGENT_BIND_ADDRESS: '10.88.4.2',
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
            }).NODE_AGENT_BIND_ADDRESS
        ).toBe('10.88.4.2')
    })

    it('accepts a plaintext bind in development with the explicit opt-in, including the wildcard', () => {
        expect(
            parseNodeAgentEnv({
                NODE_ENV: 'development',
                MESH_AGENT_DATAPLANE: 'wireguard',
                NODE_AGENT_BIND_ADDRESS: '10.1.2.3',
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
            }).NODE_AGENT_BIND_ADDRESS
        ).toBe('10.1.2.3')
        expect(
            parseNodeAgentEnv({
                NODE_ENV: 'development',
                MESH_AGENT_DATAPLANE: 'wireguard',
                NODE_AGENT_BIND_ADDRESS: '0.0.0.0',
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
            }).NODE_AGENT_BIND_ADDRESS
        ).toBe('0.0.0.0')
    })

    it('rejects a production plaintext opt-in even when the bind is a LAN address', () => {
        const secret = 'node-agent-secret-value-must-not-leak-1234567890'
        const refuse = () =>
            parseNodeAgentEnv({
                NODE_ENV: 'production',
                MESH_AGENT_DATAPLANE: 'wireguard',
                NODE_AGENT_BIND_ADDRESS: '10.1.2.3',
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
                NODE_AGENT_SECRET: secret,
            })
        let message = ''
        try {
            refuse()
        } catch (error) {
            message = error instanceof Error ? error.message : String(error)
        }

        expect(message).toMatch(/NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true/)
        expect(message).toMatch(/NODE_ENV=production/)
        expect(message).toMatch(/development-only/)
        expect(message).toMatch(/docs\/runbooks\/firewall\.md/)
        expect(message).not.toContain(secret)
    })

    it('rejects plaintext configuration outside development, even without a production NODE_ENV', () => {
        for (const nodeEnv of ['production', 'staging', undefined]) {
            for (const bindAddress of [
                '10.1.2.3',
                '0.0.0.0',
                'node-a.example',
            ]) {
                const env: Record<string, unknown> = {
                    MESH_AGENT_DATAPLANE: 'wireguard',
                    NODE_AGENT_BIND_ADDRESS: bindAddress,
                    NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
                }
                if (nodeEnv !== undefined) env.NODE_ENV = nodeEnv

                expect(() => parseNodeAgentEnv(env)).toThrow(
                    /Plaintext peer door exposure.*refused/
                )
            }
        }
    })

    it('rejects the default plaintext LAN opt-in when NODE_ENV is not development', () => {
        expect(() =>
            parseNodeAgentEnv({
                NODE_ENV: 'production',
                MESH_AGENT_DATAPLANE: 'wireguard',
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
            })
        ).toThrow(/development-only/)
    })
})

describe('resolveDataplane', () => {
    it('defaults to observe and takes the explicit switch', () => {
        expect(resolveDataplane({})).toBe('observe')
        expect(resolveDataplane({ MESH_AGENT_DATAPLANE: 'wireguard' })).toBe(
            'wireguard'
        )
    })
})

describe('dataplaneWarning', () => {
    it('says nothing for a node that owns the interface, or in production (which never reaches it)', () => {
        expect(
            dataplaneWarning({ MESH_AGENT_DATAPLANE: 'wireguard' })
        ).toBeNull()
        expect(
            dataplaneWarning({
                NODE_ENV: 'production',
                MESH_AGENT_DATAPLANE: 'observe',
            })
        ).toBeNull()
    })

    it('is loud about the implicit dev default and about the explicit observe override', () => {
        expect(dataplaneWarning({})).toMatch(/MESH_AGENT_DATAPLANE unset/)
        expect(dataplaneWarning({})).toMatch(/no WireGuard interface/)
        expect(dataplaneWarning({ MESH_AGENT_DATAPLANE: 'observe' })).toMatch(
            /explicit dev override/
        )
    })
})

describe('productionImageWarning', () => {
    it('says nothing outside production', () => {
        expect(productionImageWarning({ NODE_ENV: 'development' })).toBeNull()
        expect(productionImageWarning({})).toBeNull()
    })

    it('warns about an unset or floating image, and stays quiet for a pinned one', () => {
        expect(productionImageWarning({ NODE_ENV: 'production' })).toMatch(
            /NODE_AGENT_IMAGE unset/
        )
        expect(
            productionImageWarning({
                NODE_ENV: 'production',
                NODE_AGENT_IMAGE: 'deployer-node-agent:dev',
            })
        ).toMatch(/floating tag/)
        expect(
            productionImageWarning({
                NODE_ENV: 'production',
                NODE_AGENT_IMAGE: 'deployer-node-agent:1.2.3',
            })
        ).toBeNull()
    })

    it('does not let the development override mask a floating image in production', () => {
        expect(
            productionImageWarning({
                NODE_ENV: 'production',
                NODE_AGENT_IMAGE: 'deployer-node-agent:dev',
                NODE_AGENT_ALLOW_FLOATING_IMAGES: 'true',
            })
        ).toMatch(/development-only override/)
    })
})

describe('door image pin (NET-045)', () => {
    it('defaults to a versioned door image instead of the movable nginx:alpine tag', () => {
        expect(resolveDoorImage({})).toBe('nginx:1.27-alpine')
    })

    it('warns about a floating door image, and lets the development override silence it', () => {
        expect(
            doorImageWarning({ NODE_AGENT_DOOR_IMAGE: 'nginx:alpine' })
        ).toMatch(/floating tag/)
        expect(
            doorImageWarning({
                NODE_AGENT_DOOR_IMAGE: 'nginx:alpine',
                NODE_AGENT_ALLOW_FLOATING_IMAGES: 'true',
            })
        ).toBeNull()
    })

    it('says nothing about the pinned image or a digest', () => {
        expect(doorImageWarning({})).toBeNull()
        expect(
            doorImageWarning({
                NODE_AGENT_DOOR_IMAGE: `nginx:1.27-alpine@sha256:${'a'.repeat(64)}`,
            })
        ).toBeNull()
    })
})
