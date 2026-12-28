import { chmodSync, chownSync, mkdirSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { dirname } from 'node:path'

import {
    Inject,
    Injectable,
    Logger,
    type OnApplicationBootstrap,
    type OnModuleDestroy,
    type OnModuleInit,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { AbstractHttpAdapter, HttpAdapterHost } from '@nestjs/core'
import { Effect } from 'effect'

import { SWARM_NODE_ID_LABEL } from '@deployer/mesh-client'
import { MeshRouterResolver, type MeshRouter } from '@deployer/mesh-router'
import { attachMeshWebSocket, type MeshWebSocket } from '@deployer/mesh-server'
import { EffectHost } from '@deployer/nest-effect'
import { MESH_WEBSOCKET_PATH } from '@deployer/node-agent-contracts'
import {
    MESH_CREDENTIAL_VERIFIER,
    type MeshCredentialVerifier,
    type ServiceDrainPort,
} from '@deployer/shared/server'

import {
    type NodeAgentEnv,
    resolveAdminSocketPath,
    resolveDataplane,
    resolveDrainTimeoutMs,
    resolveLocalSocketPath,
    resolveMeshDnsAddresses,
    resolveMeshDnsPort,
    resolveSeeds,
    resolveSocketOwnership,
} from '../config/node-agent.env'
import { AgentStore } from '../local/agent-store/agent-store'
import { AgentLinkFactory } from '../modules/mesh/services/agent-link-factory.service'
import { AgentLoad } from '../modules/mesh/services/agent-load/agent-load.service'
import { MeshDns } from '../modules/mesh/services/mesh-dns/mesh-dns.service'
import { PendingSeeds } from '../modules/mesh/services/pending-seeds.service'
import { PlatformSecretSync } from '../modules/mesh/services/platform-secret-sync/platform-secret-sync.service'
import { ReplicaLinks } from '../modules/mesh/services/replica-links/replica-links.service'
import { RosterGossip } from '../modules/mesh/services/roster-gossip/roster-gossip.service'
import { NodeLabels } from '../modules/node/services/node-labels/node-labels.service'
import {
    type MeshDnsListener,
    startMeshDnsListener,
} from '../network/dns/mesh-dns-listener'
import { DockerEngine } from '../network/doors/docker-engine/docker-engine'
import { DoorsTick } from '../network/doors/doors-tick/doors-tick.service'
import { WireguardTick } from '../network/wireguard-tick/wireguard-tick.service'

import { type GossipLoop, startGossipLoop } from './gossip-loop'
import { mountJoinAdmission } from './join-admission'
import {
    MESH_INTERVAL_DEFAULTS,
    MESH_TRANSPORT_OPTIONS,
    type MeshTransportOptions,
} from './mesh-transport.options'
import { startTickLoop } from './tick-loop'

import type { Context, Router } from '@orpc/server'

const logger = new Logger('MeshTransport')

/** How often the agent re-reads its Swarm node id: a node can join (or leave) a Swarm after the process starts. */
const SWARM_NODE_ID_INTERVAL_MS = 30_000

const CAUSE_LIMIT = 300
const FAILURE_COOLDOWN_MS = 60_000

const causeOf = (error: unknown): string =>
    (error instanceof Error ? error.message : String(error))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, CAUSE_LIMIT)

type FailureEntry = {
    readonly message: string
    lastLoggedAt: number
    suppressed: number
}

export type FailureThrottle = {
    readonly report: (key: string, message: string) => void
    readonly reset: (key: string) => void
}

/**
 * Rate-limits repeated loop failures: first occurrence logs immediately, an unchanged error within the cooldown is
 * suppressed and counted, and a changed error or the first failure after the cooldown logs with the suppressed count.
 */
export function createFailureThrottle(
    warn: (message: string) => void,
    options: {
        readonly cooldownMs?: number
        readonly now?: () => number
    } = {}
): FailureThrottle {
    const cooldownMs = options.cooldownMs ?? FAILURE_COOLDOWN_MS
    const now = options.now ?? (() => Date.now())
    const entries = new Map<string, FailureEntry>()

    return {
        report(key, message) {
            const at = now()
            const previous = entries.get(key)
            if (
                previous !== undefined &&
                previous.message === message &&
                at - previous.lastLoggedAt < cooldownMs
            ) {
                previous.suppressed += 1
                return
            }
            const suppressed =
                previous !== undefined && previous.message === message
                    ? previous.suppressed
                    : 0
            entries.set(key, { message, lastLoggedAt: at, suppressed: 0 })
            warn(
                suppressed > 0
                    ? `${message} (${String(suppressed)} similar failure(s) suppressed)`
                    : message
            )
        },
        reset(key) {
            entries.delete(key)
        },
    }
}

/** A loop the transport started: one `stop`, and nothing to await. */
type Loop = { readonly stop: () => void }

/**
 * What an agent does once its HTTP port is bound: serve the mesh over a persistent websocket, and keep its view of the
 * other agents and of every replica fresh by gossip.
 *
 * The routers come from `MeshRouterResolver`, which reads the `static procedures` map of every `MeshController`
 * provider: a procedure is declared once, on its method, and both doors are assembled from that. The oRPC context is
 * read per call from the Effect host, so a call on a connection that lives for hours still sees the services of the
 * moment.
 *
 * Nest owns the lifecycle: bootstrap binds the sockets and starts the loops, destroy drains and stops both. `stop()` is
 * the same one call for a spec and for `main.ts`, which awaits it so the process outlives its last in-flight call.
 */
@Injectable()
export class MeshTransportService
    implements
        OnModuleInit,
        OnApplicationBootstrap,
        OnModuleDestroy,
        ServiceDrainPort
{
    private path: string | null = null
    private adminPath: string | null = null
    private peer: MeshWebSocket | null = null
    private local: MeshWebSocket | null = null
    private admin: MeshWebSocket | null = null
    private localServer: Server | null = null
    private adminServer: Server | null = null
    private dns: MeshDnsListener | null = null
    private loops: Loop[] = []
    private stopping: Promise<void> | null = null
    private drainingPhase = false
    private readonly failures = createFailureThrottle((message) => {
        logger.warn(message)
    })

    /**
     * The readiness answer during shutdown: `/health/ready` reports `draining` (503) rather than letting a caller start
     * work this process is about to close. Bound under `SERVICE_DRAIN` by the transport module.
     */
    get draining(): boolean {
        return this.drainingPhase
    }

    constructor(
        private readonly config: ConfigService<NodeAgentEnv, true>,
        @Inject(EffectHost) private readonly host: EffectHost['Service'],
        @Inject(MeshRouterResolver)
        private readonly resolver: MeshRouterResolver['Service'],
        private readonly adapterHost: HttpAdapterHost<
            AbstractHttpAdapter<Server | undefined>
        >,
        @Inject(MESH_CREDENTIAL_VERIFIER)
        private readonly verify: MeshCredentialVerifier,
        @Inject(MESH_TRANSPORT_OPTIONS)
        private readonly options: MeshTransportOptions
    ) {}

    /** The unix socket the services of this node reach the agent through. Bound at bootstrap, removed at destroy. */
    get localSocketPath(): string {
        if (this.path === null)
            throw new Error(
                'The mesh transport has not started: its local socket is bound at bootstrap'
            )
        return this.path
    }

    /**
     * The admin socket: credential, rotate, join, token, block and `node.configure`. Mode 0600, so only the processes the
     * deployment mounts it into can use it.
     */
    get adminSocketPath(): string {
        if (this.adminPath === null)
            throw new Error(
                'The mesh transport has not started: its admin socket is bound at bootstrap'
            )
        return this.adminPath
    }

    /**
     * The one unauthenticated route (F-10): a node that holds only a join token exchanges it here for the credential,
     * because it cannot present one at the websocket upgrade yet. It is mounted at module init, before Nest installs
     * its own not-found handler at the end of the router stack — a later mount would be shadowed by that handler.
     */
    onModuleInit(): void {
        mountJoinAdmission(
            this.adapterHost.httpAdapter.getInstance(),
            this.host
        )
    }

    async onApplicationBootstrap(): Promise<void> {
        const { peer, node, admin } = this.resolver.resolve()
        // The lease policy's bytes-per-second input: counted on the socket, never by parsing a payload.
        const load = await this.host.runUnwrapped(AgentLoad)

        // `door` names the door a call came in on: `nodeDoor` (kept for back-compat) is the marker `roster.join` and
        // `roster.setting` read to refuse everything that is not this node's own socket.
        const serve = (
            server: Server,
            trusted: MeshCredentialVerifier,
            router: MeshRouter,
            door: 'service' | 'admin' | 'peer'
        ) =>
            attachMeshWebSocket({
                server,
                path: MESH_WEBSOCKET_PATH,
                router: router as unknown as Router<Context>,
                verify: trusted,
                onBytes: (bytes) => {
                    load.bytesMoved(bytes)
                },
                context: async (request, call) => ({
                    // The upgrade proves who the peer is; the per-call headers are the caller's own (a relayed cookie,
                    // a `traceparent`). Both are what a handler reads as `context.request.headers`.
                    request: {
                        headers: { ...request.headers, ...call.headers },
                    },
                    'effect/context': await this.host.context(),
                    door,
                    nodeDoor: door !== 'peer',
                }),
            })

        // The mesh, for other agents: on the service's own port, behind the swarm's credential. Nest builds the HTTP server
        // before the bootstrap hook and listens after it, so the upgrade listener is in place before the port opens.
        this.peer = serve(this.getHttpServer(), this.verify, peer, 'peer')

        // The node, for its own services: a unix socket, behind nothing but the file's permissions. A service on the node
        // reaches its agent here and never holds the swarm's credential, so there is nothing in it to leak or to rotate.
        // The socket's permissions ARE the trust boundary: the owner is the deployment's user, and only that user (and its
        // group) may talk to the agent at all. A hand-started agent that is not root cannot chown: it says so and keeps the
        // owner it runs as, which is the same user anyway.
        const owner = resolveSocketOwnership({
            NODE_AGENT_SOCKET_UID: this.env('NODE_AGENT_SOCKET_UID'),
            NODE_AGENT_SOCKET_GID: this.env('NODE_AGENT_SOCKET_GID'),
        })
        const bind = async (
            path: string,
            mode: number,
            router: MeshRouter,
            door: 'service' | 'admin'
        ) => {
            mkdirSync(dirname(path), { recursive: true, mode: 0o755 })
            rmSync(path, { force: true })
            const server = createServer((_request, response) =>
                response.writeHead(404).end()
            )
            const gateway = serve(server, () => true, router, door)
            await new Promise<void>((resolve, reject) => {
                server.once('error', reject)
                server.listen(path, resolve)
            })
            try {
                chownSync(path, owner.uid, owner.gid)
            } catch (error) {
                logger.warn(
                    `Could not set the owner of ${path} to ${String(owner.uid)}:${String(owner.gid)}: ${error instanceof Error ? error.message : String(error)}`
                )
            }
            chmodSync(path, mode)
            logger.log(
                `Local socket ${path} owned by ${String(owner.uid)}:${String(owner.gid)}, mode 0${mode.toString(8)}`
            )
            return { server, gateway }
        }

        // Two sockets, two audiences. A service gets the allowlisted procedures only; the admin socket (0600, mounted into
        // the operator-facing processes alone) gets everything, so a compromised service cannot join a swarm, rotate the
        // secret or reconfigure the node.
        const servicePath = resolveLocalSocketPath({
            NODE_AGENT_DATA_DIR: this.env('NODE_AGENT_DATA_DIR'),
            NODE_AGENT_SOCKET: this.env('NODE_AGENT_SOCKET'),
        })
        const bound = await bind(servicePath, 0o660, node, 'service')
        this.localServer = bound.server
        this.local = bound.gateway
        this.path = servicePath

        const adminPath = resolveAdminSocketPath({
            NODE_AGENT_DATA_DIR: this.env('NODE_AGENT_DATA_DIR'),
            NODE_AGENT_ADMIN_SOCKET: this.env('NODE_AGENT_ADMIN_SOCKET'),
        })
        const boundAdmin = await bind(adminPath, 0o600, admin, 'admin')
        this.adminServer = boundAdmin.server
        this.admin = boundAdmin.gateway
        this.adminPath = adminPath

        // The mesh names: off unless the deployment names the addresses. Every answer comes from this agent's own plan, so
        // a partitioned node still serves, and a name outside the mesh zones is REFUSED rather than resolved publicly.
        const dnsAddresses = resolveMeshDnsAddresses({
            MESH_DNS_ADDRESSES: this.env('MESH_DNS_ADDRESSES'),
        })
        if (dnsAddresses.length > 0) {
            const dns = await this.host.runUnwrapped(MeshDns)
            const port = resolveMeshDnsPort({
                MESH_DNS_PORT: this.env('MESH_DNS_PORT'),
            })
            this.dns = startMeshDnsListener({
                addresses: dnsAddresses,
                port,
                onError: (error) => {
                    this.failures.report(
                        'mesh-dns',
                        `Mesh DNS failed: ${causeOf(error)}`
                    )
                },
                resolve: (name) => this.host.runUnwrapped(dns.resolve(name)),
            })
            logger.log(`Mesh DNS on ${dnsAddresses.join(', ')}:${String(port)}`)
        }

        // A node that joined a swarm rejoins by itself: the seeds it was given are kept in its store. The environment can
        // add more (dev only), and `roster.join` adds one at any time.
        const remembered = await this.host.runUnwrapped(
            Effect.flatMap(AgentStore, (store) => store.seeds())
        )
        for (const address of [
            ...remembered,
            ...resolveSeeds({ MESH_SEEDS: this.env('MESH_SEEDS') }),
        ]) {
            await this.host.runUnwrapped(
                Effect.flatMap(PendingSeeds, (seeds) => seeds.add(address))
            )
        }

        // The doors: read `node.doors` from the node's store and converge. No setting is a no-op, so a node that has never
        // been given one runs the loop without touching Docker.
        this.loops.push(
            startTickLoop({
                intervalMs: this.interval(
                    'doorsIntervalMs',
                    this.env('MESH_DOORS_INTERVAL_MS')
                ),
                onError: (error) => {
                    this.failures.report(
                        'doors',
                        `Doors pass failed: ${causeOf(error)}`
                    )
                },
                tick: () =>
                    this.host.runUnwrapped(
                        Effect.flatMap(DoorsTick, (tick) => tick.convergeOnce())
                    ),
            })
        )

        // The overlay: only when the deployment says this agent owns the interface. `observe` is the dev default; the
        // container spec asks for `wireguard`, and production refuses `observe` at boot (NET-044).
        if (
            resolveDataplane({
                MESH_AGENT_DATAPLANE: this.env('MESH_AGENT_DATAPLANE'),
            }) === 'wireguard'
        ) {
            this.loops.push(
                startTickLoop({
                    intervalMs: this.interval(
                        'wireguardIntervalMs',
                        this.env('MESH_WIREGUARD_INTERVAL_MS')
                    ),
                    onError: (error) => {
                        this.failures.report(
                            'wireguard',
                            `Wireguard pass failed: ${causeOf(error)}`
                        )
                    },
                    tick: () =>
                        this.host.runUnwrapped(
                            Effect.flatMap(WireguardTick, (tick) =>
                                tick.convergeOnce()
                            )
                        ),
                })
            )
        } else {
            logger.log(
                'WireGuard dataplane disabled (observe): overlay interface is not managed by this agent'
            )
        }

        // Idle links are closed on a pass of their own: gossip and the relay never close a connection nobody uses, and a mesh
        // that lost a node would otherwise keep its sockets (and the agent's memory) for the life of the process.
        const replicaLinks = await this.host.runUnwrapped(ReplicaLinks)
        const agentLinks = await this.host.runUnwrapped(AgentLinkFactory)
        this.loops.push(
            startTickLoop({
                intervalMs: this.interval(
                    'evictionIntervalMs',
                    this.env('MESH_EVICTION_INTERVAL_MS')
                ),
                onError: (error) => {
                    this.failures.report(
                        'link-eviction',
                        `Link eviction failed: ${causeOf(error)}`
                    )
                },
                tick: async () => {
                    await replicaLinks.evictIdle()
                    await agentLinks.evictIdle?.()
                },
            })
        )

        const gossip: GossipLoop = startGossipLoop({
            intervalMs: this.interval(
                'gossipIntervalMs',
                this.env('MESH_GOSSIP_INTERVAL_MS')
            ),
            onError: (error) => {
                this.failures.report(
                    'gossip',
                    `Gossip round failed: ${causeOf(error)}`
                )
            },
            pending: () =>
                this.host.runUnwrapped(
                    Effect.flatMap(PendingSeeds, (seeds) => seeds.pending())
                ),
            seed: (address) =>
                this.host.runUnwrapped(
                    Effect.flatMap(RosterGossip, (g) => g.seed(address))
                ),
            reached: (address) =>
                this.host.runUnwrapped(
                    Effect.flatMap(PendingSeeds, (seeds) =>
                        seeds.reached(address)
                    )
                ),
            round: () =>
                this.host.runUnwrapped(
                    Effect.gen(function* () {
                        const changed = yield* (yield* RosterGossip).round()
                        // A rotation spreads on the same cadence: after the peers are heard, take in a higher generation.
                        yield* (yield* PlatformSecretSync).round()
                        return changed
                    })
                ),
        })
        this.loops.push(gossip)

        // Publish the engine's Swarm node id as a roster fact. A Swarm task names its node by this id, not by the agent
        // id, so it is what lets a caller (the orchestrator's platform logs) map a task to the agent that owns it. The
        // loop covers a node that joins after boot and a label that was cleared by an older agent.
        this.loops.push(
            startTickLoop({
                intervalMs: SWARM_NODE_ID_INTERVAL_MS,
                onError: (error) => {
                    this.failures.report(
                        'swarm-node-id-loop',
                        `Swarm node id publication failed: ${causeOf(error)}`
                    )
                },
                tick: () => this.publishSwarmNodeId(),
            })
        )

        logger.log(
            `Mesh transport started: peer websocket ${MESH_WEBSOCKET_PATH}, local socket ${servicePath}, admin socket ${adminPath}, mesh DNS ${dnsAddresses.length > 0 ? dnsAddresses.join(', ') : 'off'}, loops ${String(this.loops.length)}`
        )
    }

    /** Merge `deployer.swarm-node-id` onto this node's roster labels when the engine reports one. */
    private async publishSwarmNodeId(): Promise<void> {
        const swarmNodeId = await this.host
            .runUnwrapped(
                Effect.flatMap(DockerEngine, (engine) => engine.swarmNodeId())
            )
            .catch((error: unknown) => {
                this.failures.report(
                    'swarm-node-id-lookup',
                    `Swarm node id lookup failed (will retry on the next pass): ${causeOf(error)}`
                )
                return null
            })
        if (swarmNodeId === null) return

        const labels = await this.host
            .runUnwrapped(
                Effect.flatMap(NodeLabels, (service) => service.read())
            )
            .catch((error: unknown) => {
                this.failures.report(
                    'swarm-node-id-labels',
                    `Could not read roster labels for the Swarm node id (will retry on the next pass): ${causeOf(error)}`
                )
                return null
            })
        if (labels?.[SWARM_NODE_ID_LABEL] === swarmNodeId) return

        await this.host
            .runUnwrapped(
                Effect.flatMap(NodeLabels, (service) =>
                    service.merge({ [SWARM_NODE_ID_LABEL]: swarmNodeId })
                )
            )
            .then(() => {
                logger.log(
                    `Published Swarm node id ${swarmNodeId} on the roster`
                )
            })
            .catch((error: unknown) => {
                this.failures.report(
                    'swarm-node-id-publish',
                    `Could not publish the Swarm node id (will retry on the next pass): ${causeOf(error)}`
                )
            })
    }

    /**
     * Destroy, not shutdown: Nest closes the HTTP server between the two hooks, and a `server.close()` never completes
     * while the peer websocket still holds a connection. Draining the gateways first is what lets the app close.
     *
     * The order is what makes a rolling replacement safe: stop the loops (no new work is produced), stop accepting and
     * let the calls and streams already open finish, then close. `main.ts` awaits {@link stop}, the same promise.
     */
    async onModuleDestroy(): Promise<void> {
        await this.stop()
    }

    /** Drain and close, once: a second caller waits on the first. The one shutdown hook for Nest and for `main.ts`. */
    stop(): Promise<void> {
        this.stopping ??= this.stopOnce()
        return this.stopping
    }

    /** Idempotent: the drain runs once, the sockets close once, and a second call waits on the first. */
    private async stopOnce(): Promise<void> {
        // First, so a readiness probe answers `draining` for the whole shutdown, not only once the sockets close.
        this.drainingPhase = true
        logger.log('Mesh transport draining: stopping loops and closing sockets')

        const loops = this.loops
        this.loops = []
        for (const loop of loops) loop.stop()

        this.dns?.stop()
        this.dns = null

        const gateways = [this.peer, this.local, this.admin]
        this.peer = null
        this.local = null
        this.admin = null

        // No new connection is accepted from here on. A call or stream already open runs to its end, unless the deadline
        // passes first: then it is cut rather than holding a replacement task open indefinitely.
        const deadlineMs = resolveDrainTimeoutMs({
            NODE_AGENT_DRAIN_TIMEOUT_MS: this.env(
                'NODE_AGENT_DRAIN_TIMEOUT_MS'
            ),
        })
        const drained = await Promise.all(
            gateways.map(
                async (gateway) => (await gateway?.drain(deadlineMs)) ?? true
            )
        )
        if (drained.some((finished) => !finished)) {
            logger.warn(
                `Shutdown drain did not finish within ${String(deadlineMs)}ms: closing with work in flight`
            )
        }

        await Promise.all(
            gateways.map((gateway) => gateway?.close() ?? Promise.resolve())
        )

        const servers = [this.localServer, this.adminServer]
        this.localServer = null
        this.adminServer = null
        for (const server of servers) {
            if (server?.listening === true) {
                await new Promise<void>((resolve) =>
                    server.close(() => {
                        resolve()
                    })
                )
            }
        }

        const paths = [this.path, this.adminPath]
        this.path = null
        this.adminPath = null
        for (const path of paths) {
            if (path !== null) rmSync(path, { force: true })
        }
        logger.log('Mesh transport stopped')
    }

    /** The http server Nest owns: the peer websocket shares its port. */
    private getHttpServer(): Server {
        const server = this.adapterHost.httpAdapter.getHttpServer()
        if (server === undefined)
            throw new Error(
                'The mesh transport needs the HTTP server: it starts after the app is created'
            )
        return server
    }

    /** The interval in force: the deployment's setting, then the module option, then the default. */
    private interval(
        name: keyof typeof MESH_INTERVAL_DEFAULTS,
        configured: number | undefined
    ): number {
        return configured ?? this.options[name] ?? MESH_INTERVAL_DEFAULTS[name]
    }

    private env<K extends keyof NodeAgentEnv>(name: K): NodeAgentEnv[K] {
        return this.config.get(name, { infer: true })
    }
}
