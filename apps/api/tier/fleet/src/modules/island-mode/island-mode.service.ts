import { Context, Effect } from 'effect'

import {
    ISLAND_LAST_GOOD_MANUAL_PATH,
    ISLAND_MODE_DEFAULT_LANE,
    ISLAND_MODE_ROSTER_DEPENDENCY,
    ISLAND_MODE_SCHEMA_VERSION,
    islandLastGoodIngressCacheInputSchema,
    islandLastGoodIngressContentSchema,
    islandLastGoodIngressDocumentSchema,
    islandLastGoodIngressReadSchema,
    islandLastGoodIngressStatusSchema,
    islandModeStatusViewSchema,
    type IslandLastGoodIngressCacheInput,
    type IslandLastGoodIngressDocument,
    type IslandLastGoodIngressRead,
    type IslandLastGoodIngressStatus,
    type IslandModeStatusView,
    type IslandModeTransition,
    type IslandPartitionClass,
    type IslandSwarmMutationGuardResult,
    type IslandSwarmMutationRefusal,
    type SwarmMutation,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'
import type {
    IslandModeTransitionInsert,
    IslandModeTransitionRow,
} from '@deployer/schema/global/fleet/island-mode'

import {
    IslandLastGoodIngressUnavailable,
    IslandModeRefusal,
    IslandStatusUnavailable,
    IslandTransitionPersistFailed,
} from './island-mode.errors'
import {
    IslandClockPort,
    IslandLastGoodIngressPort,
    IslandReachabilityPort,
    IslandRosterPort,
    IslandTransitionRepository,
} from './island-mode.ports'
import {
    assertSwarmMutationAllowed as decideSwarmMutation,
    blockedMutationsForState,
    classifyPartition,
    detectIslandState,
    islandIngressContentHash,
    lastGoodIngressFreshness,
    refusalSummaryForState,
    type IslandDetection,
} from './island-mode.rules'

import type { FleetDatabasePort } from '../fleet/repositories/fleet.repository'

const LANE = /^[a-z0-9][a-z0-9._-]{0,127}$/

type StatusEnv =
    | IslandRosterPort
    | IslandReachabilityPort
    | IslandTransitionRepository
    | IslandClockPort
    | FleetDatabasePort

type ViewEnv = StatusEnv | IslandLastGoodIngressPort

function errorText(cause: unknown): string {
    const text =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' &&
                cause !== null &&
                'message' in cause &&
                typeof (cause as { message?: unknown }).message === 'string'
              ? (cause as { message: string }).message
              : String(cause)
    const trimmed = text.replace(/\s+/g, ' ').trim()
    const bounded = trimmed.length === 0 ? 'unknown failure' : trimmed
    return bounded.length > 500 ? `${bounded.slice(0, 499)}…` : bounded
}

function firstIssue(error: {
    readonly issues: readonly {
        readonly path: readonly PropertyKey[]
        readonly message: string
    }[]
}): string {
    const issue = error.issues[0]
    if (issue === undefined) return 'The last-good ingress document is invalid.'
    const path = issue.path.map(String).join('.')
    return `The last-good ingress document is invalid${path === '' ? '' : ` at ${path}`}: ${issue.message}`
}

function normalizeLane(lane: unknown): string | null {
    const value = lane === undefined ? ISLAND_MODE_DEFAULT_LANE : lane
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return LANE.test(trimmed) ? trimmed : null
}

function laneLabelOf(lane: unknown): string {
    return typeof lane === 'string' ? lane : ISLAND_MODE_DEFAULT_LANE
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

function laneRefusal(
    lane: string,
    kind: IslandLastGoodIngressUnavailable['detailKind'],
    reason: string
): IslandLastGoodIngressUnavailable {
    return new IslandLastGoodIngressUnavailable({
        lane,
        detailKind: kind,
        reason: reason.slice(0, 1000),
        manualPath: ISLAND_LAST_GOOD_MANUAL_PATH,
    })
}

function toTransitionView(
    row: IslandModeTransitionRow | null
): IslandModeTransition | null {
    if (row === null) return null
    return {
        id: row.id,
        organizationId: row.organizationId,
        nodeId: row.nodeId,
        state: row.state,
        previousState: row.previousState,
        rosterPeerCount: row.rosterPeerCount,
        reachablePeerCount: row.reachablePeerCount,
        quorumRequired: row.quorumRequired,
        reason: row.reason,
        details: row.details,
        observedAt: row.observedAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
    }
}

export type IslandModeInput = {
    readonly organizationId: string
    readonly nodeId: string
}

export type IslandModeMutationInput = IslandModeInput & {
    readonly mutation: SwarmMutation
}

export type IslandModeViewInput = IslandModeInput & {
    readonly lane?: string
}

export type IslandStatusResult = IslandDetection & {
    readonly organizationId: string
    readonly nodeId: string
    readonly partition: IslandPartitionClass
    readonly latestTransition: IslandModeTransitionRow | null
    readonly persistedTransition: boolean
}

export type IslandModeOptions = {
    readonly staleAfterMs?: number
    readonly lastGoodMaxAgeMs?: number
}

export type IslandModeShape = {
    readonly status: (
        input: IslandModeInput
    ) => Effect.Effect<
        IslandStatusResult,
        IslandStatusUnavailable | IslandTransitionPersistFailed,
        StatusEnv
    >
    readonly assertSwarmMutationAllowed: (
        input: IslandModeMutationInput
    ) => Effect.Effect<
        { readonly allowed: true },
        | IslandModeRefusal
        | IslandStatusUnavailable
        | IslandTransitionPersistFailed,
        StatusEnv
    >
    readonly previewSwarmMutation: (
        input: IslandModeMutationInput
    ) => Effect.Effect<
        IslandSwarmMutationGuardResult,
        IslandStatusUnavailable | IslandTransitionPersistFailed,
        StatusEnv
    >
    readonly cacheLastGoodIngress: (
        input: IslandLastGoodIngressCacheInput
    ) => Effect.Effect<
        IslandLastGoodIngressRead,
        IslandLastGoodIngressUnavailable,
        IslandLastGoodIngressPort | IslandClockPort
    >
    readonly lastGoodIngress: (
        lane?: string
    ) => Effect.Effect<
        IslandLastGoodIngressRead,
        IslandLastGoodIngressUnavailable,
        IslandLastGoodIngressPort | IslandClockPort
    >
    readonly statusView: (
        input: IslandModeViewInput
    ) => Effect.Effect<
        IslandModeStatusView,
        IslandStatusUnavailable | IslandTransitionPersistFailed,
        ViewEnv
    >
}

/**
 * Partition-tolerant island mode: detects the node's state from roster
 * reachability, persists state transitions only on change, refuses unsafe
 * Swarm mutations with typed reasons/manual paths, and serves a validated
 * last-good ingress configuration for partitioned nodes.
 */
export class IslandMode extends Context.Service<IslandMode, IslandModeShape>()(
    'fleet/IslandMode'
) {
    static readonly live = class IslandModeImpl implements IslandModeShape {
        private readonly staleAfterMs: number | undefined
        private readonly lastGoodMaxAgeMs: number | undefined

        constructor(options: IslandModeOptions = {}) {
            this.staleAfterMs = options.staleAfterMs
            this.lastGoodMaxAgeMs = options.lastGoodMaxAgeMs
        }

        status(input: IslandModeInput): ReturnType<IslandModeShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const organizationId = input.organizationId.trim()
                const nodeId = input.nodeId.trim()
                if (
                    organizationId.length === 0 ||
                    organizationId.length > 64 ||
                    nodeId.length === 0 ||
                    nodeId.length > 200
                ) {
                    return yield* new IslandStatusUnavailable({
                        dependency: 'island-status',
                        reason: 'An organization id (1-64 chars) and node id (1-200 chars) are required to read island status.',
                    })
                }
                const rosterPort = yield* IslandRosterPort
                const reachabilityPort = yield* IslandReachabilityPort
                const repository = yield* IslandTransitionRepository
                const clock = yield* IslandClockPort

                const rosterRaw: unknown = yield* rosterPort.roster().pipe(
                    Effect.mapError(
                        (cause) =>
                            new IslandStatusUnavailable({
                                dependency: ISLAND_MODE_ROSTER_DEPENDENCY,
                                reason: `The swarm roster could not be read: ${errorText(cause)}`,
                            })
                    )
                )
                if (!isPlainRecord(rosterRaw)) {
                    return yield* new IslandStatusUnavailable({
                        dependency: ISLAND_MODE_ROSTER_DEPENDENCY,
                        reason: 'The swarm roster snapshot is missing or malformed; island state is unknown.',
                    })
                }
                const roster = rosterRaw
                const reachableRaw: unknown = yield* reachabilityPort
                    .reachablePeerIds()
                    .pipe(
                        Effect.mapError(
                            (cause) =>
                                new IslandStatusUnavailable({
                                    dependency: 'mesh-reachability',
                                    reason: `Mesh reachability could not be read: ${errorText(cause)}`,
                                })
                        )
                    )
                const now = yield* clock.now()
                if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
                    return yield* new IslandStatusUnavailable({
                        dependency: 'island-clock',
                        reason: 'The island mode observation clock returned an invalid time.',
                    })
                }
                const detection = detectIslandState({
                    rosterPeerIds: roster.peerIds as readonly string[],
                    reachablePeerIds: reachableRaw as readonly string[],
                    quorumRequired: roster.quorumRequired as
                        number | null | undefined,
                    now,
                    peerLastSeen: roster.peerLastSeen as never,
                    staleAfterMs: this.staleAfterMs,
                })
                const latest = yield* repository
                    .latestForNode(organizationId, nodeId)
                    .pipe(
                        Effect.mapError(
                            (cause) =>
                                new IslandStatusUnavailable({
                                    dependency: 'island-transition-ledger',
                                    reason: `The island transition history could not be read: ${errorText(cause)}`,
                                })
                        )
                    )

                let latestTransition = latest
                let persistedTransition = false
                const persistedState =
                    detection.state === 'unknown' ? null : detection.state
                if (
                    persistedState !== null &&
                    latest?.state !== persistedState
                ) {
                    const values: IslandModeTransitionInsert = {
                        organizationId,
                        nodeId,
                        state: persistedState,
                        previousState: latest?.state ?? null,
                        rosterPeerCount: detection.rosterCount,
                        reachablePeerCount: detection.reachableCount,
                        quorumRequired: detection.quorumRequired,
                        reason: detection.reason.slice(0, 1000),
                        details: {
                            partition: classifyPartition(detection),
                            stalePeers: [...detection.stalePeers],
                        },
                        observedAt: new Date(detection.observedAt),
                    }
                    const inserted = yield* repository.record(values).pipe(
                        Effect.mapError(
                            (cause) =>
                                new IslandTransitionPersistFailed({
                                    reason: `The island mode transition (${latest?.state ?? 'none'} -> ${persistedState}) could not be persisted: ${errorText(cause)}`,
                                })
                        )
                    )
                    latestTransition = inserted
                    persistedTransition = true
                }

                return {
                    ...detection,
                    organizationId,
                    nodeId,
                    partition: classifyPartition(detection),
                    latestTransition,
                    persistedTransition,
                }
            })
        }

        assertSwarmMutationAllowed(
            input: IslandModeMutationInput
        ): ReturnType<IslandModeShape['assertSwarmMutationAllowed']> {
            return Effect.gen({ self: this }, function* () {
                const status = yield* this.status({
                    organizationId: input.organizationId,
                    nodeId: input.nodeId,
                })
                const decision = decideSwarmMutation(status, input.mutation)
                if (!decision.allowed) {
                    return yield* Effect.fail(decision.refusal)
                }
                return { allowed: true as const }
            })
        }

        previewSwarmMutation(
            input: IslandModeMutationInput
        ): ReturnType<IslandModeShape['previewSwarmMutation']> {
            return Effect.gen({ self: this }, function* () {
                const status = yield* this.status({
                    organizationId: input.organizationId,
                    nodeId: input.nodeId,
                })
                const decision = decideSwarmMutation(status, input.mutation)
                if (decision.allowed) return { allowed: true as const }
                const refusal: IslandSwarmMutationRefusal = {
                    code: decision.refusal.code,
                    mutation: decision.refusal.mutation,
                    state: decision.refusal.state,
                    dependency: decision.refusal.dependency,
                    reason: decision.refusal.reason,
                    manualPath: decision.refusal.manualPath,
                }
                return { allowed: false as const, refusal }
            })
        }

        cacheLastGoodIngress(
            input: IslandLastGoodIngressCacheInput
        ): ReturnType<IslandModeShape['cacheLastGoodIngress']> {
            return Effect.gen({ self: this }, function* () {
                const rawInput: unknown = input
                const rawLane = isPlainRecord(rawInput)
                    ? rawInput.lane
                    : undefined
                const parsedInput =
                    islandLastGoodIngressCacheInputSchema.safeParse(input)
                if (!parsedInput.success) {
                    return yield* Effect.fail(
                        laneRefusal(
                            normalizeLane(rawLane) ?? laneLabelOf(rawLane),
                            'invalid',
                            firstIssue(parsedInput.error)
                        )
                    )
                }
                const value = parsedInput.data
                const lane = normalizeLane(value.lane)
                if (lane === null) {
                    return yield* Effect.fail(
                        laneRefusal(
                            laneLabelOf(value.lane),
                            'invalid',
                            'The last-good ingress lane is invalid.'
                        )
                    )
                }
                const parsedContent =
                    islandLastGoodIngressContentSchema.safeParse(value.content)
                if (!parsedContent.success) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'invalid',
                            firstIssue(parsedContent.error)
                        )
                    )
                }
                const contentHash = islandIngressContentHash(parsedContent.data)
                if (
                    value.contentHash !== undefined &&
                    value.contentHash !== contentHash
                ) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'invalid',
                            'The supplied contentHash does not match the SHA-256 hash of the validated ingress content.'
                        )
                    )
                }
                const clock = yield* IslandClockPort
                const now = yield* clock.now()
                const nowMs = now instanceof Date ? now.getTime() : Number.NaN
                if (!Number.isFinite(nowMs) || nowMs < 0) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'invalid',
                            'The node clock is invalid; the last-good ingress cache was not written.'
                        )
                    )
                }
                const savedAt = value.savedAt ?? nowMs
                if (!Number.isSafeInteger(savedAt) || savedAt < 0) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'invalid',
                            'The last-good ingress savedAt must be a non-negative integer epoch millisecond timestamp.'
                        )
                    )
                }
                const documentInput: IslandLastGoodIngressDocument = {
                    lane,
                    schemaVersion:
                        value.schemaVersion ?? ISLAND_MODE_SCHEMA_VERSION,
                    content: parsedContent.data,
                    contentHash,
                    savedAt,
                    source: value.source ?? 'fleet-ingress',
                    generation: value.generation ?? 1,
                }
                const parsedDocument =
                    islandLastGoodIngressDocumentSchema.safeParse(documentInput)
                if (!parsedDocument.success) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'invalid',
                            firstIssue(parsedDocument.error)
                        )
                    )
                }
                const port = yield* IslandLastGoodIngressPort
                yield* port
                    .write(parsedDocument.data)
                    .pipe(
                        Effect.mapError((cause) =>
                            laneRefusal(
                                lane,
                                'unavailable',
                                `The last-good ingress cache could not be written: ${errorText(cause)}`
                            )
                        )
                    )
                const freshness = lastGoodIngressFreshness(
                    savedAt,
                    now,
                    this.lastGoodMaxAgeMs
                )
                const status: IslandLastGoodIngressStatus = {
                    lane,
                    presence: 'present',
                    freshness,
                    savedAt,
                    contentHash,
                    source: parsedDocument.data.source,
                    generation: parsedDocument.data.generation,
                    reason: null,
                }
                return {
                    status,
                    document: parsedDocument.data,
                    freshness,
                }
            })
        }

        lastGoodIngress(
            laneInput?: string
        ): ReturnType<IslandModeShape['lastGoodIngress']> {
            return Effect.gen({ self: this }, function* () {
                const lane = normalizeLane(laneInput)
                if (lane === null) {
                    return yield* Effect.fail(
                        laneRefusal(
                            laneLabelOf(laneInput),
                            'invalid',
                            'The last-good ingress lane is invalid.'
                        )
                    )
                }
                const port = yield* IslandLastGoodIngressPort
                const clock = yield* IslandClockPort
                const rawRead: unknown = yield* port
                    .read(lane)
                    .pipe(
                        Effect.mapError((cause) =>
                            laneRefusal(
                                lane,
                                'unavailable',
                                `The last-good ingress cache could not be read: ${errorText(cause)}`
                            )
                        )
                    )
                if (!isPlainRecord(rawRead)) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            'The last-good ingress read result is missing or malformed.'
                        )
                    )
                }
                const rawStatus = rawRead.status
                if (!isPlainRecord(rawStatus)) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            'The last-good ingress status is missing or malformed.'
                        )
                    )
                }
                const presence = rawStatus.presence
                if (presence === 'absent') {
                    if (
                        rawRead.document !== null &&
                        rawRead.document !== undefined
                    ) {
                        return yield* Effect.fail(
                            laneRefusal(
                                lane,
                                'corrupt',
                                'The last-good ingress status is absent but a cached document was returned.'
                            )
                        )
                    }
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'missing',
                            nonEmptyString(rawStatus.reason) ??
                                `No last-good ingress configuration is cached for lane '${lane}'.`
                        )
                    )
                }
                if (presence === 'corrupt') {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            nonEmptyString(rawStatus.reason) ??
                                'The cached last-good ingress configuration is corrupt.'
                        )
                    )
                }
                if (presence !== 'present') {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            'The last-good ingress status presence is invalid.'
                        )
                    )
                }
                const parsedStatus =
                    islandLastGoodIngressStatusSchema.safeParse(rawStatus)
                if (!parsedStatus.success) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            `The cached last-good ingress status is invalid: ${firstIssue(parsedStatus.error)}`
                        )
                    )
                }
                if (parsedStatus.data.lane !== lane) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            'The cached last-good ingress status lane does not match the requested lane.'
                        )
                    )
                }
                if (
                    rawRead.document === null ||
                    rawRead.document === undefined
                ) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            'The last-good ingress status is present but the cached document is missing.'
                        )
                    )
                }
                const parsedDocument =
                    islandLastGoodIngressDocumentSchema.safeParse(
                        rawRead.document
                    )
                if (!parsedDocument.success) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            firstIssue(parsedDocument.error)
                        )
                    )
                }
                const document = parsedDocument.data
                if (document.lane !== lane) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            'The cached last-good ingress document lane does not match the requested lane.'
                        )
                    )
                }
                const computedHash = islandIngressContentHash(document.content)
                if (computedHash !== document.contentHash) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            'The cached last-good ingress content hash does not match its stored content.'
                        )
                    )
                }
                if (
                    parsedStatus.data.contentHash !== document.contentHash ||
                    parsedStatus.data.savedAt !== document.savedAt ||
                    (parsedStatus.data.source !== null &&
                        parsedStatus.data.source !== document.source) ||
                    (parsedStatus.data.generation !== null &&
                        parsedStatus.data.generation !== document.generation)
                ) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            'The cached last-good ingress status metadata does not match the stored document.'
                        )
                    )
                }
                const now = yield* clock.now()
                const freshness = lastGoodIngressFreshness(
                    document.savedAt,
                    now,
                    this.lastGoodMaxAgeMs
                )
                const status: IslandLastGoodIngressStatus = {
                    lane,
                    presence: 'present',
                    freshness,
                    savedAt: document.savedAt,
                    contentHash: document.contentHash,
                    source: document.source,
                    generation: document.generation,
                    reason: null,
                }
                const readResult: IslandLastGoodIngressRead = {
                    status,
                    document,
                    freshness,
                }
                const parsedRead =
                    islandLastGoodIngressReadSchema.safeParse(readResult)
                if (!parsedRead.success) {
                    return yield* Effect.fail(
                        laneRefusal(
                            lane,
                            'corrupt',
                            firstIssue(parsedRead.error)
                        )
                    )
                }
                return parsedRead.data
            })
        }

        statusView(
            input: IslandModeViewInput
        ): ReturnType<IslandModeShape['statusView']> {
            return Effect.gen({ self: this }, function* () {
                const lane = normalizeLane(input.lane)
                if (lane === null) {
                    return yield* new IslandStatusUnavailable({
                        dependency: 'last-good-ingress',
                        reason: 'The last-good ingress lane is invalid.',
                    })
                }
                const status = yield* this.status({
                    organizationId: input.organizationId,
                    nodeId: input.nodeId,
                })
                const port = yield* IslandLastGoodIngressPort
                const clock = yield* IslandClockPort
                const now = yield* clock.now()
                const rawLastGood = yield* port.status(lane).pipe(
                    Effect.match({
                        onFailure: (cause) => ({
                            kind: 'unavailable' as const,
                            reason: `Last-good ingress status unavailable: ${errorText(cause)}`,
                        }),
                        onSuccess: (value) => ({
                            kind: 'value' as const,
                            value,
                        }),
                    })
                )

                let lastGood: IslandLastGoodIngressStatus
                if (rawLastGood.kind === 'unavailable') {
                    lastGood = {
                        lane,
                        presence: 'corrupt',
                        freshness: 'unknown',
                        savedAt: null,
                        contentHash: null,
                        source: null,
                        generation: null,
                        reason: rawLastGood.reason,
                    }
                } else {
                    const parsedStatus =
                        islandLastGoodIngressStatusSchema.safeParse(
                            rawLastGood.value
                        )
                    if (!parsedStatus.success) {
                        lastGood = {
                            lane,
                            presence: 'corrupt',
                            freshness: 'unknown',
                            savedAt: null,
                            contentHash: null,
                            source: null,
                            generation: null,
                            reason: `The stored last-good ingress status is invalid: ${firstIssue(parsedStatus.error)}`,
                        }
                    } else if (parsedStatus.data.lane !== lane) {
                        lastGood = {
                            lane,
                            presence: 'corrupt',
                            freshness: 'unknown',
                            savedAt: null,
                            contentHash: null,
                            source: null,
                            generation: null,
                            reason: 'The stored last-good ingress status lane does not match the requested lane.',
                        }
                    } else if (parsedStatus.data.presence === 'present') {
                        const freshness = lastGoodIngressFreshness(
                            parsedStatus.data.savedAt,
                            now,
                            this.lastGoodMaxAgeMs
                        )
                        lastGood = {
                            lane,
                            presence: 'present',
                            freshness,
                            savedAt: parsedStatus.data.savedAt,
                            contentHash: parsedStatus.data.contentHash,
                            source: parsedStatus.data.source,
                            generation: parsedStatus.data.generation,
                            reason:
                                freshness === 'unknown'
                                    ? 'The last-good ingress timestamp is invalid; freshness is unknown.'
                                    : null,
                        }
                    } else {
                        lastGood = {
                            lane,
                            presence: parsedStatus.data.presence,
                            freshness: 'unknown',
                            savedAt: null,
                            contentHash: null,
                            source: null,
                            generation: null,
                            reason:
                                parsedStatus.data.reason ??
                                (parsedStatus.data.presence === 'corrupt'
                                    ? 'The cached last-good ingress is corrupt.'
                                    : `No last-good ingress is cached for lane '${lane}'.`),
                        }
                    }
                }

                const blockedMutations = blockedMutationsForState(status.state)
                const refusalSummary = refusalSummaryForState(
                    status.state,
                    status.reason
                )
                const view: IslandModeStatusView = {
                    nodeId: status.nodeId,
                    state: status.state,
                    partition: status.partition,
                    rosterPeerCount: status.rosterCount,
                    reachablePeerCount: status.reachableCount,
                    quorumRequired: status.quorumRequired,
                    stalePeers: [...status.stalePeers],
                    reason: status.reason,
                    observedAt: status.observedAt,
                    blockedMutations: [...blockedMutations],
                    refusalSummary,
                    lastGoodIngress: lastGood,
                    latestTransition: toTransitionView(status.latestTransition),
                }
                return islandModeStatusViewSchema.parse(view)
            })
        }
    }
}
