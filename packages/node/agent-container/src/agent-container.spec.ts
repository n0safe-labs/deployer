import { hostname } from 'node:os'

import { afterEach, describe, expect, it } from 'vitest'

import {
    currentNodeAgentImage,
    DEFAULT_DOOR_IMAGE,
    declaredPublicAddress,
    ensureNodeAgentContainer,
    NODE_AGENT_ADMIN_VOLUME,
    NODE_AGENT_CONTAINER_NAME,
    NODE_AGENT_DATA_VOLUME,
    NODE_AGENT_MEMORY_BYTES,
    NODE_AGENT_NANO_CPUS,
    NODE_AGENT_PIDS_LIMIT,
    NODE_AGENT_PORT,
    NODE_AGENT_RUNTIME_DIR,
    NODE_AGENT_RUNTIME_SOCKET_PATH,
    NODE_AGENT_RUNTIME_VOLUME,
    NODE_AGENT_RUN_VOLUME,
    NODE_AGENT_SANDBOX,
    NODE_AGENT_SANDBOX_ENV,
    NODE_AGENT_TMPFS_DIR,
    NODE_AGENT_USER,
    NodeAgentRuntimeProvisioningError,
    nodeAgentContainerEnv,
    nodeAgentContainerSpec,
    nodeAgentHealthcheck,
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

    it('states the plaintext door explicitly, and forwards the address the deployment named', () => {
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
        expect(
            declaredEntries(
                nodeAgentContainerEnv({ declaredAddress: '203.0.113.7' })
            )
        ).toEqual(['MESH_DECLARED_ADDRESSES=203.0.113.7'])
    })

    it('omits the variable when nothing was declared, so the agent keeps its LAN and STUN candidates', () => {
        expect(declaredEntries(nodeAgentContainerEnv({}))).toEqual([])
        expect(
            declaredEntries(nodeAgentContainerEnv({ declaredAddress: null }))
        ).toEqual([])
        expect(
            declaredEntries(nodeAgentContainerEnv({ declaredAddress: '  ' }))
        ).toEqual([])
    })

    it('refuses what WireGuard cannot dial: a hostname or a malformed address is not an endpoint', () => {
        expect(
            declaredEntries(
                nodeAgentContainerEnv({ declaredAddress: 'node.example.com' })
            )
        ).toEqual([])
        expect(
            declaredEntries(
                nodeAgentContainerEnv({ declaredAddress: '300.1.1.1' })
            )
        ).toEqual([])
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
            declaredEntries(
                nodeAgentContainerEnv({ declaredAddress: '203.0.113.7' })
            )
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

describe('workload runtime door provisioning', () => {
    it('enables the door by default and names the dedicated socket', () => {
        const env = nodeAgentContainerEnv({})
        expect(env).toContain('NODE_AGENT_RUNTIME_ENABLED=true')
        expect(env).toContain(
            `NODE_AGENT_RUNTIME_SOCKET=${NODE_AGENT_RUNTIME_SOCKET_PATH}`
        )
        expect(NODE_AGENT_RUNTIME_SOCKET_PATH).toBe(
            '/run/deployer-runtime/runtime.sock'
        )
    })

    it('opts out only from an explicit false boolean and allows a dedicated socket/volume', () => {
        const env = nodeAgentContainerEnv({
            runtimeEnabled: true,
            runtimeSocketPath: '/run/deployer-runtime/door.sock',
            runtimeVolume: 'deployer-runtime-custom',
        })
        expect(env).toContain('NODE_AGENT_RUNTIME_ENABLED=true')
        expect(env).toContain(
            'NODE_AGENT_RUNTIME_SOCKET=/run/deployer-runtime/door.sock'
        )
        expect(nodeAgentContainerEnv({ runtimeEnabled: false })).toContain(
            'NODE_AGENT_RUNTIME_ENABLED=false'
        )
        // A string is not the boolean option.
        expect(
            nodeAgentContainerEnv({
                runtimeEnabled: 'true' as unknown as boolean,
            })
        ).toContain('NODE_AGENT_RUNTIME_ENABLED=false')
        const spec = nodeAgentContainerSpec({
            image: 'agent:v2',
            runtimeEnabled: true,
            runtimeVolume: 'deployer-runtime-custom',
        }) as { HostConfig: { Binds: string[] } }
        expect(spec.HostConfig.Binds).toContain(
            `deployer-runtime-custom:${NODE_AGENT_RUNTIME_DIR}`
        )
    })

    it('refuses invalid runtime socket, volume or owner configuration with a typed error', () => {
        for (const options of [
            { runtimeSocketPath: '/run/deployer-node/agent.sock' },
            { runtimeSocketPath: '/run/deployer-runtime/../etc/x.sock' },
            { runtimeSocketPath: '/tmp/runtime.sock' },
            { runtimeVolume: 'deployer-node-agent-admin' },
            { runtimeVolume: '../bad' },
            { socketUid: -1 },
            { socketGid: 1.5 },
        ]) {
            expect(
                () =>
                    nodeAgentContainerSpec({
                        image: 'agent:v2',
                        runtimeEnabled: true,
                        ...options,
                    }),
                JSON.stringify(options)
            ).toThrow(NodeAgentRuntimeProvisioningError)
        }
    })

    it('fails closed with a typed error when the runtime volume cannot be provisioned while enabled', async () => {
        const engine = {
            inspect: () => Promise.resolve(null),
            create: () => Promise.resolve('new'),
            start: () => Promise.resolve(),
            remove: () => Promise.resolve(),
            imageExists: () => Promise.resolve(true),
            pull: () => Promise.resolve(),
        }
        await expect(
            ensureNodeAgentContainer(engine, {
                image: 'agent:v2',
                runtimeEnabled: true,
            })
        ).rejects.toBeInstanceOf(NodeAgentRuntimeProvisioningError)
    })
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

it("mounts the agent's own data volume and the shared run volume under the shared container name", () => {
    const spec = nodeAgentContainerSpec({ image: 'agent:v2' }) as {
        Env: string[]
        HostConfig: { Binds: string[] }
    }
    expect(spec.HostConfig.Binds).toEqual([
        `${NODE_AGENT_DATA_VOLUME}:/var/lib/deployer/node-agent`,
        `${NODE_AGENT_RUN_VOLUME}:/run/deployer-node`,
        `${NODE_AGENT_ADMIN_VOLUME}:/run/deployer-node-admin`,
        `${NODE_AGENT_RUNTIME_VOLUME}:${NODE_AGENT_RUNTIME_DIR}`,
        '/var/run/docker.sock:/var/run/docker.sock',
    ])
    expect(NODE_AGENT_RUNTIME_VOLUME).toBe('deployer-node-runtime')
    expect(NODE_AGENT_RUNTIME_DIR).toBe('/run/deployer-runtime')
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

    it('runs as root, because NET_ADMIN is inert for every other uid', () => {
        // Docker's CapAdd only fills the bounding set: a non-zero uid starts with empty permitted/effective sets, so the
        // overlay never comes up. The old `1001:1001` spec is exactly how the mesh stayed down on every node.
        expect(host().User).toBe(NODE_AGENT_USER)
        expect(NODE_AGENT_USER).toBe('0')
        expect(host().CapAdd).toContain('NET_ADMIN')
        // Still overridable: a deployment that knows what it is doing may name its own user.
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

    it('drops every capability, then adds back only what the overlay, the door and the DNS stub use', () => {
        expect(host().CapDrop).toEqual(['ALL'])
        expect(host().CapAdd).toEqual([
            'NET_ADMIN',
            'NET_BIND_SERVICE',
            // Root with CapDrop ALL has no DAC_OVERRIDE, so the 1001-owned volumes of the previous posture (and of a
            // fresh image path) would be unreadable to it.
            'DAC_OVERRIDE',
            // The door socket is chowned to the deployment's user and then chmodded.
            'CHOWN',
            'FOWNER',
        ])
        // No WireGuard interface to create: the rest is unchanged.
        expect(host({ wireguard: false }).CapAdd).toEqual([
            'NET_BIND_SERVICE',
            'DAC_OVERRIDE',
            'CHOWN',
            'FOWNER',
        ])
    })

    it('forbids privilege escalation and keeps the daemon default seccomp profile', () => {
        // `seccomp=default` is not a valid value (Docker parses it as profile JSON and refuses to start the
        // container), and `unconfined` would drop the filter: so there is deliberately no seccomp entry.
        expect(host().SecurityOpt).toEqual(['no-new-privileges=true'])
    })

    it('probes the door where it binds, never loopback', () => {
        // The peer door binds the node's LAN address (the agent resolves its own advertise address from the host's
        // interfaces), so a `127.0.0.1` probe answers `Connection refused` forever and marks every task unhealthy.
        const [, probe] = nodeAgentHealthcheck()
        expect(probe).toContain('addr show')
        expect(probe).not.toContain('127.0.0.1')
        expect(probe).toContain('/health')
    })

    it('has a read-only rootfs with /tmp as the only writable scratch path', () => {
        expect(host().ReadonlyRootfs).toBe(true)
        expect(host().Tmpfs).toEqual({
            [NODE_AGENT_TMPFS_DIR]: expect.stringContaining('noexec'),
        })
        expect(nodeAgentContainerEnv({})).toContain(
            `HOME=${NODE_AGENT_TMPFS_DIR}`
        )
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

    it('healthchecks its own liveness endpoint, through the shared builder', () => {
        expect(host().Healthcheck).toMatchObject({
            // Same array as the swarm shape: the probe cannot drift between the two containers.
            Test: nodeAgentHealthcheck(),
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

describe('NODE_AGENT_ADVERTISE_URL (what the creating process stamps on the agent)', () => {
    const original = process.env.NODE_AGENT_ADVERTISE_URL
    afterEach(() => {
        if (original === undefined) delete process.env.NODE_AGENT_ADVERTISE_URL
        else process.env.NODE_AGENT_ADVERTISE_URL = original
    })
    const advertised = (env: readonly string[]) =>
        env.find((entry) => entry.startsWith('MESH_ADVERTISE_URL='))

    it('"auto" leaves the variable out, so the host-network agent resolves its own address', () => {
        process.env.NODE_AGENT_ADVERTISE_URL = 'auto'
        expect(advertised(nodeAgentContainerEnv({}))).toBeUndefined()
    })

    it('a URL is used as given, so every creator stamps the same value', () => {
        process.env.NODE_AGENT_ADVERTISE_URL = 'ws://10.0.0.5:3106/mesh/ws'
        expect(advertised(nodeAgentContainerEnv({}))).toBe(
            'MESH_ADVERTISE_URL=ws://10.0.0.5:3106/mesh/ws'
        )
    })

    it('an explicit option still wins over the environment', () => {
        process.env.NODE_AGENT_ADVERTISE_URL = 'auto'
        expect(
            advertised(
                nodeAgentContainerEnv({
                    advertiseUrl: 'ws://node-a:3106/mesh/ws',
                })
            )
        ).toBe('MESH_ADVERTISE_URL=ws://node-a:3106/mesh/ws')
    })

    it('two creators with the same setting produce the same env, so neither replaces the other', () => {
        process.env.NODE_AGENT_ADVERTISE_URL = 'auto'
        expect(nodeAgentContainerEnv({})).toEqual(nodeAgentContainerEnv({}))
    })
})

describe('ensureNodeAgentContainer: a healthy agent is left alone', () => {
    // No `/run/deployer-runtime` mount in unit tests; the door's provisioning is covered by its own suite.
    const options = { image: 'agent:1', runtimeEnabled: false }
    /** The env a container created from this spec really has: the spec's own, not a second computation of it. */
    const createdEnv = () => nodeAgentContainerSpec(options).Env as string[]
    const original = process.env.NODE_AGENT_ADVERTISE_URL
    afterEach(() => {
        if (original === undefined) delete process.env.NODE_AGENT_ADVERTISE_URL
        else process.env.NODE_AGENT_ADVERTISE_URL = original
    })

    /** What an INSPECTED container carries: the env we passed, plus what its image declares on its own. */
    const INHERITED = [
        'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        'BUN_INSTALL_BIN=/usr/local/bin',
        'BUN_INSTALL_GLOBAL_STORE=0',
    ]

    function fakeEngine(
        existingEnv: readonly string[] | null,
        options: { composeOwned?: boolean; running?: boolean } = {}
    ) {
        const calls: string[] = []
        const engine = {
            inspect: () =>
                Promise.resolve(
                    existingEnv === null
                        ? null
                        : {
                              id: 'old',
                              running: options.running ?? true,
                              image: 'agent:1',
                              managed: true,
                              composeOwned: options.composeOwned ?? false,
                              env: existingEnv,
                          }
                ),
            create: () => {
                calls.push('create')
                return Promise.resolve('new')
            },
            start: () => {
                calls.push('start')
                return Promise.resolve()
            },
            remove: () => {
                calls.push('remove')
                return Promise.resolve()
            },
            imageExists: () => Promise.resolve(true),
            pull: () => {
                calls.push('pull')
                return Promise.resolve()
            },
        }
        return { engine, calls }
    }

    it('keeps a container created from this very spec, despite the env its image adds', async () => {
        process.env.NODE_AGENT_ADVERTISE_URL = 'auto'
        const wanted = createdEnv()
        const { engine, calls } = fakeEngine([...wanted, ...INHERITED])
        await expect(ensureNodeAgentContainer(engine, options)).resolves.toBe(
            'running'
        )
        expect(calls).toEqual([])
    })

    it('replaces it when a variable we set has a different value', async () => {
        process.env.NODE_AGENT_ADVERTISE_URL = 'auto'
        const wanted = createdEnv().map((entry) =>
            entry.startsWith('MESH_WIREGUARD_PORT=')
                ? 'MESH_WIREGUARD_PORT=1'
                : entry
        )
        const { engine, calls } = fakeEngine([...wanted, ...INHERITED])
        await expect(ensureNodeAgentContainer(engine, options)).resolves.toBe(
            'replaced'
        )
        expect(calls).toContain('create')
    })

    it('replaces it when it still carries an optional variable we no longer stamp', async () => {
        process.env.NODE_AGENT_ADVERTISE_URL = 'auto'
        const stale = [
            ...createdEnv(),
            'MESH_ADVERTISE_URL=ws://172.20.0.5:3106/mesh/ws',
            ...INHERITED,
        ]
        const { engine } = fakeEngine(stale)
        await expect(ensureNodeAgentContainer(engine, options)).resolves.toBe(
            'replaced'
        )
    })

    it('keeps it when an optional variable is wanted and already there', async () => {
        process.env.NODE_AGENT_ADVERTISE_URL = 'ws://10.0.0.5:3106/mesh/ws'
        const { engine, calls } = fakeEngine([...createdEnv(), ...INHERITED])
        await expect(ensureNodeAgentContainer(engine, options)).resolves.toBe(
            'running'
        )
        expect(calls).toEqual([])
    })

    it('adopts a container compose started, even when its env differs', async () => {
        // The managed stacks declare the agent as a compose service, so the compose file is the source of its image and
        // env. Replacing it here would delete a container `docker compose` still tracks, and the next `up` would fail
        // on the name.
        const { engine, calls } = fakeEngine(
            [`${NODE_AGENT_SANDBOX_ENV}=nonroot-v1`],
            { composeOwned: true }
        )
        await expect(ensureNodeAgentContainer(engine, options)).resolves.toBe(
            'running'
        )
        expect(calls).toEqual([])
    })

    it('starts a stopped compose container instead of recreating it', async () => {
        const { engine, calls } = fakeEngine([], {
            composeOwned: true,
            running: false,
        })
        await expect(ensureNodeAgentContainer(engine, options)).resolves.toBe(
            'started'
        )
        expect(calls).toEqual(['start'])
    })
})

describe('currentNodeAgentImage: what a rollout may replace', () => {
    const engine = (composeOwned: boolean) => ({
        inspect: () =>
            Promise.resolve({
                id: 'old',
                running: true,
                image: 'agent:1',
                managed: true,
                composeOwned,
                env: [],
            }),
        create: () => Promise.resolve('new'),
        start: () => Promise.resolve(),
        remove: () => Promise.resolve(),
        imageExists: () => Promise.resolve(true),
        pull: () => Promise.resolve(),
    })

    it('reports our own container', async () => {
        await expect(currentNodeAgentImage(engine(false))).resolves.toBe(
            'agent:1'
        )
    })

    it('reports nothing for a compose container: its image is the compose file’s', async () => {
        await expect(currentNodeAgentImage(engine(true))).resolves.toBeNull()
    })
})
