import { createHash } from 'node:crypto'

import {
    ISLAND_DEGRADED_ALLOWED_MUTATIONS,
    ISLAND_MODE_MANUAL_PATH,
    ISLAND_MODE_QUORUM_DEPENDENCY,
    ISLAND_MODE_REFUSED_CODE,
    ISLAND_MODE_ROSTER_DEPENDENCY,
    ISLAND_QUORUM_SENSITIVE_MUTATIONS,
    ISLAND_SWARM_MUTATIONS,
    type IslandLastGoodIngressFreshness,
    type IslandModeRefusalSummary,
    type IslandPartitionClass,
    type IslandState,
    type IslandSwarmMutation,
    type SwarmMutation,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'

import { IslandModeRefusal } from './island-mode.errors'

export const DEFAULT_ISLAND_STALE_AFTER_MS = 60_000
export const DEFAULT_LAST_GOOD_MAX_AGE_MS = 24 * 60 * 60 * 1000

export type IslandPeerLastSeen = Readonly<
    Record<string, number | Date | string | null | undefined>
>

export type DetectIslandStateInput = {
    readonly rosterPeerIds: readonly string[]
    readonly reachablePeerIds: readonly string[]
    readonly quorumRequired?: number | null
    readonly now: Date | number | string
    readonly peerLastSeen?: IslandPeerLastSeen
    readonly staleAfterMs?: number
}

export type IslandDetection = {
    readonly state: IslandState
    readonly reachableCount: number
    readonly rosterCount: number
    readonly quorumRequired: number
    readonly stalePeers: readonly string[]
    readonly reason: string
    readonly observedAt: string
}

export type IslandStatusForGuard = {
    readonly state: IslandState
    readonly reason?: string
}

export type SwarmMutationDecision =
    | { readonly allowed: true }
    | { readonly allowed: false; readonly refusal: IslandModeRefusal }

const MAX_DATE_MS = 8_640_000_000_000_000

/** Epoch millis from a Date, number, ISO string or null/undefined; null when invalid or missing. */
export function toEpochMs(value: unknown): number | null {
    if (value instanceof Date) {
        const ms = value.getTime()
        return Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS ? ms : null
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) && Math.abs(value) <= MAX_DATE_MS
            ? value
            : null
    }
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed.length === 0) return null
        const ms = Date.parse(trimmed)
        return Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS ? ms : null
    }
    return null
}

const bound = (text: string, max: number): string => {
    const normalized = text.replace(/\s+/g, ' ').trim()
    if (normalized.length <= max) return normalized
    return `${normalized.slice(0, max - 1)}…`
}

/** Normalize a roster/reachability list; corrupt/non-array input becomes empty. */
export function peerIdsOf(ids: unknown): string[] {
    if (!Array.isArray(ids)) return []
    const unique = new Set<string>()
    for (const entry of ids) {
        if (typeof entry !== 'string') continue
        const trimmed = entry.trim()
        if (trimmed.length > 0) unique.add(trimmed)
    }
    return [...unique].sort()
}

export function resolveQuorum(
    rosterCount: number,
    quorumRequired: unknown
): number {
    if (
        typeof rosterCount !== 'number' ||
        !Number.isInteger(rosterCount) ||
        rosterCount <= 0
    ) {
        return 0
    }
    if (
        typeof quorumRequired === 'number' &&
        Number.isInteger(quorumRequired) &&
        quorumRequired >= 0
    ) {
        return quorumRequired
    }
    return Math.floor(rosterCount / 2) + 1
}

function lastSeenOf(peerLastSeen: unknown, peer: string): number | null {
    if (
        peerLastSeen === null ||
        typeof peerLastSeen !== 'object' ||
        Array.isArray(peerLastSeen)
    ) {
        return null
    }
    try {
        if (!Object.prototype.hasOwnProperty.call(peerLastSeen, peer)) {
            return null
        }
        return toEpochMs((peerLastSeen as Record<string, unknown>)[peer])
    } catch {
        return null
    }
}

/**
 * Pure island-state detector.
 *
 * Rules (explicit, conservative):
 * - empty roster => `unknown` (never a fabricated healthy state)
 * - zero reachable roster peers => `islanded`
 * - reachable below quorum => `islanded` (quorum lost)
 * - all roster peers reachable AND fresh => `connected`
 * - otherwise (partial reachability or stale/unseen peers) => `degraded`
 *
 * A peer counts as reachable only when it is both in `reachablePeerIds` and
 * has a fresh `peerLastSeen` entry. Unknown/unseen peers are never healthy.
 */
export function detectIslandState(
    input: DetectIslandStateInput
): IslandDetection {
    const roster = peerIdsOf(input.rosterPeerIds)
    const reachableSet = new Set(peerIdsOf(input.reachablePeerIds))
    const rosterCount = roster.length
    const quorumRequired = resolveQuorum(rosterCount, input.quorumRequired)
    const nowMs = toEpochMs(input.now)

    if (rosterCount === 0) {
        return {
            state: 'unknown',
            reachableCount: 0,
            rosterCount: 0,
            quorumRequired: 0,
            stalePeers: [],
            reason: 'The swarm roster is empty; island state is unknown.',
            observedAt: new Date(nowMs ?? 0).toISOString(),
        }
    }
    if (nowMs === null) {
        return {
            state: 'unknown',
            reachableCount: 0,
            rosterCount,
            quorumRequired,
            stalePeers: roster,
            reason: 'The observation clock is invalid; island state is unknown.',
            observedAt: new Date(0).toISOString(),
        }
    }

    const staleAfterMs =
        typeof input.staleAfterMs === 'number' &&
        Number.isFinite(input.staleAfterMs) &&
        input.staleAfterMs > 0
            ? input.staleAfterMs
            : DEFAULT_ISLAND_STALE_AFTER_MS
    const peerLastSeen = input.peerLastSeen
    const stalePeers: string[] = []
    let reachableCount = 0
    for (const peer of roster) {
        const seenMs = lastSeenOf(peerLastSeen, peer)
        const fresh =
            seenMs !== null && seenMs <= nowMs && nowMs - seenMs <= staleAfterMs
        if (!fresh) {
            stalePeers.push(peer)
            continue
        }
        if (reachableSet.has(peer)) reachableCount += 1
    }

    const observedAt = new Date(nowMs).toISOString()
    if (reachableCount === 0) {
        return {
            state: 'islanded',
            reachableCount: 0,
            rosterCount,
            quorumRequired,
            stalePeers,
            reason: `No roster peers are reachable; the node is islanded (0/${String(rosterCount)} reachable, quorum ${String(quorumRequired)}).`,
            observedAt,
        }
    }
    if (reachableCount < quorumRequired) {
        return {
            state: 'islanded',
            reachableCount,
            rosterCount,
            quorumRequired,
            stalePeers,
            reason: `Only ${String(reachableCount)}/${String(rosterCount)} roster peers are reachable, below quorum ${String(quorumRequired)}; the node is islanded.`,
            observedAt,
        }
    }
    if (reachableCount === rosterCount && stalePeers.length === 0) {
        return {
            state: 'connected',
            reachableCount,
            rosterCount,
            quorumRequired,
            stalePeers,
            reason: `All ${String(rosterCount)} roster peers are reachable and fresh (quorum ${String(quorumRequired)}).`,
            observedAt,
        }
    }
    const unreachable = rosterCount - reachableCount
    return {
        state: 'degraded',
        reachableCount,
        rosterCount,
        quorumRequired,
        stalePeers,
        reason: `${String(reachableCount)}/${String(rosterCount)} roster peers are reachable and fresh (quorum ${String(quorumRequired)}); ${String(unreachable)} peer(s) unreachable and ${String(stalePeers.length)} stale or unseen.`,
        observedAt,
    }
}

export type IslandPartitionInput =
    | Pick<
          IslandDetection,
          'state' | 'reachableCount' | 'rosterCount' | 'quorumRequired'
      >
    | DetectIslandStateInput

/** Classify the partition named by a detection (or detect directly from its input). */
export function classifyPartition(
    input: IslandPartitionInput
): IslandPartitionClass {
    const detection = 'state' in input ? input : detectIslandState(input)
    if (detection.state === 'unknown' || detection.rosterCount === 0) {
        return 'unknown'
    }
    if (detection.state === 'connected') return 'none'
    if (detection.reachableCount === 0) return 'isolated'
    if (detection.reachableCount < detection.quorumRequired) {
        return 'quorum_lost'
    }
    return 'partial'
}

/**
 * Freshness of a cached last-good ingress document.
 *
 * Missing or invalid timestamps are `unknown` (never fresh). Fresh through
 * `maxAgeMs`, stale through twice that window, expired after it.
 */
export function lastGoodIngressFreshness(
    savedAt: unknown,
    now: unknown,
    maxAgeMs: number = DEFAULT_LAST_GOOD_MAX_AGE_MS
): IslandLastGoodIngressFreshness {
    if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return 'unknown'
    const savedMs = toEpochMs(savedAt)
    const nowMs = toEpochMs(now)
    if (savedMs === null || nowMs === null) return 'unknown'
    if (savedMs < 0 || savedMs > nowMs) return 'unknown'
    const age = nowMs - savedMs
    if (age <= maxAgeMs) return 'fresh'
    if (age <= maxAgeMs * 2) return 'stale'
    return 'expired'
}

function manualPathForState(state: IslandState): string {
    if (state === 'unknown') {
        return bound(
            `${ISLAND_MODE_MANUAL_PATH} Confirm the swarm roster is readable before retrying.`,
            1000
        )
    }
    if (state === 'degraded') {
        return bound(
            'Wait for every roster peer to be reachable and fresh, then retry the quorum-sensitive Swarm mutation; local label and service updates remain available while degraded.',
            1000
        )
    }
    return bound(ISLAND_MODE_MANUAL_PATH, 1000)
}

/** All Swarm mutations refused in each state; connected allows all. */
export function blockedMutationsForState(
    state: IslandState
): readonly IslandSwarmMutation[] {
    if (state === 'connected') return []
    if (state === 'degraded') return ISLAND_QUORUM_SENSITIVE_MUTATIONS
    return ISLAND_SWARM_MUTATIONS
}

export function refusalSummaryForState(
    state: IslandState,
    reason: string
): IslandModeRefusalSummary | null {
    const blocked = blockedMutationsForState(state)
    if (blocked.length === 0) return null
    const dependency =
        state === 'unknown'
            ? ISLAND_MODE_ROSTER_DEPENDENCY
            : ISLAND_MODE_QUORUM_DEPENDENCY
    const text =
        state === 'unknown'
            ? `Swarm mutations are blocked because island state is unknown (${reason})`
            : state === 'islanded'
              ? `Swarm mutations are blocked while the node is islanded (${reason})`
              : `Quorum-sensitive Swarm mutations are blocked while the node is degraded (${reason})`
    return {
        code: ISLAND_MODE_REFUSED_CODE,
        dependency,
        reason: bound(text, 1000),
        manualPath: manualPathForState(state),
        blockedMutationCount: blocked.length,
    }
}

/**
 * Swarm mutation policy:
 * - `islanded` and `unknown`: block every Swarm mutation (read-only ops are
 *   not passed through this guard and stay allowed)
 * - `degraded`: block quorum-sensitive mutations (join/leave/promote/demote/
 *   remove/config_apply/evacuate); allow local-safe label/service_scale/
 *   service_update
 * - `connected`: allow all
 */
export function assertSwarmMutationAllowed(
    status: IslandStatusForGuard | null | undefined,
    mutation: SwarmMutation
): SwarmMutationDecision {
    const rawState = status?.state
    const state: IslandState =
        rawState === 'connected' ||
        rawState === 'degraded' ||
        rawState === 'islanded' ||
        rawState === 'unknown'
            ? rawState
            : 'unknown'
    const statusReason =
        typeof status?.reason === 'string' && status.reason.trim().length > 0
            ? status.reason.trim()
            : state === 'connected'
              ? 'All roster peers are reachable and fresh.'
              : state === 'unknown'
                ? 'The swarm roster is empty or unreadable.'
                : state === 'islanded'
                  ? 'The node has lost reachability or quorum.'
                  : 'Some roster peers are missing or stale.'

    if (state === 'connected') return { allowed: true }

    if (state === 'degraded') {
        const quorumSensitive = (
            ISLAND_QUORUM_SENSITIVE_MUTATIONS as readonly string[]
        ).includes(mutation)
        const localAllowed = (
            ISLAND_DEGRADED_ALLOWED_MUTATIONS as readonly string[]
        ).includes(mutation)
        if (!quorumSensitive && localAllowed) return { allowed: true }
        const refusal = new IslandModeRefusal({
            code: ISLAND_MODE_REFUSED_CODE,
            mutation,
            state,
            dependency: ISLAND_MODE_QUORUM_DEPENDENCY,
            reason: bound(
                `Swarm mutation '${mutation}' requires a healthy quorum; the node is degraded (${statusReason})`,
                1000
            ),
            manualPath: manualPathForState(state),
        })
        return { allowed: false, refusal }
    }

    const dependency =
        state === 'unknown'
            ? ISLAND_MODE_ROSTER_DEPENDENCY
            : ISLAND_MODE_QUORUM_DEPENDENCY
    const manualPath = manualPathForState(state)
    const refusal = new IslandModeRefusal({
        code: ISLAND_MODE_REFUSED_CODE,
        mutation,
        state,
        dependency,
        reason: bound(
            state === 'unknown'
                ? `Swarm mutation '${mutation}' is refused because the island state is unknown (${statusReason})`
                : `Swarm mutation '${mutation}' is refused while the node is islanded (${statusReason})`,
            1000
        ),
        manualPath,
    })
    return { allowed: false, refusal }
}

function canonicalValue(value: unknown, depth = 0): unknown {
    if (depth > 64) return null
    if (Array.isArray(value)) {
        return value.map((entry) => canonicalValue(entry, depth + 1))
    }
    if (value !== null && typeof value === 'object') {
        const output: Record<string, unknown> = {}
        for (const key of Object.keys(value).sort()) {
            const entry = (value as Record<string, unknown>)[key]
            if (entry !== undefined) {
                output[key] = canonicalValue(entry, depth + 1)
            }
        }
        return output
    }
    return value
}

/** Deterministic JSON used for content hashing (object keys recursively sorted). */
export function canonicalIslandJson(value: unknown): string {
    return JSON.stringify(canonicalValue(value) ?? null)
}

export function islandIngressContentHash(content: unknown): string {
    return createHash('sha256')
        .update(canonicalIslandJson(content), 'utf8')
        .digest('hex')
}
