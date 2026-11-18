import { hostname } from 'node:os'

import { describe, expect, it } from 'vitest'

import {
    DEFAULT_DOOR_IMAGE,
    declaredPublicAddress,
    NODE_AGENT_ADMIN_VOLUME,
    NODE_AGENT_CONTAINER_NAME,
    NODE_AGENT_DATA_VOLUME,
    NODE_AGENT_MEMORY_BYTES,
    NODE_AGENT_NANO_CPUS,
    NODE_AGENT_PIDS_LIMIT,
    NODE_AGENT_PORT,
    NODE_AGENT_RUN_VOLUME,
    NODE_AGENT_SANDBOX,
    NODE_AGENT_SANDBOX_ENV,
    NODE_AGENT_TMPFS_DIR,
    NODE_AGENT_USER,
    nodeAgentContainerEnv,
    nodeAgentContainerSpec,
    primaryLanAddress,
} from './agent-container'

it("advertises the host's LAN address, never the container's own name", () => {
    const host = primaryLanAddress() ?? hostname()
    expect(nodeAgentContainerEnv({})).toContain(
        `MESH_ADVERTISE_URL=ws://${host}:${String(NODE_AGENT_PORT)}/mesh/ws`
    )
})

it('keeps an explicit advertise URL', () => {
    expect(
        nodeAgentContainerEnv({ advertiseUrl: 'ws://node-a:3106/mesh/ws' })
    ).toContain('MESH_ADVERTISE_URL=ws://node-a:3106/mesh/ws')
})

it('omits the advertise URL when asked to, so a GLOBAL task resolves its own at start', () => {
    expect(
        nodeAgentContainerEnv({ advertiseUrl: null }).some((entry) =>
            entry.startsWith('MESH_ADVERTISE_URL=')
        )
    ).toBe(false)
})

/**
 * F-04: the peer door used to bind `0.0.0.0` because nothing set an address. The container passes only an address the
 * deployment NAMED (the agent resolves its own LAN otherwise) and always states whether it accepts a plaintext door.
 */
describe('peer door binding (F-04)', () => {
    it('passes no address by default, so the agent pins its own interface and never the wildcard', () => {
        const env = nodeAgentContainerEnv({})
        expect(
            env.some((entry) => entry.startsWith('NODE_AGENT_BIND_ADDRESS='))
        ).toBe(false)
        expect(env).toContain('NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true')
    })

    it("states the plaintext door explicitly, and forwards the address the deployment named", () => {
        expect(
            nodeAgentContainerEnv({
                bindAddress: '10.88.4.2',
                allowPlaintextPeerDoor: false,
            })
        ).toEqual(
            expect.arrayContaining([
                'NODE_AGENT_BIND_ADDRESS=10.88.4.2',
                'NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=false',
            ])
        )
    })

    it('omits the bind for a GLOBAL task, which resolves its own interface at start', () => {
        const env = nodeAgentContainerEnv({ advertiseUrl: null })
        expect(
            env.some((entry) => entry.startsWith('NODE_AGENT_BIND_ADDRESS='))
        ).toBe(false)
    })
})

it('pins the door image the deployment chose, so a setting cannot run another one', () => {
    expect(nodeAgentContainerEnv({ doorImage: 'nginx:1.27-alpine' })).toContain(
        'NODE_AGENT_DOOR_IMAGE=nginx:1.27-alpine'
    )
    expect(nodeAgentContainerEnv({})).toContain(
        `NODE_AGENT_DOOR_IMAGE=${process.env.DEPLOYER_DOOR_IMAGE ?? DEFAULT_DOOR_IMAGE}`
    )
})

it('asks for the kernel dataplane by default, and names the observe override explicitly', () => {
    expect(nodeAgentContainerEnv({})).toContain(
        'MESH_AGENT_DATAPLANE=wireguard'
    )
    expect(nodeAgentContainerEnv({ wireguard: false })).toContain(
        'MESH_AGENT_DATAPLANE=observe'
    )
})

/**
 * NET-057: the operator's public address only reaches the agent through this env. A node with a public IP would
 * otherwise advertise its LAN address and a STUN guess, which is the bug the roadmap records.
 */
describe('declared public address (NET-057)', () => {
    const declaredEntries = (env: readonly string[]) =>
        env.filter((entry) => entry.startsWith('MESH_DECLARED_ADDRESSES='))

    it("carries the operator's declaration so the agent can advertise it", () => {
        expect(declaredEntries(nodeAgentContainerEnv({ declaredAddress: '203.0.113.7' }))).toEqual([
            'MESH_DECLARED_ADDRESSES=203.0.113.7',
        ])
    })

    it('omits the variable when nothing was declared, so the agent keeps its LAN and STUN candidates', () => {
        expect(declaredEntries(nodeAgentContainerEnv({}))).toEqual([])
        expect(declaredEntries(nodeAgentContainerEnv({ declaredAddress: null }))).toEqual([])
        expect(declaredEntries(nodeAgentContainerEnv({ declaredAddress: '  ' }))).toEqual([])
    })

    it('refuses what WireGuard cannot dial: a hostname or a malformed address is not an endpoint', () => {
        expect(declaredEntries(nodeAgentContainerEnv({ declaredAddress: 'node.example.com' }))).toEqual([])
        expect(declaredEntries(nodeAgentContainerEnv({ declaredAddress: '300.1.1.1' }))).toEqual([])
    })

    it('reads the address kind off a node_network_config row, so a hostname row never becomes an endpoint', () => {
        expect(
            declaredPublicAddress({
                publicAddress: '203.0.113.7',
                addressKind: 'ip',
            })
        ).toBe('203.0.113.7')
        expect(
            declaredPublicAddress({
                publicAddress: 'node.example.com',
                addressKind: 'hostname',
            })
        ).toBeNull()
        expect(declaredPublicAddress(null)).toBeNull()
    })

    it('changes the env when the declaration changes, which is what makes the agent get replaced', () => {
        expect(
            declaredEntries(nodeAgentContainerEnv({ declaredAddress: '203.0.113.7' }))
        ).not.toEqual(declaredEntries(nodeAgentContainerEnv({})))
    })
})

it("stamps the deployment's mode, so the agent's production guard can fire", () => {
    expect(nodeAgentContainerEnv({ nodeEnv: 'production' })).toContain(
        'NODE_ENV=production'
    )
})

it("owns the socket as the tier's user, so its services can open the door", () => {
    expect(nodeAgentContainerEnv({})).toEqual(
        expect.arrayContaining([
            'NODE_AGENT_SOCKET_UID=1001',
            'NODE_AGENT_SOCKET_GID=1001',
        ])
    )
    expect(nodeAgentContainerEnv({ socketUid: 1000, socketGid: 1000 })).toEqual(
        expect.arrayContaining([
            'NODE_AGENT_SOCKET_UID=1000',
            'NODE_AGENT_SOCKET_GID=1000',
        ])
    )
})

it('stamps the image as the agent build, so a rollout can compare members', () => {
    const spec = nodeAgentContainerSpec({ image: 'agent:v2' }) as {
        Env: string[]
    }
    expect(spec.Env).toContain('NODE_AGENT_VERSION=agent:v2')
    expect(nodeAgentContainerEnv({ version: 'agent:v3' })).toContain(
        'NODE_AGENT_VERSION=agent:v3'
    )
    // An agent started by hand declares no build; empty means "not compared", never a claim.
    expect(nodeAgentContainerEnv({})).toContain('NODE_AGENT_VERSION=')
})

it("mounts the agent's own data volume and the shared run volume under the shared container name", () => {    const spec = nodeAgentContainerSpec({ image: 'agent:v2' }) as {
        Env: string[]
        HostConfig: { Binds: string[] }
    }
    expect(spec.HostConfig.Binds).toEqual([
        `${NODE_AGENT_DATA_VOLUME}:/var/lib/deployer/node-agent`,
        `${NODE_AGENT_RUN_VOLUME}:/run/deployer-node`,
        `${NODE_AGENT_ADMIN_VOLUME}:/run/deployer-node-admin`,
        '/var/run/docker.sock:/var/run/docker.sock',
    ])
    expect(spec.Env).toContain(
        'NODE_AGENT_SOCKET=/run/deployer-node/agent.sock'
    )
    expect(spec.Env).toContain(
        'NODE_AGENT_ADMIN_SOCKET=/run/deployer-node-admin/admin.sock'
    )
    expect(NODE_AGENT_CONTAINER_NAME).toBe('deployer-node-agent')
})

/**
 * F-05 / F-31: the container is the node's most privileged long-running process, and it must not be a root shell with the
 * Docker socket. Every assertion here is an invariant of `nodeAgentContainerSpec`, not a snapshot: a regression that
 * re-adds a capability or drops the read-only rootfs has to delete a test to get past.
 */
describe('hardening (F-05)', () => {
    const host = (
        options: Partial<Parameters<typeof nodeAgentContainerSpec>[0]> = {}
    ) =>
        (
            nodeAgentContainerSpec({
                image: 'agent:v2',
                dockerSocketGid: 999,
                ...options,
            }) as {
                HostConfig: Record<string, unknown>
            }
        ).HostConfig

    it('runs as the agent user, never root', () => {
        expect(host().User).toBe(NODE_AGENT_USER)
        expect(host({ user: '2000:2000' }).User).toBe('2000:2000')
    })

    it('joins only the Docker socket group, so a non-root process can open it', () => {
        expect(host().GroupAdd).toEqual(['999'])
        // No socket, no group: the agent reports the engine as unreachable instead of a group it guessed.
        expect(
            host({
                dockerSocketGid: undefined,
                dockerSocket: '/nonexistent/docker.sock',
            })
        ).not.toHaveProperty('GroupAdd')
    })

    it('drops every capability, then adds back only NET_ADMIN and NET_BIND_SERVICE', () => {
        expect(host().CapDrop).toEqual(['ALL'])
        expect(host().CapAdd).toEqual(['NET_ADMIN', 'NET_BIND_SERVICE'])
        // No WireGuard interface to create: the only capability left is binding the DNS stub's :53.
        expect(host({ wireguard: false }).CapAdd).toEqual(['NET_BIND_SERVICE'])
    })

    it('keeps the seccomp profile and forbids privilege escalation', () => {
        expect(host().SecurityOpt).toEqual([
            'no-new-privileges=true',
            'seccomp=default',
        ])
    })

    it('has a read-only rootfs with /tmp as the only writable scratch path', () => {
        expect(host().ReadonlyRootfs).toBe(true)
        expect(host().Tmpfs).toEqual({
            [NODE_AGENT_TMPFS_DIR]: expect.stringContaining('noexec'),
        })
        expect(nodeAgentContainerEnv({})).toContain(`HOME=${NODE_AGENT_TMPFS_DIR}`)
    })

    it('caps memory, CPU and processes', () => {
        expect(host().Memory).toBe(NODE_AGENT_MEMORY_BYTES)
        // Swap equals memory: without it the cap is advisory and the node's swap is the real ceiling.
        expect(host().MemorySwap).toBe(NODE_AGENT_MEMORY_BYTES)
        expect(host().NanoCpus).toBe(NODE_AGENT_NANO_CPUS)
        expect(host().PidsLimit).toBe(NODE_AGENT_PIDS_LIMIT)
        expect(
            host({
                memoryBytes: 128 * 1024 * 1024,
                nanoCpus: 500_000_000,
                pidsLimit: 64,
            })
        ).toMatchObject({
            Memory: 128 * 1024 * 1024,
            NanoCpus: 500_000_000,
            PidsLimit: 64,
        })
    })

    it('healthchecks its own liveness endpoint', () => {
        expect(host().Healthcheck).toMatchObject({
            Test: [
                'CMD-SHELL',
                expect.stringContaining(
                    `127.0.0.1:${String(NODE_AGENT_PORT)}/health`
                ),
            ],
            Retries: 3,
        })
    })

    it('stamps the sandbox revision, so an existing root container is replaced once', () => {
        // A container is replaced only when its env differs: without this marker the hardened spec would never apply.
        expect(nodeAgentContainerEnv({})).toContain(
            `${NODE_AGENT_SANDBOX_ENV}=${NODE_AGENT_SANDBOX}`
        )
    })
})
