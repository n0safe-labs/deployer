export * from './enrollment'
export * from './admissions'

import {
    meshDescribeAdmissionContract,
    meshIssueAdmissionContract,
    meshListAdmissionsContract,
    meshRevokeAdmissionContract,
} from './admissions'

import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    nodeAgentNodeSchema,
    nodeAgentNodesResultSchema,
    nodeAgentSnapshotQuerySchema,
    nodeAgentSnapshotSchema,
    nodeAgentLookupInputSchema,
    nodeAgentLookupResultSchema,
    nodeAgentJoinTokenInputSchema,
    nodeAgentJoinTokenResultSchema,
    nodeAgentOverlayAdmissionSchema,
    coreEventStreamDefinitionSchema,
    coreSyncedEventEnvelopeSchema,
    meshPingResultSchema,
    meshStreamReplayQuerySchema,
    systemMetricsSnapshotSchema,
    meshNodeConfigSchema,
    meshNodeConfigUpdateInputSchema,
    meshNodeConfigUpdateResultSchema,
    meshNodeConfigTestDbInputSchema,
    meshNodeConfigTestDbResultSchema,
} from '@deployer/contracts-entities'
import {
    meshDomainErrorContracts,
    standard,
    type ComputeInputSchema,
} from '@deployer/orpc-utils'

const meshEventStreamOps = standard.zod(
    coreEventStreamDefinitionSchema,
    'meshEventStream'
)

// Reuse the CANONICAL event-stream list config from the events module — the
// mesh surface exposes the same streams, and re-declaring the config here
// created a structurally-identical but nominally-distinct input type (the
// mesh controller passes `input.query` straight into CoreEventSyncService,
// which expects CoreEventStreamListInput).
import { coreEventStreamListConfigSchemas as meshEventStreamListConfigSchemas } from '../events'

export type MeshEventStreamListInput = ComputeInputSchema<
    typeof meshEventStreamListConfigSchemas
>

const nodeAgentNodeOps = standard.zod(nodeAgentNodeSchema, 'nodeAgentNode')
const nodeAgentNodesOps = standard.zod(
    nodeAgentNodesResultSchema,
    'nodeAgentNodes'
)
const nodeAgentSnapshotOps = standard.zod(
    nodeAgentSnapshotSchema,
    'nodeAgentSnapshot'
)
const nodeAgentLookupOps = standard.zod(
    nodeAgentLookupResultSchema,
    'nodeAgentLookup'
)
const nodeAgentJoinTokenOps = standard.zod(
    nodeAgentJoinTokenResultSchema,
    'nodeAgentJoinToken'
)
const meshSystemMetricsOps = standard.zod(
    systemMetricsSnapshotSchema,
    'meshSystemMetrics'
)
const meshPingOps = standard.zod(meshPingResultSchema, 'meshPing')
const meshEventStreamByIdOps = standard.zod(
    coreEventStreamDefinitionSchema,
    'meshEventStreamById'
)
const meshStreamSubscribeOps = standard.zod(
    coreSyncedEventEnvelopeSchema,
    'meshStreamSubscribe'
)

const meshNodeConfigOps = standard.zod(meshNodeConfigSchema, 'meshNodeConfig')
const meshNodeConfigUpdateOps = standard.zod(
    meshNodeConfigUpdateResultSchema,
    'meshNodeConfigUpdate'
)
const meshNodeConfigTestDbOps = standard.zod(
    meshNodeConfigTestDbResultSchema,
    'meshNodeConfigTestDb'
)

export const meshGetLocalNodeContract = nodeAgentNodeOps
    .list()
    .path('/node/local')
    .input(z.object({}))
    .output(() => nodeAgentNodeSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

/**
 * Public, unauthenticated ping endpoint. The controller implementation
 * MUST NOT require a session or an internal mesh key — this is the
 * only route that lets a brand-new node check that a peer is reachable
 * before it has any credentials.
 *
 * Response shape: { ok: true, version, advertisedHost }
 *
 * See `meshPingResultSchema` for the contract.
 */
export const meshPingContract = meshPingOps
    .list()
    .path('/ping')
    .input(z.object({}))
    .output(meshPingResultSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshGetNodeMetricsContract = meshSystemMetricsOps
    .list()
    .path('/node/metrics')
    .input(z.object({}))
    .output(systemMetricsSnapshotSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshListPeersContract = nodeAgentNodesOps
    .list()
    .path('/peers')
    .input((b) => b.query(nodeAgentSnapshotQuerySchema))
    .output(nodeAgentNodesResultSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshListEventStreamsContract = meshEventStreamOps
    .list(meshEventStreamListConfigSchemas)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshFindEventStreamByIdContract = meshEventStreamByIdOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/streams/${p('id', z.uuid())}`))
    .output(coreEventStreamDefinitionSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshStreamSubscribeContract = meshStreamSubscribeOps
    .list()
    .input((b) =>
        b
            .params((p) => p`/streams/${p('id', z.uuid())}/subscribe`)
            .query(meshStreamReplayQuerySchema)
    )
    .output((b) => b.observable(coreSyncedEventEnvelopeSchema))
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshMembershipSnapshotContract = nodeAgentSnapshotOps
    .list()
    .path('/membership/snapshot')
    .input((b) => b.query(nodeAgentSnapshotQuerySchema))
    .output(nodeAgentSnapshotSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

/** The swarm as the agents report it, sent again whenever it changes. */
export const meshTopologyStreamContract = nodeAgentSnapshotOps
    .list()
    .path('/topology/stream')
    .input((b) => b.query(nodeAgentSnapshotQuerySchema))
    .output((b) => b.observable(nodeAgentSnapshotSchema))
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshLookupResourceContract = nodeAgentLookupOps
    .create()
    .path('/lookup')
    .input((b) => b.body(nodeAgentLookupInputSchema))
    .output(nodeAgentLookupResultSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

/**
 * Issues the token a new node redeems with its own agent (`roster.join`) to join the swarm. The grant above is the
 * enrollment of the setup flow, which this replaces when onboarding moves onto the agent.
 */
export const meshIssueJoinTokenContract = nodeAgentJoinTokenOps
    .create()
    .path('/enrollment/tokens/issue')
    .input((b) => b.body(nodeAgentJoinTokenInputSchema))
    .output(nodeAgentJoinTokenResultSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

// ─── Join token manager ─────────────────────────────────────────────────────
// The agent issues and revokes a token BY VALUE and has no listing of its own.
// This node's API therefore keeps the ledger of what it issued, so a token can
// be listed under an opaque id and revoked without printing the credential a
// second time. `scope` is absent because the agent has no scoped tokens yet: a
// token is swarm-wide until it expires or is revoked.

export const meshJoinTokenSchema = z.object({
    id: z.string().min(1),
    /** Epoch milliseconds; the agent refuses the token after this. */
    expiresAt: z.number().int().nonnegative(),
    status: z.enum(['active', 'expired', 'revoked']),
})
export type MeshJoinToken = z.infer<typeof meshJoinTokenSchema>

export const meshListJoinTokensResultSchema = z.object({
    items: z.array(meshJoinTokenSchema),
})
export type MeshListJoinTokensResult = z.infer<
    typeof meshListJoinTokensResultSchema
>

export const meshRevokeJoinTokenResultSchema = z.object({
    /** False when this node never issued that id: revoked is not claimed for a token it cannot see. */
    revoked: z.boolean(),
})
export type MeshRevokeJoinTokenResult = z.infer<
    typeof meshRevokeJoinTokenResultSchema
>

const meshJoinTokensOps = standard.zod(
    meshListJoinTokensResultSchema,
    'meshJoinTokens'
)
const meshRevokeJoinTokenOps = standard.zod(
    meshRevokeJoinTokenResultSchema,
    'meshRevokeJoinToken'
)

/** Tokens this node issued, newest first. Expired ones are pruned, revoked ones kept for the session. */
export const meshListJoinTokensContract = meshJoinTokensOps
    .list()
    .path('/enrollment/tokens')
    .input(z.object({}))
    .output(meshListJoinTokensResultSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

/** Revoke a token by its opaque id; the agent refuses it from then on. Idempotent. */
export const meshRevokeJoinTokenContract = meshRevokeJoinTokenOps
    .delete()
    .input((b) =>
        b.params((p) => p`/enrollment/tokens/${p('id', z.string().min(1))}`)
    )
    .output(meshRevokeJoinTokenResultSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

const nodeAgentAdmissionOps = standard.zod(
    nodeAgentOverlayAdmissionSchema,
    'meshRetryOverlayAdmission'
)

/**
 * The overlay address admission this node is on now (NET-059), read from the agent's own status. Null with no agent, or
 * when the agent predates the field. Read-only: `retryOverlayAdmission` is the act.
 */
export const meshOverlayAdmissionContract = standard
    .zod(nodeAgentOverlayAdmissionSchema.nullable(), 'meshOverlayAdmission')
    .list()
    .path('/overlay-admission')
    .input(z.object({}))
    .output(nodeAgentOverlayAdmissionSchema.nullable())
    .errors((e) => meshDomainErrorContracts(e))
    .build()

/**
 * Settles this node's overlay address from the salt after the one it holds (NET-059): the operator's response to an
 * address collision the automatic retry could not clear. Answered with the outcome of the new admission; the agent
 * applies it on its next overlay pass. Operator action: `Node.can('operate')`.
 */
export const meshRetryOverlayAdmissionContract = nodeAgentAdmissionOps
    .create()
    .path('/overlay-admission/retry')
    .input((b) => b.body(z.object({})))
    .output(nodeAgentOverlayAdmissionSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshGetNodeConfigContract = meshNodeConfigOps
    .list()
    .path('/node/config')
    .input((b) => b.body(z.object({}).optional()))
    .output(meshNodeConfigSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshUpdateNodeConfigContract = meshNodeConfigUpdateOps
    .create()
    .path('/node/config')
    .input((b) => b.body(meshNodeConfigUpdateInputSchema))
    .output(meshNodeConfigUpdateResultSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshTestNodeConfigDbContract = meshNodeConfigTestDbOps
    .create()
    .path('/node/config/test-db')
    .input((b) => b.body(meshNodeConfigTestDbInputSchema))
    .output(meshNodeConfigTestDbResultSchema)
    .errors((e) => meshDomainErrorContracts(e))
    .build()

export const meshContract = oc
    .meta(openapi({ tags: ['Core Mesh'], prefix: '/mesh' }))
    .router({
        ping: meshPingContract,
        getLocalNode: meshGetLocalNodeContract,
        getNodeMetrics: meshGetNodeMetricsContract,
        listPeers: meshListPeersContract,
        listEventStreams: meshListEventStreamsContract,
        findEventStreamById: meshFindEventStreamByIdContract,
        subscribeEventStream: meshStreamSubscribeContract,
        membershipSnapshot: meshMembershipSnapshotContract,
        streamTopology: meshTopologyStreamContract,
        lookupResource: meshLookupResourceContract,
        issueJoinToken: meshIssueJoinTokenContract,
        listJoinTokens: meshListJoinTokensContract,
        revokeJoinToken: meshRevokeJoinTokenContract,
        overlayAdmission: meshOverlayAdmissionContract,
        retryOverlayAdmission: meshRetryOverlayAdmissionContract,
        issueAdmission: meshIssueAdmissionContract,
        listAdmissions: meshListAdmissionsContract,
        revokeAdmission: meshRevokeAdmissionContract,
        describeAdmission: meshDescribeAdmissionContract,
        getNodeConfig: meshGetNodeConfigContract,
        updateNodeConfig: meshUpdateNodeConfigContract,
        testNodeConfigDb: meshTestNodeConfigDbContract,
    })

export type MeshContract = typeof meshContract
