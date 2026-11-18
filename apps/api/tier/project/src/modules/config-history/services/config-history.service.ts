import { Context, Effect } from 'effect'

import {
    ConfigRepoInvalid,
    ConfigRevisionMissing,
} from '@/modules/config-repo/domain/config-repo.errors'

import {
    diffSnapshots,
    snapshotHash,
    type ConfigDiffChange,
} from '../domain/config-snapshot'
import {
    ConfigRevisionStore,
    type ConfigResourceType,
} from '../repositories/config-history.repository'

export type ConfigHistoryRecordInput = {
    resourceType: ConfigResourceType
    resourceId: string
    actorId: string
    operation?: 'apply' | 'rollback'
    /** For a rollback: the revision id it re-applied. */
    rollbackOf?: string | null
}

export type ConfigRestoreResult = {
    /** The NEW revision written by the restore (history is append-only). */
    revisionId: string
    restoredRevisionId: string
    resourceType: ConfigResourceType
    resourceId: string
    /** Paths the snapshot could not restore because the value is a secret. */
    skippedSecrets: string[]
    appliedAt: string
}

/**
 * Dashboard config history (PROJ-029).
 *
 * `record` snapshots the resource AFTER a write and appends a revision; an
 * identical snapshot is not a revision (an update that changed nothing is not
 * history). `restore` writes a PRIOR snapshot back and appends a NEW rollback
 * row — the target revision is never rewritten, so a rollback is itself
 * auditable and can be rolled back.
 *
 * Access control is not here: the caller (the config-repo surface) decides who
 * may read or restore a revision, because that needs the project membership
 * policy. This service is the ledger, not the policy.
 */
export class ConfigHistoryServiceImpl {
    record(input: ConfigHistoryRecordInput) {
        return Effect.gen(function* () {
            const store = yield* ConfigRevisionStore
            const snapshot = yield* store.capture(
                input.resourceType,
                input.resourceId
            )
            // The resource vanished between the write and the snapshot: nothing
            // to record (the delete is not a config revision).
            if (!snapshot) return null

            const hash = snapshotHash(snapshot)
            const parent = yield* store.latestFor(
                input.resourceType,
                input.resourceId
            )
            const operation = input.operation ?? 'apply'
            if (parent?.snapshotHash === hash && operation === 'apply') {
                return null
            }

            return yield* store.append({
                resourceType: input.resourceType,
                resourceId: input.resourceId,
                snapshot,
                snapshotHash: hash,
                parentRevisionId: parent?.id ?? null,
                operation,
                rollbackOf: input.rollbackOf ?? null,
                actorId: input.actorId,
            })
        })
    }

    /** Field-level diff between two revisions of the SAME resource. */
    diff(fromRevisionId: string, toRevisionId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ConfigRevisionStore
            const from = yield* this.load(store, fromRevisionId)
            const to = yield* this.load(store, toRevisionId)

            if (
                from.resourceType === null ||
                from.resourceId === null ||
                to.resourceType !== from.resourceType ||
                to.resourceId !== from.resourceId
            ) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: 'Both revisions must describe the same resource',
                    })
                )
            }
            if (!from.snapshot || !to.snapshot) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: 'Only a dashboard revision carries a config snapshot; a git revision is diffed through its commit',
                    })
                )
            }

            return {
                from: from.id,
                to: to.id,
                resourceType: from.resourceType,
                resourceId: from.resourceId,
                changes: diffSnapshots(from.snapshot, to.snapshot),
            } satisfies {
                from: string
                to: string
                resourceType: ConfigResourceType
                resourceId: string
                changes: ConfigDiffChange[]
            }
        })
    }

    /** Restore a revision's snapshot as a NEW revision; never mutate history. */
    restore(revisionId: string, actorId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ConfigRevisionStore
            const target = yield* this.load(store, revisionId)
            if (
                !target.snapshot ||
                !target.resourceType ||
                !target.resourceId
            ) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: 'Only a dashboard revision can be restored; a git revision is rolled back by re-applying its commit',
                    })
                )
            }

            const outcome = yield* store.restore(
                target.resourceType,
                target.resourceId,
                target.snapshot
            )
            if (!outcome) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: `The ${target.resourceType} this revision belongs to no longer exists`,
                    })
                )
            }

            // The rollback row snapshots what is live NOW, so the chain stays
            // truthful even though a secret was left as it was.
            const written = yield* this.record({
                resourceType: target.resourceType,
                resourceId: target.resourceId,
                actorId,
                operation: 'rollback',
                rollbackOf: target.id,
            })
            if (!written) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: 'The restore could not be recorded in the config ledger',
                    })
                )
            }

            return {
                revisionId: written.id,
                restoredRevisionId: target.id,
                resourceType: target.resourceType,
                resourceId: target.resourceId,
                skippedSecrets: outcome.skipped,
                appliedAt: written.appliedAt.toISOString(),
            } satisfies ConfigRestoreResult
        })
    }

    private load(
        store: ConfigRevisionStore['Service'],
        revisionId: string
    ) {
        return Effect.gen(function* () {
            const row = yield* store.findById(revisionId)
            if (!row) {
                return yield* Effect.fail(
                    new ConfigRevisionMissing({ revisionId })
                )
            }
            return row
        })
    }
}

export type ConfigHistoryServiceShape = ConfigHistoryServiceImpl

/** Effect key = NestJS token. */
export class ConfigHistoryService extends Context.Service<
    ConfigHistoryService,
    ConfigHistoryServiceShape
>()('project/ConfigHistoryService') {
    static readonly live: ConfigHistoryServiceShape =
        new ConfigHistoryServiceImpl()
}
