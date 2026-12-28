import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
// The oRPC context augmentation (`context.request`, `context.auth`), imported for its side effect and as
// `@deployer/shared/core/...` so it is the SAME module identity the shared code resolves.
import '@deployer/shared/core/orpc/context'

import { logger } from '@n0safe-labs/logger'

import { apiServicePort } from '@deployer/env'
import { assertRequirementsMet } from '@deployer/nest-effect'
import { primaryLanAddress } from '@deployer/node-agent-container'
import {
    DEPENDENCIES,
    DependencyNotReadyError,
    bootstrapApiServer,
} from '@deployer/shared/server'

import { NodeAgentServiceModule } from './app.module'
import {
    dataplaneWarning,
    doorImageWarning,
    productionImageWarning,
    resolveAdvertisedAddress,
    resolveDataplane,
    resolveDoorImage,
} from './config/node-agent.env'
import {
    PeerDoorRefusedError,
    type PeerDoorPlan,
    isLoopbackHost,
    plaintextPeerDoorAllowed,
    resolvePeerDoorBind,
} from './network/peer-door/peer-door'
import { MeshTransportService } from './transport/mesh-transport.service'

/** The port comes from the shared catalog, so the agent listens where everything else addresses it. */
const PORT = apiServicePort('node-agent')
const NAME = 'svc-node-agent'

/**
 * The interface the peer door binds (F-04). A refusal stops the boot: an agent that answered on an interface the
 * operator was told it would not use would look healthy while exposing the swarm credential.
 */
function resolvePeerDoorOrExit(): PeerDoorPlan {
    try {
        return resolvePeerDoorBind({
            bindAddress: process.env.NODE_AGENT_BIND_ADDRESS,
            dataplane: resolveDataplane({
                MESH_AGENT_DATAPLANE: process.env.MESH_AGENT_DATAPLANE as
                    'observe' | 'wireguard' | undefined,
            }),
            allowPlaintext: plaintextPeerDoorAllowed({
                NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT:
                    process.env.NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT,
            }),
            lanAddress: primaryLanAddress(),
            nodeEnv: process.env.NODE_ENV,
        })
    } catch (error) {
        if (error instanceof PeerDoorRefusedError) {
            logger.scope(NAME).error(error.message)
            process.exit(1)
        }
        throw error
    }
}

const peerDoor = resolvePeerDoorOrExit()

/** The host of an advertised websocket URL, or `''` when it is not one. */
function advertisedHost(url: string): string {
    try {
        return new URL(url).hostname
    } catch {
        return ''
    }
}

/**
 * An agent declares no dependency to prove: it needs neither a database nor Redis, and requiring one would make it
 * un-startable on a node that is not in a swarm yet.
 */
/**
 * The strict requirement gate: the root only compiles when every `[controller, services]` pair forwarded from a domain
 * module is resolved. The mesh providers are not controllers, so the transport resolver's contract check is their gate.
 */
const rootModule = assertRequirementsMet(NodeAgentServiceModule)

const imageWarning = productionImageWarning({
    NODE_ENV: process.env.NODE_ENV,
    NODE_AGENT_IMAGE: process.env.NODE_AGENT_IMAGE,
    NODE_AGENT_ALLOW_FLOATING_IMAGES:
        process.env.NODE_AGENT_ALLOW_FLOATING_IMAGES,
})
if (imageWarning !== null) logger.scope(NAME).warn(imageWarning)

// NET-045: the pins this process runs with, in one line, so an operator can tell which build a node serves from without
// inspecting the container. The door pin is the one the agent enforces on every `node.doors` pass.
const doorWarning = doorImageWarning({
    NODE_AGENT_DOOR_IMAGE: process.env.NODE_AGENT_DOOR_IMAGE,
    NODE_AGENT_ALLOW_FLOATING_IMAGES:
        process.env.NODE_AGENT_ALLOW_FLOATING_IMAGES,
})
if (doorWarning !== null) logger.scope(NAME).warn(doorWarning)
logger
    .scope(NAME)
    .info(
        `pinned images: agent=${process.env.NODE_AGENT_VERSION ?? process.env.NODE_AGENT_IMAGE ?? '(not declared)'} door=${resolveDoorImage({ NODE_AGENT_DOOR_IMAGE: process.env.NODE_AGENT_DOOR_IMAGE })}`
    )

const overlayWarning = dataplaneWarning({
    NODE_ENV: process.env.NODE_ENV,
    MESH_AGENT_DATAPLANE: process.env.MESH_AGENT_DATAPLANE,
})
if (overlayWarning !== null) logger.scope(NAME).warn(overlayWarning)

// F-04: say where the door answers and what that exposure is, once, at boot. A plaintext door is not a warning to act
// on at 3am; it is the line an operator greps for when the firewall rule looks unnecessary.
logger.scope(NAME).info(`Peer door on ${peerDoor.host} (${peerDoor.exposure})`)
if (peerDoor.exposure === 'plaintext')
    logger
        .scope(NAME)
        .warn(
            `Peer door is plaintext on ${peerDoor.host}: plaintext is a development-only opt-in (NODE_ENV=development with NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true) and is refused outside development. Use the WireGuard overlay (or mTLS/TLS when available) in production; the swarm credential is the only authentication here, so keep 3106/tcp closed to everything but this node's peers (docs/runbooks/firewall.md)`
        )
// A door on loopback while advertising another address is a node no peer can reach, and the two values come from
// different variables: say so instead of letting the roster look healthy.
const advertised = resolveAdvertisedAddress({
    MESH_ADVERTISE_URL: process.env.MESH_ADVERTISE_URL,
})
const advertisesLoopback = isLoopbackHost(advertisedHost(advertised))
if (peerDoor.exposure === 'loopback' && !advertisesLoopback)
    logger
        .scope(NAME)
        .warn(
            `This agent advertises ${advertised} but its peer door only serves ${peerDoor.host}: no peer will reach it. Set NODE_AGENT_BIND_ADDRESS to the WireGuard overlay (MESH_AGENT_DATAPLANE=wireguard), or use NODE_ENV=development with NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT=true for a dev LAN address (refused outside development; see docs/runbooks/firewall.md), or set MESH_ADVERTISE_URL.`
        )

// The transport is a module: binding the port is all this file does. Nest's shutdown hook closes the app on SIGTERM, and
// this process then waits for the transport's drain before it exits — the last in-flight call or stream gets its answer
// instead of a cut socket.
void bootstrapApiServer({
    rootModule,
    port: PORT,
    host: peerDoor.host,
    name: NAME,
    dependencies: DEPENDENCIES.none,
    accessAudit: 'strict',
})
    .then(async (app) => {
        const transport = app.get(MeshTransportService)
        // Nest has its own SIGTERM/SIGINT hooks (`enableShutdownHooks`); these listeners only make the process await the
        // SAME stop promise, so main does not resolve while calls and streams are still draining.
        await new Promise<void>((resolve) => {
            const requested = (): void => {
                resolve()
            }
            process.once('SIGTERM', requested)
            process.once('SIGINT', requested)
        })
        await transport.stop()
    })
    .catch((error: unknown) => {
        if (error instanceof DependencyNotReadyError) {
            logger.scope(NAME).error(error.message)
            process.exit(5)
        }
        logger
            .scope(NAME)
            .error(error instanceof Error ? error : new Error(String(error)))
        process.exit(1)
    })
