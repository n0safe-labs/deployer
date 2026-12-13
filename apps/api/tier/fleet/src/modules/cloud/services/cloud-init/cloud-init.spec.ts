import { describe, expect, it } from 'vitest'

import { readCloudNodeConfig } from '../../cloud-node.config'

import { buildCloudInit, CloudInitIncomplete } from './cloud-init'

const INPUT = {
    provider: 'hetzner' as const,
    workerToken: 'SWMTKN-1-worker-secret',
    controlPlaneAddresses: ['203.0.113.10:2377'],
    agentImage: 'ghcr.io/acme/node-agent:1.2.3',
    meshSeeds: ['wss://mesh.example.com:3106/mesh/ws'],
    agentPort: 3106,
    meshAdvertiseUrl: null,
}

describe('buildCloudInit', () => {
    it('emits a cloud-config that installs Docker and joins with the worker token', () => {
        const document = buildCloudInit(INPUT)

        expect(document.startsWith('#cloud-config\n')).toBe(true)
        expect(document).toContain('curl -fsSL https://get.docker.com | sh')
        expect(document).toContain(
            'docker swarm join --token "$DEPLOYER_SWARM_WORKER_TOKEN" $DEPLOYER_CONTROL_PLANE_ADDRS'
        )
        expect(document).toContain(
            "DEPLOYER_SWARM_WORKER_TOKEN='SWMTKN-1-worker-secret'"
        )
        expect(document).toContain(
            "DEPLOYER_CONTROL_PLANE_ADDRS='203.0.113.10:2377'"
        )
        expect(document).toContain(
            "DEPLOYER_NODE_AGENT_IMAGE='ghcr.io/acme/node-agent:1.2.3'"
        )
        expect(document).toContain(
            "DEPLOYER_MESH_SEEDS='wss://mesh.example.com:3106/mesh/ws'"
        )
        expect(document).toContain('MESH_AGENT_DATAPLANE=wireguard')
        expect(document).toContain('docker run -d')
        expect(document).toContain('/etc/deployer/cloud-node.env')
        expect(document).toContain("permissions: '0600'")
    })

    it('derives the advertised mesh URL from provider instance metadata', () => {
        expect(buildCloudInit(INPUT)).toContain(
            'http://169.254.169.254/hetzner/v1/metadata/public-ipv4'
        )
        expect(
            buildCloudInit({ ...INPUT, provider: 'digitalocean' })
        ).toContain(
            'http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address'
        )
    })

    it('uses an explicit advertised URL when one is configured', () => {
        const document = buildCloudInit({
            ...INPUT,
            meshAdvertiseUrl: 'wss://node.example.com/mesh/ws',
        })
        expect(document).toContain(
            "DEPLOYER_MESH_ADVERTISE_URL='wss://node.example.com/mesh/ws'"
        )
        // The metadata fallback stays in the script, but only runs while the advertised
        // URL is empty; the configured value above is what the agent receives.
        expect(document).toContain(
            'if [ -z "$DEPLOYER_MESH_ADVERTISE_URL" ]; then'
        )
    })

    it('refuses a blank worker token instead of emitting a script that cannot join', () => {
        expect(() => buildCloudInit({ ...INPUT, workerToken: '  ' })).toThrow(
            CloudInitIncomplete
        )
    })

    it('refuses blank addresses, image and mesh seeds', () => {
        expect(() =>
            buildCloudInit({ ...INPUT, controlPlaneAddresses: [] })
        ).toThrow(CloudInitIncomplete)
        expect(() => buildCloudInit({ ...INPUT, agentImage: '' })).toThrow(
            CloudInitIncomplete
        )
        expect(() => buildCloudInit({ ...INPUT, meshSeeds: [] })).toThrow(
            CloudInitIncomplete
        )
    })

    it('quotes a token so it cannot become shell syntax', () => {
        const document = buildCloudInit({
            ...INPUT,
            workerToken: "x'; touch /tmp/pwned; echo '",
        })
        expect(document).toContain(
            "DEPLOYER_SWARM_WORKER_TOKEN='x'\\''; touch /tmp/pwned; echo '\\'''"
        )
    })
})

describe('readCloudNodeConfig', () => {
    it('names every missing prerequisite', () => {
        const { config, gaps } = readCloudNodeConfig({})
        expect(config.controlPlaneAddresses).toEqual([])
        expect(gaps.map((gap) => gap.env).sort()).toEqual([
            'CLOUD_NODE_AGENT_IMAGE',
            'CLOUD_NODE_CONTROL_PLANE_ADDRESS',
            'CLOUD_NODE_MESH_SEEDS',
        ])
    })

    it('accepts a complete block and derives the agent port', () => {
        const { config, gaps } = readCloudNodeConfig({
            CLOUD_NODE_CONTROL_PLANE_ADDRESS: '203.0.113.10:2377',
            CLOUD_NODE_AGENT_IMAGE: 'ghcr.io/acme/node-agent:1.2.3',
            CLOUD_NODE_MESH_SEEDS: 'wss://mesh.example.com/mesh/ws',
        })
        expect(gaps).toEqual([])
        expect(config.agentPort).toBe(3106)
        expect(config.agentImage).toBe('ghcr.io/acme/node-agent:1.2.3')
    })

    it('refuses a floating image and a malformed address', () => {
        const { gaps } = readCloudNodeConfig({
            CLOUD_NODE_CONTROL_PLANE_ADDRESS: 'not-an-address',
            CLOUD_NODE_AGENT_IMAGE: 'ghcr.io/acme/node-agent:latest',
            CLOUD_NODE_MESH_SEEDS: 'wss://mesh.example.com/mesh/ws',
        })
        expect(gaps.map((gap) => gap.key).sort()).toEqual([
            'agent-image',
            'control-plane-address',
        ])
    })
})
