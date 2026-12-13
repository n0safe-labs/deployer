import { Context, Effect } from 'effect'

import { nodeAgentLog } from '@/observability/log'

import { AgentStore } from '../../../local/agent-store/agent-store'
import {
    ROSTER_AUTHORITY_SETTING,
    type RosterAuthorityState,
    cosignVerdict,
    mayInitiateRevoke,
    mayWriteSetting,
    parseRosterAuthority,
    revocationQuorum,
} from '../rules/roster-authority/roster-authority'

export type RosterAuthorityShape = {
    /** The policy on this node. A store that cannot be read is `invalid`, so a write is refused rather than guessed. */
    readonly state: () => Effect.Effect<RosterAuthorityState, never, AgentStore>
    /** Whether `nodeId` may write the replicated setting `key`. */
    readonly mayWrite: (
        nodeId: string,
        key: string
    ) => Effect.Effect<boolean, never, AgentStore>
    /** Whether `actor` may start a revoke of `subject`. */
    readonly mayInitiateRevoke: (
        actor: string,
        subject: string
    ) => Effect.Effect<boolean, never, AgentStore>
    /** Distinct members that must agree before `subject` is revoked (1 for a legacy roster or a plain member). */
    readonly revokeQuorum: (
        subject: string
    ) => Effect.Effect<number, never, AgentStore>
    /** One member's answer to a cosign request, from its own policy. */
    readonly cosign: (
        approver: string,
        actor: string,
        subject: string
    ) => Effect.Effect<
        { approve: boolean; reason: string | null },
        never,
        AgentStore
    >
}

/**
 * The roster authority, read from this node's own copy of `roster.authority`.
 *
 * The copy is replicated like any setting, so there is no coordinator: every member answers the same questions about the
 * same policy, and a member whose copy has not converged yet simply refuses (the safe direction) until the next round.
 */
export class RosterAuthority extends Context.Service<
    RosterAuthority,
    RosterAuthorityShape
>()('node-agent/RosterAuthority') {
    static readonly live = class RosterAuthorityImpl implements RosterAuthorityShape {
        state() {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                const raw = yield* store.setting(ROSTER_AUTHORITY_SETTING).pipe(
                    Effect.map((value) => ({ ok: true as const, value })),
                    // A store that cannot be read must fail closed, not read as "no policy".
                    Effect.catch((error) =>
                        Effect.sync(() => {
                            nodeAgentLog.warn(
                                `cannot read ${ROSTER_AUTHORITY_SETTING} (${error.operation}); refusing roster writes until it can`
                            )
                            return {
                                ok: false as const,
                                reason: `the roster authority could not be read (${error.operation})`,
                            }
                        })
                    )
                )
                return raw.ok
                    ? parseRosterAuthority(raw.value)
                    : { kind: 'invalid' as const, reason: raw.reason }
            })
        }

        mayWrite(nodeId: string, key: string) {
            return this.state().pipe(
                Effect.map((state) => mayWriteSetting(state, nodeId, key))
            )
        }

        mayInitiateRevoke(actor: string, subject: string) {
            return this.state().pipe(
                Effect.map((state) => mayInitiateRevoke(state, actor, subject))
            )
        }

        revokeQuorum(subject: string) {
            return this.state().pipe(
                Effect.map((state) => revocationQuorum(state, subject))
            )
        }

        cosign(approver: string, actor: string, subject: string) {
            return this.state().pipe(
                Effect.map((state) =>
                    cosignVerdict(state, approver, actor, subject)
                )
            )
        }
    }
}
