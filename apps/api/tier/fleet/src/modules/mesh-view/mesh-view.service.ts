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
import { NODE_ID_LABEL } from '@deployer/mesh-client'
import { domainError } from '@n0safe-labs/effect-core'

import { FleetInvalid } from '../../core/fleet.errors'

import { MeshAgent, type MeshAgentShape } from './mesh-view.ports'

import type { ClientContext, ClientLink } from '@orpc/client'

const CALL = { context: {} } as const

/** How often the topology stream looks again. */
const TOPOLOGY_POLL_MS = 3_000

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
    /** The agent's own mesh id (`node-<uuid>`), not the platform node id. */
    nodeId: z.string().min(1),
    address: z.string(),
    /** The facts the node publishes, including `deployer.node-id`: the platform id `cluster_nodes` is keyed by. */
    labels: z.record(z.string(), z.string()).default({}),
})

/**
 * The id the dashboard and the fleet know a node by.
 *
 * The roster names an agent by its mesh id; the platform names the node by the UUID the API wrote as the
 * `deployer.node-id` label. A node the API has not labelled yet keeps its agent id, which is still a unique node.
 */
const platformNodeIdOf = (agent: {
    readonly nodeId: string
    readonly labels: Readonly<Record<string, string>>
}): string => agent.labels[NODE_ID_LABEL] ?? agent.nodeId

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

type AgentView = z.infer<typeof viewSchema>

const viewOf = (link: Link) =>
    ask(link, ['roster', 'view'], {}, viewSchema).pipe(
        Effect.mapError((error) => asCallFailure(error, 'roster.view'))
    )

const nodesOf = ({ self, agents }: AgentView): NodeAgentNode[] => [
    {
        nodeId: platformNodeIdOf(self),
        address: self.address,
        local: true,
    },
    ...agents.map((agent) => ({
        nodeId: platformNodeIdOf(agent),
        address: agent.address,
        local: false,
    })),
]

/** The agent id → platform id map of one view, used to name a replica by the node the dashboard shows. */
const platformIdsOf = ({
    self,
    agents,
}: AgentView): ReadonlyMap<string, string> =>
    new Map(
        [self, ...agents].map((agent): [string, string] => [
            agent.nodeId,
            platformNodeIdOf(agent),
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
        const { self } = yield* viewOf(link)
        return {
            nodeId: platformNodeIdOf(self),
            address: self.address,
            local: true,
        } satisfies NodeAgentNode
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
        const view = yield* viewOf(link)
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
        // A replica names the node it runs on, and the snapshot's nodes carry the platform id: the two must agree.
        const platformIds = platformIdsOf(view)
        return {
            generatedAt: new Date().toISOString(),
            nodes: nodesOf(view),
            replicas: replicas.map((replica) => ({
                ...replica,
                nodeId: platformIds.get(replica.nodeId) ?? replica.nodeId,
            })),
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
                        : nodesOf(yield* viewOf(link))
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
            return Effect.gen(function* () {
                // The ADMIN door: `roster.token` is not on the service door, which is what stops a compromised service
                // from issuing itself the swarm's credential.
                const link = (yield* MeshAgent).adminLink()
                if (link === undefined) {
                    return yield* new FleetInvalid({
                        reason: 'This node has no mesh agent admin door, so it cannot issue a join token',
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
                return token
            })
        }
    }
}
