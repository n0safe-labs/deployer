import { Context, Effect, Option } from 'effect'

import { type MeshCosignOutput } from '@deployer/node-agent-contracts'

import { NodeAgents } from '../node-agents/node-agents.service'
import { RosterAuthority } from '../roster-authority.service'
import { GossipSettings } from '../roster-gossip/roster-gossip.service'

import type { AgentLinkFactory } from '../agent-link-factory.service'
import type { AgentStore } from '../../../../local/agent-store/agent-store'

const COSIGN_PATH = ['roster', 'cosign']
/** A quorum is a handful of members; asking more than this would turn one revoke into a broadcast. */
const MAX_COSIGN_ATTEMPTS = 16

export type QuorumOutcome = {
    /** Distinct capable members that agreed, the initiator first. */
    readonly approved: readonly string[]
    readonly required: number
    readonly reached: boolean
}

export type RosterQuorumShape = {
    /** Asks other capable members whether they agree with `actor` revoking `subject`, bounded by the policy's quorum. */
    readonly collect: (
        actor: string,
        subject: string
    ) => Effect.Effect<
        QuorumOutcome,
        never,
        | RosterAuthority
        | NodeAgents
        | AgentStore
        | AgentLinkFactory
        | GossipSettings
    >
}

/**
 * Collects k-of-n agreement for a catastrophic roster operation over the mesh (IDEA-004).
 *
 * The initiator is one approval when its own policy allows the revoke; the rest are asked in node-id order and only
 * distinct approvers count. A peer that is down, late, or says no simply does not approve. There is no coordinator and
 * no round: the answer is the set of members that answered yes before the bound was reached.
 *
 * Limitation, stated plainly: a cosign travels on the shared-credential mesh link, so it proves "a member of this swarm
 * said yes", not which member cryptographically. Per-member signing (NET-076, IDEA-014) replaces this without changing
 * the shape.
 */
export class RosterQuorum extends Context.Service<
    RosterQuorum,
    RosterQuorumShape
>()('node-agent/RosterQuorum') {
    static readonly live = class RosterQuorumImpl implements RosterQuorumShape {
        collect(actor: string, subject: string) {
            return Effect.gen(function* () {
                const authority = yield* RosterAuthority
                const agents = yield* NodeAgents
                const settings = yield* GossipSettings

                if (!(yield* authority.mayInitiateRevoke(actor, subject))) {
                    return { approved: [], required: 1, reached: false }
                }
                const required = yield* authority.revokeQuorum(subject)
                const approved: string[] = [actor]
                if (approved.length >= required) {
                    return { approved, required, reached: true }
                }

                const candidates = [...(yield* agents.known())]
                    .filter(
                        (agent) =>
                            agent.nodeId !== actor && agent.nodeId !== subject
                    )
                    .sort((left, right) =>
                        left.nodeId.localeCompare(right.nodeId)
                    )
                    .slice(0, MAX_COSIGN_ATTEMPTS)

                for (const candidate of candidates) {
                    const link = yield* agents
                        .linkTo(candidate.nodeId)
                        .pipe(Effect.option)
                    if (Option.isNone(link)) continue
                    const answer = yield* Effect.tryPromise({
                        try: () =>
                            link.value.call(
                                COSIGN_PATH,
                                {
                                    action: 'revoke',
                                    subject,
                                    requestedBy: actor,
                                },
                                { context: {} }
                            ) as Promise<MeshCosignOutput>,
                        catch: (error) => new Error(String(error)),
                    }).pipe(
                        Effect.timeout(settings.callTimeoutMs),
                        Effect.option
                    )
                    if (Option.isNone(answer)) continue
                    if (
                        answer.value.approve &&
                        answer.value.nodeId === candidate.nodeId
                    ) {
                        approved.push(candidate.nodeId)
                        if (approved.length >= required) break
                    }
                }

                return {
                    approved,
                    required,
                    reached: approved.length >= required,
                }
            })
        }
    }
}
