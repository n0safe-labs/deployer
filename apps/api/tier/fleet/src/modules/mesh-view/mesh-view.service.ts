import { randomUUID } from 'node:crypto'

import { Context, Effect, Schedule, Stream } from 'effect'
import z from 'zod/v4'

import { domainError } from '@n0safe-labs/effect-core'

import {
    nodeAgentLookupResultSchema,
    nodeAgentOverlayAdmissionSchema,
    nodeAgentReplicaSchema,
    type NodeAgentJoinTokenInput,
    type NodeAgentJoinTokenResult,
    nodeAgentJoinTokenResultSchema,
    type NodeAgentLookupInput,
    type NodeAgentLookupResult,
    type NodeAgentNode,
    type NodeAgentNodesResult,
    type NodeAgentOverlayAdmission,
    type NodeAgentScope,
    type NodeAgentScopeMode,
    type NodeAgentSnapshot,
} from '@deployer/contracts-entities'
import {
    meshAdmissionsListOutput,
    meshDescribeAdmissionOutput,
    meshRevokeAdmissionOutput,
    type MeshAdmissionsListOutput,
    type MeshDescribeAdmissionInput,
    type MeshDescribeAdmissionOutput,
    type MeshIssueAdmissionInput,
    type MeshIssueAdmissionOutput,
    type MeshJoinToken,
    type MeshListJoinTokensResult,
    type MeshRevokeAdmissionInput,
    type MeshRevokeAdmissionOutput,
    type MeshRevokeJoinTokenResult,
} from '@deployer/fleet-contracts'
import { AGENT_VERSION_LABEL, NODE_ID_LABEL } from '@deployer/mesh-client'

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

/** The build a member reports, or `''` for a node whose API has not published it yet. */
const agentVersionOf = (agent: {
    readonly labels: Readonly<Record<string, string>>
}): string => agent.labels[AGENT_VERSION_LABEL] ?? ''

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
/** The slice of `node.status` an admission read needs: older agents omit the field, which is "not reported". */
const statusAdmissionSchema = z.object({
    overlayAdmission: nodeAgentOverlayAdmissionSchema.nullable().default(null),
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

const nodesOf = ({ self, agents }: AgentView): NodeAgentNode[] =>
    [
        {
            nodeId: platformNodeIdOf(self),
            address: self.address,
            local: true,
            isSelf: true,
            version: agentVersionOf(self),
        },
        ...agents.map((agent) => ({
            nodeId: platformNodeIdOf(agent),
            address: agent.address,
            local: false,
            isSelf: false,
            version: agentVersionOf(agent),
        })),
    ].sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0))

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

/** The node ids a caller selected; empty means the whole mesh. */
type MeshScopeInput = { readonly nodeIds?: readonly string[] }

/** The filter a node list or snapshot applies: the selected ids, sorted and de-duplicated. */
const selectedIdsOf = (input?: MeshScopeInput): string[] =>
    [
        ...new Set((input?.nodeIds ?? []).filter((nodeId) => nodeId !== '')),
    ].sort()

const matchesSelection = (
    nodeId: string,
    selected: readonly string[]
): boolean => selected.length === 0 || selected.includes(nodeId)

/**
 * What a payload was scoped to: the mode, the ids it covers, and whether any requested node is missing.
 *
 * `nodes` is always the FULL set the agent reported, so `partial` can tell "no such node" from "filtered out".
 */
const scopeOf = (params: {
    readonly nodes: readonly NodeAgentNode[]
    readonly selected: readonly string[]
    readonly selfNodeId: string | null
    readonly agentAvailable: boolean
    readonly observedAt: string
}): NodeAgentScope => {
    const mode: NodeAgentScopeMode = !params.agentAvailable
        ? 'local'
        : params.selected.length > 0
          ? 'selected'
          : 'all'
    const present = new Set(params.nodes.map((node) => node.nodeId))
    return {
        mode,
        nodeIds:
            params.selected.length > 0
                ? [...params.selected]
                : params.nodes.map((node) => node.nodeId),
        selfNodeId: params.selfNodeId,
        partial:
            !params.agentAvailable ||
            params.selected.some((nodeId) => !present.has(nodeId)),
        observedAt: params.observedAt,
    }
}

const localNodeWith = (agent: MeshAgentShape) =>
    Effect.gen(function* () {
        const link = agent.link()
        if (link === undefined) {
            return {
                nodeId: (yield* agent.standalone()).nodeId,
                address: '',
                local: true,
                isSelf: true,
                version: '',
            } satisfies NodeAgentNode
        }
        const { self } = yield* viewOf(link)
        return {
            nodeId: platformNodeIdOf(self),
            address: self.address,
            local: true,
            isSelf: true,
            version: agentVersionOf(self),
        } satisfies NodeAgentNode
    })

/** A snapshot that says the agent did not answer, instead of an empty one that looks like an empty mesh. */
const unavailableSnapshot = (
    error: unknown,
    input?: MeshScopeInput
): NodeAgentSnapshot => {
    const generatedAt = new Date().toISOString()
    return {
        generatedAt,
        nodes: [],
        replicas: [],
        available: false,
        error:
            error instanceof MeshAgentCallFailed
                ? `The mesh agent did not give a usable answer for ${error.path}`
                : 'The mesh agent did not answer',
        scope: scopeOf({
            nodes: [],
            selected: selectedIdsOf(input),
            selfNodeId: null,
            agentAvailable: false,
            observedAt: generatedAt,
        }),
    }
}

const snapshotWith = (agent: MeshAgentShape, input?: MeshScopeInput) =>
    Effect.gen(function* () {
        const link = agent.link()
        if (link === undefined) {
            const node = yield* localNodeWith(agent)
            const generatedAt = new Date().toISOString()
            const selected = selectedIdsOf(input)
            return {
                generatedAt,
                nodes: matchesSelection(node.nodeId, selected) ? [node] : [],
                replicas: [],
                available: false,
                error: 'This node has no mesh agent, so it knows only itself',
                scope: scopeOf({
                    nodes: [node],
                    selected,
                    selfNodeId: node.nodeId,
                    agentAvailable: false,
                    observedAt: generatedAt,
                }),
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
        const generatedAt = new Date().toISOString()
        // A replica names the node it runs on, and the snapshot's nodes carry the platform id: the two must agree.
        const platformIds = platformIdsOf(view)
        const nodes = nodesOf(view)
        const selected = selectedIdsOf(input)
        return {
            generatedAt,
            nodes: nodes.filter((node) =>
                matchesSelection(node.nodeId, selected)
            ),
            replicas: replicas
                .map((replica) => ({
                    ...replica,
                    nodeId: platformIds.get(replica.nodeId) ?? replica.nodeId,
                }))
                .filter((replica) =>
                    matchesSelection(replica.nodeId, selected)
                ),
            available: true,
            error: null,
            scope: scopeOf({
                nodes,
                selected,
                selfNodeId: platformNodeIdOf(view.self),
                agentAvailable: true,
                observedAt: generatedAt,
            }),
        } satisfies NodeAgentSnapshot
    })

export type MeshViewShape = {
    readonly localNode: () => Effect.Effect<
        NodeAgentNode,
        MeshAgentCallFailed,
        MeshAgent
    >
    readonly peers: (
        input?: MeshScopeInput
    ) => Effect.Effect<NodeAgentNodesResult, MeshAgentCallFailed, MeshAgent>
    readonly snapshot: (
        input?: MeshScopeInput
    ) => Effect.Effect<NodeAgentSnapshot, MeshAgentCallFailed, MeshAgent>
    /** The swarm now, and again each time it differs from what was last sent. */
    readonly topology: (
        input?: MeshScopeInput,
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
    /**
     * The overlay address admission this node is on now (NET-059), read from `node.status`. Null when the node has no
     * agent or the agent predates the field.
     */
    readonly overlayAdmission: () => Effect.Effect<
        NodeAgentOverlayAdmission | null,
        MeshAgentCallFailed,
        MeshAgent
    >
    /**
     * Settles this node's overlay address again from the next salt (NET-059). An operator act: it moves the node's own
     * address, so it goes over the admin door like issuing a token.
     */
    readonly retryOverlayAdmission: () => Effect.Effect<
        NodeAgentOverlayAdmission,
        FleetInvalid | MeshAgentCallFailed,
        MeshAgent
    >
    /** Issues an operator admission (NET-075): a time-boxed, scoped guest token. Admin door, like a join token. */
    readonly issueAdmission: (
        input: MeshIssueAdmissionInput
    ) => Effect.Effect<
        MeshIssueAdmissionOutput,
        FleetInvalid | MeshAgentCallFailed,
        MeshAgent
    >
    /** Every admission this node's agent knows of, with the admissions audit trail. */
    readonly listAdmissions: () => Effect.Effect<
        MeshAdmissionsListOutput,
        MeshAgentCallFailed,
        MeshAgent
    >
    /** Ends an admission now: the member is blocked swarm-wide, not merely dropped on this node. */
    readonly revokeAdmission: (
        input: MeshRevokeAdmissionInput
    ) => Effect.Effect<
        MeshRevokeAdmissionOutput,
        FleetInvalid | MeshAgentCallFailed,
        MeshAgent
    >
    /** What a token would admit, for a laptop that has not joined yet. Null when the token is not this swarm's. */
    readonly describeAdmission: (
        input: MeshDescribeAdmissionInput
    ) => Effect.Effect<MeshDescribeAdmissionOutput, never, MeshAgent>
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
        private readonly issued = new Map<string, IssuedToken>()

        localNode(): ReturnType<MeshViewShape['localNode']> {
            return Effect.gen(function* () {
                return yield* localNodeWith(yield* MeshAgent)
            })
        }

        peers(input?: MeshScopeInput): ReturnType<MeshViewShape['peers']> {
            return Effect.gen(function* () {
                const agent = yield* MeshAgent
                const link = agent.link()
                const observedAt = new Date().toISOString()
                if (link === undefined) {
                    const self = yield* localNodeWith(agent)
                    const selected = selectedIdsOf(input)
                    return {
                        items: [self].filter((node) =>
                            matchesSelection(node.nodeId, selected)
                        ),
                        scope: scopeOf({
                            nodes: [self],
                            selected,
                            selfNodeId: self.nodeId,
                            agentAvailable: false,
                            observedAt,
                        }),
                    } satisfies NodeAgentNodesResult
                }
                const view = yield* viewOf(link)
                const nodes = nodesOf(view)
                const selected = selectedIdsOf(input)
                return {
                    items: nodes.filter((node) =>
                        matchesSelection(node.nodeId, selected)
                    ),
                    scope: scopeOf({
                        nodes,
                        selected,
                        selfNodeId: platformNodeIdOf(view.self),
                        agentAvailable: true,
                        observedAt,
                    }),
                } satisfies NodeAgentNodesResult
            })
        }

        snapshot(
            input?: MeshScopeInput
        ): ReturnType<MeshViewShape['snapshot']> {
            return Effect.gen(function* () {
                return yield* snapshotWith(yield* MeshAgent, input)
            })
        }

        topology(
            input?: MeshScopeInput,
            pollMs: number = TOPOLOGY_POLL_MS
        ): ReturnType<MeshViewShape['topology']> {
            return Effect.gen(function* () {
                const agent = yield* MeshAgent

                // A fingerprint dedupe belongs on the STREAM, not in a subscriber callback: the previous
                // shape kept `last` in a closure that outlived the fiber, and swallowed every failure
                // silently. Here the schedule owns the cadence and the comparison is a stream operator.
                let last = ''
                const polled = Stream.fromEffectSchedule(
                    // An unreachable agent is a state the dashboard must see: emit an unavailable snapshot rather than
                    // dropping the tick, so the view can say "agent unreachable" instead of showing stale nodes.
                    snapshotWith(agent, input).pipe(
                        Effect.catch((error) =>
                            Effect.succeed(unavailableSnapshot(error, input))
                        )
                    ),
                    Schedule.spaced(pollMs)
                ).pipe(
                    Stream.filter((current) => {
                        const fingerprint = JSON.stringify({
                            nodes: current.nodes,
                            replicas: current.replicas,
                            available: current.available,
                            error: current.error,
                        })
                        if (fingerprint === last) return false
                        last = fingerprint
                        return true
                    })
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
            const issued = this.issued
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
                    .sort((a, b) => b.issuedAt - a.issuedAt)
                    .map((entry): MeshJoinToken => ({
                        id: entry.id,
                        expiresAt: entry.expiresAt,
                        status: tokenStatus(entry, now),
                    }))
                return { items } satisfies MeshListJoinTokensResult
            })
        }

        revokeJoinToken(
            id: string
        ): ReturnType<MeshViewShape['revokeJoinToken']> {
            const issued = this.issued
            return Effect.gen(function* () {
                const entry = issued.get(id)
                // Revoking what this node never issued is not a failure it can rule on.
                if (entry === undefined) {
                    return {
                        revoked: false,
                    } satisfies MeshRevokeJoinTokenResult
                }
                if (entry.revoked) {
                    return { revoked: true } satisfies MeshRevokeJoinTokenResult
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
                return { revoked: true } satisfies MeshRevokeJoinTokenResult
            })
        }

        overlayAdmission(): ReturnType<MeshViewShape['overlayAdmission']> {
            return Effect.gen(function* () {
                const link = (yield* MeshAgent).link()
                // No agent is no admission to report, not a failure: the node is a swarm of one.
                if (link === undefined) return null
                const status = yield* ask(
                    link,
                    ['node', 'status'],
                    {},
                    statusAdmissionSchema
                ).pipe(
                    Effect.mapError((error) =>
                        asCallFailure(error, 'node.status')
                    )
                )
                return status.overlayAdmission
            })
        }

        retryOverlayAdmission(): ReturnType<
            MeshViewShape['retryOverlayAdmission']
        > {
            return Effect.gen(function* () {
                // The ADMIN door: moving this node's own address is an operator act, not something every service on the
                // node may do (the service door does not carry `node.retryOverlayAdmission`).
                const link = (yield* MeshAgent).adminLink()
                if (link === undefined) {
                    return yield* new FleetInvalid({
                        reason: 'This node has no mesh agent admin door, so it cannot retry its overlay admission',
                    })
                }
                return yield* ask(
                    link,
                    ['node', 'retryOverlayAdmission'],
                    {},
                    nodeAgentOverlayAdmissionSchema
                ).pipe(
                    Effect.mapError((error) =>
                        asCallFailure(error, 'node.retryOverlayAdmission')
                    )
                )
            })
        }

        issueAdmission(
            input: MeshIssueAdmissionInput
        ): ReturnType<MeshViewShape['issueAdmission']> {
            return Effect.gen(function* () {
                const link = (yield* MeshAgent).adminLink()
                if (link === undefined) {
                    return yield* new FleetInvalid({
                        reason: 'This node has no mesh agent admin door, so it cannot issue an admission',
                    })
                }
                return yield* ask(
                    link,
                    ['roster', 'token'],
                    {
                        ttlMs: input.ttlMs,
                        nodeId: input.nodeId,
                        kind: 'operator',
                        scope: input.scope,
                    },
                    nodeAgentJoinTokenResultSchema
                ).pipe(
                    Effect.mapError((error) =>
                        asCallFailure(error, 'roster.token')
                    )
                )
            })
        }

        listAdmissions(): ReturnType<MeshViewShape['listAdmissions']> {
            return Effect.gen(function* () {
                const link = (yield* MeshAgent).adminLink()
                if (link === undefined) {
                    return {
                        admissions: [],
                        events: [],
                    } satisfies MeshAdmissionsListOutput
                }
                return yield* ask(
                    link,
                    ['roster', 'admissions'],
                    {},
                    meshAdmissionsListOutput
                ).pipe(
                    Effect.mapError((error) =>
                        asCallFailure(error, 'roster.admissions')
                    )
                )
            })
        }

        revokeAdmission(
            input: MeshRevokeAdmissionInput
        ): ReturnType<MeshViewShape['revokeAdmission']> {
            return Effect.gen(function* () {
                const link = (yield* MeshAgent).adminLink()
                if (link === undefined) {
                    return yield* new FleetInvalid({
                        reason: 'This node has no mesh agent admin door, so it cannot revoke an admission',
                    })
                }
                return yield* ask(
                    link,
                    ['roster', 'block'],
                    { nodeId: input.nodeId },
                    meshRevokeAdmissionOutput
                ).pipe(
                    Effect.mapError((error) =>
                        asCallFailure(error, 'roster.block')
                    )
                )
            })
        }

        describeAdmission(
            input: MeshDescribeAdmissionInput
        ): ReturnType<MeshViewShape['describeAdmission']> {
            return Effect.gen(function* () {
                const link = (yield* MeshAgent).adminLink()
                if (link === undefined) {
                    return {
                        admission: null,
                        address: null,
                    } satisfies MeshDescribeAdmissionOutput
                }
                // A token this swarm did not issue is an answer ("nothing"), not a failure: the caller is a laptop with
                // no session, and a broken call would only tell it the API is down.
                return yield* ask(
                    link,
                    ['roster', 'describeAdmission'],
                    { token: input.token },
                    meshDescribeAdmissionOutput
                ).pipe(
                    Effect.catch(() =>
                        Effect.succeed({
                            admission: null,
                            address: null,
                        } satisfies MeshDescribeAdmissionOutput)
                    )
                )
            })
        }
    }
}
