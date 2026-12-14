/**
 * Link-planning and relay-selection assertions for the NAT harness (NET-099).
 *
 * The shell part of the harness observes the NAT: which mapped port each destination got, and whether a stranger can
 * reach that mapping. This part feeds those observed facts to the agent's OWN pure planners and asserts the decisions
 * a real node would take:
 *
 *   link planning    `chooseEndpoint` advertises the NAT's port for the WireGuard listener when the profile preserves
 *                    it, and stays on the listen port with `portTrusted:false` when it does not.
 *   relay selection  `chooseRelay` picks a member fresh to BOTH sides, refuses a chain and a target-as-relay, and
 *                    `relayedEndpoint` derives the target's port through `relayPortFor`.
 *   direct migration a target remembered as unreachable is relayed; once reachable again the plan is direct (null).
 *   island chaos      a candidate that is fresh to one side only (or none) leaves no path — the plan stays direct and
 *                    keeps failing rather than inventing a relay.
 *
 * Input: NAT_PROBE_JSON (the probe's JSON) and argv `<profile> <listenPort>`. Exits non-zero on any failed assertion.
 */
import {
    chooseEndpoint,
    reflexiveCandidate,
} from '../src/network/endpoint-discovery/endpoint-discovery'
import {
    RELAY_PORT_MAX,
    RELAY_PORT_MIN,
    chooseRelay,
    relayPortFor,
    relayedEndpoint,
} from '../src/network/relay-plan/relay-plan'
import { freshHandshakeKeys } from '../src/network/wireguard/wireguard'

type Probe = {
    readonly a: { readonly address: string; readonly port: number }
    readonly b: { readonly address: string; readonly port: number }
}

const [profileArg, listenArg] = process.argv.slice(2)
const profile = profileArg ?? ''
const listenPort = Number(listenArg)
const raw = process.env.NAT_PROBE_JSON ?? ''

if (
    !['cone', 'port-restricted', 'symmetric'].includes(profile) ||
    !Number.isInteger(listenPort)
) {
    console.error(
        'usage: NAT_PROBE_JSON=… bun nat-plan.ts <cone|port-restricted|symmetric> <listenPort>'
    )
    process.exit(2)
}

const probe = JSON.parse(raw) as Probe
const failures: string[] = []
const check = (ok: boolean, message: string) => {
    if (!ok) failures.push(message)
}

// --- link planning -------------------------------------------------------------------------------------------------
// The probe bound the WireGuard listen port, so both answers describe that listener's mapping.
const mapped = [
    { address: probe.a.address, port: probe.a.port },
    { address: probe.b.address, port: probe.b.port },
]
const reflexive = reflexiveCandidate({
    answers: mapped,
    listenPort,
    boundToListenPort: true,
})
check(
    reflexive !== null,
    'the two STUN answers produced no reflexive candidate'
)
const endpoint = chooseEndpoint({
    advertisedUrl: undefined,
    declared: [],
    lan: [],
    reflexive,
    listenPort,
})
const portPreserved = probe.a.port === listenPort && probe.b.port === listenPort
const mappingAgrees =
    probe.a.address === probe.b.address && probe.a.port === probe.b.port
check(
    reflexive?.portTrusted === mappingAgrees,
    `reflexive candidate trusted=${String(reflexive?.portTrusted)} while the two answers agree=${String(mappingAgrees)}`
)
check(
    reflexive?.port === (mappingAgrees ? probe.a.port : listenPort),
    `reflexive candidate planned port ${String(reflexive?.port)}, expected ${String(mappingAgrees ? probe.a.port : listenPort)}`
)
check(
    endpoint === `${probe.a.address}:${String(reflexive?.port)}`,
    `endpoint discovery planned ${String(endpoint)}, expected the reflexive candidate the NAT supports`
)
if (profile === 'symmetric') {
    check(
        !portPreserved,
        'symmetric NAT still preserved the listen port; the profile is not symmetric here'
    )
} else {
    check(
        portPreserved,
        `NAT mapped the WireGuard port away (${String(probe.a.port)}/${String(probe.b.port)} vs ${String(listenPort)}), so the advertised endpoint is not dialable`
    )
}

// --- relay selection -----------------------------------------------------------------------------------------------
const targetKey = 'nat-e2e-target-wireguard-key'
const targetPort = relayPortFor(targetKey)
check(
    targetPort >= RELAY_PORT_MIN && targetPort <= RELAY_PORT_MAX,
    `relayPortFor returned ${String(targetPort)}, outside ${String(RELAY_PORT_MIN)}-${String(RELAY_PORT_MAX)}`
)
const relayCandidate = {
    nodeId: 'node-relay',
    meshAddress: '100.88.0.9',
    freshLinks: ['node-self', 'node-target'],
}
const choice = chooseRelay({
    selfId: 'node-self',
    targetId: 'node-target',
    targetUnreachable: true,
    candidates: [
        // Fresh to this side only: relaying through it would need a second hop.
        {
            nodeId: 'node-half',
            meshAddress: '100.88.0.11',
            freshLinks: ['node-self'],
        },
        // The target is not a relay for itself.
        {
            nodeId: 'node-target',
            meshAddress: '100.88.0.12',
            freshLinks: ['node-self', 'node-target'],
        },
        relayCandidate,
    ],
})
check(
    choice?.nodeId === relayCandidate.nodeId,
    `chooseRelay picked ${String(choice?.nodeId)}, expected node-relay`
)
const relayed = choice === null ? null : relayedEndpoint(choice, targetKey)
check(
    relayed === `100.88.0.9:${String(targetPort)}`,
    `relayed endpoint ${String(relayed)} does not address the relay at the target's derived port`
)
const sameChoice = chooseRelay({
    selfId: 'node-self',
    targetId: 'node-target',
    targetUnreachable: true,
    candidates: [relayCandidate],
})
check(
    sameChoice?.nodeId === choice?.nodeId,
    'chooseRelay is not deterministic for the same candidate set'
)

// --- candidate freshness -------------------------------------------------------------------------------------------
// The relay's `freshLinks` fact is produced by this exact rule: a handshake inside the rekey window is evidence that
// the path works now.
const now = 1_000_000_000
const peer = (key: string, latestHandshakeAt: number | null) => ({
    publicKey: key,
    endpoint: null,
    allowedIps: [] as string[],
    latestHandshakeAt,
    rxBytes: 0,
    txBytes: 0,
})
const fresh = freshHandshakeKeys(
    {
        publicKey: 'self',
        listenPort: listenPort,
        peers: {
            recent: peer('recent', now - 1_000),
            stale: peer('stale', now - 400_000),
            never: peer('never', null),
        },
    },
    now
)
check(
    fresh.has('recent') && !fresh.has('stale') && !fresh.has('never'),
    `freshHandshakeKeys kept ${JSON.stringify([...fresh])}; only a recent handshake makes a relay candidate`
)

// --- direct migration ----------------------------------------------------------------------------------------------
const recovered = chooseRelay({
    selfId: 'node-self',
    targetId: 'node-target',
    targetUnreachable: false,
    candidates: [relayCandidate],
})
check(
    recovered === null,
    'a reachable target was still relayed; the plan did not migrate back to a direct path'
)

// --- island chaos --------------------------------------------------------------------------------------------------
const island = chooseRelay({
    selfId: 'node-self',
    targetId: 'node-target',
    targetUnreachable: true,
    candidates: [
        {
            nodeId: 'node-half',
            meshAddress: '100.88.0.11',
            freshLinks: ['node-self'],
        },
        {
            nodeId: 'node-other-half',
            meshAddress: '100.88.0.13',
            freshLinks: ['node-target'],
        },
    ],
})
check(
    island === null,
    'an island with no member fresh to both sides was still relayed'
)
const emptyRoster = chooseRelay({
    selfId: 'node-self',
    targetId: 'node-target',
    targetUnreachable: true,
    candidates: [],
})
check(emptyRoster === null, 'an empty roster produced a relay')

console.log(
    JSON.stringify({
        profile,
        endpoint,
        portPreserved,
        relayed,
        failures,
    })
)
if (failures.length > 0) {
    for (const failure of failures) {
        console.error(`nat-plan [${profile}]: FAIL ${failure}`)
    }
    process.exit(1)
}
