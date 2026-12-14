import { Context, Effect } from 'effect'

import type { AgentInfo } from '@deployer/node-agent-contracts'

import { MeshNoNode } from '../../mesh.errors'

import { AgentLinkFactory } from '../agent-link-factory.service'

import type { ClientContext, ClientLink } from '@orpc/client'

/** An agent this one has learned of. Nothing is connected to it until a call or a gossip round needs it. */
export type KnownAgent = AgentInfo

/** Why a member is in the state it is, in the roster's own words rather than a bare boolean. */
export type AgentPresenceStatus = 'live' | 'stale' | 'unreachable'

/** One member, as this agent currently sees it. */
export type AgentPresence = {
    readonly nodeId: string
    /** When this agent last completed an exchange with it; null when it only knows of it through someone else. */
    readonly lastSeenAt: number | null
    readonly status: AgentPresenceStatus
    /** Why it is not `live`, or null when it is. */
    readonly reason: string | null
}

/** A member dropped from the roster because it outlived the TTL, and why. */
export type PrunedAgent = {
    readonly nodeId: string
    readonly lastSeenAt: number | null
    readonly reason: 'ttl'
}

/** A direct link that failed, remembered until `until` with the failure that put it there. */
type UnreachableMark = { readonly until: number; readonly reason: string }

const NEVER_HEARD = 'never heard from directly'
const TTL_REASON = 'no exchange within the roster TTL'

export type NodeAgentsShape = {
    /** The link to another node's agent: the way a call pinned to that node reaches it. Opened on first use, then cached. */
    readonly linkTo: (
        nodeId: string
    ) => Effect.Effect<ClientLink<ClientContext>, MeshNoNode, AgentLinkFactory>
    /**
     * Teaches the agent how to reach a node. Roster gossip calls it as agents appear, naming the peer it learned the node
     * from. Returns whether the node was new.
     */
    readonly know: (
        agent: AgentInfo,
        learnedFrom?: string
    ) => Effect.Effect<boolean>
    /** Drops a node, the link cached for it, where it was learned from, and any unreachable mark. */
    readonly forget: (nodeId: string) => Effect.Effect<void>
    /** Every other agent this one can reach, with the address it was learned at. */
    readonly known: () => Effect.Effect<readonly KnownAgent[]>
    /** The peers that taught this agent where a node answers: the ones that demonstrably exchange with it. */
    readonly sourcesOf: (nodeId: string) => Effect.Effect<readonly string[]>
    /**
     * The Ed25519 key a node published for its replicated settings, or null before this agent heard of it.
     *
     * First key wins: an agent that has learned a node's key never replaces it with another peer's word for it, so a
     * relay cannot swap the key of a node it merely forwards for.
     */
    readonly signingKeyOf: (nodeId: string) => Effect.Effect<string | null>
    /**
     * Records that this agent completed an exchange with `nodeId` just now. Learning a node through someone else is not
     * hearing from it: only a direct answer makes a member fresh.
     */
    readonly touch: (nodeId: string, at: number) => Effect.Effect<void>
    /** When this agent last completed an exchange with `nodeId`, or undefined when it never has. */
    readonly seenAt: (nodeId: string) => Effect.Effect<number | undefined>
    /** Every member with its state and the reason for it: what the dashboard reads instead of guessing from a list. */
    readonly presence: (
        ttlMs: number,
        now: number
    ) => Effect.Effect<readonly AgentPresence[]>
    /**
     * Drops every member this agent has not exchanged with within `ttlMs` (or, for one only learned second-hand, that
     * it has not learned within that window): the roster stops carrying nodes that are gone, and nothing dials them.
     */
    readonly prune: (
        ttlMs: number,
        now: number
    ) => Effect.Effect<readonly PrunedAgent[]>
    /** Remembers that a node's direct link failed, for `ms`: the next call forwards instead of dialing a dead address. */
    readonly markUnreachable: (
        nodeId: string,
        ms: number,
        reason?: string
    ) => Effect.Effect<void>
    readonly isUnreachable: (nodeId: string) => Effect.Effect<boolean>
    /** Why the direct link to a node is marked unreachable, or null when it is not marked. */
    readonly unreachableReason: (nodeId: string) => Effect.Effect<string | null>
    readonly clearUnreachable: (nodeId: string) => Effect.Effect<void>
}

/** Closes a pooled link if it is one; a fake transport has nothing to close. A failed close is not worth an error. */
const closeLink = (link: ClientLink<ClientContext> | undefined) =>
    Effect.promise(async () => {
        if (
            link !== undefined &&
            'closeAll' in link &&
            typeof link.closeAll === 'function'
        ) {
            await (link as { closeAll: () => Promise<void> }).closeAll()
        }
    }).pipe(Effect.catch(() => Effect.void))

/**
 * The other agents this one knows: where they answer, the link cached for each, who taught this one about them, the
 * negative cache that says a direct link failed recently, each node's setting-signing key, and when this agent last
 * heard from it (a member learned second-hand is not a member that answered).
 *
 * The maps are constructor arguments with defaults, so the module provides `NodeAgents.live` with nothing to wire
 * and a spec starts with the nodes it needs: `new NodeAgents.live(new Map([...]))`. A test that needs a fake transport
 * pre-fills `links`; a real agent leaves it empty, so nothing connects until `linkTo` is used.
 */
export class NodeAgents extends Context.Service<NodeAgents, NodeAgentsShape>()(
    'node-agent/NodeAgents'
) {
    static readonly live = class NodeAgentsImpl implements NodeAgentsShape {
        private readonly agents: Map<string, KnownAgent>
        private readonly links: Map<string, ClientLink<ClientContext>>
        private readonly marks: Map<string, UnreachableMark>
        private readonly sources: Map<string, Set<string>>
        private readonly signingKeys: Map<string, string>
        private readonly seen: Map<string, number>
        /** When each member was learned, so one that never answers still gets a full TTL before it is pruned. */
        private readonly knownAt: Map<string, number>

        constructor(
            agents = new Map<string, KnownAgent>(),
            links = new Map<string, ClientLink<ClientContext>>(),
            marks = new Map<string, UnreachableMark>(),
            sources = new Map<string, Set<string>>(),
            signingKeys = new Map<string, string>(),
            seen = new Map<string, number>(),
            knownAt = new Map<string, number>()
        ) {
            this.agents = agents
            this.links = links
            this.marks = marks
            this.sources = sources
            this.signingKeys = signingKeys
            this.seen = seen
            this.knownAt = knownAt
        }

        linkTo(nodeId: string) {
            const agents = this.agents
            const links = this.links
            return Effect.gen(function* () {
                const cached = links.get(nodeId)
                if (cached !== undefined) return cached
                const agent = agents.get(nodeId)
                if (agent === undefined)
                    return yield* new MeshNoNode({ nodeId })
                const link = (yield* AgentLinkFactory).linkTo(agent.address)
                links.set(nodeId, link)
                return link
            })
        }

        know(agent: AgentInfo, learnedFrom?: string) {
            const agents = this.agents
            const links = this.links
            const marks = this.marks
            const sources = this.sources
            const signingKeys = this.signingKeys
            const seen = this.seen
            const knownAt = this.knownAt
            return Effect.sync(() => {
                const isNew = !agents.has(agent.nodeId)
                const previous = agents.get(agent.nodeId)
                // The setting-signing key is learned once per node. A different key later, whether from the node itself
                // or from a relay that claims to speak for it, is ignored: accepting it would let a relay re-sign a
                // setting under a node id it does not own.
                if (
                    agent.signingKey !== undefined &&
                    agent.signingKey !== '' &&
                    !signingKeys.has(agent.nodeId)
                ) {
                    signingKeys.set(agent.nodeId, agent.signingKey)
                }
                // Re-learned at another address: the link cached for the old one is not the way to this node any more, and a
                // failure against the old address says nothing about the new one.
                if (
                    previous !== undefined &&
                    previous.address !== agent.address
                ) {
                    links.delete(agent.nodeId)
                    marks.delete(agent.nodeId)
                    // What the old address answered says nothing about the new one: it is unheard-from until it answers.
                    seen.delete(agent.nodeId)
                }
                // A node returning after a prune is learned afresh, with a fresh TTL window.
                if (!knownAt.has(agent.nodeId)) {
                    knownAt.set(agent.nodeId, Date.now())
                }
                agents.set(agent.nodeId, agent)
                if (learnedFrom !== undefined) {
                    const from = sources.get(agent.nodeId) ?? new Set<string>()
                    from.add(learnedFrom)
                    sources.set(agent.nodeId, from)
                }
                return isNew
            })
        }

        forget(nodeId: string) {
            const agents = this.agents
            const links = this.links
            const marks = this.marks
            const sources = this.sources
            const seen = this.seen
            const knownAt = this.knownAt
            return Effect.suspend(() => {
                agents.delete(nodeId)
                marks.delete(nodeId)
                sources.delete(nodeId)
                seen.delete(nodeId)
                knownAt.delete(nodeId)
                const link = links.get(nodeId)
                links.delete(nodeId)
                return closeLink(link)
            })
        }

        known() {
            const agents = this.agents
            return Effect.sync(() => [...agents.values()])
        }

        sourcesOf(nodeId: string) {
            const sources = this.sources
            return Effect.sync(() => [...(sources.get(nodeId) ?? [])])
        }

        signingKeyOf(nodeId: string) {
            const signingKeys = this.signingKeys
            return Effect.sync(() => signingKeys.get(nodeId) ?? null)
        }

        touch(nodeId: string, at: number) {
            const seen = this.seen
            return Effect.sync(() => {
                seen.set(nodeId, at)
            })
        }

        seenAt(nodeId: string) {
            const seen = this.seen
            return Effect.sync(() => seen.get(nodeId))
        }

        presence(ttlMs: number, now: number) {
            const agents = this.agents
            const marks = this.marks
            const seen = this.seen
            return Effect.sync(() =>
                [...agents.keys()].map((nodeId): AgentPresence => {
                    const lastSeenAt = seen.get(nodeId) ?? null
                    const mark = marks.get(nodeId)
                    if (mark !== undefined && mark.until > now) {
                        return {
                            nodeId,
                            lastSeenAt,
                            status: 'unreachable',
                            reason: mark.reason,
                        }
                    }
                    if (lastSeenAt === null) {
                        return {
                            nodeId,
                            lastSeenAt,
                            status: 'stale',
                            reason: NEVER_HEARD,
                        }
                    }
                    return now - lastSeenAt > ttlMs
                        ? {
                              nodeId,
                              lastSeenAt,
                              status: 'stale',
                              reason: TTL_REASON,
                          }
                        : {
                              nodeId,
                              lastSeenAt,
                              status: 'live',
                              reason: null,
                          }
                })
            )
        }

        prune(ttlMs: number, now: number) {
            const agents = this.agents
            const knownAt = this.knownAt
            const seen = this.seen
            const forget = (nodeId: string) => this.forget(nodeId)
            return Effect.gen(function* () {
                const stale: PrunedAgent[] = []
                for (const nodeId of agents.keys()) {
                    const lastSeenAt = seen.get(nodeId) ?? null
                    // A member only ever learned second-hand is aged from when it was learned: the fan-out must get its
                    // chance to reach it before the roster calls it gone.
                    const since = lastSeenAt ?? knownAt.get(nodeId) ?? now
                    if (now - since > ttlMs) {
                        stale.push({ nodeId, lastSeenAt, reason: 'ttl' })
                    }
                }
                for (const gone of stale) {
                    yield* forget(gone.nodeId)
                }
                return stale
            })
        }

        markUnreachable(
            nodeId: string,
            ms: number,
            reason = 'direct link failed'
        ) {
            const marks = this.marks
            return Effect.sync(() => {
                marks.set(nodeId, { until: Date.now() + ms, reason })
            })
        }

        isUnreachable(nodeId: string) {
            const marks = this.marks
            return Effect.sync(() => {
                const mark = marks.get(nodeId)
                if (mark === undefined) return false
                if (mark.until > Date.now()) return true
                marks.delete(nodeId)
                return false
            })
        }

        unreachableReason(nodeId: string) {
            const marks = this.marks
            return Effect.sync(() => {
                const mark = marks.get(nodeId)
                if (mark === undefined) return null
                if (mark.until <= Date.now()) {
                    marks.delete(nodeId)
                    return null
                }
                return mark.reason
            })
        }

        clearUnreachable(nodeId: string) {
            const marks = this.marks
            return Effect.sync(() => {
                marks.delete(nodeId)
            })
        }
    }
}
