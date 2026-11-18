import z from 'zod/v4'

/**
 * Capability-scoped roster authority (IDEA-004, SUB-D).
 *
 * The roster's replicated settings and its blocklist are the only owner-less state a member can write. Before this rule
 * existed every active member could write any setting and cut any member off. The authority is itself a replicated
 * setting (`roster.authority`), so it needs no coordinator: every agent evaluates the same policy against its own copy.
 *
 * The rule is deliberately total and a pure function of (policy, actor, subject/key):
 *
 *   - **absent** — a roster that predates the setting. Everything is allowed, which is how legacy rosters migrate: the
 *     operator writes the first policy and the next gossip round carries it to every member.
 *   - **invalid** — a present but unparseable policy. Everything is denied, and a store failure is treated the same way:
 *     a node that cannot read its policy must not guess that a write is allowed.
 *   - **valid** — a member may write a setting only with `settings:<prefix>` (or `settings:*`/`*`), and may revoke only
 *     with `revoke`; revoking a member that itself holds `admit`/`revoke` additionally needs `admit` and a quorum.
 *
 * `quorum.revoke` is the number of DISTINCT capable members (including the initiator) that must agree before an
 * admit-capable member is revoked. The agreement is collected over the mesh (`roster.cosign`), not carried as a list the
 * caller could forge. See `roster-quorum.service.ts`.
 */

export const ROSTER_AUTHORITY_SETTING = 'roster.authority'

/** The one capability that authorises admitting members (and revoking another admitter). */
export const CAP_ADMIT = 'admit'
/** The capability that authorises a revoke in the first place. */
export const CAP_REVOKE = 'revoke'

const MAX_CAPABILITIES = 32
const MAX_CAPABILITY_LENGTH = 64
const MAX_QUORUM = 64

export const rosterAuthorityPolicySchema = z.object({
    version: z.literal(1),
    /** Node id -> capabilities. A member absent from the map holds none. Delegation can only narrow. */
    capabilities: z
        .record(
            z.string().min(1).max(256),
            z
                .array(z.string().min(1).max(MAX_CAPABILITY_LENGTH))
                .max(MAX_CAPABILITIES)
        )
        .default({}),
    quorum: z
        .object({
            /** Distinct capable members needed to revoke an `admit`/`revoke` holder. Clamped 1..64. */
            revoke: z.number().int().min(1).max(MAX_QUORUM).default(1),
        })
        .default({ revoke: 1 }),
})

export type RosterAuthorityPolicy = z.infer<typeof rosterAuthorityPolicySchema>

export type RosterAuthorityState =
    | { readonly kind: 'absent' }
    | { readonly kind: 'invalid'; readonly reason: string }
    | { readonly kind: 'valid'; readonly policy: RosterAuthorityPolicy }

/** The setting's value as a state. A malformed value is `invalid`, never `absent`: it must fail closed. */
export function parseRosterAuthority(
    raw: string | undefined
): RosterAuthorityState {
    if (raw === undefined) return { kind: 'absent' }
    let value: unknown
    try {
        value = JSON.parse(raw)
    } catch (error: unknown) {
        return {
            kind: 'invalid',
            reason: error instanceof Error ? error.message : String(error),
        }
    }
    const parsed = rosterAuthorityPolicySchema.safeParse(value)
    return parsed.success
        ? { kind: 'valid', policy: parsed.data }
        : { kind: 'invalid', reason: parsed.error.message }
}

export function capabilitiesOf(
    state: RosterAuthorityState,
    nodeId: string
): readonly string[] {
    return state.kind === 'valid'
        ? (state.policy.capabilities[nodeId] ?? [])
        : []
}

export function hasCapability(
    state: RosterAuthorityState,
    nodeId: string,
    capability: string
): boolean {
    const capabilities = capabilitiesOf(state, nodeId)
    return capabilities.includes('*') || capabilities.includes(capability)
}

/** The suffix of a setting, not the whole key: `node.doors` is guarded by `settings:node`. */
export function settingPrefix(key: string): string {
    const dot = key.indexOf('.')
    return dot === -1 ? key : key.slice(0, dot)
}

/** The capability a writer needs for one setting key. */
export function settingCapability(key: string): string {
    return `settings:${settingPrefix(key)}`
}

export function mayWriteSetting(
    state: RosterAuthorityState,
    nodeId: string,
    key: string
): boolean {
    if (state.kind === 'absent') return true
    if (state.kind === 'invalid') return false
    return (
        hasCapability(state, nodeId, 'settings:*') ||
        hasCapability(state, nodeId, settingCapability(key))
    )
}

/** Whether a member is powerful enough that cutting it off is a catastrophic operation. */
export function isCatastrophic(
    state: RosterAuthorityState,
    nodeId: string
): boolean {
    return (
        hasCapability(state, nodeId, CAP_ADMIT) ||
        hasCapability(state, nodeId, CAP_REVOKE)
    )
}

/** Whether `actor` may start revoking `subject`; quorum is separate (`revocationQuorum`). */
export function mayInitiateRevoke(
    state: RosterAuthorityState,
    actor: string,
    subject: string
): boolean {
    if (state.kind === 'absent') return true
    if (state.kind === 'invalid') return false
    if (!hasCapability(state, actor, CAP_REVOKE)) return false
    // Only an admitter may cut off another admitter: a plain revoker cannot dismantle the set that admitted it.
    return (
        !isCatastrophic(state, subject) ||
        hasCapability(state, actor, CAP_ADMIT)
    )
}

/** Distinct members that must agree before `subject` is revoked. Legacy rosters need only the initiator. */
export function revocationQuorum(
    state: RosterAuthorityState,
    subject: string
): number {
    if (state.kind !== 'valid') return 1
    return isCatastrophic(state, subject)
        ? Math.max(1, Math.min(MAX_QUORUM, state.policy.quorum.revoke))
        : 1
}

/**
 * Whether `approver` cosigns `actor`'s revoke of `subject`.
 *
 * An approver must itself hold `revoke`, and the actor must be allowed to initiate. That is what makes the quorum a set
 * of capable members rather than a list of names: an incapable member's "yes" is a refusal.
 */
export function cosignVerdict(
    state: RosterAuthorityState,
    approver: string,
    actor: string,
    subject: string
): { readonly approve: boolean; readonly reason: string | null } {
    if (state.kind === 'absent') return { approve: true, reason: null }
    if (state.kind === 'invalid') {
        return { approve: false, reason: 'roster authority is unreadable' }
    }
    if (!hasCapability(state, approver, CAP_REVOKE)) {
        return {
            approve: false,
            reason: `${approver} holds no revoke capability`,
        }
    }
    if (!mayInitiateRevoke(state, actor, subject)) {
        return {
            approve: false,
            reason: `${actor} may not revoke ${subject}`,
        }
    }
    return { approve: true, reason: null }
}

/**
 * Whether a replicated block entry may be applied to this node's roster.
 *
 * The writer must be allowed to revoke the subject, and a catastrophic subject needs the policy's quorum of distinct
 * capable members — the same rule `roster.block` enforced before the entry was published. Without signatures the
 * `approvedBy` list is as trustworthy as the shared credential that carried it (NET-076/F-01 close that gap): it stops a
 * member that never cosigned from inventing one, not a member forging names.
 */
export function blockEntryAuthorized(
    state: RosterAuthorityState,
    entry: {
        readonly nodeId: string
        readonly by: string
        readonly approvedBy: readonly string[]
    }
): boolean {
    if (state.kind === 'invalid') return false
    // A roster that predates the policy applies whatever it is told, which is how legacy blocks migrate in.
    if (state.kind === 'absent') return true
    if (!mayInitiateRevoke(state, entry.by, entry.nodeId)) return false
    const required = revocationQuorum(state, entry.nodeId)
    if (required <= 1) return true
    const approved = new Set<string>([entry.by])
    for (const approver of entry.approvedBy) {
        if (approved.size >= required) break
        if (
            cosignVerdict(state, approver, entry.by, entry.nodeId).approve
        ) {
            approved.add(approver)
        }
    }
    return approved.size >= required
}
