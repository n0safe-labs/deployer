import { describe, expect, it } from 'vitest'

import {
    DEFAULT_DOOR_IMAGE,
    NODE_AGENT_DATA_DIR,
    NODE_AGENT_DOCKER_SOCKET,
    NODE_AGENT_MEMORY_BYTES,
    NODE_AGENT_NANO_CPUS,
    NODE_AGENT_PIDS_LIMIT,
    NODE_AGENT_RUNTIME_DIR,
    NODE_AGENT_RUNTIME_VOLUME,
    NODE_AGENT_SECRETS_DIR,
    NODE_AGENT_TMPFS_DIR,
    NODE_AGENT_TMPFS_MODE,
    NODE_AGENT_TMPFS_SIZE_BYTES,
    NODE_AGENT_WIREGUARD_PORT,
    nodeAgentContainerSpec,
    nodeAgentHealthcheck,
} from '@deployer/node-agent-container'

import {
    nodeAgentSwarmServiceName,
    nodeAgentSwarmSpec,
} from './node-agent-swarm-spec'

const spec = () =>
    nodeAgentSwarmSpec({
        name: 'deployer-node-agent-swarm',
        image: 'agent:t',
        dockerSocketGid: 999,
    })

describe('nodeAgentSwarmSpec', () => {
    it('schedules one task per node from the image it is given', () => {
        expect(spec()).toMatchObject({
            name: 'deployer-node-agent-swarm',
            image: 'agent:t',
            mode: 'global',
        })
    })

    it("runs in the host network namespace with only the capabilities it uses (the interface must be the HOST's)", () => {
        expect(spec().networks).toEqual([{ target: 'host', aliases: [] }])
        expect(spec().capabilitiesDrop).toEqual(['ALL'])
        expect(spec().capabilitiesAdd).toEqual([
            'NET_ADMIN',
            'NET_BIND_SERVICE',
            // Root with CapDrop ALL needs these for the volumes a uid-1001 agent wrote and for the door socket's
            // chown+chmod. Same posture as the host container, because one builder cannot be fixed without the other.
            'DAC_OVERRIDE',
            'CHOWN',
            'FOWNER',
        ])
        // No overlay to create: the rest is unchanged.
        expect(
            nodeAgentSwarmSpec({
                name: 'deployer-node-agent-swarm',
                image: 'agent:t',
                wireguard: false,
            }).capabilitiesAdd
        ).toEqual(['NET_BIND_SERVICE', 'DAC_OVERRIDE', 'CHOWN', 'FOWNER'])
    })

    it('runs as root, in the Docker socket group, with a read-only rootfs', () => {
        // A non-root uid gets an empty effective capability set, so NET_ADMIN above would be inert.
        expect(spec().user).toBe('0')
        expect(spec().groups).toEqual(['999'])
        expect(spec().readOnlyRootfs).toBe(true)
    })

    it("mounts the agent's volumes, the Docker socket and the same /tmp tmpfs as the host shape", () => {
        expect(spec().mounts).toEqual([
            {
                type: 'volume',
                source: 'deployer-node-agent-data',
                target: NODE_AGENT_DATA_DIR,
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-node-secrets',
                target: NODE_AGENT_SECRETS_DIR,
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-node-secrets-health',
                target: `${NODE_AGENT_SECRETS_DIR}/apps/health`,
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-node-secrets-identity',
                target: `${NODE_AGENT_SECRETS_DIR}/apps/identity`,
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-node-secrets-project',
                target: `${NODE_AGENT_SECRETS_DIR}/apps/project`,
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-node-secrets-bff',
                target: `${NODE_AGENT_SECRETS_DIR}/apps/bff`,
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-node-secrets-fleet',
                target: `${NODE_AGENT_SECRETS_DIR}/apps/fleet`,
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-node-secrets-runtime',
                target: `${NODE_AGENT_SECRETS_DIR}/apps/runtime`,
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-node-agent-run',
                target: '/run/deployer-node',
                readOnly: false,
            },
            {
                type: 'volume',
                source: 'deployer-node-agent-admin',
                target: '/run/deployer-node-admin',
                readOnly: false,
            },
            {
                type: 'volume',
                source: NODE_AGENT_RUNTIME_VOLUME,
                target: NODE_AGENT_RUNTIME_DIR,
                readOnly: false,
            },
            {
                type: 'bind',
                source: NODE_AGENT_DOCKER_SOCKET,
                target: NODE_AGENT_DOCKER_SOCKET,
                readOnly: false,
            },
            {
                type: 'tmpfs',
                source: '',
                target: NODE_AGENT_TMPFS_DIR,
                readOnly: false,
                tmpfs: {
                    sizeBytes: NODE_AGENT_TMPFS_SIZE_BYTES,
                    mode: NODE_AGENT_TMPFS_MODE,
                },
            },
        ])
    })

    it('caps memory, CPU and processes, as the host container does', () => {
        expect(spec().resourcesLimits).toEqual({
            nanoCpus: NODE_AGENT_NANO_CPUS,
            memoryBytes: NODE_AGENT_MEMORY_BYTES,
            pids: NODE_AGENT_PIDS_LIMIT,
        })
    })

    it("carries the agent's env, from the same builder the host container uses", () => {
        expect(spec().env).toEqual(
            expect.arrayContaining([
                `NODE_AGENT_DATA_DIR=${NODE_AGENT_DATA_DIR}`,
                `NODE_AGENT_SECRETS_DIR=${NODE_AGENT_SECRETS_DIR}`,
                'NODE_AGENT_SOCKET=/run/deployer-node/agent.sock',
                'NODE_AGENT_ADMIN_SOCKET=/run/deployer-node-admin/admin.sock',
                'NODE_AGENT_SOCKET_UID=1001',
                'NODE_AGENT_SOCKET_GID=1001',
                `HOME=${NODE_AGENT_TMPFS_DIR}`,
                'MESH_AGENT_DATAPLANE=wireguard',
                `MESH_WIREGUARD_PORT=${String(NODE_AGENT_WIREGUARD_PORT)}`,
                `NODE_AGENT_DOOR_IMAGE=${process.env.DEPLOYER_DOOR_IMAGE ?? DEFAULT_DOOR_IMAGE}`,
            ])
        )
    })

    it('bakes NO advertise URL: one GLOBAL spec reaches every node, so each task must resolve its own', () => {
        expect(
            spec().env.some((entry) => entry.startsWith('MESH_ADVERTISE_URL='))
        ).toBe(false)
        // An operator's explicit address is still forwarded verbatim — the omission is the DEFAULT, not a ban.
        expect(
            nodeAgentSwarmSpec({
                name: 'deployer-node-agent-swarm',
                image: 'agent:t',
                advertiseUrl: 'ws://node-a.example:3106/mesh/ws',
            }).env
        ).toContain('MESH_ADVERTISE_URL=ws://node-a.example:3106/mesh/ws')
    })

    it('bakes no peer-door bind either: the reconciler interface would be wrong on every other node (F-04)', () => {
        expect(
            spec().env.some((entry) =>
                entry.startsWith('NODE_AGENT_BIND_ADDRESS=')
            )
        ).toBe(false)
        // Not even when the operator pinned an advertise URL: the two are separate per-node facts.
        expect(
            nodeAgentSwarmSpec({
                name: 'deployer-node-agent-swarm',
                image: 'agent:t',
                advertiseUrl: 'ws://node-a.example:3106/mesh/ws',
            }).env.some((entry) => entry.startsWith('NODE_AGENT_BIND_ADDRESS='))
        ).toBe(false)
    })

    it('health-checks the task itself on /health, not the mesh', () => {
        expect(spec().healthcheck).toEqual({
            // The same probe as the host container's, from the shared builder: one shape cannot drift from the other.
            test: nodeAgentHealthcheck(),
            intervalMs: 15_000,
            timeoutMs: 5_000,
            retries: 3,
            startPeriodMs: 30_000,
        })
    })

    it('updates start-first with a rollback, so a bad image never leaves the node without an agent', () => {
        expect(spec().updateConfig).toEqual({
            parallelism: 1,
            delayMs: 0,
            order: 'start-first',
            failureAction: 'rollback',
        })
    })

    it('names the service apart from the host container, with the deployment prefix', () => {
        expect(nodeAgentSwarmServiceName(undefined)).toBe(
            'deployer-node-agent-swarm'
        )
        expect(nodeAgentSwarmServiceName('')).toBe('deployer-node-agent-swarm')
        expect(nodeAgentSwarmServiceName('eu')).toBe(
            'deployer-node-agent-swarm-eu'
        )
    })

    /**
     * F-05 / F-31: the two shapes are one agent, so the hardening must be identical. This is the validation that a
     * future edit to one builder cannot quietly leave the other shape running as root with the default capability set.
     */
    it('hardens the host container and the swarm task to the same posture', () => {
        const { HostConfig } = nodeAgentContainerSpec({
            image: 'agent:t',
            dockerSocketGid: 999,
        }) as { HostConfig: Record<string, unknown> }
        const task = spec()

        expect(HostConfig.User).toBe(task.user)
        expect(HostConfig.GroupAdd).toEqual(task.groups)
        expect(HostConfig.CapDrop).toEqual(task.capabilitiesDrop)
        expect(HostConfig.CapAdd).toEqual(task.capabilitiesAdd)
        expect(HostConfig.ReadonlyRootfs).toBe(task.readOnlyRootfs)
        expect(HostConfig.Memory).toBe(task.resourcesLimits.memoryBytes)
        expect(HostConfig.NanoCpus).toBe(task.resourcesLimits.nanoCpus)
        expect(HostConfig.PidsLimit).toBe(task.resourcesLimits.pids)
        // The host shape's `Tmpfs` map and the task's tmpfs mount are the same filesystem, mounted the same way.
        const tmpfsMount = task.mounts.find((mount) => mount.type === 'tmpfs')
        expect(tmpfsMount?.target).toBe(NODE_AGENT_TMPFS_DIR)
        expect(HostConfig.Tmpfs).toEqual({
            [tmpfsMount?.target ?? '']: expect.any(String),
        })
    })
})
