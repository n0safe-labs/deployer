import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import {
    joinAdmissionResultSchema,
    joinTokenFaultSchema,
    type JoinAdmissionResult,
} from '@deployer/node-agent-contracts'

import { nodeAgentLog } from '@/observability/log'

import {
    AgentStore,
    type AgentStoreError,
} from '../../../../local/agent-store/agent-store'
import {
    decodeJoinToken,
    hasJoinTokenSignature,
    joinAdmissionUrl,
    JOIN_TOKEN_MAX_TTL_MS,
    readJoinTokenClaims,
    signJoinToken,
    verifyJoinToken,
} from '../../../../local/join-token/join-token'
import {
    SwarmCredential,
    type SwarmCredentialShape,
} from '../../../../local/swarm-credential/swarm-credential'
import { WireguardTick } from '../../../../network/wireguard-tick/wireguard-tick.service'
import { MeshJoinRejected } from '../../mesh.errors'
import { DEFAULT_OPERATOR_SCOPE, normalizeScope } from '../../rules/admission'

import { MeshClock } from '../mesh-clock.service'
import { NodeIdentity } from '../node-identity.service'
import {
    AdvertisedAddress,
    GossipSettings,
    RosterGossip,
} from '../roster-gossip/roster-gossip.service'

import type { AgentLinkFactory } from '../agent-link-factory.service'
import type { MeshDirectory } from '../directory/directory.service'
import type { NodeAgents } from '../node-agents/node-agents.service'
import type { PendingSeeds } from '../pending-seeds.service'
import type { RosterAuthority } from '../roster-authority.service'
import type { GossipDeps } from '../roster-gossip/roster-gossip.service'
import type { NodeLabels } from '../../../node/services/node-labels/node-labels.service'
import type { MeshDirectoryRepository } from '../../repositories/directory.repository'

type Deps =
    | AgentStore
    | SwarmCredential
    | MeshClock
    | AdvertisedAddress
    | RosterGossip
    | GossipSettings
    | PendingSeeds
    | MeshDirectory
    | NodeAgents
    | NodeIdentity
    | AgentLinkFactory
    | MeshDirectoryRepository
    | NodeLabels
    | RosterAuthority
    | WireguardTick
    | GossipDeps

/** What an issue selects: how long the admission is, what kind of member it makes and what an operator may reach. */
export type IssueAdmissionInput = {
    readonly ttlMs: number
    /** The node the token is bound to, when the issuer knows it (`roster.token` does). */
    readonly nodeId?: string
    readonly kind?: 'node' | 'operator'
    readonly scope?: readonly string[]
}

export type JoinTokensShape = {
    /**
     * A token a new node redeems to join this agent's swarm. A standalone agent becomes the first node of a new swarm by
     * issuing one: its own credential becomes the swarm's, under a fresh swarm id. A plain number is the TTL of a node
     * admission, which is what older callers pass.
     */
    readonly issue: (
        input: number | IssueAdmissionInput
    ) => Effect.Effect<
        { readonly token: string; readonly expiresAt: number },
        AgentStoreError,
        Deps
    >
    /** Whether `token` was issued by this agent's swarm and is still good. Never reveals the credential. */
    readonly check: (
        token: string
    ) => Effect.Effect<boolean, never, SwarmCredential | MeshClock | AgentStore>
    /** What a token would admit, without consuming it and without revealing the credential. */
    readonly describe: (token: string) => Effect.Effect<
        {
            readonly admission: {
                readonly kind: 'node' | 'operator'
                readonly scope: string[]
                readonly expiresAt: number
                readonly issuer: string
            } | null
            readonly address: string | null
        },
        never,
        SwarmCredential | MeshClock | AgentStore
    >
    /**
     * Joins the swarm a token names: adopts its credential, remembers its seed so the node rejoins after a restart, and
     * gossips with it at once. The credential is installed before the first connection, so that connection already
     * carries it.
     */
    readonly redeem: (token: string) => Effect.Effect<
        {
            readonly reached: boolean
            readonly learned: boolean
            readonly swarmId: string
        },
        MeshJoinRejected | AgentStoreError,
        Deps
    >
    /**
     * Accepts a token on behalf of the swarm and hands the credential over once (F-10). Served on the agent's plain HTTP
     * surface, because a node that holds no credential cannot open the peer websocket: the token is the authentication.
     */
    readonly admit: (input: {
        readonly token: string
        readonly nodeId: string
    }) => Effect.Effect<
        JoinAdmissionResult,
        MeshJoinRejected | AgentStoreError,
        SwarmCredential | MeshClock | AgentStore
    >
    /** Revokes a token before it expires: the operator has the token, so the token itself is the proof. */
    readonly revoke: (
        token: string
    ) => Effect.Effect<
        { readonly revoked: boolean },
        MeshJoinRejected | AgentStoreError,
        SwarmCredential | MeshClock | AgentStore
    >
}

/** The secrets a token may have been signed with: the one in force, and the one a rotation still honours. */
const signingSecrets = (
    credential: SwarmCredentialShape,
    now: number
): readonly string[] => {
    const previous = credential.previous()
    return previous !== null && now < credential.validUntil()
        ? [credential.current(), previous]
        : [credential.current()]
}

/** How long a joiner waits for the issuer to hand the credential over: the same bound as any agent-to-agent call. */
const ADMISSION_TIMEOUT_MS = 5_000

/** The slice of `fetch` this service drives; a spec can pass a narrower mock. */
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/**
 * Redeems a token over the issuer's HTTP surface (F-10): the token carries no secret, so the credential is handed over
 * once, by the member that accepted it. A refusal comes back as the fault union, not as a message.
 */
const fetchCredential = (
    fetchImpl: FetchLike,
    address: string,
    token: string,
    nodeId: string
): Effect.Effect<JoinAdmissionResult, MeshJoinRejected> =>
    Effect.tryPromise({
        try: async () => {
            const response = await fetchImpl(joinAdmissionUrl(address), {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ token, nodeId }),
                signal: AbortSignal.timeout(ADMISSION_TIMEOUT_MS),
            })
            const body: unknown = await response.json().catch(() => null)
            if (!response.ok) {
                const reason =
                    typeof body === 'object' &&
                    body !== null &&
                    'reason' in body &&
                    typeof body.reason === 'string'
                        ? body.reason
                        : 'unreachable'
                const fault = joinTokenFaultSchema.safeParse(reason)
                throw new MeshJoinRejected({
                    reason: fault.success ? fault.data : 'unreachable',
                })
            }
            return joinAdmissionResultSchema.parse(body)
        },
        catch: (error) =>
            error instanceof MeshJoinRejected
                ? error
                : new MeshJoinRejected({ reason: 'unreachable' }),
    })

export class JoinTokens extends Context.Service<JoinTokens, JoinTokensShape>()(
    'node-agent/JoinTokens'
) {
    static readonly live = class JoinTokensImpl implements JoinTokensShape {
        /**
         * `fetchImpl` exists so a spec can drive the one exchange that leaves this agent without a network: production
         * never passes it.
         */
        constructor(private readonly fetchImpl: FetchLike = fetch) {}

        issue(input: number | IssueAdmissionInput) {
            return Effect.gen(function* () {
                const credential = yield* SwarmCredential
                const clock = yield* MeshClock
                const advertised = yield* AdvertisedAddress
                const self = yield* NodeIdentity

                const requested =
                    typeof input === 'number' ? input : input.ttlMs
                // The contract already caps this; clamping here too means a caller that bypasses it (a test, a future
                // CLI) cannot mint a grant that outlives the policy.
                const ttlMs = Math.min(
                    Math.max(Math.trunc(requested), 1_000),
                    JOIN_TOKEN_MAX_TTL_MS
                )
                const kind =
                    typeof input === 'number' ? 'node' : (input.kind ?? 'node')
                const scope =
                    kind === 'operator'
                        ? normalizeScope(
                              typeof input === 'number' ||
                                  input.scope === undefined ||
                                  input.scope.length === 0
                                  ? DEFAULT_OPERATOR_SCOPE
                                  : input.scope
                          )
                        : []

                let swarmId = credential.swarmId()
                if (swarmId === null) {
                    swarmId = `swarm-${randomUUID()}`
                    yield* credential.install(credential.current(), swarmId)
                }
                const issuedAt = clock.now()
                const expiresAt = issuedAt + ttlMs
                // Bounded: a refusal only has to outlive the token it names, and nothing else sweeps them.
                yield* (yield* AgentStore)
                    .pruneJoinTokenRejections(issuedAt)
                    .pipe(Effect.catch(() => Effect.void))
                return {
                    token: signJoinToken(
                        {
                            jti: randomUUID(),
                            address: advertised.address,
                            swarmId,
                            nodeId:
                                typeof input === 'number'
                                    ? null
                                    : (input.nodeId ?? null),
                            issuedAt,
                            expiresAt,
                            kind,
                            scope: [...scope],
                            issuer: self.nodeId,
                        },
                        credential.current()
                    ),
                    expiresAt,
                }
            })
        }

        check(encoded: string) {
            return Effect.gen(function* () {
                const credential = yield* SwarmCredential
                const clock = yield* MeshClock
                const store = yield* AgentStore
                const now = clock.now()
                const verified = verifyJoinToken(
                    encoded,
                    signingSecrets(credential, now),
                    now
                )
                if (
                    !verified.ok ||
                    verified.claims.swarmId !== credential.swarmId()
                )
                    return false

                // Fail closed: if the refusal list cannot be read, a token is not accepted.
                const refused = yield* store
                    .joinTokenRejection(verified.claims.jti, now)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                nodeAgentLog.warn(
                                    `could not read the refused-token list: ${error.operation}`
                                )
                                return 'revoked' as const
                            })
                        )
                    )
                // A token that was already redeemed still answers `true`: the fleet vouches for a node before AND after
                // its join, and a redemption — never this question — is what spends it.
                return refused !== 'revoked'
            })
        }

        describe(encoded: string) {
            return Effect.gen(function* () {
                const credential = yield* SwarmCredential
                const clock = yield* MeshClock
                const store = yield* AgentStore
                const now = clock.now()
                const verified = verifyJoinToken(
                    encoded,
                    signingSecrets(credential, now),
                    now
                )
                if (
                    !verified.ok ||
                    verified.claims.swarmId !== credential.swarmId()
                ) {
                    return { admission: null, address: null }
                }
                // A spent or revoked token admits nothing, so it describes nothing either.
                const refused = yield* store
                    .joinTokenRejection(verified.claims.jti, now)
                    .pipe(
                        Effect.catch(() => Effect.succeed('revoked' as const))
                    )
                if (refused !== undefined) {
                    return { admission: null, address: null }
                }
                return {
                    admission: {
                        kind: verified.claims.kind,
                        scope: [...verified.claims.scope],
                        expiresAt: verified.claims.expiresAt,
                        issuer: verified.claims.issuer,
                    },
                    address: verified.claims.address,
                }
            })
        }

        /**
         * The accepting side: verify with the credential this member holds, refuse a replay, then hand it over exactly
         * once. The redemption is recorded before the response is written, so a crash cannot make the token spendable
         * again.
         */
        admit(input: { readonly token: string; readonly nodeId: string }) {
            return Effect.gen(function* () {
                const credential = yield* SwarmCredential
                const clock = yield* MeshClock
                const store = yield* AgentStore
                const now = clock.now()
                const verified = verifyJoinToken(
                    input.token,
                    signingSecrets(credential, now),
                    now
                )
                if (!verified.ok) {
                    return yield* new MeshJoinRejected({
                        reason: verified.reason,
                    })
                }
                const claims = verified.claims
                if (claims.swarmId !== credential.swarmId()) {
                    return yield* new MeshJoinRejected({
                        reason: 'wrong-swarm',
                    })
                }
                if (claims.nodeId !== null && claims.nodeId !== input.nodeId) {
                    return yield* new MeshJoinRejected({
                        reason: 'wrong-node',
                    })
                }
                // F-11: a member this node has cut off gets no credential, whatever token it was handed.
                const blocked = yield* store.blockedNodes()
                if (blocked.includes(input.nodeId)) {
                    return yield* new MeshJoinRejected({ reason: 'blocked' })
                }
                const refused = yield* store.joinTokenRejection(claims.jti, now)
                if (refused !== undefined) {
                    return yield* new MeshJoinRejected({ reason: refused })
                }
                const fresh = yield* store.rejectJoinToken({
                    jti: claims.jti,
                    kind: 'used',
                    expiresAt: claims.expiresAt,
                })
                // Lost the race with another redemption of the same token: the row exists, this one did not write it.
                if (!fresh) {
                    return yield* new MeshJoinRejected({ reason: 'used' })
                }
                return {
                    secret: credential.current(),
                    swarmId: claims.swarmId,
                    validUntil: credential.validUntil(),
                    epoch: credential.epoch(),
                } satisfies JoinAdmissionResult
            })
        }

        redeem(encoded: string) {
            const fetchImpl = this.fetchImpl
            return Effect.gen(function* () {
                const clock = yield* MeshClock
                const decoded = decodeJoinToken(encoded, clock.now())
                if (!decoded.ok) {
                    return yield* new MeshJoinRejected({
                        reason: decoded.reason,
                    })
                }

                const claims = decoded.claims
                const credential = yield* SwarmCredential
                const store = yield* AgentStore
                const self = yield* NodeIdentity

                const refused = yield* store.joinTokenRejection(
                    claims.jti,
                    clock.now()
                )
                if (refused !== undefined) {
                    return yield* new MeshJoinRejected({ reason: refused })
                }
                // F-10: a token issued for a node only admits that node.
                if (claims.nodeId !== null && claims.nodeId !== self.nodeId) {
                    return yield* new MeshJoinRejected({ reason: 'wrong-node' })
                }

                // F-11: a member the swarm blocked cannot re-join until an unblock reaches it, whatever token it was
                // handed. The block is applied locally by gossip, so this holds across a restart and a fresh token.
                const blocked = yield* store.blockedNodes()
                if (blocked.includes(self.nodeId)) {
                    return yield* new MeshJoinRejected({ reason: 'blocked' })
                }

                const secret = yield* fetchCredential(
                    fetchImpl,
                    claims.address,
                    encoded,
                    self.nodeId
                )
                if (secret.swarmId !== claims.swarmId) {
                    return yield* new MeshJoinRejected({
                        reason: 'wrong-swarm',
                    })
                }
                yield* credential.install(secret.secret, secret.swarmId)
                yield* store.addSeed(claims.address)
                // NET-075: the admission this node now holds, published in every gossip view.
                yield* store.putAdmission({
                    nodeId: self.nodeId,
                    kind: claims.kind,
                    scope: [...claims.scope],
                    issuedAt: clock.now(),
                    expiresAt: claims.expiresAt,
                    issuer: claims.issuer,
                })
                const result = yield* (yield* RosterGossip).join(claims.address)
                // NET-059: the swarm is known now, so settle this node's overlay address here instead of waiting for the
                // next pass; a collision is retried against the members just learned. A store failure must not fail the
                // join — the pass retries, and `node.status` reports what the last admission came to.
                yield* (yield* WireguardTick)
                    .admit()
                    .pipe(Effect.catch(() => Effect.void))
                return {
                    reached: result.reached,
                    learned: result.learned,
                    swarmId: claims.swarmId,
                }
            })
        }

        revoke(encoded: string) {
            return Effect.gen(function* () {
                const credential = yield* SwarmCredential
                const clock = yield* MeshClock
                const store = yield* AgentStore
                const now = clock.now()
                const claims = readJoinTokenClaims(encoded)
                if (claims === null) {
                    return yield* new MeshJoinRejected({
                        reason: 'malformed',
                    })
                }
                // Only the swarm that signed it may revoke it, and the token is the operator's proof either way.
                if (
                    !hasJoinTokenSignature(
                        encoded,
                        signingSecrets(credential, now)
                    )
                ) {
                    return yield* new MeshJoinRejected({
                        reason: 'bad-signature',
                    })
                }
                yield* store.rejectJoinToken({
                    jti: claims.jti,
                    kind: 'revoked',
                    expiresAt: claims.expiresAt,
                })
                return { revoked: true }
            })
        }
    }
}
