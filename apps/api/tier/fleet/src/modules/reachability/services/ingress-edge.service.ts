/**
 * IngressEdgeService — what the Network pages read and change: the lanes, the
 * public edge, the DNS records they need, and the mesh they ride on.
 *
 * Orchestration only — every decision has an owner elsewhere:
 *
 *   the lanes                   IngressLanesService     (replicated cluster setting)
 *   which edge, its rules       EdgeProviderRegistry    (validation, inbound-port consent)
 *   the edge itself             the EdgeProvider        (provision / teardown / status)
 *   the DNS records             EdgeDnsService          (separate plane from ingress)
 *   the ingress processes       TraefikConfigRefresherShape  (re-converge now, not next sweep)
 *   the mesh view               this node's agent, over its node door
 *
 * ── SWITCHING THE PUBLIC EDGE ───────────────────────────────────────────────
 * New edge first, lanes second, old edge last:
 *
 *   1. provision the new edge — if it cannot exist, nothing changes;
 *   2. write the lanes — Traefik, the connector and DNS follow them;
 *   3. tear the previous edge down (best effort — the lane no longer names it, so
 *      it carries nothing even if its provider is unreachable right now).
 *
 * Turning the public lane OFF always succeeds for the same reason: the lane is the
 * switch, the teardown is cleanup.
 *
 * ── PAUSE ≠ TEARDOWN ────────────────────────────────────────────────────────
 * `pause` flips `public.enabled` to false and nothing else: no provider call, so
 * the tunnel and its connector keep running (and keep their cost), and Traefik
 * stops emitting the public routers while the lane's DNS records are withdrawn —
 * a name pointing at a tunnel with no route is a false green in every checker.
 * `resume` flips it back and re-converges what pause withdrew. Only
 * `teardownPublicEdge` calls a provider's `teardown()`.
 */

import { Context, Effect } from 'effect'

import {
    ingressExposure,
    ingressLanesSchema,
    joinEntryPoints,
    publicLaneServing,
    type IngressLanes,
    type PublicLane,
} from '@deployer/contracts-entities/entities/ingress/index'
import type {
    IngressState,
    UpdateIngressInput,
} from '@deployer/fleet-contracts/modules/reachability/contracts'
import type { NodeDoorStatus, NodeDoorView } from '@deployer/mesh-client'
import type { RequirementsOf } from '@n0safe-labs/effect-core'
import { EdgeProviderRegistry } from '@deployer/shared/core/modules/edge/edge-provider.registry'
import {
    IngressLanesService,
    type IngressLanesServiceShape,
} from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes.service'
import {
    PublicEdgeService,
    type PublicEdgeServiceShape,
} from '@deployer/shared/core/modules/reachability/services/public-edge.service'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher.service'

import type { DnsProviderRegistryServices } from '@/modules/providers/dns/shared/dns-provider-registry.service'

import { attempt } from '../../../core/effects'
import { FleetInvalid } from '../../../core/fleet.errors'
import { NodeAgentUnsupported } from '../reachability.errors'
import { HostnamesPort, NodeAgentPort } from '../reachability.ports'

import { EdgeDnsService, type LaneDnsResult } from './edge-dns.service'
import { isPubliclyResolvable, planLaneDnsRecords } from './lane-dns-plan'
import { deriveMeshLink } from './mesh-link'

/** Converge DNS on this cadence too: mesh addresses and public addresses change. */
export const DNS_RECONCILE_INTERVAL_MS = 10 * 60_000

/**
 * How long a member may go without answering the agent before the roster calls it stale.
 *
 * Gossip runs every few seconds and reaches the whole roster in a few rounds, so a minute is generous. It is not a
 * liveness proof (`NET-063`/`NET-087` own that): it only stops a listed member from being shown as active forever.
 */
export const MEMBER_STALE_MS = 60_000

type MeshView = IngressState['mesh']

/** A record name the public edge owned before a change, and the account it lived on. */
type RetiredDnsName = {
    name: string
    accountId: string | null
}

/**
 * The public-lane changes that name a provider: `serve`, or the bare config the
 * merged tree's callers send (no `action`, which means serve).
 */
type ServePublicLaneChange = Exclude<
    NonNullable<UpdateIngressInput['public']>,
    { action: 'pause' | 'resume' }
>

const describe = (error: unknown) =>
    error instanceof Error ? error.message : String(error)

/**
 * A use case fails with a `FleetInvalid` refusal of its own, or with what a platform collaborator
 * refused with (left as thrown; the `.effect()` boundary lets it through for the host to translate).
 */
/**
 * What the ingress edge reads from the Effect context while it runs.
 *
 * Aliased once, before the shape, so the two never drift — but each member is the collaborator plus
 * the requirements that collaborator itself leaves open (`ClusterSettings` behind the lanes,
 * `DatabasePort` behind the addresses). Listing only the tags a method names is not enough: `yield*`
 * on a collaborator's method widens the channel to what that method needs.
 */
type IngressEdgePorts =
    | IngressLanesService
    | RequirementsOf<IngressLanesServiceShape>
    | EdgeProviderRegistry
    | PublicEdgeService
    | RequirementsOf<PublicEdgeServiceShape>
    | NodeAgentPort
    | HostnamesPort
    | TraefikConfigRefresher
    | EdgeDnsService
    | DnsProviderRegistryServices

export type IngressEdgeServiceShape = {
    readonly getState: () => Effect.Effect<
        IngressState,
        unknown,
        IngressEdgePorts
    >
    /** The mesh as this node's agent sees it, without the lanes/edge/DNS reads `getState` also does. */
    readonly mesh: () => Effect.Effect<
        IngressState['mesh'],
        never,
        IngressEdgePorts
    >
    /** Apply a partial lanes change; only the fields sent change. */
    readonly update: (
        input: UpdateIngressInput
    ) => Effect.Effect<IngressState, unknown, IngressEdgePorts>
    /** Delete everything the public edge created, then turn the public lane off. */
    readonly teardownPublicEdge: () => Effect.Effect<
        IngressState,
        unknown,
        IngressEdgePorts
    >
    /** Revoke a mesh member from this node's agent; every member drops it on the next gossip round. */
    readonly revokeMeshMember: (
        memberId: string,
        reason: string
    ) => Effect.Effect<IngressState, unknown, IngressEdgePorts>
    /** Converge the DNS records the lanes need; returns what each record came to (empty when nothing could run). */
    readonly reconcileDns: (
        retired?: readonly RetiredDnsName[]
    ) => Effect.Effect<readonly LaneDnsResult[], never, IngressEdgePorts>
}

/**
 * The console addresses the lanes imply: a projection of values the caller already asked for, so a
 * plain function. It reads no collaborator, which is what keeps it out of the class.
 */
function consoleUrls(
    lanes: IngressLanes,
    secure: boolean,
    webOrigin: string
): IngressState['consoleUrls'] {
    const port = lanes.entryPort === 80 ? '' : `:${String(lanes.entryPort)}`
    const publicConsole =
        publicLaneServing(lanes) && lanes.consoleVisibility === 'public'
    return {
        local: `${webOrigin}${port}`,
        private: lanes.private.enabled
            ? `http://web.${lanes.private.domain}${port}`
            : null,
        public:
            publicConsole && lanes.public !== null
                ? `${secure ? 'https' : 'http'}://web.${lanes.public.domain}`
                : null,
    }
}

/**
 * The private lane's wildcard, when the lane asks for one a public provider can serve.
 *
 * Kept next to `planLaneDnsRecords`'s rule so a lane change retires exactly the name the plan
 * used to own (a renamed or disabled private domain would otherwise leave its A records behind).
 */
function privateLaneRecord(lanes: IngressLanes): RetiredDnsName | null {
    if (!lanes.private.enabled || !isPubliclyResolvable(lanes.private.domain))
        return null
    return { name: `*.${lanes.private.domain}`, accountId: null }
}

/**
 * Tag and implementation together: the tag is the contract, `live` the one implementation.
 *
 * Every use case below IS the logic: the collaborator a step needs is yielded in that step. There is no
 * `Ports` record, no `implOverPorts(ports)` shape built per call and no forwarding — a method that only
 * built another object and delegated to it would be that other object, and would live there instead.
 */
export class IngressEdgeService extends Context.Service<
    IngressEdgeService,
    IngressEdgeServiceShape
>()('fleet/IngressEdgeService') {
    /**
     * Collaborators are yielded per call, so this is a class the module provides with `useClass`.
     * The periodic DNS reconcile is `startIngressDnsReconciler`'s job: an instance has no lifetime of its own.
     */
    static readonly live = class IngressEdgeServiceImpl implements IngressEdgeServiceShape {
        mesh(): ReturnType<IngressEdgeServiceShape['mesh']> {
            return this.meshView()
        }

        /**
         * What this node's agent answers on its door: the kernel's view of the interface (`status`)
         * and the roster it knows (`view`). Both are null when the node runs no new agent — that is
         * "no agent", not an error.
         */
        private readDoor(): Effect.Effect<
            readonly [NodeDoorStatus | null, NodeDoorView | null],
            unknown,
            IngressEdgePorts
        > {
            return Effect.gen(function* () {
                const mesh = yield* NodeAgentPort
                return yield* Effect.all(
                    [attempt(() => mesh.status()), attempt(() => mesh.view())],
                    { concurrency: 'unbounded' }
                )
            })
        }

        /** The mesh as this node sees it; an unreachable agent is reported, not raised. */
        private meshView(): Effect.Effect<MeshView, never, IngressEdgePorts> {
            return this.readDoor().pipe(
                Effect.map(([status, view]) => toMeshView(status, view)),
                Effect.catch((error) =>
                    Effect.succeed<MeshView>({
                        available: false,
                        clusterId: null,
                        cidr: null,
                        address: null,
                        listenPort: null,
                        interfaceUp: false,
                        members: [],
                        doors: [],
                        lastGossipAt: null,
                        lastError: describe(error),
                    })
                )
            )
        }

        /** The names the current public edge owns: candidates for removal after a change. */
        private retiredNames(
            lanes: IngressLanes
        ): Effect.Effect<RetiredDnsName[], never, IngressEdgePorts> {
            return Effect.gen(function* () {
                const publicEdge = yield* PublicEdgeService
                return yield* publicEdge.dnsRecords(lanes).pipe(
                    Effect.map((records) =>
                        records.map((record) => ({
                            name: record.name,
                            accountId: record.preferredAccountId,
                        }))
                    ),
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `DNS records of the current public edge could not be read, so they will not be retired: ${describe(error)}`
                        ).pipe(Effect.as([] as RetiredDnsName[]))
                    )
                )
            })
        }

        private teardownProvider(
            providerId: string,
            strict: boolean
        ): Effect.Effect<void, unknown, IngressEdgePorts> {
            return Effect.gen(function* () {
                const edges = yield* EdgeProviderRegistry
                const provider = edges.find(providerId)
                if (provider === null) return
                yield* provider
                    .teardown()
                    .pipe(
                        Effect.catch((error) =>
                            strict
                                ? Effect.fail(error)
                                : Effect.logWarning(
                                      `${provider.descriptor.label} not torn down (it no longer carries the public lane): ${describe(error)}`
                                  )
                        )
                    )
            })
        }

        /**
         * The requested public lane, validated against its provider. Options sent for the SAME
         * provider replace the current ones; omitted options keep them, so toggling the domain does
         * not require re-sending the account. Always `enabled: true` — `serve` means serve.
         */
        private toPublicLane(
            input: ServePublicLaneChange,
            current: PublicLane | null
        ): Effect.Effect<PublicLane, unknown, IngressEdgePorts> {
            return Effect.gen(function* () {
                const edges = yield* EdgeProviderRegistry
                const sameProvider = current?.provider === input.provider
                return yield* edges.normalize({
                    enabled: true,
                    provider: input.provider,
                    domain: input.domain,
                    acknowledgedInboundPorts:
                        input.acknowledgedInboundPorts ??
                        (sameProvider
                            ? current.acknowledgedInboundPorts
                            : false),
                    options:
                        input.options ?? (sameProvider ? current.options : {}),
                })
            })
        }

        /**
         * The public lane a change asks for, or the current one when the change does not
         * mention it. `pause`/`resume` flip the flag on the lane already configured and
         * touch nothing of the provider's — which is what makes them reversible. `null`
         * is the merged tree's older "turn it off" shape and still means no lane.
         */
        private nextPublicLane(
            input: UpdateIngressInput['public'],
            current: PublicLane | null
        ): Effect.Effect<PublicLane | null, unknown, IngressEdgePorts> {
            return Effect.gen({ self: this }, function* () {
                if (input === undefined) return current
                if (input === null) return null
                if ('action' in input && input.action !== 'serve') {
                    // Guarded by the caller: pausing or resuming a lane that does not exist is refused.
                    if (current === null) return null
                    return { ...current, enabled: input.action === 'resume' }
                }
                return yield* this.toPublicLane(input, current)
            })
        }

        getState(): ReturnType<IngressEdgeServiceShape['getState']> {
            return Effect.gen({ self: this }, function* () {
                const lanesPort = yield* IngressLanesService
                const edges = yield* EdgeProviderRegistry
                const publicEdge = yield* PublicEdgeService
                const hostnames = yield* HostnamesPort
                const dns = yield* EdgeDnsService

                const lanes = yield* lanesPort.getLanes()
                const [mesh_, edge, publicPath] = yield* Effect.all(
                    [
                        this.meshView(),
                        publicEdge.view(lanes),
                        publicEdge.joinPath(lanes),
                    ],
                    { concurrency: 'unbounded' }
                )
                return {
                    lanes,
                    exposure: ingressExposure(lanes, edge?.provider ?? null),
                    domains: {
                        local: hostnames.localDomain(),
                        private: lanes.private.enabled
                            ? lanes.private.domain
                            : null,
                        public: lanes.public?.domain ?? null,
                    },
                    consoleUrls: consoleUrls(
                        lanes,
                        edges.ingressPlan(lanes).tls !== 'none',
                        hostnames.webOrigin()
                    ),
                    edge: {
                        providers: edges.descriptors(),
                        active:
                            edge === null
                                ? null
                                : { ...edge, serving: publicLaneServing(lanes) },
                    },
                    dns: yield* dns.results(),
                    mesh: mesh_,
                    // Counts NODE members only: an operator laptop is a member but serves no entry.
                    entryPoints: joinEntryPoints({
                        lanes,
                        // A member the agent has not heard from cannot serve an entry: the roster naming it is not
                        // evidence that it is up (NET-072).
                        memberCount: mesh_.members.filter(
                            (member) =>
                                member.kind === 'node' &&
                                member.state === 'active' &&
                                member.stale !== true
                        ).length,
                        // A paused lane serves nothing, so it carries no joining node either.
                        publicPath: publicLaneServing(lanes) ? publicPath : null,
                    }),
                } satisfies IngressState
            })
        }

        update(
            input: UpdateIngressInput
        ): ReturnType<IngressEdgeServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const lanesPort = yield* IngressLanesService
                const publicEdge = yield* PublicEdgeService
                const refresher = yield* TraefikConfigRefresher

                const current = yield* lanesPort.getLanes()
                const publicChange = input.public
                // Pause/resume act on the lane already configured: with none, there is
                // nothing to stop or restart, and saying so beats writing a no-op.
                if (
                    publicChange !== undefined &&
                    publicChange !== null &&
                    'action' in publicChange &&
                    publicChange.action !== 'serve' &&
                    current.public === null
                ) {
                    return yield* new FleetInvalid({
                        reason:
                            publicChange.action === 'pause'
                                ? 'There is no public lane to pause.'
                                : 'There is no public lane to resume — configure one instead.',
                    })
                }
                const next: IngressLanes = {
                    entryPort: input.entryPort ?? current.entryPort,
                    private:
                        input.private === undefined
                            ? current.private
                            : {
                                  enabled: input.private.enabled,
                                  domain:
                                      input.private.domain ??
                                      current.private.domain,
                                  exposeOnLan:
                                      input.private.exposeOnLan ??
                                      current.private.exposeOnLan,
                              },
                    public: yield* this.nextPublicLane(
                        publicChange,
                        current.public
                    ),
                    consoleVisibility:
                        input.consoleVisibility ?? current.consoleVisibility,
                }
                const parsed = ingressLanesSchema.safeParse(next)
                if (!parsed.success)
                    return yield* new FleetInvalid({
                        reason: `Invalid lanes: ${parsed.error.message}`,
                    })
                const lanes = parsed.data

                const retired = yield* this.retiredNames(current)
                // A private lane that is renamed or turned off stops owning its wildcard: retire it too,
                // or the old A records stay behind pointing at addresses the lane no longer serves.
                const previousPrivate = privateLaneRecord(current)
                if (previousPrivate !== null) retired.push(previousPrivate)

                // 1. The new edge must exist before the lanes claim it. A paused lane
                //    provisions nothing: its edge already exists and stays as it is.
                if (lanes.public !== null && lanes.public.enabled !== false) {
                    const resolved = yield* publicEdge.resolve(lanes)
                    if (resolved === null) {
                        return yield* new FleetInvalid({
                            reason: `Unknown edge provider '${lanes.public.provider}'`,
                        })
                    }
                    yield* resolved.provider.provision(resolved.ctx)
                }
                // 2. The switch.
                yield* lanesPort.setLanes(lanes)
                // 3. The old edge carries nothing any more; clean it up.
                if (
                    current.public !== null &&
                    current.public.provider !== lanes.public?.provider
                ) {
                    yield* this.teardownProvider(current.public.provider, false)
                }

                yield* this.reconcileDns(retired)
                refresher.refresh()
                return yield* this.getState()
            })
        }

        teardownPublicEdge(): ReturnType<
            IngressEdgeServiceShape['teardownPublicEdge']
        > {
            return Effect.gen({ self: this }, function* () {
                const lanesPort = yield* IngressLanesService
                const refresher = yield* TraefikConfigRefresher

                const lanes = yield* lanesPort.getLanes()
                if (lanes.public === null) return yield* this.getState()
                const retired = yield* this.retiredNames(lanes)
                // Explicit request: a provider failure is reported, not swallowed.
                yield* this.teardownProvider(lanes.public.provider, true)
                yield* lanesPort.setLanes({ ...lanes, public: null })
                yield* this.reconcileDns(retired)
                refresher.refresh()
                return yield* this.getState()
            })
        }

        revokeMeshMember(
            memberId: string,
            reason: string
        ): ReturnType<IngressEdgeServiceShape['revokeMeshMember']> {
            return Effect.gen({ self: this }, function* () {
                const mesh = yield* NodeAgentPort
                const [, view] = yield* this.readDoor()
                if (view === null) {
                    return yield* new NodeAgentUnsupported({
                        reason: "This node's mesh agent did not answer, so it cannot revoke a member.",
                    })
                }
                if (view.self.nodeId === memberId) {
                    return yield* new FleetInvalid({
                        reason: "A node cannot revoke itself. Revoke it from another member's console.",
                    })
                }
                if (!view.agents.some((agent) => agent.nodeId === memberId)) {
                    return yield* new FleetInvalid({
                        reason: `No mesh member ${memberId}`,
                    })
                }
                // The agent stops trusting the node: its agents and replicas are dropped from the roster and cannot be learned
                // again until unblocked. `reason` stays in the caller's audit trail, not in the agent's store.
                const blocked = yield* attempt(() => mesh.blockNode(memberId))
                if (blocked === null) {
                    return yield* new NodeAgentUnsupported({
                        reason: `Cannot revoke ${memberId} (${reason}): the node door did not answer.`,
                    })
                }
                return yield* this.getState()
            })
        }

        /** Never fails: a reconcile that cannot run is logged and the lanes stand. */
        reconcileDns(
            retired: readonly RetiredDnsName[] = []
        ): ReturnType<IngressEdgeServiceShape['reconcileDns']> {
            return Effect.gen({ self: this }, function* () {
                const lanesPort = yield* IngressLanesService
                const publicEdge = yield* PublicEdgeService
                const dns = yield* EdgeDnsService

                const lanes = yield* lanesPort.getLanes()
                const [, view] = yield* this.readDoor().pipe(
                    Effect.orElseSucceed(
                        (): readonly [
                            NodeDoorStatus | null,
                            NodeDoorView | null,
                        ] => [null, null]
                    )
                )
                // A private-lane A record needs an IP, so only nodes with an overlay contribute one.
                const meshAddresses = (view?.agents ?? []).flatMap((agent) =>
                    agent.overlay === null ? [] : [agent.overlay.meshAddress]
                )
                const publicEdgeRecords = yield* publicEdge.dnsRecords(lanes)
                const plans = planLaneDnsRecords(lanes, {
                    publicEdgeRecords,
                    meshAddresses,
                })
                const planned = new Set(
                    plans.map((plan) => plan.name.toLowerCase())
                )
                for (const old of retired) {
                    if (!planned.has(old.name.toLowerCase()))
                        yield* dns.removeRecords(old.name, old.accountId)
                }
                return yield* dns.reconcile(plans)
            }).pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `DNS reconcile skipped: ${describe(error)}`
                    ).pipe(Effect.as([] as readonly LaneDnsResult[]))
                )
            )
        }
    }
}

/**
 * The fleet contract's mesh view, built from what the node door actually knows.
 *
 * The door knows nodes (id, address, overlay identity), the kernel's peer handshakes, and nothing else: there is no
 * cluster id, no advertised CIDR, no door inventory, no gossip clock and no per-member signing key on this agent. Those
 * fields stay `null`/empty — a fabricated cluster id would be worse than an absent one.
 *
 * `link.path` is derived by `deriveMeshLink`: a peer the agent plans through a relay is `relay` (degraded, never
 * `direct`), and a handshake older than the freshness window is `trying`, not a live link. `passive` is the honest
 * answer for a peer that has not dialled us yet (both sides behind NAT with no relay to reach them).
 */
function toMeshView(
    status: NodeDoorStatus | null,
    view: NodeDoorView | null,
    now: number = Date.now()
): MeshView {
    const peers = status?.peers ?? []
    const members = (view?.agents ?? []).map((agent) => {
        const peer =
            peers.find((candidate) => candidate.nodeId === agent.nodeId) ??
            null
        const self = agent.nodeId === view?.self.nodeId
        // A member learned through someone else has no `lastSeenAt`; one that answered long ago is stale. Both stay
        // listed, but neither is reported as active just because the roster names it.
        const lastSeenAt = agent.lastSeenAt ?? null
        const stale =
            !self && (lastSeenAt === null || now - lastSeenAt > MEMBER_STALE_MS)
        return {
            memberId: agent.nodeId,
            name: agent.nodeId,
            kind: 'node' as const,
            // Its overlay address is what other nodes reach it on; the roster address is where its agent answers.
            address: agent.overlay?.meshAddress ?? agent.address,
            state: 'active' as const,
            self,
            labels: { ...agent.labels },
            endpoints: [{ kind: 'declared', address: agent.address }],
            lastSeenAt:
                lastSeenAt === null ? null : new Date(lastSeenAt).toISOString(),
            stale,
            link: {
                path: deriveMeshLink({
                    self,
                    // `path` is the agent's explicit state; `relayed` is what an agent that predates it reports.
                    relayed:
                        peer?.path === 'relayed' || peer?.relayed === true,
                    hasOverlay: agent.overlay !== null,
                    latestHandshakeAt: peer?.latestHandshakeAt ?? null,
                    now,
                }),
                endpoint: peer?.endpoint ?? agent.overlay?.endpoint ?? null,
                latestHandshakeAt:
                    peer?.latestHandshakeAt == null
                        ? null
                        : new Date(peer.latestHandshakeAt).toISOString(),
            },
        }
    })
    // The last time this agent heard from any other member: the roster's own freshness, not a fabricated clock.
    const seen = members
        .filter((member) => !member.self && member.lastSeenAt !== null)
        .map((member) => member.lastSeenAt as string)
        .sort()
    const lastGossipAt = seen.at(-1) ?? null
    const lastError =
        view === null
            ? "This node's mesh agent did not answer."
            : status === null
              ? "This node's mesh agent answered the roster but not its status."
              : null
    // One health state: an agent that did not answer is unavailable; an answered agent with a down overlay or a stale
    // member is degraded rather than healthy.
    const health =
        view === null
            ? ('unavailable' as const)
            : status === null ||
                !status.interfaceUp ||
                members.some((member) => member.stale)
              ? ('degraded' as const)
              : ('healthy' as const)
    return {
        available: view !== null,
        health,
        clusterId: null,
        cidr: null,
        address: status?.meshAddress ?? view?.self.overlay?.meshAddress ?? null,
        listenPort:
            status?.listenPort ?? view?.self.overlay?.listenPort ?? null,
        interfaceUp: status?.interfaceUp ?? false,
        members,
        doors: [],
        lastGossipAt,
        lastError,
    }
}
