import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    UpgradeChannel,
    UpgradePreflight,
    UpgradeRunStatus,
    UpgradeRuns,
} from '@deployer/bff-contracts'
import { orchestratorContract } from '@deployer/orchestrator-contracts'
import { platformDbBackupContract } from '@deployer/runtime-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { UpgradeRunRepository } from '../repositories/upgrade-run.repository'
import {
    UpgradeBackupFailed,
    UpgradeBackupNotVerified,
    UpgradeConfirmationRequired,
} from '../domain/upgrade.errors'
import {
    toUpgradePlan,
    toUpgradeStatus,
    upgradeSteps,
} from '../domain/upgrade.mappers'
import {
    UpgradeBackupClientsPort,
    UpgradeClientsPort,
    UpgradeEnvPort,
    UpgradeReleaseSourcePort,
} from '../domain/upgrade.ports'
import {
    buildUpgradeUpdates,
    findUpgradeTargetRelease,
    type UpgradeSourceDocument,
    type UpgradeSourceFailure,
} from '../domain/upgrade.updates'

import { UpgradePreflightService } from './upgrade.preflight'

function nonEmptyString(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

function requireConfirmation(
    confirm: boolean,
    action: 'plan' | 'begin' | 'apply' | 'rollback'
): Effect.Effect<void, UpgradeConfirmationRequired> {
    return confirm
        ? Effect.void
        : Effect.fail(new UpgradeConfirmationRequired({ action }))
}

function reasonOf(cause: unknown): string {
    if (typeof cause === 'object' && cause !== null) {
        const publicMessage = (cause as { publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            return String((publicMessage as () => unknown).call(cause))
        }
    }
    if (cause instanceof Error) return cause.message
    if (typeof cause === 'string' && cause.length > 0) return cause
    return 'the runtime did not answer'
}

/** A run observed through status has no plan id; the operation id is its key. */
function observedPlanId(
    operationId: string | null,
    targetVersion: string | null
): string {
    return operationId === null
        ? `observed:${targetVersion ?? 'unknown-target'}`
        : `observed:${operationId}`
}

const TERMINAL_STATUSES = new Set(['succeeded', 'rolled_back', 'failed'])

/** `idle` is the absence of a run; it is never written as one. */
type PersistedUpgradeStatus = Exclude<UpgradeRunStatus, 'idle'>

/** A run is `idle` only before one exists; mutations never persist that state. */
function persistedStatus(status: UpgradeRunStatus): PersistedUpgradeStatus {
    return status === 'idle' ? 'planned' : status
}

type DocumentRead = {
    readonly documents: UpgradeSourceDocument[]
    readonly failures: UpgradeSourceFailure[]
}

/**
 * The `/upgrade` screen's one composition point.
 *
 * ── WHY THIS IS A THIN COMPOSER, NOT A SECOND COORDINATOR ──────────────────
 * The orchestrator owns the journal, the plan/operation ids, image presence,
 * version matching, the health gate and terminal states. The BFF adds the
 * confirmation rule, the preflight it can actually prove, the platform backup
 * before begin, and the screen's ordered steps/warnings. It does not resolve a
 * release, invent a target version, or decide that a run is done: every
 * mutation forwards the id the coordinator issued, and every read is the
 * coordinator's answer.
 *
 * ── WHY BEGIN TAKES A BACKUP FIRST ─────────────────────────────────────────
 * An upgrade has no recovery point unless a platform database backup completed
 * first. `begin` calls the runtime's dump before it asks the coordinator for an
 * operation, persists the backup id/time, and refuses to begin when the dump
 * failed. A retry of the same plan reuses that persisted backup.
 *
 * ── WHAT THE BFF CANNOT SAY ────────────────────────────────────────────────
 * The node's image store and filesystem are not readable here. The preflight
 * reports those checks `unknown`; apply still verifies images before it rolls.
 */
class UpgradeServiceImpl {
    /** Read every configured release document once; failures travel with it. */
    private readDocuments(): Effect.Effect<
        DocumentRead,
        never,
        UpgradeReleaseSourcePort
    > {
        return Effect.gen(function* () {
            const source = yield* UpgradeReleaseSourcePort
            const reads = yield* Effect.forEach(
                source.urls,
                (url) =>
                    fromAbortable(
                        () => source.read(url),
                        (cause) =>
                            cause instanceof Error
                                ? cause.message
                                : 'the request failed'
                    ).pipe(
                        Effect.catch((reason) =>
                            Effect.succeed({ ok: false as const, reason })
                        ),
                        Effect.map((read) => ({ url, read }))
                    ),
                { concurrency: 'unbounded' }
            )

            const documents: UpgradeSourceDocument[] = []
            const failures: UpgradeSourceFailure[] = []
            for (const { url, read } of reads) {
                if (read.ok) {
                    documents.push({ url, text: read.text })
                } else {
                    failures.push({ url, reason: read.reason })
                }
            }
            return { documents, failures }
        })
    }

    /**
     * Compute a preflight from the documents already read. The service reads
     * only the migration journal; the target document was resolved here so the
     * screen and the persisted row agree about which release was checked.
     */
    private preflightFor(input: {
        readonly channel: UpgradeChannel
        readonly targetVersion: string | null
        readonly currentVersion: string | null
        readonly documents: readonly UpgradeSourceDocument[]
        readonly planImages:
            | readonly {
                  readonly key: string
                  readonly ref: string
                  readonly version?: string
              }[]
            | null
        readonly checkedAt: string
    }): Effect.Effect<
        UpgradePreflight,
        never,
        UpgradePreflightService | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const preflight = yield* UpgradePreflightService
            const release = findUpgradeTargetRelease(
                input.documents,
                input.channel,
                input.targetVersion
            )
            return yield* preflight.compute({
                currentVersion: input.currentVersion,
                targetVersion: input.targetVersion ?? release?.version ?? null,
                targetRelease: release,
                planImages:
                    input.planImages === null
                        ? null
                        : input.planImages.map((image) => ({
                              key: image.key,
                              ref: image.ref,
                              version: image.version ?? null,
                          })),
                checkedAt: input.checkedAt,
            })
        })
    }

    /**
     * The advisory update check.
     *
     * The orchestrator status is read through the same client as `status`, but a
     * failure is not fatal: the release documents can still answer which versions
     * exist. The running version is then `null`, and the response says update
     * availability is unknown rather than calling the node up to date.
     */
    updates() {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* UpgradeClientsPort
            const env = yield* UpgradeEnvPort
            const source = yield* UpgradeReleaseSourcePort

            const statusVersion = yield* clients
                .bindEffect('orchestrator', orchestratorContract)
                .upgradeStatus({})
                .pipe(
                    Effect.match({
                        onFailure: () => null,
                        onSuccess: (status) => status.currentVersion,
                    })
                )
            const currentVersion =
                nonEmptyString(env.get('DEPLOYER_RELEASE_VERSION')) ??
                nonEmptyString(env.get('DEPLOYER_VERSION')) ??
                statusVersion

            const { documents, failures } = yield* this.readDocuments()

            return buildUpgradeUpdates({
                currentVersion,
                documents,
                failures,
                sourceUrls: source.urls,
                checkedAt: source.now().toISOString(),
            })
        })
    }

    /**
     * Read the coordinator, mirror the observed transition into the control
     * plane's history, and answer with the recorded preflight/backup evidence.
     */
    status() {
        return Effect.gen(function* () {
            const clients = yield* UpgradeClientsPort
            const runs = yield* UpgradeRunRepository

            const status = yield* clients
                .bindEffect('orchestrator', orchestratorContract)
                .upgradeStatus({})

            if (status.status === 'idle') {
                return toUpgradeStatus(status)
            }

            let existing =
                status.operationId !== null
                    ? yield* runs.findByOperation(status.operationId)
                    : yield* runs.latest()

            // A CLI-driven plan observed before begin has no operation id. When
            // the operation appears, attach it to that row instead of recording
            // the same run twice.
            if (
                existing === null &&
                status.operationId !== null &&
                status.targetVersion !== null
            ) {
                const candidate = yield* runs.latest()
                if (
                    candidate !== null &&
                    candidate.operationId === null &&
                    candidate.planId.startsWith('observed:') &&
                    candidate.targetVersion === status.targetVersion
                ) {
                    existing = yield* runs.updateByPlan(candidate.planId, {
                        operationId: status.operationId,
                    })
                }
            }

            const observedRow =
                existing !== null &&
                (status.operationId !== null
                    ? existing.operationId === status.operationId
                    : existing.operationId === null &&
                      existing.targetVersion === (status.targetVersion ?? '') &&
                      !TERMINAL_STATUSES.has(existing.status))
                    ? existing
                    : null

            const row =
                observedRow !== null
                    ? yield* runs.updateByPlan(observedRow.planId, {
                          status: persistedStatus(status.status),
                          steps: upgradeSteps(
                              status.status,
                              status.detail ?? null,
                              {
                                  backupId: observedRow.backupId,
                                  backupVerifiedAt:
                                      observedRow.backupVerifiedAt,
                              }
                          ),
                          detail: status.detail ?? null,
                      })
                    : yield* runs.mirrorObserved({
                          planId: observedPlanId(
                              status.operationId,
                              status.targetVersion
                          ),
                          operationId: status.operationId,
                          status: persistedStatus(status.status),
                          currentVersion: status.currentVersion,
                          targetVersion: status.targetVersion ?? 'unknown',
                          steps: upgradeSteps(
                              status.status,
                              status.detail ?? null
                          ),
                          detail: status.detail ?? null,
                      })

            return toUpgradeStatus(status, {
                preflight: row?.preflight ?? null,
                backupId: row?.backupId ?? null,
                backupVerifiedAt: row?.backupVerifiedAt ?? null,
            })
        })
    }

    /**
     * The advisory preflight. It persists nothing: only `plan` writes the
     * preflight that allowed a run.
     */
    preflight(
        input: {
            readonly targetVersion?: string | undefined
            readonly channel: UpgradeChannel
        },
        checkedAt: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* UpgradeClientsPort
            const env = yield* UpgradeEnvPort

            const status = yield* clients
                .bindEffect('orchestrator', orchestratorContract)
                .upgradeStatus({})
                .pipe(
                    Effect.match({
                        onFailure: () => null,
                        onSuccess: (value) => value,
                    })
                )

            const currentVersion =
                nonEmptyString(env.get('DEPLOYER_RELEASE_VERSION')) ??
                nonEmptyString(env.get('DEPLOYER_VERSION')) ??
                status?.currentVersion ??
                null

            const { documents } = yield* this.readDocuments()
            const requested =
                input.targetVersion ?? status?.targetVersion ?? null

            return yield* this.preflightFor({
                channel: input.channel,
                targetVersion: requested,
                currentVersion,
                documents,
                planImages: null,
                checkedAt,
            })
        })
    }

    /**
     * Record a plan and persist the preflight that was computed for it.
     *
     * The orchestrator resolves the target from its own configuration, so the
     * pre-plan preflight uses the environment's release version as a candidate
     * and is recomputed against the plan's real target when they differ.
     */
    plan(
        input: { readonly confirm: boolean; readonly channel: UpgradeChannel },
        createdBy: string | null
    ) {
        return Effect.gen({ self: this }, function* () {
            yield* requireConfirmation(input.confirm, 'plan')
            const clients = yield* UpgradeClientsPort
            const env = yield* UpgradeEnvPort
            const source = yield* UpgradeReleaseSourcePort
            const runs = yield* UpgradeRunRepository

            const status = yield* clients
                .bindEffect('orchestrator', orchestratorContract)
                .upgradeStatus({})
                .pipe(
                    Effect.match({
                        onFailure: () => null,
                        onSuccess: (value) => value,
                    })
                )
            const envVersion =
                nonEmptyString(env.get('DEPLOYER_RELEASE_VERSION')) ??
                nonEmptyString(env.get('DEPLOYER_VERSION')) ??
                null
            const currentVersion = envVersion ?? status?.currentVersion ?? null
            const { documents } = yield* this.readDocuments()
            const checkedAt = source.now().toISOString()

            // No target version or image map from the caller: the orchestrator
            // resolves both from its own release configuration.
            const plan = yield* clients
                .bindEffect('orchestrator', orchestratorContract)
                .upgradePlan({})

            // Persist the preflight computed against the plan's real target and
            // image map, so the recorded checks describe the plan the operator
            // can begin.
            const preflight = yield* this.preflightFor({
                channel: input.channel,
                targetVersion: plan.targetVersion,
                currentVersion: plan.currentVersion ?? currentVersion,
                documents,
                planImages: plan.images,
                checkedAt,
            })

            yield* runs.upsertFromPlan({
                planId: plan.planId,
                operationId: null,
                status: 'planned',
                channel: input.channel,
                currentVersion: plan.currentVersion,
                targetVersion: plan.targetVersion,
                imageSource: plan.imageSource,
                preflight,
                steps: upgradeSteps('planned'),
                createdBy,
            })

            return toUpgradePlan(plan, preflight)
        })
    }

    /**
     * Take (or reuse) the platform backup, then let the coordinator assign the
     * operation. The backup is persisted before begin is called: a dump that
     * completed is a fact even if the coordinator then refuses.
     */
    begin(planId: string, confirm: boolean) {
        return Effect.gen(function* () {
            yield* requireConfirmation(confirm, 'begin')
            const clients = yield* UpgradeClientsPort
            const backupClients = yield* UpgradeBackupClientsPort
            const runs = yield* UpgradeRunRepository

            let existing = yield* runs.findByPlan(planId)
            let backupId = existing?.backupId ?? null
            let backupVerifiedAt = existing?.backupVerifiedAt ?? null

            if (backupId === null) {
                const backup = yield* backupClients
                    .bindEffect('runtime', platformDbBackupContract)
                    .create({})
                    .pipe(
                        Effect.mapError(
                            (cause) =>
                                new UpgradeBackupFailed({
                                    reason: reasonOf(cause),
                                })
                        )
                    )
                if (backup.status !== 'completed') {
                    return yield* Effect.fail(
                        new UpgradeBackupNotVerified({
                            backupId: backup.id,
                            status: backup.status,
                        })
                    )
                }
                backupId = backup.id
                backupVerifiedAt = new Date().toISOString()
                if (existing !== null) {
                    existing = yield* runs.updateByPlan(planId, {
                        backupId,
                        backupVerifiedAt: new Date(backupVerifiedAt),
                        steps: upgradeSteps(existing.status, existing.detail, {
                            backupId,
                            backupVerifiedAt,
                        }),
                    })
                }
            }

            const retry =
                existing !== null &&
                existing.operationId !== null &&
                (existing.status === 'failed' ||
                    existing.status === 'rolled_back')

            const status = yield* clients
                .bindEffect('orchestrator', orchestratorContract)
                // The contract accepts the flag again; the backup above is the
                // proof, so the coordinator can move to `backup_verified`.
                .upgradeBegin({ planId, backupVerified: true })

            const steps = upgradeSteps(status.status, status.detail ?? null, {
                backupId,
                backupVerifiedAt,
            })

            const row =
                existing === null
                    ? yield* runs.mirrorObserved({
                          planId,
                          operationId: status.operationId,
                          status: persistedStatus(status.status),
                          currentVersion: status.currentVersion,
                          targetVersion: status.targetVersion ?? 'unknown',
                          steps,
                          detail: status.detail ?? null,
                          backupId,
                          backupVerifiedAt:
                              backupVerifiedAt === null
                                  ? null
                                  : new Date(backupVerifiedAt),
                      })
                    : yield* runs.updateByPlan(existing.planId, {
                          operationId: status.operationId,
                          status: persistedStatus(status.status),
                          steps,
                          detail: status.detail ?? null,
                          incrementAttempts: retry,
                      })

            return toUpgradeStatus(status, {
                preflight: row?.preflight ?? null,
                backupId: row?.backupId ?? backupId,
                backupVerifiedAt: row?.backupVerifiedAt ?? backupVerifiedAt,
            })
        })
    }

    apply(operationId: string, confirm: boolean) {
        return Effect.gen(function* () {
            yield* requireConfirmation(confirm, 'apply')
            const clients = yield* UpgradeClientsPort
            const runs = yield* UpgradeRunRepository

            const status = yield* clients
                .bindEffect('orchestrator', orchestratorContract)
                .upgradeApply({ operationId })

            const existing = yield* runs.findByOperation(operationId)
            const steps = upgradeSteps(status.status, status.detail ?? null, {
                backupId: existing?.backupId ?? null,
                backupVerifiedAt: existing?.backupVerifiedAt ?? null,
            })

            const row =
                existing === null
                    ? yield* runs.mirrorObserved({
                          planId: observedPlanId(
                              status.operationId,
                              status.targetVersion
                          ),
                          operationId,
                          status: persistedStatus(status.status),
                          currentVersion: status.currentVersion,
                          targetVersion: status.targetVersion ?? 'unknown',
                          steps,
                          detail: status.detail ?? null,
                      })
                    : yield* runs.updateByPlan(existing.planId, {
                          status: persistedStatus(status.status),
                          steps,
                          detail: status.detail ?? null,
                          incrementAttempts: existing.status === 'failed',
                      })

            return toUpgradeStatus(status, {
                preflight: row?.preflight ?? null,
                backupId: row?.backupId ?? null,
                backupVerifiedAt: row?.backupVerifiedAt ?? null,
            })
        })
    }

    rollback(operationId: string, confirm: boolean) {
        return Effect.gen(function* () {
            yield* requireConfirmation(confirm, 'rollback')
            const clients = yield* UpgradeClientsPort
            const runs = yield* UpgradeRunRepository

            const status = yield* clients
                .bindEffect('orchestrator', orchestratorContract)
                .upgradeRollback({ operationId })

            const existing = yield* runs.findByOperation(operationId)
            const steps = upgradeSteps(status.status, status.detail ?? null, {
                backupId: existing?.backupId ?? null,
                backupVerifiedAt: existing?.backupVerifiedAt ?? null,
            })

            const row =
                existing === null
                    ? yield* runs.mirrorObserved({
                          planId: observedPlanId(
                              status.operationId,
                              status.targetVersion
                          ),
                          operationId,
                          status: persistedStatus(status.status),
                          currentVersion: status.currentVersion,
                          targetVersion: status.targetVersion ?? 'unknown',
                          steps,
                          detail: status.detail ?? null,
                      })
                    : yield* runs.updateByPlan(existing.planId, {
                          status: persistedStatus(status.status),
                          steps,
                          detail: status.detail ?? null,
                      })

            return toUpgradeStatus(status, {
                preflight: row?.preflight ?? null,
                backupId: row?.backupId ?? null,
                backupVerifiedAt: row?.backupVerifiedAt ?? null,
            })
        })
    }

    runs(
        limit: number
    ): Effect.Effect<
        UpgradeRuns,
        StorageFailure,
        UpgradeRunRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* UpgradeRunRepository
            return { runs: [...(yield* repository.list(limit))] }
        })
    }
}

export type UpgradeServiceShape = UpgradeServiceImpl

export class UpgradeService extends Context.Service<
    UpgradeService,
    UpgradeServiceShape
>()('bff/UpgradeService') {
    static readonly live = UpgradeServiceImpl
}
