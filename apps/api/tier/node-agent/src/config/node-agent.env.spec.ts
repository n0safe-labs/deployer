import { afterEach, describe, expect, it, vi } from 'vitest'

import { apiServicePort } from '@deployer/env'

import {
    DEFAULT_RUNTIME_SOCKET,
    MAX_RELAY_MAX_HOPS,
    dataplaneWarning,
    doorImageWarning,
    parseNodeAgentEnv,
    productionImageWarning,
    resolveAdvertisedAddress,
    resolveDataplane,
    resolveDoorImage,
    resolveRelaySettings,
    resolveRuntimeSocketPath,
    resolveSocketOwnership,
    resolveStunServers,
    runtimeEnabled,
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

describe('workload runtime door env (F01.2)', () => {
    it('is enabled by default and disabled only by an explicit false/0', () => {
        expect(runtimeEnabled({})).toBe(true)
        expect(runtimeEnabled({ NODE_AGENT_RUNTIME_ENABLED: undefined })).toBe(
            true
        )
        expect(runtimeEnabled({ NODE_AGENT_RUNTIME_ENABLED: '' })).toBe(true)
        expect(runtimeEnabled({ NODE_AGENT_RUNTIME_ENABLED: 'true' })).toBe(
            true
        )
        expect(runtimeEnabled({ NODE_AGENT_RUNTIME_ENABLED: '1' })).toBe(true)
        expect(runtimeEnabled({ NODE_AGENT_RUNTIME_ENABLED: 'false' })).toBe(
            false
        )
        expect(runtimeEnabled({ NODE_AGENT_RUNTIME_ENABLED: '0' })).toBe(false)
        expect(runtimeEnabled({ NODE_AGENT_RUNTIME_ENABLED: 'yes' })).toBe(
            false
        )
    })

    it('defaults to the dedicated runtime socket and validates a deployment override', () => {
        expect(resolveRuntimeSocketPath({})).toBe(DEFAULT_RUNTIME_SOCKET)
        expect(resolveRuntimeSocketPath({})).toBe(
            '/run/deployer-runtime/runtime.sock'
        )
        expect(
            resolveRuntimeSocketPath({
                NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/custom.sock',
            })
        ).toBe('/run/deployer-runtime/custom.sock')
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

describe('parseNodeAgentEnv', () => {
    it('declares the engine socket and accepts the state dir, so both are validated rather than raw', () => {
        const env = parseNodeAgentEnv({ NODE_AGENT_STATE_DIR: '/run/agent' })

        expect(env.NODE_AGENT_DOCKER_SOCKET).toBe('/var/run/docker.sock')
        expect(env.NODE_AGENT_STATE_DIR).toBe('/run/agent')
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
