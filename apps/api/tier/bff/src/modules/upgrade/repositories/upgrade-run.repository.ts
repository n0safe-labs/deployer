import { Context, Effect } from 'effect'

import type {
    UpgradeChannel,
    UpgradePreflight,
    UpgradeRunRecord,
    UpgradeRunStatus,
    UpgradeStep,
} from '@deployer/bff-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { callOrchestratorPlatform } from '../../platform-audit/repositories/platform-internal.client'

/**
 * The control plane's durable upgrade history.
 *
 * The orchestrator platform host owns `upgrade_runs`; this adapter reads and
 * writes it through the peer-only platform internal contract with a fresh
 * `svc-bff` system-actor claim. Timestamps and attempt increments are stamped
 * server-side by the owning repository, never supplied by the caller.
 */

/** `idle` is the absence of a run; it is never persisted as one. */
type PersistedUpgradeRunStatus = Exclude<UpgradeRunStatus, 'idle'>

export type UpsertUpgradeRunInput = {
    readonly planId: string
    readonly operationId: string | null
    readonly status: PersistedUpgradeRunStatus
    readonly channel: UpgradeChannel
    readonly currentVersion: string | null
    readonly targetVersion: string
    readonly imageSource: 'registry' | 'local-build'
    readonly preflight: UpgradePreflight
    readonly steps: readonly UpgradeStep[]
    readonly createdBy: string | null
}

export type UpgradeRunPatch = {
    readonly operationId?: string | null
    readonly status?: PersistedUpgradeRunStatus
    readonly steps?: readonly UpgradeStep[]
    readonly detail?: string | null
    readonly preflight?: UpgradePreflight
    readonly backupId?: string | null
    readonly backupVerifiedAt?: Date | null
    /** A retried begin/apply increments the attempt count in the database. */
    readonly incrementAttempts?: boolean
}

export type MirrorObservedRunInput = {
    readonly planId: string
    readonly operationId: string | null
    readonly status: PersistedUpgradeRunStatus
    readonly currentVersion: string | null
    readonly targetVersion: string
    readonly steps: readonly UpgradeStep[]
    readonly detail: string | null
    /** Present when begin mirrored a plan whose row was missing. */
    readonly backupId?: string | null
    readonly backupVerifiedAt?: Date | null
}

export type UpgradeRunRepositoryShape = {
    readonly latest: () => Effect.Effect<
        UpgradeRunRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findByPlan: (
        planId: string
    ) => Effect.Effect<
        UpgradeRunRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findByOperation: (
        operationId: string
    ) => Effect.Effect<
        UpgradeRunRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly list: (
        limit: number
    ) => Effect.Effect<
        readonly UpgradeRunRecord[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly upsertFromPlan: (
        input: UpsertUpgradeRunInput
    ) => Effect.Effect<
        UpgradeRunRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateByPlan: (
        planId: string,
        patch: UpgradeRunPatch
    ) => Effect.Effect<
        UpgradeRunRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly mirrorObserved: (
        input: MirrorObservedRunInput
    ) => Effect.Effect<
        UpgradeRunRecord,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

export class UpgradeRunRepository extends Context.Service<
    UpgradeRunRepository,
    UpgradeRunRepositoryShape
>()('bff/UpgradeRunRepository') {
    static readonly live = class UpgradeRunRepositoryImpl implements UpgradeRunRepositoryShape {
        latest(): ReturnType<UpgradeRunRepositoryShape['latest']> {
            return callOrchestratorPlatform((client) =>
                client.latestUpgradeRun({})
            )
        }

        findByPlan(
            planId: string
        ): ReturnType<UpgradeRunRepositoryShape['findByPlan']> {
            return callOrchestratorPlatform((client) =>
                client.findUpgradeRunByPlan({ planId })
            )
        }

        findByOperation(
            operationId: string
        ): ReturnType<UpgradeRunRepositoryShape['findByOperation']> {
            return callOrchestratorPlatform((client) =>
                client.findUpgradeRunByOperation({ operationId })
            )
        }

        list(limit: number): ReturnType<UpgradeRunRepositoryShape['list']> {
            return callOrchestratorPlatform((client) =>
                client
                    .listUpgradeRuns({ limit })
                    .pipe(Effect.map((result) => result.runs))
            )
        }

        upsertFromPlan(
            input: UpsertUpgradeRunInput
        ): ReturnType<UpgradeRunRepositoryShape['upsertFromPlan']> {
            return callOrchestratorPlatform((client) =>
                client.upsertUpgradeRunFromPlan({
                    planId: input.planId,
                    operationId: input.operationId,
                    status: input.status,
                    channel: input.channel,
                    currentVersion: input.currentVersion,
                    targetVersion: input.targetVersion,
                    imageSource: input.imageSource,
                    preflight: input.preflight,
                    steps: [...input.steps],
                    createdBy: input.createdBy,
                })
            )
        }

        updateByPlan(
            planId: string,
            patch: UpgradeRunPatch
        ): ReturnType<UpgradeRunRepositoryShape['updateByPlan']> {
            return callOrchestratorPlatform((client) =>
                client.updateUpgradeRunByPlan({
                    planId,
                    patch: {
                        ...(patch.operationId === undefined
                            ? {}
                            : { operationId: patch.operationId }),
                        ...(patch.status === undefined
                            ? {}
                            : { status: patch.status }),
                        ...(patch.steps === undefined
                            ? {}
                            : { steps: [...patch.steps] }),
                        ...(patch.detail === undefined
                            ? {}
                            : { detail: patch.detail }),
                        ...(patch.preflight === undefined
                            ? {}
                            : { preflight: patch.preflight }),
                        ...(patch.backupId === undefined
                            ? {}
                            : { backupId: patch.backupId }),
                        ...(patch.backupVerifiedAt === undefined
                            ? {}
                            : {
                                  backupVerifiedAt: patch.backupVerifiedAt,
                              }),
                        ...(patch.incrementAttempts === undefined
                            ? {}
                            : {
                                  incrementAttempts:
                                      patch.incrementAttempts,
                              }),
                    },
                })
            )
        }

        mirrorObserved(
            input: MirrorObservedRunInput
        ): ReturnType<UpgradeRunRepositoryShape['mirrorObserved']> {
            return callOrchestratorPlatform((client) =>
                client.mirrorObservedUpgradeRun({
                    planId: input.planId,
                    operationId: input.operationId,
                    status: input.status,
                    currentVersion: input.currentVersion,
                    targetVersion: input.targetVersion,
                    steps: [...input.steps],
                    detail: input.detail,
                    ...(input.backupId === undefined
                        ? {}
                        : { backupId: input.backupId }),
                    ...(input.backupVerifiedAt === undefined
                        ? {}
                        : { backupVerifiedAt: input.backupVerifiedAt }),
                })
            )
        }
    }
}
