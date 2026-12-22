import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import {
    CANARY_FAILURE_CODES,
    CanaryUpgradeConflict,
    CanaryUpgradeInternal,
    CanaryUpgradeRefused,
    CanaryUpgradeValidation,
    canaryReasonOf,
    type CanaryFailure,
} from './canary-upgrade.errors'
import {
    CanaryAgentPort,
    CanaryClockPort,
    CanaryProvisionerPort,
    CanarySoakPort,
    MigrationCompatibilityPreflightPort,
} from './canary-upgrade.ports'
import {
    CanaryUpgradeRepository,
    type CanaryUpgradeAgentStepRow,
    type CanaryUpgradeEventRow,
    type CanaryUpgradeRolloutRow,
    type CanaryUpgradeSigningKeyRow,
} from './canary-upgrade.repository'
import {
    createCanarySigningKey,
    planRolloutWaves,
    signReleaseTarget,
    signRollbackAuthorization,
    validateRolloutPlan,
    verifyReleaseTarget,
    verifyRollbackAuthorization,
    type CanaryReleaseTargetPayload,
    type CanaryRollbackAuthorizationPayload,
    type CanaryRolloutWaves,
    type SignedCanaryReleaseTarget,
    type SignedCanaryRollbackAuthorization,
} from './canary-upgrade.rules'

const DEFAULT_TARGET_TTL_MS = 15 * 60_000
const DEFAULT_ROLLBACK_AUTH_TTL_MS = 24 * 60 * 60_000

export type CanaryRolloutStatusValue = CanaryUpgradeRolloutRow['status']
export type CanaryStatusValue = CanaryRolloutStatusValue | 'idle'
export type CanaryAgentStepStatus = CanaryUpgradeAgentStepRow['status']
export type CanaryWave = CanaryUpgradeAgentStepRow['wave']

export type CanaryAgentStepView = {
    readonly id: string
    readonly rolloutId: string
    readonly nodeId: string
    readonly wave: CanaryWave
    readonly status: CanaryAgentStepStatus
    readonly fromVersion: string | null
    readonly toVersion: string
    readonly detail: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type CanaryRolloutStatus = {
    readonly status: CanaryStatusValue
    readonly rolloutId: string | null
    readonly targetVersion: string | null
    readonly channel: string | null
    readonly previousVersion: string | null
    readonly canaryNodeId: string | null
    readonly soakStartedAt: string | null
    readonly soakEndsAt: string | null
    readonly failureCode: string | null
    readonly failureReason: string | null
    readonly steps: CanaryAgentStepView[]
}

export type CanaryUpgradeEventView = {
    readonly id: string
    readonly rolloutId: string
    readonly seq: number
    readonly at: string
    readonly kind: string
    readonly detailJson: Record<string, unknown> | null
}

export type CanaryRollbackAuthMetadata = {
    readonly rolloutId: string
    readonly previousVersion: string
    readonly previousTargetVersion: string
    readonly authorizedAt: string
    readonly expiresAt: string
    readonly keyId: string
}

export type CanarySignedTargetMetadata = {
    readonly version: string
    readonly channel: string
    readonly keyId: string
    readonly issuedAt: string
    readonly expiresAt: string
}

export type CanaryUpgradeReport = {
    readonly rolloutId: string
    readonly status: CanaryRolloutStatusValue
    readonly targetVersion: string
    readonly channel: string
    readonly previousVersion: string | null
    readonly canaryNodeId: string
    readonly soakMs: number
    readonly soakStartedAt: string | null
    readonly soakEndsAt: string | null
    readonly failureCode: string | null
    readonly failureReason: string | null
    readonly preflight: Record<string, unknown>
    readonly rolloutOrder: CanaryRolloutWaves
    readonly signedTarget: CanarySignedTargetMetadata
    readonly rollbackAuthorization: CanaryRollbackAuthMetadata | null
    readonly steps: CanaryAgentStepView[]
    readonly events: CanaryUpgradeEventView[]
    readonly createdAt: string
    readonly updatedAt: string
}

export type CanaryUpgradePrepareInput = {
    readonly targetVersion: string
    readonly channel: string
    readonly currentVersion: string
    readonly previousVersion?: string | null
    readonly previousTarget?: CanaryReleaseTargetPayload | null
    readonly manifestUrl: string
    readonly manifestDigest: string
    readonly agentImage: string
    readonly agentDigest: string
    readonly schemaGlobal: string
    readonly schemaLocal: number
    readonly minAppVersion: string
    readonly agentIds: readonly string[]
    readonly canaryNodeId: string
    readonly soakMs: number
    readonly issuedAt?: string
    readonly expiresAt?: string
    readonly rollbackAuthorizedAt?: string
    readonly rollbackExpiresAt?: string
}

export type CanaryStartInput = { readonly rolloutId: string }

export type CanaryReportAgentStatusInput = {
    readonly rolloutId: string
    readonly nodeId: string
    readonly status: 'pulling' | 'pulled' | 'healthy' | 'failed'
    readonly version: string
}

export type CanaryCompleteSoakInput = { readonly rolloutId: string }
export type CanaryRollbackInput = { readonly rolloutId: string }
export type CanaryReportInput = { readonly rolloutId: string }
export type CanaryListEventsInput = { readonly rolloutId: string }

export type CanaryUpgradeServiceShape = {
    readonly prepare: (
        input: CanaryUpgradePrepareInput
    ) => Effect.Effect<
        CanaryRolloutStatus,
        CanaryFailure,
        | CanaryUpgradeRepository
        | MigrationCompatibilityPreflightPort
        | CanaryClockPort
    >
    readonly start: (
        input: CanaryStartInput
    ) => Effect.Effect<
        CanaryRolloutStatus,
        CanaryFailure,
        | CanaryUpgradeRepository
        | CanaryProvisionerPort
        | CanaryAgentPort
        | CanaryClockPort
    >
    readonly reportAgentStatus: (
        input: CanaryReportAgentStatusInput
    ) => Effect.Effect<
        CanaryRolloutStatus,
        CanaryFailure,
        | CanaryUpgradeRepository
        | CanaryProvisionerPort
        | CanaryAgentPort
        | CanaryClockPort
    >
    readonly completeSoak: (
        input: CanaryCompleteSoakInput
    ) => Effect.Effect<
        CanaryRolloutStatus,
        CanaryFailure,
        | CanaryUpgradeRepository
        | CanaryProvisionerPort
        | CanaryAgentPort
        | CanarySoakPort
        | CanaryClockPort
    >
    readonly rollback: (
        input: CanaryRollbackInput
    ) => Effect.Effect<
        CanaryRolloutStatus,
        CanaryFailure,
        | CanaryUpgradeRepository
        | CanaryProvisionerPort
        | CanaryAgentPort
        | CanaryClockPort
    >
    readonly status: () => Effect.Effect<
        CanaryRolloutStatus,
        CanaryFailure,
        CanaryUpgradeRepository
    >
    readonly report: (
        input: CanaryReportInput
    ) => Effect.Effect<
        CanaryUpgradeReport,
        CanaryFailure,
        CanaryUpgradeRepository
    >
    readonly listEvents: (
        input: CanaryListEventsInput
    ) => Effect.Effect<
        CanaryUpgradeEventView[],
        CanaryFailure,
        CanaryUpgradeRepository
    >
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isNonEmpty = (value: unknown): value is string =>
    typeof value === 'string' && value.trim().length > 0

const signedTargetOf = (
    row: CanaryUpgradeRolloutRow
): SignedCanaryReleaseTarget | null => {
    const value: unknown = row.signedTargetJson
    if (!isRecord(value)) return null
    if (
        !isNonEmpty(value.version) ||
        !isNonEmpty(value.channel) ||
        !isNonEmpty(value.manifestUrl) ||
        !isNonEmpty(value.manifestDigest) ||
        !isNonEmpty(value.agentImage) ||
        !isNonEmpty(value.agentDigest) ||
        !isNonEmpty(value.schemaGlobal) ||
        typeof value.schemaLocal !== 'number' ||
        !isNonEmpty(value.minAppVersion) ||
        !isNonEmpty(value.previousVersion) ||
        !isNonEmpty(value.rolloutId) ||
        !isNonEmpty(value.issuedAt) ||
        !isNonEmpty(value.expiresAt) ||
        !isNonEmpty(value.signature) ||
        !isNonEmpty(value.keyId) ||
        !isRecord(value.publicKeyJwk)
    ) {
        return null
    }
    return value as unknown as SignedCanaryReleaseTarget
}

const rollbackAuthOf = (
    row: CanaryUpgradeRolloutRow
): SignedCanaryRollbackAuthorization | null => {
    const value: unknown = row.preauthorizedRollbackJson
    if (!isRecord(value)) return null
    if (
        !isNonEmpty(value.rolloutId) ||
        !isNonEmpty(value.previousVersion) ||
        !isNonEmpty(value.authorizedAt) ||
        !isNonEmpty(value.expiresAt) ||
        !isNonEmpty(value.signature) ||
        !isNonEmpty(value.keyId) ||
        !isRecord(value.publicKeyJwk) ||
        !isRecord(value.previousTarget)
    ) {
        return null
    }
    const previousTarget = isRecord(value.previousTarget)
        ? value.previousTarget
        : null
    if (previousTarget === null) return null
    if (
        !isNonEmpty(previousTarget.version) ||
        !isNonEmpty(previousTarget.channel) ||
        !isNonEmpty(previousTarget.manifestUrl) ||
        !isNonEmpty(previousTarget.manifestDigest) ||
        !isNonEmpty(previousTarget.agentImage) ||
        !isNonEmpty(previousTarget.agentDigest) ||
        !isNonEmpty(previousTarget.schemaGlobal) ||
        typeof previousTarget.schemaLocal !== 'number' ||
        !isNonEmpty(previousTarget.minAppVersion) ||
        !isNonEmpty(previousTarget.previousVersion) ||
        !isNonEmpty(previousTarget.rolloutId) ||
        !isNonEmpty(previousTarget.issuedAt) ||
        !isNonEmpty(previousTarget.expiresAt)
    ) {
        return null
    }
    return value as unknown as SignedCanaryRollbackAuthorization
}

const rolloutOrderOf = (row: CanaryUpgradeRolloutRow): CanaryRolloutWaves => {
    const raw: unknown = row.rolloutOrderJson
    if (!isRecord(raw)) return { canary: [], remaining: [] }
    const canary = Array.isArray(raw.canary)
        ? raw.canary.filter(isNonEmpty)
        : []
    const remaining = Array.isArray(raw.remaining)
        ? raw.remaining.filter(isNonEmpty)
        : []
    return { canary, remaining }
}

const stepView = (row: CanaryUpgradeAgentStepRow): CanaryAgentStepView => ({
    id: row.id,
    rolloutId: row.rolloutId,
    nodeId: row.nodeId,
    wave: row.wave,
    status: row.status,
    fromVersion: row.fromVersion,
    toVersion: row.toVersion,
    detail: row.detail,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const eventView = (row: CanaryUpgradeEventRow): CanaryUpgradeEventView => ({
    id: row.id,
    rolloutId: row.rolloutId,
    seq: row.seq,
    at: row.at,
    kind: row.kind,
    detailJson: row.detailJson ?? null,
})

const idleStatus = (): CanaryRolloutStatus => ({
    status: 'idle',
    rolloutId: null,
    targetVersion: null,
    channel: null,
    previousVersion: null,
    canaryNodeId: null,
    soakStartedAt: null,
    soakEndsAt: null,
    failureCode: null,
    failureReason: null,
    steps: [],
})

const statusOf = (
    row: CanaryUpgradeRolloutRow,
    steps: readonly CanaryUpgradeAgentStepRow[]
): CanaryRolloutStatus => ({
    status: row.status,
    rolloutId: row.id,
    targetVersion: row.targetVersion,
    channel: row.channel,
    previousVersion: row.previousVersion,
    canaryNodeId: row.canaryNodeId,
    soakStartedAt: row.soakStartedAt,
    soakEndsAt: row.soakEndsAt,
    failureCode: row.failureCode,
    failureReason: row.failureReason,
    steps: steps.map(stepView),
})

const signedTargetMetadataOf = (
    row: CanaryUpgradeRolloutRow
): CanarySignedTargetMetadata => {
    const value: unknown = row.signedTargetJson
    const record = isRecord(value) ? value : {}
    return {
        version: isNonEmpty(record.version)
            ? record.version
            : row.targetVersion,
        channel: isNonEmpty(record.channel) ? record.channel : row.channel,
        keyId: isNonEmpty(record.keyId) ? record.keyId : '',
        issuedAt: isNonEmpty(record.issuedAt) ? record.issuedAt : '',
        expiresAt: isNonEmpty(record.expiresAt) ? record.expiresAt : '',
    }
}

const rollbackAuthMetadataOf = (
    row: CanaryUpgradeRolloutRow
): CanaryRollbackAuthMetadata | null => {
    const auth = rollbackAuthOf(row)
    if (auth === null) return null
    return {
        rolloutId: auth.rolloutId,
        previousVersion: auth.previousVersion,
        previousTargetVersion: auth.previousTarget.version,
        authorizedAt: auth.authorizedAt,
        expiresAt: auth.expiresAt,
        keyId: auth.keyId,
    }
}

function validatePrepareInput(input: CanaryUpgradePrepareInput):
    | {
          readonly ok: true
          readonly previousVersion: string
          readonly previousTarget: CanaryReleaseTargetPayload
      }
    | {
          readonly ok: false
          readonly code: string
          readonly reason: string
      } {
    for (const [name, value] of [
        ['targetVersion', input.targetVersion],
        ['channel', input.channel],
        ['currentVersion', input.currentVersion],
        ['manifestUrl', input.manifestUrl],
        ['manifestDigest', input.manifestDigest],
        ['agentImage', input.agentImage],
        ['agentDigest', input.agentDigest],
        ['schemaGlobal', input.schemaGlobal],
        ['minAppVersion', input.minAppVersion],
        ['canaryNodeId', input.canaryNodeId],
    ] as const) {
        if (!isNonEmpty(value)) {
            return {
                ok: false,
                code: CANARY_FAILURE_CODES.INVALID_INPUT,
                reason: `Canary prepare input is missing '${name}'.`,
            }
        }
    }
    if (!isNonEmpty(input.previousVersion)) {
        return {
            ok: false,
            code: CANARY_FAILURE_CODES.PREVIOUS_RELEASE_REQUIRED,
            reason: 'A canary rollout requires previousVersion so the pre-authorized rollback names the release it restores.',
        }
    }
    if (
        input.previousTarget === null ||
        input.previousTarget === undefined ||
        !isRecord(input.previousTarget) ||
        !isNonEmpty(input.previousTarget.version)
    ) {
        return {
            ok: false,
            code: CANARY_FAILURE_CODES.PREVIOUS_RELEASE_REQUIRED,
            reason: 'A canary rollout requires previousTarget fields so the pre-authorized rollback can restore the previous target.',
        }
    }
    if (!Number.isInteger(input.schemaLocal) || input.schemaLocal < 0) {
        return {
            ok: false,
            code: CANARY_FAILURE_CODES.INVALID_INPUT,
            reason: 'schemaLocal must be a non-negative integer.',
        }
    }
    if (!Number.isInteger(input.soakMs) || input.soakMs <= 0) {
        return {
            ok: false,
            code: CANARY_FAILURE_CODES.INVALID_INPUT,
            reason: 'soakMs must be a positive integer.',
        }
    }
    const plan = validateRolloutPlan({
        agentIds: input.agentIds,
        canaryNodeId: input.canaryNodeId,
    })
    if (!plan.ok) {
        return { ok: false, code: plan.code, reason: plan.reason }
    }
    return {
        ok: true,
        previousVersion: input.previousVersion,
        previousTarget: input.previousTarget,
    }
}

const signingKeyMaterialOf = (row: CanaryUpgradeSigningKeyRow) => ({
    kid: row.kid,
    publicKeyJwk: row.publicKeyJwkJson,
    privateKeyPem: row.privateKeyPem,
})

const dateWindow = (
    from: string,
    to: string
): { readonly fromMs: number; readonly toMs: number } | null => {
    const fromMs = Date.parse(from)
    const toMs = Date.parse(to)
    if (Number.isNaN(fromMs) || Number.isNaN(toMs) || toMs <= fromMs) {
        return null
    }
    return { fromMs, toMs }
}

/** Rollout + steps journal result from a rollback attempt. */
type RollbackOutcome = {
    readonly row: CanaryUpgradeRolloutRow
    readonly steps: CanaryUpgradeAgentStepRow[]
}

class CanaryUpgradeServiceImpl implements CanaryUpgradeServiceShape {
    prepare(
        input: CanaryUpgradePrepareInput
    ): ReturnType<CanaryUpgradeServiceShape['prepare']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* CanaryUpgradeRepository
            const preflight = yield* MigrationCompatibilityPreflightPort
            const clock = yield* CanaryClockPort

            const validation = validatePrepareInput(input)
            if (!validation.ok) {
                return yield* Effect.fail(
                    new CanaryUpgradeValidation({
                        code: validation.code,
                        reason: validation.reason,
                    })
                )
            }

            const check = yield* preflight.check({
                currentVersion: input.currentVersion,
                targetVersion: input.targetVersion,
                targetSchemaGlobal: input.schemaGlobal,
                targetSchemaLocal: input.schemaLocal,
                minAppVersion: input.minAppVersion,
            })
            if (!check.ok) {
                return yield* Effect.fail(
                    new CanaryUpgradeRefused({
                        code: check.code,
                        reason: check.reason,
                        ...(check.dependency === undefined
                            ? {}
                            : { dependency: check.dependency }),
                        ...(check.manualPath === undefined
                            ? {}
                            : { manualPath: check.manualPath }),
                    })
                )
            }

            const now = clock.now()
            const nowIso = now.toISOString()
            const issuedAt = input.issuedAt ?? nowIso
            const expiresAt =
                input.expiresAt ??
                new Date(now.getTime() + DEFAULT_TARGET_TTL_MS).toISOString()
            if (dateWindow(issuedAt, expiresAt) === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeValidation({
                        code: CANARY_FAILURE_CODES.INVALID_TARGET_WINDOW,
                        reason: 'The release target window is invalid (issuedAt/expiresAt).',
                    })
                )
            }
            const rollbackAuthorizedAt = input.rollbackAuthorizedAt ?? nowIso
            const rollbackExpiresAt =
                input.rollbackExpiresAt ??
                new Date(
                    now.getTime() + DEFAULT_ROLLBACK_AUTH_TTL_MS
                ).toISOString()
            if (dateWindow(rollbackAuthorizedAt, rollbackExpiresAt) === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeValidation({
                        code: CANARY_FAILURE_CODES.INVALID_ROLLBACK_WINDOW,
                        reason: 'The rollback authorization window is invalid (authorizedAt/expiresAt).',
                    })
                )
            }

            const rolloutId = randomUUID()
            let signingKey = yield* repo.getSigningKey()
            if (signingKey === null) {
                const material = createCanarySigningKey(
                    `canary-${randomUUID()}`
                )
                signingKey = yield* repo.createSigningKey({
                    kid: material.kid,
                    algorithm: 'Ed25519',
                    publicKeyJwkJson: material.publicKeyJwk,
                    privateKeyPem: material.privateKeyPem,
                    active: 1,
                    createdAt: nowIso,
                })
                if (signingKey === null) {
                    return yield* Effect.fail(
                        new CanaryUpgradeInternal({
                            code: CANARY_FAILURE_CODES.SIGNING_KEY_FAILED,
                            reason: 'Could not persist the canary signing key.',
                        })
                    )
                }
            }
            const key = signingKeyMaterialOf(signingKey)

            const targetPayload: CanaryReleaseTargetPayload = {
                version: input.targetVersion,
                channel: input.channel,
                manifestUrl: input.manifestUrl,
                manifestDigest: input.manifestDigest,
                agentImage: input.agentImage,
                agentDigest: input.agentDigest,
                schemaGlobal: input.schemaGlobal,
                schemaLocal: input.schemaLocal,
                minAppVersion: input.minAppVersion,
                previousVersion: validation.previousVersion,
                rolloutId,
                issuedAt,
                expiresAt,
            }
            const signedTarget = signReleaseTarget(targetPayload, key)
            const rollbackAuthPayload: CanaryRollbackAuthorizationPayload = {
                rolloutId,
                previousVersion: validation.previousVersion,
                previousTarget: validation.previousTarget,
                authorizedAt: rollbackAuthorizedAt,
                expiresAt: rollbackExpiresAt,
            }
            const rollbackAuth = signRollbackAuthorization(
                rollbackAuthPayload,
                key
            )
            const waves = planRolloutWaves({
                agentIds: input.agentIds,
                canaryNodeId: input.canaryNodeId,
            })
            const preflightSnapshot = {
                currentVersion: input.currentVersion,
                targetVersion: input.targetVersion,
                targetSchemaGlobal: input.schemaGlobal,
                targetSchemaLocal: input.schemaLocal,
                minAppVersion: input.minAppVersion,
                ok: true,
            }

            const created = yield* repo.createRollout({
                id: rolloutId,
                targetVersion: input.targetVersion,
                channel: input.channel,
                previousVersion: validation.previousVersion,
                signedTargetJson: signedTarget as unknown as Record<
                    string,
                    unknown
                >,
                status: 'planned',
                canaryNodeId: input.canaryNodeId,
                soakStartedAt: null,
                soakEndsAt: null,
                preauthorizedRollbackJson: rollbackAuth as unknown as Record<
                    string,
                    unknown
                >,
                preflightJson: preflightSnapshot,
                rolloutOrderJson: {
                    canary: [...waves.canary],
                    remaining: [...waves.remaining],
                },
                failureCode: null,
                failureReason: null,
                soakMs: input.soakMs,
                createdAt: nowIso,
                updatedAt: nowIso,
            })
            if (created === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeInternal({
                        code: CANARY_FAILURE_CODES.PERSISTENCE_FAILED,
                        reason: 'Could not persist the canary rollout.',
                    })
                )
            }
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId,
                at: nowIso,
                kind: 'preflight_passed',
                detailJson: preflightSnapshot,
            })
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId,
                at: nowIso,
                kind: 'rollout_prepared',
                detailJson: {
                    targetVersion: input.targetVersion,
                    channel: input.channel,
                    canaryNodeId: input.canaryNodeId,
                    rolloutOrder: {
                        canary: [...waves.canary],
                        remaining: [...waves.remaining],
                    },
                },
            })
            return statusOf(created, [])
        }).pipe(Effect.withSpan('orchestrator.canary.prepare'))
    }

    start(
        input: CanaryStartInput
    ): ReturnType<CanaryUpgradeServiceShape['start']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* CanaryUpgradeRepository
            const provisioner = yield* CanaryProvisionerPort
            const agent = yield* CanaryAgentPort
            const clock = yield* CanaryClockPort
            const now = clock.now()
            const nowIso = now.toISOString()

            const rollout = yield* repo.findRollout(input.rolloutId)
            if (rollout === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLOUT_NOT_FOUND,
                        reason: `No canary rollout '${input.rolloutId}'.`,
                    })
                )
            }
            if (rollout.status !== 'planned') {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLOUT_CONFLICT,
                        reason: `Canary rollout '${rollout.id}' is '${rollout.status}', not 'planned'; it cannot be started again.`,
                    })
                )
            }
            const signedTarget = signedTargetOf(rollout)
            if (signedTarget === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.RELEASE_TARGET_SIGNATURE_INVALID,
                        reason: 'The persisted release target is missing or unreadable.',
                    })
                )
            }
            const targetVerdict = verifyReleaseTarget(signedTarget, { now })
            if (!targetVerdict.ok) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: targetVerdict.code,
                        reason: targetVerdict.reason,
                    })
                )
            }

            const rolling = yield* repo.updateRollout(rollout.id, {
                status: 'control_plane_rolling',
                updatedAt: nowIso,
            })
            if (rolling === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeInternal({
                        code: CANARY_FAILURE_CODES.PERSISTENCE_FAILED,
                        reason: 'Could not persist the control-plane rolling state.',
                    })
                )
            }
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId: rollout.id,
                at: nowIso,
                kind: 'control_plane_rolling',
                detailJson: { targetVersion: rollout.targetVersion },
            })

            const applied = yield* Effect.match(
                provisioner.applyRelease(signedTarget),
                {
                    onSuccess: () => ({ ok: true as const }),
                    onFailure: (error) => ({
                        ok: false as const,
                        error,
                    }),
                }
            )
            if (!applied.ok) {
                const reason = canaryReasonOf(applied.error)
                yield* repo.updateRollout(rollout.id, {
                    status: 'failed',
                    failureCode: applied.error.code,
                    failureReason: reason,
                    updatedAt: nowIso,
                })
                yield* repo.appendEvent({
                    id: randomUUID(),
                    rolloutId: rollout.id,
                    at: nowIso,
                    kind: 'failed',
                    detailJson: { code: applied.error.code, reason },
                })
                return yield* Effect.fail(applied.error)
            }

            const order = rolloutOrderOf(rollout)
            for (const nodeId of [...order.canary, ...order.remaining]) {
                const wave: CanaryWave = order.canary.includes(nodeId)
                    ? 'canary'
                    : 'agents'
                const step = yield* repo.upsertStep({
                    id: `${rollout.id}:${nodeId}`,
                    rolloutId: rollout.id,
                    nodeId,
                    wave,
                    status: 'pending',
                    fromVersion: rollout.previousVersion,
                    toVersion: rollout.targetVersion,
                    detail: null,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                })
                if (step === null) {
                    return yield* Effect.fail(
                        new CanaryUpgradeInternal({
                            code: CANARY_FAILURE_CODES.PERSISTENCE_FAILED,
                            reason: `Could not persist the agent step for '${nodeId}'.`,
                        })
                    )
                }
            }
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId: rollout.id,
                at: nowIso,
                kind: 'control_plane_applied',
                detailJson: { targetVersion: rollout.targetVersion },
            })
            const published = yield* repo.updateRollout(rollout.id, {
                status: 'canary_published',
                updatedAt: nowIso,
            })
            if (published === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeInternal({
                        code: CANARY_FAILURE_CODES.PERSISTENCE_FAILED,
                        reason: 'Could not persist the canary published state.',
                    })
                )
            }

            const canaryPublished = yield* Effect.match(
                agent.publishTarget({
                    nodeId: rollout.canaryNodeId,
                    target: signedTarget,
                }),
                {
                    onSuccess: () => ({ ok: true as const }),
                    onFailure: (error) => ({ ok: false as const, error }),
                }
            )
            if (!canaryPublished.ok) {
                const reason = canaryReasonOf(canaryPublished.error)
                yield* repo.appendEvent({
                    id: randomUUID(),
                    rolloutId: rollout.id,
                    at: nowIso,
                    kind: 'failed',
                    detailJson: {
                        code: canaryPublished.error.code,
                        reason,
                    },
                })
                yield* repo.updateRollout(rollout.id, {
                    status: 'failed',
                    failureCode: canaryPublished.error.code,
                    failureReason: reason,
                    updatedAt: nowIso,
                })
                return yield* Effect.fail(canaryPublished.error)
            }

            const steps = yield* repo.listSteps(rollout.id)
            const canaryStep = steps.find(
                (step) => step.nodeId === rollout.canaryNodeId
            )
            if (canaryStep !== undefined) {
                yield* repo.upsertStep({
                    ...canaryStep,
                    status: 'target_published',
                    detail: null,
                    updatedAt: nowIso,
                })
            }
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId: rollout.id,
                at: nowIso,
                kind: 'canary_target_published',
                detailJson: {
                    nodeId: rollout.canaryNodeId,
                    targetVersion: rollout.targetVersion,
                },
            })
            const finalSteps = yield* repo.listSteps(rollout.id)
            return statusOf(published, finalSteps)
        }).pipe(Effect.withSpan('orchestrator.canary.start'))
    }

    reportAgentStatus(
        input: CanaryReportAgentStatusInput
    ): ReturnType<CanaryUpgradeServiceShape['reportAgentStatus']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* CanaryUpgradeRepository
            const clock = yield* CanaryClockPort
            const now = clock.now()
            const nowIso = now.toISOString()

            const rollout = yield* repo.findRollout(input.rolloutId)
            if (rollout === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLOUT_NOT_FOUND,
                        reason: `No canary rollout '${input.rolloutId}'.`,
                    })
                )
            }
            const steps = yield* repo.listSteps(rollout.id)
            const step = steps.find((entry) => entry.nodeId === input.nodeId)
            if (step === undefined) {
                return yield* Effect.fail(
                    new CanaryUpgradeValidation({
                        code: CANARY_FAILURE_CODES.AGENT_NOT_IN_ROLLOUT,
                        reason: `Agent '${input.nodeId}' is not part of rollout '${rollout.id}'.`,
                    })
                )
            }

            if (step.wave === 'canary') {
                if (
                    rollout.status !== 'canary_published' &&
                    rollout.status !== 'canary_soaking'
                ) {
                    return yield* Effect.fail(
                        new CanaryUpgradeConflict({
                            code: CANARY_FAILURE_CODES.WAVE_ORDER_INVALID,
                            reason: `The canary cannot report while rollout '${rollout.id}' is '${rollout.status}'.`,
                        })
                    )
                }
            } else if (rollout.status !== 'remaining_agents_rolling') {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.WAVE_ORDER_INVALID,
                        reason: `Remaining agent '${input.nodeId}' cannot report before the canary soak passed (rollout is '${rollout.status}').`,
                    })
                )
            }

            if (
                input.status === 'healthy' &&
                input.version !== rollout.targetVersion
            ) {
                return yield* Effect.fail(
                    new CanaryUpgradeValidation({
                        code: CANARY_FAILURE_CODES.VERSION_MISMATCH,
                        reason: `Agent '${input.nodeId}' reports version '${input.version}', expected target '${rollout.targetVersion}'.`,
                    })
                )
            }

            const updatedStep = yield* repo.upsertStep({
                ...step,
                status: input.status,
                detail: null,
                updatedAt: nowIso,
            })
            if (updatedStep === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeInternal({
                        code: CANARY_FAILURE_CODES.PERSISTENCE_FAILED,
                        reason: `Could not persist the status for agent '${input.nodeId}'.`,
                    })
                )
            }
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId: rollout.id,
                at: nowIso,
                kind: `agent_${input.status}`,
                detailJson: {
                    nodeId: input.nodeId,
                    wave: step.wave,
                    version: input.version,
                },
            })

            if (input.status === 'failed') {
                const rolled = yield* this.performRollback(
                    rollout,
                    CANARY_FAILURE_CODES.AGENT_HEALTH_FAILED,
                    `Agent '${input.nodeId}' reported failed at version '${input.version}'.`,
                    now
                )
                return statusOf(rolled.row, rolled.steps)
            }

            if (step.wave === 'canary' && input.status === 'healthy') {
                const soakStartedAt = nowIso
                const soakEndsAt = new Date(
                    now.getTime() + rollout.soakMs
                ).toISOString()
                const updated = yield* repo.updateRollout(rollout.id, {
                    status: 'canary_soaking',
                    soakStartedAt,
                    soakEndsAt,
                    updatedAt: nowIso,
                })
                if (updated === null) {
                    return yield* Effect.fail(
                        new CanaryUpgradeInternal({
                            code: CANARY_FAILURE_CODES.PERSISTENCE_FAILED,
                            reason: 'Could not persist the canary soak window.',
                        })
                    )
                }
                yield* repo.appendEvent({
                    id: randomUUID(),
                    rolloutId: rollout.id,
                    at: nowIso,
                    kind: 'soak_started',
                    detailJson: {
                        nodeId: rollout.canaryNodeId,
                        soakStartedAt,
                        soakEndsAt,
                    },
                })
                const finalSteps = yield* repo.listSteps(rollout.id)
                return statusOf(updated, finalSteps)
            }

            if (step.wave === 'agents' && input.status === 'healthy') {
                const freshSteps = yield* repo.listSteps(rollout.id)
                const remaining = freshSteps.filter(
                    (entry) => entry.wave === 'agents'
                )
                const allHealthy =
                    remaining.length > 0 &&
                    remaining.every((entry) => entry.status === 'healthy')
                if (allHealthy) {
                    const succeeded = yield* repo.updateRollout(rollout.id, {
                        status: 'succeeded',
                        updatedAt: nowIso,
                    })
                    if (succeeded === null) {
                        return yield* Effect.fail(
                            new CanaryUpgradeInternal({
                                code: CANARY_FAILURE_CODES.PERSISTENCE_FAILED,
                                reason: 'Could not persist the succeeded rollout state.',
                            })
                        )
                    }
                    yield* repo.appendEvent({
                        id: randomUUID(),
                        rolloutId: rollout.id,
                        at: nowIso,
                        kind: 'succeeded',
                        detailJson: {
                            targetVersion: rollout.targetVersion,
                        },
                    })
                    return statusOf(succeeded, freshSteps)
                }
                return statusOf(rollout, freshSteps)
            }

            const touched = yield* repo.updateRollout(rollout.id, {
                updatedAt: nowIso,
            })
            const finalSteps = yield* repo.listSteps(rollout.id)
            return statusOf(touched ?? rollout, finalSteps)
        }).pipe(Effect.withSpan('orchestrator.canary.reportAgentStatus'))
    }

    completeSoak(
        input: CanaryCompleteSoakInput
    ): ReturnType<CanaryUpgradeServiceShape['completeSoak']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* CanaryUpgradeRepository
            const soak = yield* CanarySoakPort
            const agent = yield* CanaryAgentPort
            const clock = yield* CanaryClockPort
            const now = clock.now()
            const nowIso = now.toISOString()

            const rollout = yield* repo.findRollout(input.rolloutId)
            if (rollout === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLOUT_NOT_FOUND,
                        reason: `No canary rollout '${input.rolloutId}'.`,
                    })
                )
            }
            if (rollout.status !== 'canary_soaking') {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLOUT_CONFLICT,
                        reason: `Canary rollout '${rollout.id}' is '${rollout.status}', not 'canary_soaking'.`,
                    })
                )
            }
            if (rollout.soakStartedAt === null || rollout.soakEndsAt === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLOUT_CONFLICT,
                        reason: 'The canary rollout has no persisted soak window.',
                    })
                )
            }
            const soakEndsAt = Date.parse(rollout.soakEndsAt)
            if (Number.isNaN(soakEndsAt) || now.getTime() < soakEndsAt) {
                return yield* Effect.fail(
                    new CanaryUpgradeValidation({
                        code: CANARY_FAILURE_CODES.SOAK_NOT_COMPLETE,
                        reason: `The canary soak ends at ${rollout.soakEndsAt}; it has not elapsed yet.`,
                    })
                )
            }
            const signedTarget = signedTargetOf(rollout)
            if (signedTarget === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.RELEASE_TARGET_SIGNATURE_INVALID,
                        reason: 'The persisted release target is missing or unreadable.',
                    })
                )
            }

            const evaluated = yield* Effect.match(
                soak.evaluate({
                    nodeId: rollout.canaryNodeId,
                    since: rollout.soakStartedAt,
                    until: nowIso,
                }),
                {
                    onSuccess: (value) => ({ ok: true as const, value }),
                    onFailure: (error) => ({ ok: false as const, error }),
                }
            )
            if (!evaluated.ok) {
                const rolled = yield* this.performRollback(
                    rollout,
                    CANARY_FAILURE_CODES.SLO_SOURCE_UNAVAILABLE,
                    `The SLO soak source is unavailable: ${canaryReasonOf(evaluated.error)}`,
                    now
                )
                return statusOf(rolled.row, rolled.steps)
            }
            const verdict = evaluated.value
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId: rollout.id,
                at: nowIso,
                kind: 'soak_evaluated',
                detailJson: {
                    status: verdict.status,
                    burnRate: verdict.burnRate,
                    errorRate: verdict.errorRate,
                    p95Ms: verdict.p95Ms,
                    ...(verdict.detail === undefined
                        ? {}
                        : { detail: verdict.detail }),
                },
            })
            if (verdict.status !== 'within_budget') {
                const burning = verdict.status === 'burning'
                const rolled = yield* this.performRollback(
                    rollout,
                    burning
                        ? CANARY_FAILURE_CODES.SLO_BURN_RATE_TRIPPED
                        : CANARY_FAILURE_CODES.SLO_SOURCE_UNAVAILABLE,
                    burning
                        ? `Canary soak burn rate ${String(verdict.burnRate ?? 'unknown')} exceeded the SLO budget${verdict.detail === undefined ? '' : ` (${verdict.detail})`}.`
                        : `Canary soak telemetry was unknown${verdict.detail === undefined ? '' : ` (${verdict.detail})`}.`,
                    now
                )
                return statusOf(rolled.row, rolled.steps)
            }

            const rolling = yield* repo.updateRollout(rollout.id, {
                status: 'remaining_agents_rolling',
                updatedAt: nowIso,
            })
            if (rolling === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeInternal({
                        code: CANARY_FAILURE_CODES.PERSISTENCE_FAILED,
                        reason: 'Could not persist the remaining agents rolling state.',
                    })
                )
            }
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId: rollout.id,
                at: nowIso,
                kind: 'soak_passed',
                detailJson: { canaryNodeId: rollout.canaryNodeId },
            })

            const order = rolloutOrderOf(rollout)
            const failures: string[] = []
            for (const nodeId of order.remaining) {
                const published = yield* Effect.match(
                    agent.publishTarget({ nodeId, target: signedTarget }),
                    {
                        onSuccess: () => ({ ok: true as const }),
                        onFailure: (error) => ({
                            ok: false as const,
                            error,
                        }),
                    }
                )
                const steps = yield* repo.listSteps(rollout.id)
                const step = steps.find((entry) => entry.nodeId === nodeId)
                if (published.ok) {
                    if (step !== undefined) {
                        yield* repo.upsertStep({
                            ...step,
                            status: 'target_published',
                            detail: null,
                            updatedAt: nowIso,
                        })
                    }
                } else {
                    const reason = canaryReasonOf(published.error)
                    failures.push(`agent '${nodeId}' publish failed: ${reason}`)
                    if (step !== undefined) {
                        yield* repo.upsertStep({
                            ...step,
                            status: 'failed',
                            detail: reason,
                            updatedAt: nowIso,
                        })
                    }
                    break
                }
            }
            if (failures.length > 0) {
                const rolled = yield* this.performRollback(
                    rollout,
                    CANARY_FAILURE_CODES.TARGET_PUBLISH_FAILED,
                    `Publishing the target to remaining agents failed: ${failures.join('; ')}`,
                    now
                )
                return statusOf(rolled.row, rolled.steps)
            }
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId: rollout.id,
                at: nowIso,
                kind: 'remaining_targets_published',
                detailJson: { nodeIds: [...order.remaining] },
            })
            const finalSteps = yield* repo.listSteps(rollout.id)
            return statusOf(rolling, finalSteps)
        }).pipe(Effect.withSpan('orchestrator.canary.completeSoak'))
    }

    rollback(
        input: CanaryRollbackInput
    ): ReturnType<CanaryUpgradeServiceShape['rollback']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* CanaryUpgradeRepository
            const clock = yield* CanaryClockPort
            const now = clock.now()
            const rollout = yield* repo.findRollout(input.rolloutId)
            if (rollout === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLOUT_NOT_FOUND,
                        reason: `No canary rollout '${input.rolloutId}'.`,
                    })
                )
            }
            const outcome = yield* this.performRollback(
                rollout,
                CANARY_FAILURE_CODES.ROLLBACK_REQUESTED,
                'Operator requested rollback.',
                now
            )
            return statusOf(outcome.row, outcome.steps)
        }).pipe(Effect.withSpan('orchestrator.canary.rollback'))
    }

    status(): ReturnType<CanaryUpgradeServiceShape['status']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* CanaryUpgradeRepository
            const rollout = yield* repo.latestRollout()
            if (rollout === null) return idleStatus()
            const steps = yield* repo.listSteps(rollout.id)
            return statusOf(rollout, steps)
        }).pipe(Effect.withSpan('orchestrator.canary.status'))
    }

    report(
        input: CanaryReportInput
    ): ReturnType<CanaryUpgradeServiceShape['report']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* CanaryUpgradeRepository
            const rollout = yield* repo.findRollout(input.rolloutId)
            if (rollout === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLOUT_NOT_FOUND,
                        reason: `No canary rollout '${input.rolloutId}'.`,
                    })
                )
            }
            const steps = yield* repo.listSteps(rollout.id)
            const events = yield* repo.listEvents(rollout.id)
            const preflight: unknown = rollout.preflightJson
            return {
                rolloutId: rollout.id,
                status: rollout.status,
                targetVersion: rollout.targetVersion,
                channel: rollout.channel,
                previousVersion: rollout.previousVersion,
                canaryNodeId: rollout.canaryNodeId,
                soakMs: rollout.soakMs,
                soakStartedAt: rollout.soakStartedAt,
                soakEndsAt: rollout.soakEndsAt,
                failureCode: rollout.failureCode,
                failureReason: rollout.failureReason,
                preflight: isRecord(preflight) ? preflight : {},
                rolloutOrder: rolloutOrderOf(rollout),
                signedTarget: signedTargetMetadataOf(rollout),
                rollbackAuthorization: rollbackAuthMetadataOf(rollout),
                steps: steps.map(stepView),
                events: events.map(eventView),
                createdAt: rollout.createdAt,
                updatedAt: rollout.updatedAt,
            }
        }).pipe(Effect.withSpan('orchestrator.canary.report'))
    }

    listEvents(
        input: CanaryListEventsInput
    ): ReturnType<CanaryUpgradeServiceShape['listEvents']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* CanaryUpgradeRepository
            const rollout = yield* repo.findRollout(input.rolloutId)
            if (rollout === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLOUT_NOT_FOUND,
                        reason: `No canary rollout '${input.rolloutId}'.`,
                    })
                )
            }
            const events = yield* repo.listEvents(rollout.id)
            return events.map(eventView)
        }).pipe(Effect.withSpan('orchestrator.canary.listEvents'))
    }

    /**
     * Execute the pre-authorized rollback: verify the persisted authorization
     * (signature + expiry), roll back the control plane and every agent that had
     * a target published, and persist `rolled_back` or an honest `failed`.
     * No extra approval is required — the authorization is pre-signed.
     */
    private performRollback(
        rollout: CanaryUpgradeRolloutRow,
        triggerCode: string,
        triggerReason: string,
        now: Date
    ): Effect.Effect<
        RollbackOutcome,
        CanaryFailure,
        CanaryUpgradeRepository | CanaryProvisionerPort | CanaryAgentPort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* CanaryUpgradeRepository
            const provisioner = yield* CanaryProvisionerPort
            const agent = yield* CanaryAgentPort
            const nowIso = now.toISOString()
            const auth = rollbackAuthOf(rollout)
            if (auth === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLBACK_AUTH_INVALID,
                        reason: 'The pre-authorized rollback is missing or unreadable.',
                    })
                )
            }
            if (
                auth.rolloutId !== rollout.id ||
                auth.previousVersion !== rollout.previousVersion
            ) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: CANARY_FAILURE_CODES.ROLLBACK_AUTH_INVALID,
                        reason: 'The pre-authorized rollback does not belong to this rollout.',
                    })
                )
            }
            const verdict = verifyRollbackAuthorization(auth, { now })
            if (!verdict.ok) {
                return yield* Effect.fail(
                    new CanaryUpgradeConflict({
                        code: verdict.code,
                        reason: verdict.reason,
                    })
                )
            }

            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId: rollout.id,
                at: nowIso,
                kind: 'rollback_started',
                detailJson: { code: triggerCode, reason: triggerReason },
            })

            const failures: string[] = []
            const provisioned = yield* Effect.match(
                provisioner.rollbackRelease(auth.previousTarget),
                {
                    onSuccess: () => ({ ok: true as const }),
                    onFailure: (error) => ({
                        ok: false as const,
                        reason: canaryReasonOf(error),
                    }),
                }
            )
            if (!provisioned.ok) {
                failures.push(
                    `control-plane rollback failed: ${provisioned.reason}`
                )
            }

            const steps = yield* repo.listSteps(rollout.id)
            for (const step of steps) {
                if (step.status === 'pending') continue
                const rolled = yield* Effect.match(
                    agent.rollbackAgent({
                        nodeId: step.nodeId,
                        previousTarget: auth.previousTarget,
                    }),
                    {
                        onSuccess: () => ({ ok: true as const }),
                        onFailure: (error) => ({
                            ok: false as const,
                            reason: canaryReasonOf(error),
                        }),
                    }
                )
                if (rolled.ok) {
                    yield* repo.upsertStep({
                        ...step,
                        status: 'rolled_back',
                        detail: null,
                        updatedAt: nowIso,
                    })
                } else {
                    failures.push(
                        `agent '${step.nodeId}' rollback failed: ${rolled.reason}`
                    )
                    yield* repo.upsertStep({
                        ...step,
                        status: 'failed',
                        detail: `rollback failed: ${rolled.reason}`,
                        updatedAt: nowIso,
                    })
                }
            }

            const succeeded = failures.length === 0
            const failureReason = succeeded
                ? triggerReason
                : `${triggerReason} (rollback incomplete: ${failures.join('; ')})`
            const updated = yield* repo.updateRollout(rollout.id, {
                status: succeeded ? 'rolled_back' : 'failed',
                failureCode: triggerCode,
                failureReason,
                updatedAt: nowIso,
            })
            if (updated === null) {
                return yield* Effect.fail(
                    new CanaryUpgradeInternal({
                        code: CANARY_FAILURE_CODES.PERSISTENCE_FAILED,
                        reason: 'Could not persist the rollback result.',
                    })
                )
            }
            yield* repo.appendEvent({
                id: randomUUID(),
                rolloutId: rollout.id,
                at: nowIso,
                kind: succeeded ? 'rollback_completed' : 'rollback_failed',
                detailJson: {
                    code: triggerCode,
                    failures,
                },
            })
            const finalSteps = yield* repo.listSteps(rollout.id)
            return { row: updated, steps: finalSteps }
        })
    }
}

/**
 * Pull-by-agent canary self-upgrade control plane.
 *
 * Every method yields the collaborators it needs (`CanaryUpgradeRepository`,
 * ports, clock) from the Effect context at the point of use; no constructor
 * dependencies and no factory wrappers.
 */
export class CanaryUpgradeService extends Context.Service<
    CanaryUpgradeService,
    CanaryUpgradeServiceShape
>()('orchestrator/CanaryUpgradeService') {
    static readonly live = CanaryUpgradeServiceImpl
}
