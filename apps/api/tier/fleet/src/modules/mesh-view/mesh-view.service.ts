import { randomUUID } from 'node:crypto'

import { Context, Effect, Schedule, Stream } from 'effect'
import z from 'zod/v4'

import {
    nodeAgentLookupResultSchema,
    nodeAgentReplicaSchema,
    type NodeAgentJoinTokenInput,
    type NodeAgentJoinTokenResult,
    nodeAgentJoinTokenResultSchema,
    type NodeAgentLookupInput,
    type NodeAgentLookupResult,
    type NodeAgentNode,
    type NodeAgentNodesResult,
    type NodeAgentSnapshot,
} from '@deployer/contracts-entities'
import type {
    MeshJoinToken,
    MeshListJoinTokensResult,
    MeshRevokeJoinTokenResult,
} from '@deployer/fleet-contracts'
import { domainError } from '@n0safe-labs/effect-core'

import { FleetInvalid } from '../../core/fleet.errors'

import { MeshAgent, type MeshAgentShape } from './mesh-view.ports'

import type { ClientContext, ClientLink } from '@orpc/client'

const CALL = { context: {} } as const

/** How often the topology stream looks again. */
const TOPOLOGY_POLL_MS = 3_000

/**
 * How long an expired token stays listed after it can no longer be redeemed.
 *
 * The ledger is in memory (the agent has no listing of its own), so it has to be
 * bounded: after this window a token is dropped and stops being a list entry.
 */
const TOKEN_RETENTION_MS = 60 * 60 * 1000

/** One token this process issued. The value never leaves the server again: the list exposes `id`. */
type IssuedToken = {
    readonly id: string
    readonly token: string
    readonly issuedAt: number
    readonly expiresAt: number
    revoked: boolean
}

const tokenStatus = (
    entry: IssuedToken,
    now: number
): MeshJoinToken['status'] =>
    entry.revoked ? 'revoked' : entry.expiresAt <= now ? 'expired' : 'active'

/** The agent answered, but with something this service does not understand, or the call failed. */
export class MeshAgentCallFailed extends domainError(
    'MeshAgentCallFailed',
    'dependency_missing'
)<{ readonly path: string }>() {
    override publicMessage() {
        return "This node's mesh agent did not give a usable answer"
    }
}

/** The shapes of what an agent answers, parsed instead of trusted: the answer comes over a socket. */
const agentInfoSchema = z.object({
    nodeId: z.string().min(1),
    address: z.string(),
})
const viewSchema = z.object({
    self: agentInfoSchema,
    agents: z.array(agentInfoSchema),
})
const directorySnapshotSchema = z.object({
    replicas: z.array(nodeAgentReplicaSchema),
})
const resolveSchema = z.object({
    replica: nodeAgentReplicaSchema,
    reason: nodeAgentLookupResultSchema.shape.reason.unwrap(),
})

type Link = ClientLink<ClientContext>

/** One call to the agent, answered in the shape `schema` says, or `MeshAgentCallFailed`. */
const ask = <S extends z.ZodType>(
    link: Link,
    path: string[],
    input: unknown,
    schema: S
): Effect.Effect<
    z.infer<S>,
    MeshAgentCallFailed | { readonly code: unknown }
> =>
    Effect.tryPromise({
        try: () => link.call(path, input, CALL),
        // The caller may need the agent's own code (NOT_FOUND on a lookup): keep a failure that carries one as it is.
        catch: (error): MeshAgentCallFailed | { readonly code: unknown } =>
            typeof error === 'object' && error !== null && 'code' in error
                ? { code: error.code }
                : new MeshAgentCallFailed({
                      path: path.join('.'),
                      cause: error,
                  }),
    }).pipe(
        Effect.flatMap((answer) => {
            const parsed = schema.safeParse(answer)
            return parsed.success
                ? Effect.succeed(parsed.data)
                : Effect.fail(new MeshAgentCallFailed({ path: path.join('.') }))
        })
    )

/** A failure of `ask` that is not the agent's own code is the typed one; the agent's own code is for the caller to read. */
const asCallFailure = (
    error: MeshAgentCallFailed | { readonly code: unknown },
    path: string
) =>
    error instanceof MeshAgentCallFailed
        ? error
        : new MeshAgentCallFailed({ path, cause: error })

const nodesOf = (link: Link) =>
    ask(link, ['roster', 'view'], {}, viewSchema).pipe(
        Effect.mapError((error) => asCallFailure(error, 'roster.view')),
        Effect.map(({ self, agents }): NodeAgentNode[] => [
            { ...self, local: true },
            ...agents.map((agent) => ({ ...agent, local: false })),
        ])
    )

const localNodeWith = (agent: MeshAgentShape) =>
    Effect.gen(function* () {
        const link = agent.link()
        if (link === undefined) {
            return {
                nodeId: (yield* agent.standalone()).nodeId,
                address: '',
                local: true,
            } satisfies NodeAgentNode
        }
        const { self } = yield* ask(
            link,
            ['roster', 'view'],
            {},
            viewSchema
        ).pipe(Effect.mapError((error) => asCallFailure(error, 'roster.view')))
        return { ...self, local: true } satisfies NodeAgentNode
    })

const snapshotWith = (agent: MeshAgentShape) =>
    Effect.gen(function* () {
        const link = agent.link()
        if (link === undefined) {
            return {
                generatedAt: new Date().toISOString(),
                nodes: [yield* localNodeWith(agent)],
                replicas: [],
            } satisfies NodeAgentSnapshot
        }
        const nodes = yield* nodesOf(link)
        const { replicas } = yield* ask(
            link,
            ['directory', 'snapshot'],
            {},
            directorySnapshotSchema
        ).pipe(
            Effect.mapError((error) =>
                asCallFailure(error, 'directory.snapshot')
            )
        )
        return {
            generatedAt: new Date().toISOString(),
            nodes,
            replicas,
        } satisfies NodeAgentSnapshot
    })

export type MeshViewShape = {
    readonly localNode: () => Effect.Effect<
        NodeAgentNode,
        MeshAgentCallFailed,
        MeshAgent
    >
    readonly peers: () => Effect.Effect<
        NodeAgentNodesResult,
        MeshAgentCallFailed,
        MeshAgent
    >
    readonly snapshot: () => Effect.Effect<
        NodeAgentSnapshot,
        MeshAgentCallFailed,
        MeshAgent
    >
    /** The swarm now, and again each time it differs from what was last sent. */
    readonly topology: (
        pollMs?: number
    ) => Effect.Effect<Stream.Stream<NodeAgentSnapshot>, never, MeshAgent>
    readonly lookup: (
        input: NodeAgentLookupInput
    ) => Effect.Effect<NodeAgentLookupResult, MeshAgentCallFailed, MeshAgent>
    /** A token for a new node. A node with no agent cannot issue one: there is no swarm credential to hand over. */
    readonly issueToken: (
        input: NodeAgentJoinTokenInput
    ) => Effect.Effect<
        NodeAgentJoinTokenResult,
        FleetInvalid | MeshAgentCallFailed,
        MeshAgent
    >
    /** Tokens this node issued, newest first; expired ones are pruned after a retention window. */
    readonly listJoinTokens: () => Effect.Effect<MeshListJoinTokensResult>
    /** Revoke a token by the opaque id the list returned. Unknown id = not revoked, never an error. */
    readonly revokeJoinToken: (
        id: string
    ) => Effect.Effect<
        MeshRevokeJoinTokenResult,
        FleetInvalid | MeshAgentCallFailed,
        MeshAgent
    >
}

/**
 * The dashboard's picture of the mesh, read from the agent of this node.
 *
 * Nothing is measured here: the nodes and replicas are what the agents report, and a join token is issued by the agent,
 * which alone holds the swarm's credential. A node without an agent is a swarm of one. The agent is yielded when a method runs.
 */
export class MeshView extends Context.Service<MeshView, MeshViewShape>()(
    'fleet/MeshView'
) {
    static readonly live = class MeshViewImpl implements MeshViewShape {
        /**
         * The tokens this process issued. In memory on purpose: the agent that mints them revokes
         * by VALUE but cannot list, so this is the only place an id → token mapping can exist
         * without persisting the swarm credential anywhere else.
         */
        private readonly issued: Map<string, IssuedToken>

        constructor(issued: Map<string, IssuedToken> = new Map()) {
            this.issued = issued
        }

        localNode(): ReturnType<MeshViewShape['localNode']> {
            return Effect.gen(function* () {
                return yield* localNodeWith(yield* MeshAgent)
            })
        }

        peers(): ReturnType<MeshViewShape['peers']> {
            return Effect.gen(function* () {
                const agent = yield* MeshAgent
                const link = agent.link()
                const items =
                    link === undefined
                        ? [yield* localNodeWith(agent)]
                        : yield* nodesOf(link)
                return { items } satisfies NodeAgentNodesResult
            })
        }

        snapshot(): ReturnType<MeshViewShape['snapshot']> {
            return Effect.gen(function* () {
                return yield* snapshotWith(yield* MeshAgent)
            })
        }

        topology(
            pollMs: number = TOPOLOGY_POLL_MS
        ): ReturnType<MeshViewShape['topology']> {
            return Effect.gen(function* () {
                const agent = yield* MeshAgent

                // A fingerprint dedupe belongs on the STREAM, not in a subscriber callback: the previous
                // shape kept `last` in a closure that outlived the fiber, and swallowed every failure
                // silently. Here the schedule owns the cadence and the comparison is a stream operator.
                let last = ''
                const polled = Stream.fromEffectSchedule(
                    snapshotWith(agent),
                    Schedule.spaced(pollMs)
                ).pipe(
                    Stream.filter((current) => {
                        const fingerprint = JSON.stringify({
                            nodes: current.nodes,
                            replicas: current.replicas,
                        })
                        if (fingerprint === last) return false
                        last = fingerprint
                        return true
                    }),
                    // The agent may be unreachable for a tick. Keeping the old behaviour: say nothing
                    // and look again, rather than ending a live topology view.
                    Stream.catchCause(() => Stream.empty)
                )

                return polled
            })
        }

        lookup(
            input: NodeAgentLookupInput
        ): ReturnType<MeshViewShape['lookup']> {
            return Effect.gen(function* () {
                const agent = yield* MeshAgent
                const link = agent.link()
                const none: NodeAgentLookupResult = {
                    found: false,
                    replica: null,
                    reason: null,
                }
                if (link === undefined) return none
                return yield* ask(
                    link,
                    ['directory', 'resolve'],
                    input,
                    resolveSchema
                ).pipe(
                    Effect.map(
                        ({ replica, reason }): NodeAgentLookupResult => ({
                            found: true,
                            replica,
                            reason,
                        })
                    ),
                    // No live replica is an answer, not a failure.
                    Effect.catch((error) =>
                        !(error instanceof MeshAgentCallFailed) &&
                        error.code === 'NOT_FOUND'
                            ? Effect.succeed(none)
                            : Effect.fail(
                                  asCallFailure(error, 'directory.resolve')
                              )
                    )
                )
            })
        }

        issueToken(
            input: NodeAgentJoinTokenInput
        ): ReturnType<MeshViewShape['issueToken']> {
            return Effect.gen({ self: this }, function* () {
                const issued = this.issued
                const link = (yield* MeshAgent).link()
                if (link === undefined) {
                    return yield* new FleetInvalid({
                        reason: 'This node has no mesh agent, so it cannot issue a join token',
                    })
                }
                const token: NodeAgentJoinTokenResult = yield* ask(
                    link,
                    ['roster', 'token'],
                    input,
                    nodeAgentJoinTokenResultSchema
                ).pipe(
                    Effect.mapError((error) =>
                        asCallFailure(error, 'roster.token')
                    )
                )
                const id = randomUUID()
                issued.set(id, {
                    id,
                    token: token.token,
                    issuedAt: Date.now(),
                    expiresAt: token.expiresAt,
                    revoked: false,
                })
                return token
            })
        }

        listJoinTokens(): ReturnType<MeshViewShape['listJoinTokens']> {
            return Effect.sync(() => {
                const now = Date.now()
                for (const [id, entry] of this.issued) {
                    if (entry.expiresAt + TOKEN_RETENTION_MS < now) {
                        this.issued.delete(id)
                    }
                }
                const items = [...this.issued.values()]
                    .map(
                        (entry): MeshJoinToken => ({
                            id: entry.id,
                            issuedAt: entry.issuedAt,
                            expiresAt: entry.expiresAt,
                            status: tokenStatus(entry, now),
                        })
                    )
                    .sort((a, b) => b.issuedAt - a.issuedAt)
                return { items } satisfies MeshListJoinTokensResult
            })
        }

        revokeJoinToken(
            id: string
        ): ReturnType<MeshViewShape['revokeJoinToken']> {
            return Effect.gen({ self: this }, function* () {
                const issued = this.issued
                const entry = issued.get(id)
                // Revoking what this node never issued is not a failure it can rule on.
                if (entry === undefined) {
                    return {
                        id,
                        revoked: false,
                    } satisfies MeshRevokeJoinTokenResult
                }
                if (entry.revoked) {
                    return {
                        id,
                        revoked: true,
                    } satisfies MeshRevokeJoinTokenResult
                }
                const link = (yield* MeshAgent).link()
                if (link === undefined) {
                    return yield* new FleetInvalid({
                        reason: 'This node has no mesh agent, so it cannot revoke a join token',
                    })
                }
                yield* ask(
                    link,
                    ['roster', 'revoke'],
                    { token: entry.token },
                    z.object({ revoked: z.boolean() })
                ).pipe(
                    Effect.mapError((error) =>
                        asCallFailure(error, 'roster.revoke')
                    )
                )
                entry.revoked = true
                return {
                    id,
                    revoked: true,
                } satisfies MeshRevokeJoinTokenResult
            })
        }
    }
}
