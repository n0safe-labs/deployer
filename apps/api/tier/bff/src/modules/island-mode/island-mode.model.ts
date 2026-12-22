import type {
    BffIslandModeBanner,
    BffIslandModeBlockedMutationNotice,
    BffIslandModeCounts,
    BffIslandModeLastGoodIngress,
    BffIslandModeRefusal,
    BffIslandModeStatus,
    BffIslandModeTone,
} from '@deployer/bff-contracts/modules/fleet/island-mode'
import {
    ISLAND_MODE_DEFAULT_LANE,
    ISLAND_MODE_MANUAL_PATH,
    ISLAND_MODE_QUORUM_DEPENDENCY,
    ISLAND_MODE_ROSTER_DEPENDENCY,
    ISLAND_QUORUM_SENSITIVE_MUTATIONS,
    ISLAND_SWARM_MUTATIONS,
    type IslandLastGoodIngressFreshness,
    type IslandLastGoodIngressPresence,
    type IslandLastGoodIngressStatus,
    type IslandModeStatusView,
    type IslandPartitionClass,
    type IslandState,
    type IslandSwarmMutation,
    type IslandSwarmMutationRefusal,
    type SwarmMutation,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'

/** UI copy keys; the dashboard owns the wording for every key. */
export const ISLAND_MODE_STATE_LABEL_PREFIX = 'fleet.islandMode.state.' as const
export const ISLAND_MODE_PARTITION_LABEL_PREFIX =
    'fleet.islandMode.partition.' as const
export const ISLAND_MODE_MUTATION_LABEL_PREFIX =
    'fleet.islandMode.mutation.' as const
export const ISLAND_MODE_BANNER_PREFIX = 'fleet.islandMode.banner.' as const
export const ISLAND_MODE_LAST_GOOD_FRESHNESS_PREFIX =
    'fleet.islandMode.lastGoodIngress.freshness.' as const
export const ISLAND_MODE_LAST_GOOD_STATUS_PREFIX =
    'fleet.islandMode.lastGoodIngress.status.' as const
export const ISLAND_MODE_LAST_GOOD_AGE_PREFIX =
    'fleet.islandMode.lastGoodIngress.age.' as const
export const ISLAND_MODE_REFUSAL_BANNER_KEY =
    'fleet.islandMode.refusal.banner' as const

export const ISLAND_MODE_UNAVAILABLE_REASON =
    'Island status is unavailable; the swarm is not reported healthy.' as const

export type IslandModeModelOptions = {
    readonly refusal?: IslandSwarmMutationRefusal | null
    readonly now?: number | string | Date
}

export function islandStateLabelKey(state: IslandState): string {
    return `${ISLAND_MODE_STATE_LABEL_PREFIX}${state}`
}

export function islandPartitionLabelKey(
    partition: IslandPartitionClass
): string {
    return `${ISLAND_MODE_PARTITION_LABEL_PREFIX}${partition}`
}

export function swarmMutationLabelKey(mutation: SwarmMutation): string {
    return `${ISLAND_MODE_MUTATION_LABEL_PREFIX}${mutation}`
}

export function islandStateTone(state: IslandState): BffIslandModeTone {
    if (state === 'connected') return 'success'
    if (state === 'degraded') return 'warning'
    if (state === 'islanded') return 'danger'
    return 'neutral'
}

export function islandAgeLabelKey(ageMs: number | null): string {
    if (ageMs === null || !Number.isFinite(ageMs) || ageMs < 0) {
        return `${ISLAND_MODE_LAST_GOOD_AGE_PREFIX}unknown`
    }
    if (ageMs < 60_000) return `${ISLAND_MODE_LAST_GOOD_AGE_PREFIX}seconds`
    if (ageMs < 3_600_000) return `${ISLAND_MODE_LAST_GOOD_AGE_PREFIX}minutes`
    if (ageMs < 24 * 3_600_000) {
        return `${ISLAND_MODE_LAST_GOOD_AGE_PREFIX}hours`
    }
    return `${ISLAND_MODE_LAST_GOOD_AGE_PREFIX}days`
}

function bound(text: string, max = 1000): string {
    const normalized = text.replace(/\s+/g, ' ').trim()
    if (normalized.length === 0) return 'No reason was reported.'
    return normalized.length <= max
        ? normalized
        : `${normalized.slice(0, max - 1)}…`
}

function toEpochMs(value: unknown): number | null {
    if (value instanceof Date) {
        const ms = value.getTime()
        return Number.isFinite(ms) ? ms : null
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null
    }
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed.length === 0) return null
        const ms = Date.parse(trimmed)
        return Number.isFinite(ms) ? ms : null
    }
    return null
}

function blockedMutationsFor(
    state: IslandState
): readonly IslandSwarmMutation[] {
    if (state === 'connected') return []
    if (state === 'degraded') return ISLAND_QUORUM_SENSITIVE_MUTATIONS
    return ISLAND_SWARM_MUTATIONS
}

function dependencyFor(state: IslandState): string {
    return state === 'unknown'
        ? ISLAND_MODE_ROSTER_DEPENDENCY
        : ISLAND_MODE_QUORUM_DEPENDENCY
}

function defaultManualPath(state: IslandState): string | null {
    if (state === 'connected') return null
    if (state === 'degraded') {
        return 'Wait for every roster peer to be reachable and fresh, then retry the quorum-sensitive Swarm mutation; local label and service updates remain available while degraded.'
    }
    return ISLAND_MODE_MANUAL_PATH
}

function refusalBanner(
    state: IslandState,
    reason: string,
    manualPath: string | null
): BffIslandModeBanner {
    return {
        titleKey: `${ISLAND_MODE_BANNER_PREFIX}${state}`,
        reason: bound(reason),
        manualPath: manualPath === null ? null : bound(manualPath),
    }
}

function blockedNotices(
    state: IslandState,
    blocked: readonly IslandSwarmMutation[],
    summary: {
        readonly dependency: string
        readonly reason: string
        readonly manualPath: string
    } | null
): readonly BffIslandModeBlockedMutationNotice[] {
    const dependency = summary?.dependency ?? dependencyFor(state)
    const manualPath =
        summary?.manualPath ??
        defaultManualPath(state) ??
        ISLAND_MODE_MANUAL_PATH
    return blocked.map((mutation) => ({
        mutation,
        labelKey: swarmMutationLabelKey(mutation),
        reason: bound(
            summary === null
                ? `Swarm mutation '${mutation}' is blocked while island state is ${state}.`
                : `Swarm mutation '${mutation}' is blocked: ${summary.reason}`
        ),
        dependency,
        manualPath: bound(manualPath),
    }))
}

function mapLastGoodIngress(
    status: IslandLastGoodIngressStatus,
    nowMs: number | null
): BffIslandModeLastGoodIngress {
    const presence: IslandLastGoodIngressPresence = status.presence
    const savedAt = presence === 'present' ? status.savedAt : null
    const ageMs =
        savedAt !== null &&
        Number.isFinite(savedAt) &&
        nowMs !== null &&
        savedAt <= nowMs
            ? Math.max(0, Math.round(nowMs - savedAt))
            : null
    let freshness: IslandLastGoodIngressFreshness =
        presence === 'present' ? status.freshness : 'unknown'
    if (presence !== 'present' || savedAt === null || ageMs === null) {
        // Missing/corrupt or un-ageable entries are never presented as fresh.
        freshness = 'unknown'
    }
    const usable = presence === 'present' && freshness !== 'unknown'
    return {
        lane: status.lane,
        presence,
        freshness,
        savedAt,
        ageMs,
        ageLabelKey: islandAgeLabelKey(ageMs),
        freshnessLabelKey: `${ISLAND_MODE_LAST_GOOD_FRESHNESS_PREFIX}${freshness}`,
        statusLabelKey: `${ISLAND_MODE_LAST_GOOD_STATUS_PREFIX}${presence}`,
        usable,
        reason: status.reason === null ? null : bound(status.reason),
    }
}

function mapRefusal(
    refusal: IslandSwarmMutationRefusal | null | undefined
): BffIslandModeRefusal | null {
    if (refusal === null || refusal === undefined) return null
    return {
        code: 'ISLAND_MODE_REFUSED',
        mutation: refusal.mutation,
        state: refusal.state,
        dependency: refusal.dependency,
        reason: bound(refusal.reason),
        manualPath: bound(refusal.manualPath),
        bannerKey: ISLAND_MODE_REFUSAL_BANNER_KEY,
    }
}

function missingStatusModel(
    options: IslandModeModelOptions
): BffIslandModeStatus {
    const blocked: readonly IslandSwarmMutation[] = ISLAND_SWARM_MUTATIONS
    return {
        state: 'unknown',
        stateLabelKey: islandStateLabelKey('unknown'),
        healthy: false,
        tone: islandStateTone('unknown'),
        partitionLabelKey: islandPartitionLabelKey('unknown'),
        counts: {
            rosterPeerCount: 0,
            reachablePeerCount: 0,
            quorumRequired: null,
            stalePeerCount: 0,
            summaryKey: 'fleet.islandMode.counts.unknown',
        },
        banner: refusalBanner(
            'unknown',
            ISLAND_MODE_UNAVAILABLE_REASON,
            ISLAND_MODE_MANUAL_PATH
        ),
        blockedMutations: [...blocked],
        blockedMutationNotices: blockedNotices('unknown', blocked, null),
        lastGoodIngress: {
            lane: ISLAND_MODE_DEFAULT_LANE,
            presence: 'absent',
            freshness: 'unknown',
            savedAt: null,
            ageMs: null,
            ageLabelKey: islandAgeLabelKey(null),
            freshnessLabelKey: `${ISLAND_MODE_LAST_GOOD_FRESHNESS_PREFIX}unknown`,
            statusLabelKey: `${ISLAND_MODE_LAST_GOOD_STATUS_PREFIX}absent`,
            usable: false,
            reason: 'Island status is unavailable; the last-good ingress cache was not read.',
        },
        refusal: mapRefusal(options.refusal),
        observedAt: null,
    }
}

/**
 * Pure fleet island status → dashboard screen model.
 *
 * A missing status or an `unknown` state never maps to healthy; `connected` is
 * the only state with `healthy: true`. Blocked mutation notices carry the copy
 * label key, dependency and manual path so a control can be disabled with its
 * reason instead of failing after submit. Last-good ingress freshness is
 * downgraded to `unknown` whenever its timestamp cannot be aged.
 */
export function toIslandModeModel(
    status: IslandModeStatusView | null | undefined,
    options: IslandModeModelOptions = {}
): BffIslandModeStatus {
    if (status === null || status === undefined) {
        return missingStatusModel(options)
    }
    const state = status.state
    const healthy = state === 'connected'
    const refusalSummary = status.refusalSummary
    const blocked =
        state === 'connected'
            ? []
            : status.blockedMutations.length > 0
              ? status.blockedMutations
              : blockedMutationsFor(state)
    const banner =
        state === 'connected'
            ? null
            : refusalBanner(
                  state,
                  refusalSummary?.reason ?? status.reason,
                  refusalSummary?.manualPath ?? defaultManualPath(state)
              )
    const nowMs =
        options.now === undefined
            ? toEpochMs(status.observedAt)
            : toEpochMs(options.now)
    const counts: BffIslandModeCounts = {
        rosterPeerCount: status.rosterPeerCount,
        reachablePeerCount: status.reachablePeerCount,
        quorumRequired: status.quorumRequired,
        stalePeerCount: status.stalePeers.length,
        summaryKey: `fleet.islandMode.counts.${state}`,
    }
    const observedAt =
        toEpochMs(status.observedAt) === null ? null : status.observedAt
    return {
        state,
        stateLabelKey: islandStateLabelKey(state),
        healthy,
        tone: islandStateTone(state),
        partitionLabelKey: islandPartitionLabelKey(status.partition),
        counts,
        banner,
        blockedMutations: [...blocked],
        blockedMutationNotices: blockedNotices(state, blocked, refusalSummary),
        lastGoodIngress: mapLastGoodIngress(status.lastGoodIngress, nowMs),
        refusal: mapRefusal(options.refusal),
        observedAt,
    }
}
