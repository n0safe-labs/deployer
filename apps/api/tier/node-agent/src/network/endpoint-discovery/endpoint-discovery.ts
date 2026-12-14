import { randomBytes } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { lookup } from 'node:dns/promises'

import { overlayEndpoint } from '../overlay/overlay'
import {
    STUN_TRANSACTION_ID_LENGTH,
    decodeBindingResponse,
    encodeBindingRequest,
    type StunMappedAddress,
} from '../stun/stun'

/**
 * Where this node advertises that its WireGuard listener answers.
 *
 * The advertised websocket URL is only one source, and it is the operator's word, not a discovery: a node that
 * advertises nothing, or names only a host peers cannot reach, still needs a usable endpoint. So four sources, in the
 * order that trusts the operator most and the network least:
 *
 *   advertised  the host in the websocket URL the agent serves (explicit deployment configuration)
 *   declared    addresses the operator says are reachable (`MESH_DECLARED_ADDRESSES`)
 *   lan         this host's own interface addresses, minus Docker's, loopback and the mesh itself
 *   reflexive   the NAT's public address for the WireGuard listener, from a STUN server — last because a NAT that maps
 *               per destination cannot be dialled at the port it reports
 */

const DECLARED_SPLIT = /,/
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
/** The RFC 5389 STUN port, when the operator names only a host. */
const DEFAULT_STUN_PORT = 3478

/** What a STUN query says about the WireGuard listener's public endpoint. */
export type ReflexiveCandidate = {
    readonly address: string
    /** The port peers must dial: the NAT's mapping when it can be trusted, the listener's port otherwise. */
    readonly port: number
    /** Whether `port` is the NAT's answer for the WireGuard port, rather than the port-preserving assumption. */
    readonly portTrusted: boolean
}

/** The declared addresses in `raw`, comma separated, IPv4 only: a typo must not become an endpoint peers dial. */
export function declaredAddresses(raw: string): readonly string[] {
    const found: string[] = []
    for (const entry of raw.split(DECLARED_SPLIT)) {
        const address = entry.trim()
        const match = IPV4.exec(address)
        if (match === null) continue
        if (match.slice(1).some((octet) => Number(octet) > 255)) continue
        found.push(address)
    }
    return found
}

/** `host:port`, bracketing an IPv6 literal (the form a WireGuard endpoint needs). */
function endpointFor(host: string, listenPort: number): string {
    const bracketed =
        host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
    return `${bracketed}:${String(listenPort)}`
}

/** The endpoint this node advertises, from the first source that has one. Null when no source does. */
export function chooseEndpoint(input: {
    readonly advertisedUrl: string | undefined
    readonly declared: readonly string[]
    readonly lan: readonly string[]
    readonly reflexive: ReflexiveCandidate | null
    readonly listenPort: number
}): string | null {
    if (input.advertisedUrl !== undefined) {
        const advertised = overlayEndpoint(
            input.advertisedUrl,
            input.listenPort
        )
        if (advertised !== null) return advertised
    }
    for (const address of input.declared) {
        if (address.length > 0) return endpointFor(address, input.listenPort)
    }
    for (const address of input.lan) {
        if (address.length > 0) return endpointFor(address, input.listenPort)
    }
    if (input.reflexive !== null)
        return endpointFor(input.reflexive.address, input.reflexive.port)
    return null
}

/** Whether a declared address may become this node's advertised endpoint, and why. */
export type DeclaredAddressVerdict = {
    readonly address: string
    /** `false` means peers must not be told to dial it: it is neither this host nor its NAT's public address. */
    readonly accepted: boolean
    /** `interface`: on one of this host's interfaces. `reflexive`: STUN sees the same address. `unverified`: no STUN to ask. */
    readonly reason: 'interface' | 'reflexive' | 'unverified' | 'not-on-node'
}

/**
 * Judge the operator's declared addresses against what this host knows about itself (NET-057).
 *
 * The declaration is the operator's word, and a stale one is worse than none: peers would dial a machine that is not
 * this node. Three cases are settled here, without the network:
 *
 *   - on an interface          the address IS this host — accepted, whatever STUN would say;
 *   - STUN saw the same one    it is this node's public address through a NAT — accepted;
 *   - STUN saw another one     the declared address belongs to something else — refused, so the caller falls back to
 *                              the reflexive/LAN candidate it does have;
 *   - STUN answered nothing    nothing proves the address wrong, and refusing would take a 1:1-NAT node offline —
 *                              accepted, but reported as `unverified` so the UI can say "not confirmed".
 *
 * A refused address is not fatal: the endpoint planner simply has one fewer candidate.
 */
export function judgeDeclaredAddresses(input: {
    readonly declared: readonly string[]
    readonly lan: readonly string[]
    /** The address STUN reported for this node, or null when no server answered. */
    readonly reflexive: string | null
}): readonly DeclaredAddressVerdict[] {
    return input.declared.map((address) => {
        if (input.lan.includes(address))
            return { address, accepted: true, reason: 'interface' } as const
        if (input.reflexive === address)
            return { address, accepted: true, reason: 'reflexive' } as const
        if (input.reflexive !== null)
            return { address, accepted: false, reason: 'not-on-node' } as const
        return { address, accepted: true, reason: 'unverified' } as const
    })
}

/** Whether a datagram came from the STUN server that was asked, and not from anything else on the network. */
export function isAskedServer(
    asked: { readonly address: string; readonly port: number },
    source: { readonly address: string; readonly port: number }
): boolean {
    return source.port === asked.port && source.address === asked.address
}

/**
 * The reflexive candidate the answers support, or null when none answered.
 *
 * A mapping learned from the WireGuard port is the one peers dial. Two servers are asked because a NAT can map per
 * destination (symmetric): the servers then disagree, and their ports only work for the server that was asked, so the
 * listener port stays the advertised guess and `portTrusted` says it is one.
 *
 * A socket that could not take the WireGuard port (the interface already holds it) learned a mapping for its own
 * ephemeral port, which says nothing about the listener's: same fallback, same honest flag.
 */
export function reflexiveCandidate(input: {
    readonly answers: readonly StunMappedAddress[]
    readonly listenPort: number
    readonly boundToListenPort: boolean
}): ReflexiveCandidate | null {
    const first = input.answers[0]
    if (first === undefined) return null
    const consistent = input.answers.every(
        (answer) =>
            answer.address === first.address && answer.port === first.port
    )
    if (!input.boundToListenPort || !consistent)
        return {
            address: first.address,
            port: input.listenPort,
            portTrusted: false,
        }
    return { address: first.address, port: first.port, portTrusted: true }
}

/** `host` and `port` of a `host:port` STUN server, the port defaulting to the RFC 5389 one. */
function parseServer(server: string): {
    readonly host: string
    readonly port: number
} {
    const separator = server.lastIndexOf(':')
    return {
        host: separator > 0 ? server.slice(0, separator) : server,
        port:
            separator > 0
                ? Number(server.slice(separator + 1))
                : DEFAULT_STUN_PORT,
    }
}

function bindTo(
    socket: ReturnType<typeof createSocket>,
    port: number
): Promise<boolean> {
    return new Promise((resolve) => {
        const failed = () => {
            socket.off('listening', listening)
            resolve(false)
        }
        const listening = () => {
            socket.off('error', failed)
            resolve(true)
        }
        socket.once('error', failed)
        socket.once('listening', listening)
        socket.bind(port)
    })
}

function closeQuietly(socket: ReturnType<typeof createSocket>): void {
    try {
        socket.close()
    } catch {
        // Already closed: nothing to release.
    }
}

/**
 * One socket for every question, bound to the WireGuard listen port when it is free.
 *
 * The kernel's WireGuard interface cannot hand its socket to userspace, so the agent binds the port itself, before the
 * tick configures the interface (the endpoint is planned first). Once the interface holds the port the bind fails and
 * the questions go out from an ephemeral one.
 */
async function openStunSocket(listenPort: number): Promise<{
    readonly socket: ReturnType<typeof createSocket>
    readonly boundToListenPort: boolean
} | null> {
    const listening = createSocket('udp4')
    // A late ICMP error must not crash the agent: every question resolves null on its own timeout or error.
    listening.on('error', () => undefined)
    if (await bindTo(listening, listenPort))
        return { socket: listening, boundToListenPort: true }
    closeQuietly(listening)

    const ephemeral = createSocket('udp4')
    ephemeral.on('error', () => undefined)
    if (await bindTo(ephemeral, 0))
        return { socket: ephemeral, boundToListenPort: false }
    closeQuietly(ephemeral)
    return null
}

/**
 * One binding question on an already bound socket.
 *
 * Resolves null on timeout, a send failure, an unresolvable name or a datagram that did not come from the server that
 * was asked: while the socket waits, anything on the network can send it a datagram, and a binding response from an
 * unknown sender would have this node advertise an address the attacker chose.
 */
function askOnce(
    socket: ReturnType<typeof createSocket>,
    server: string,
    timeoutMs: number
): Promise<StunMappedAddress | null> {
    const { host, port } = parseServer(server)
    const transactionId = randomBytes(STUN_TRANSACTION_ID_LENGTH)

    return new Promise((resolve) => {
        // The peer asked, once the name is resolved: null until then, so nothing is accepted before the question is sent.
        let asked: StunMappedAddress | null = null
        let done = false
        const finish = (value: StunMappedAddress | null) => {
            // A timeout, a socket error and a resolved name can all arrive; only the first one answers.
            if (done) return
            done = true
            clearTimeout(timer)
            socket.off('message', onMessage)
            socket.off('error', onError)
            resolve(value)
        }
        const timer = setTimeout(() => {
            finish(null)
        }, timeoutMs)
        const onError = () => {
            finish(null)
        }
        const onMessage = (
            message: Buffer,
            rinfo: { readonly address: string; readonly port: number }
        ) => {
            if (asked === null || !isAskedServer(asked, rinfo)) return
            const mapped = decodeBindingResponse(message, transactionId)
            if (mapped !== null) finish(mapped)
        }
        socket.on('message', onMessage)
        socket.on('error', onError)
        lookup(host)
            .then(({ address }) => {
                if (done) return
                asked = { address, port }
                socket.send(
                    encodeBindingRequest(transactionId),
                    port,
                    address,
                    (error) => {
                        if (error) finish(null)
                    }
                )
            })
            .catch(() => {
                finish(null)
            })
    })
}

/**
 * Ask every STUN server and derive the reflexive candidate for the WireGuard listener.
 *
 * All questions share one socket and run at once, so a dead server costs one timeout, not one per server. Resolves
 * null when no server answered: reflexive discovery is best-effort, and a LAN-only swarm never needs it.
 */
export async function discoverReflexiveEndpoint(
    servers: readonly string[],
    listenPort: number,
    timeoutMs = 3_000
): Promise<ReflexiveCandidate | null> {
    // No server configured is the no-external-STUN option: nothing is sent, and no socket is opened.
    if (servers.length === 0) return null
    const opened = await openStunSocket(listenPort)
    if (opened === null) return null
    try {
        const answers = await Promise.all(
            servers.map((server) => askOnce(opened.socket, server, timeoutMs))
        )
        return reflexiveCandidate({
            answers: answers.filter(
                (answer): answer is StunMappedAddress => answer !== null
            ),
            listenPort,
            boundToListenPort: opened.boundToListenPort,
        })
    } finally {
        closeQuietly(opened.socket)
    }
}
