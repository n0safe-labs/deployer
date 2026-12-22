import { Cause, Context, Effect, Exit, Option } from 'effect'

import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { assertProjectAccess } from '@/modules/project/services/project-access'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    PROJECT_DIFF_SECTIONS,
    buildProjectSnapshot,
    diffProjectSnapshots,
    isProjectSnapshotDocument,
    previewProjectSnapshotRestore,
    projectSnapshotHash,
    projectSnapshotRedactedPaths,
    type ProjectDiffSection,
    type ProjectRestorePreview,
    type ProjectSnapshotDocument,
} from '../domain/project-snapshot'
import {
    ProjectRestoreConflict,
    ProjectRestoreUnconfirmed,
    ProjectSnapshotInvalid,
    ProjectSnapshotNotFound,
} from '../domain/project-time-machine.errors'
import {
    ProjectSnapshotRestorePort,
    type ProjectSnapshotRestoreOutcome,
} from '../repositories/project-snapshot-restore.repository'
import {
    ProjectSnapshotStore,
    toRestorePointSummary,
    toSnapshotView,
    type ProjectRestorePointSummary,
    type ProjectSnapshotStoreShape,
    type ProjectSnapshotSummary,
    type ProjectSnapshotView,
} from '../repositories/project-snapshot.repository'
import type { ProjectSnapshotSource } from '@deployer/schema/global/project/project-snapshot'

/**
 * Fleet-owned preview lifecycle/binding tables are not project-owned, so the
 * time machine neither captures nor restores them. This list is surfaced in
 * previews/restores instead of pretending those surfaces rolled back.
 */
export const PROJECT_TIME_MACHINE_DEGRADED = [
    {
        surface: 'pull_request_previews',
        reason: 'owned by svc-fleet; preview lifecycle state is not captured or restored by the project time machine',
    },
    {
        surface:
            'preview_secret_bindings / preview_dependency_bindings / preview_protection_bindings',
        reason: 'owned by svc-fleet; project-owned preview config (service preview templates, environment preview settings, preview variable overrides) is captured instead',
    },
] as const

export type ProjectSnapshotCaptureResult = {
    snapshot: ProjectSnapshotSummary
    redactedPaths: string[]
    sectionCounts: Record<string, number>
}

export type ProjectSnapshotDiffResult = {
    snapshot: ProjectSnapshotSummary
    currentSnapshotHash: string
    changes: ProjectRestorePreview['changes']
    keys: ProjectRestorePreview['keys']
    sectionCounts: ProjectRestorePreview['sectionCounts']
    skippedSecrets: string[]
    unchanged: boolean
}

export type ProjectSnapshotPreviewResult = ProjectRestorePreview & {
    snapshot: ProjectSnapshotSummary
    degraded: readonly { surface: string; reason: string }[]
}

export type ProjectSnapshotRestoreResult = {
    restorePoint: ProjectRestorePointSummary
    snapshot: ProjectSnapshotSummary
    preRestoreSnapshotId: string | null
    skippedSecrets: string[]
    applied: Record<string, number>
    skippedRemovals: string[]
    appliedAt: string
    changes: ProjectRestorePreview['changes']
    keys: ProjectRestorePreview['keys']
    verification: Record<string, unknown>
}

function sectionCountsOf(
    snapshot: ProjectSnapshotDocument
): Record<string, number> {
    return {
        project: 1,
        groups: Object.keys(snapshot.groups).length,
        groupSettings: Object.keys(snapshot.groupSettings).length,
        groupDependencies: Object.keys(snapshot.groupDependencies).length,
        environments: Object.keys(snapshot.environments).length,
        serviceEnvironments: Object.keys(snapshot.serviceEnvironments).length,
        environmentVariables: Object.keys(snapshot.environmentVariables).length,
        services: Object.keys(snapshot.services).length,
        serviceDependencies: Object.keys(snapshot.serviceDependencies).length,
        serviceReleasePolicies: Object.keys(snapshot.serviceReleasePolicies)
            .length,
        serviceSettings: Object.keys(snapshot.serviceSettings).length,
        projectDomains: Object.keys(snapshot.projectDomains).length,
        serviceDomainMappings: Object.keys(snapshot.serviceDomainMappings)
            .length,
    }
}

function skippedRemovalMatches(
    path: string,
    skippedRemovals: readonly string[]
): boolean {
    return skippedRemovals.some((entry) => {
        const [kind, id] = entry.split(':')
        const section =
            kind === 'service'
                ? 'services'
                : kind === 'environment'
                  ? 'environments'
                  : 'groups'
        return path.startsWith(`${section}.${id ?? ''}.`)
    })
}

function extractFailureCode(error: unknown): {
    code: string | null
    reason: string
} {
    if (
        error instanceof ProjectRestoreConflict ||
        error instanceof ProjectSnapshotInvalid ||
        error instanceof ProjectSnapshotNotFound ||
        error instanceof ProjectRestoreUnconfirmed
    ) {
        return { code: error.code, reason: error.reason }
    }
    if (
        error !== null &&
        typeof error === 'object' &&
        'reason' in error &&
        typeof (error as { reason?: unknown }).reason === 'string'
    ) {
        const candidate = error as { reason: string; code?: unknown }
        return {
            code: typeof candidate.code === 'string' ? candidate.code : null,
            reason: candidate.reason,
        }
    }
    return {
        code: null,
        reason: error instanceof Error ? error.message : String(error),
    }
}

/**
 * Project-wide time machine (I05-5).
 *
 * Captures redacted whole-project snapshots, diffs live state against a
 * snapshot id or timestamp, previews a restore with no writes, and executes a
 * confirmed restore through the feature-owned transactional restore adapter.
 * Every read/write proves project access and is scoped by the request tenant.
 */
export class ProjectTimeMachineServiceImpl {
    captureSnapshot(
        projectId: string,
        actorId: string,
        options: {
            source?: Extract<
                ProjectSnapshotSource,
                'manual' | 'scheduled' | 'config_write'
            >
            note?: string | null
        } = {}
    ) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, actorId, 'admin')
            const organizationId = currentOrganizationId()
            const store = yield* ProjectSnapshotStore
            const source = yield* store.sourceForProject(
                organizationId,
                projectId
            )
            if (!source) {
                return yield* Effect.fail(
                    new ProjectSnapshotNotFound({
                        code: 'snapshot_not_found',
                        reason: 'the project does not exist in this organization',
                    })
                )
            }
            const snapshot = buildProjectSnapshot(source)
            const snapshotHash = projectSnapshotHash(snapshot)
            const latest = yield* store.latestSnapshot(
                organizationId,
                projectId
            )
            const row = yield* store.insertSnapshot({
                organizationId,
                projectId,
                capturedAt: new Date(),
                source: options.source ?? 'manual',
                snapshot,
                snapshotHash,
                parentSnapshotId: latest?.id ?? null,
                actorId,
                note: options.note ?? null,
            })
            yield* this.recordActivity({
                projectId,
                actorId,
                kind: 'time_machine_snapshot_captured',
                detail: `Captured project snapshot ${row.id}`,
                metadata: {
                    snapshotId: row.id,
                    source: options.source ?? 'manual',
                    snapshotHash,
                },
            })
            return {
                snapshot: toSnapshotView(row),
                redactedPaths: projectSnapshotRedactedPaths(snapshot),
                sectionCounts: sectionCountsOf(snapshot),
            } satisfies ProjectSnapshotCaptureResult
        })
    }

    listSnapshots(projectId: string, actorId: string, limit = 50) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, actorId, 'read')
            const organizationId = currentOrganizationId()
            const store = yield* ProjectSnapshotStore
            const rows = yield* store.listSnapshots(
                organizationId,
                projectId,
                Math.min(Math.max(limit, 1), 200)
            )
            return {
                snapshots: rows.map((row) => toSnapshotView(row)),
            }
        })
    }

    getSnapshot(projectId: string, snapshotId: string, actorId: string) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, actorId, 'read')
            const organizationId = currentOrganizationId()
            const store = yield* ProjectSnapshotStore
            const row = yield* store.findSnapshot(
                organizationId,
                projectId,
                snapshotId
            )
            if (!row) {
                return yield* Effect.fail(
                    new ProjectSnapshotNotFound({
                        code: 'snapshot_not_found',
                        snapshotId,
                        reason: `snapshot "${snapshotId}" does not exist in this project`,
                    })
                )
            }
            const snapshot = yield* this.parseSnapshot(row.snapshot, snapshotId)
            return {
                snapshot: toSnapshotView(row),
                redactedPaths: projectSnapshotRedactedPaths(snapshot),
                sectionCounts: sectionCountsOf(snapshot),
            } satisfies ProjectSnapshotCaptureResult
        })
    }

    diffAt(
        projectId: string,
        input: { snapshotId?: string; at?: string },
        actorId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, actorId, 'read')
            const organizationId = currentOrganizationId()
            const store = yield* ProjectSnapshotStore
            const row = yield* this.resolveSnapshot(
                store,
                organizationId,
                projectId,
                input
            )
            const target = yield* this.parseSnapshot(row.snapshot, row.id)
            const source = yield* store.sourceForProject(
                organizationId,
                projectId
            )
            if (!source) {
                return yield* Effect.fail(
                    new ProjectSnapshotNotFound({
                        code: 'snapshot_not_found',
                        snapshotId: row.id,
                        reason: 'the project does not exist in this organization',
                    })
                )
            }
            const current = buildProjectSnapshot(source)
            const diff = diffProjectSnapshots(current, target)
            return {
                snapshot: toSnapshotView(row),
                currentSnapshotHash: projectSnapshotHash(current),
                changes: diff.changes,
                keys: diff.changes.map((change) => ({
                    key: change.path,
                    kind: change.kind,
                })),
                sectionCounts: diff.sectionCounts,
                skippedSecrets: projectSnapshotRedactedPaths(target),
                unchanged: diff.changes.length === 0,
            } satisfies ProjectSnapshotDiffResult
        })
    }

    previewRestore(projectId: string, snapshotId: string, actorId: string) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, actorId, 'read')
            const organizationId = currentOrganizationId()
            const store = yield* ProjectSnapshotStore
            const row = yield* this.loadSnapshot(
                store,
                organizationId,
                projectId,
                snapshotId
            )
            const target = yield* this.parseSnapshot(row.snapshot, row.id)
            const source = yield* store.sourceForProject(
                organizationId,
                projectId
            )
            if (!source) {
                return yield* Effect.fail(
                    new ProjectSnapshotNotFound({
                        code: 'snapshot_not_found',
                        snapshotId: row.id,
                        reason: 'the project does not exist in this organization',
                    })
                )
            }
            const current = buildProjectSnapshot(source)
            const preview = previewProjectSnapshotRestore(current, target)
            return {
                snapshot: toSnapshotView(row),
                ...preview,
                degraded: PROJECT_TIME_MACHINE_DEGRADED,
            } satisfies ProjectSnapshotPreviewResult
        })
    }

    restore(
        projectId: string,
        snapshotId: string,
        input: { confirm: boolean },
        actorId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, actorId, 'admin')
            if (input.confirm !== true) {
                return yield* Effect.fail(
                    new ProjectRestoreUnconfirmed({
                        code: 'restore_unconfirmed',
                        reason: 'restoring a project snapshot requires confirm: true',
                    })
                )
            }
            const organizationId = currentOrganizationId()
            const store = yield* ProjectSnapshotStore
            const row = yield* this.loadSnapshot(
                store,
                organizationId,
                projectId,
                snapshotId
            )
            const target = yield* this.parseSnapshot(row.snapshot, row.id)
            const beforeSource = yield* store.sourceForProject(
                organizationId,
                projectId
            )
            if (!beforeSource) {
                return yield* Effect.fail(
                    new ProjectRestoreConflict({
                        code: 'restore_conflict',
                        reason: 'the project no longer exists in this organization',
                    })
                )
            }
            const before = buildProjectSnapshot(beforeSource)
            const preview = previewProjectSnapshotRestore(before, target)
            const startedAt = new Date()
            const restorePoint = yield* store.insertRestorePoint({
                organizationId,
                projectId,
                snapshotId: row.id,
                targetTime: row.capturedAt,
                status: 'running',
                targetHash: row.snapshotHash,
                plan: {
                    keys: preview.keys,
                    sectionCounts: preview.sectionCounts,
                    unchanged: preview.unchanged,
                },
                preview: {
                    sectionCounts: preview.sectionCounts,
                    skippedSecrets: preview.skippedSecrets,
                },
                requestedBy: actorId,
                confirmedBy: actorId,
                startedAt,
            })

            const failRestorePoint = (
                error: unknown
            ): Effect.Effect<void, never, never> =>
                Effect.gen(function* () {
                    const info = extractFailureCode(error)
                    yield* store
                        .updateRestorePoint(
                            organizationId,
                            projectId,
                            restorePoint.id,
                            {
                                status: 'failed',
                                error: info.reason,
                                refusalCode: info.code,
                                refusalReason: info.reason,
                                completedAt: new Date(),
                            }
                        )
                        .pipe(Effect.ignore)
                })

            const preExit = yield* Effect.exit(
                store.insertSnapshot({
                    organizationId,
                    projectId,
                    capturedAt: new Date(),
                    source: 'pre_restore',
                    snapshot: before,
                    snapshotHash: projectSnapshotHash(before),
                    parentSnapshotId: row.id,
                    actorId,
                    note: `Pre-restore capture for restore point ${restorePoint.id}`,
                })
            )
            if (Exit.isFailure(preExit)) {
                const failure = Cause.squash(preExit.cause)
                yield* failRestorePoint(failure)
                return yield* Effect.fail(
                    new ProjectRestoreConflict({
                        code: 'restore_conflict',
                        reason: `could not capture the pre-restore snapshot: ${extractFailureCode(failure).reason}`,
                    })
                )
            }
            const preSnapshot = preExit.value
            yield* store.updateRestorePoint(
                organizationId,
                projectId,
                restorePoint.id,
                { preRestoreSnapshotId: preSnapshot.id }
            )

            const restorePort = yield* ProjectSnapshotRestorePort
            const applyExit = yield* Effect.exit(
                restorePort.restore({
                    organizationId,
                    projectId,
                    actorId,
                    target,
                })
            )
            if (Exit.isFailure(applyExit)) {
                const typedFailure = Cause.findErrorOption(applyExit.cause)
                const failure = Option.isSome(typedFailure)
                    ? typedFailure.value
                    : Cause.squash(applyExit.cause)
                yield* failRestorePoint(failure)
                if (Option.isSome(typedFailure)) {
                    return yield* Effect.fail(typedFailure.value as never)
                }
                return yield* Effect.die(failure)
            }
            const outcome: ProjectSnapshotRestoreOutcome = applyExit.value

            const verification = yield* this.verifyRestore(
                store,
                organizationId,
                projectId,
                target,
                outcome
            )
            if (verification.unexpectedPaths.length > 0) {
                const reason = `restore verification failed; live config still differs at: ${verification.unexpectedPaths.slice(0, 10).join(', ')}`
                yield* store.updateRestorePoint(
                    organizationId,
                    projectId,
                    restorePoint.id,
                    {
                        status: 'failed',
                        error: reason,
                        refusalCode: 'restore_conflict',
                        refusalReason: reason,
                        applied: outcome.applied,
                        verification: verification.record,
                        completedAt: new Date(),
                    }
                )
                return yield* Effect.fail(
                    new ProjectRestoreConflict({
                        code: 'restore_conflict',
                        reason,
                    })
                )
            }

            const completed = yield* store.updateRestorePoint(
                organizationId,
                projectId,
                restorePoint.id,
                {
                    status: 'completed',
                    applied: outcome.applied,
                    verification: verification.record,
                    completedAt: new Date(),
                }
            )
            const summary = completed
                ? toRestorePointSummary(completed)
                : toRestorePointSummary(restorePoint)
            yield* this.recordActivity({
                projectId,
                actorId,
                kind: 'time_machine_restored',
                detail: `Restored project snapshot ${row.id} (restore point ${restorePoint.id})`,
                metadata: {
                    snapshotId: row.id,
                    restorePointId: restorePoint.id,
                    preRestoreSnapshotId: preSnapshot.id,
                    skippedSecrets: outcome.skippedSecrets.length,
                    skippedRemovals: outcome.skippedRemovals.length,
                },
            })
            return {
                restorePoint: summary,
                snapshot: toSnapshotView(row),
                preRestoreSnapshotId: preSnapshot.id,
                skippedSecrets: outcome.skippedSecrets,
                applied: outcome.applied,
                skippedRemovals: outcome.skippedRemovals,
                appliedAt: outcome.appliedAt,
                changes: preview.changes,
                keys: preview.keys,
                verification: verification.record,
            } satisfies ProjectSnapshotRestoreResult
        })
    }

    listRestorePoints(projectId: string, actorId: string, limit = 50) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, actorId, 'read')
            const organizationId = currentOrganizationId()
            const store = yield* ProjectSnapshotStore
            const rows = yield* store.listRestorePoints(
                organizationId,
                projectId,
                Math.min(Math.max(limit, 1), 200)
            )
            return {
                restorePoints: rows.map((row) => toRestorePointSummary(row)),
            }
        })
    }

    private loadSnapshot(
        store: ProjectSnapshotStoreShape,
        organizationId: string,
        projectId: string,
        snapshotId: string
    ) {
        return Effect.gen(function* () {
            const row = yield* store.findSnapshot(
                organizationId,
                projectId,
                snapshotId
            )
            if (!row) {
                return yield* Effect.fail(
                    new ProjectSnapshotNotFound({
                        code: 'snapshot_not_found',
                        snapshotId,
                        reason: `snapshot "${snapshotId}" does not exist in this project`,
                    })
                )
            }
            return row
        })
    }

    private resolveSnapshot(
        store: ProjectSnapshotStoreShape,
        organizationId: string,
        projectId: string,
        input: { snapshotId?: string; at?: string }
    ) {
        return Effect.gen(function* () {
            if (input.snapshotId !== undefined) {
                return yield* (yield* Effect.succeed(store))
                    .findSnapshot(organizationId, projectId, input.snapshotId)
                    .pipe(
                        Effect.flatMap((row) =>
                            row
                                ? Effect.succeed(row)
                                : Effect.fail(
                                      new ProjectSnapshotNotFound({
                                          code: 'snapshot_not_found',
                                          snapshotId: input.snapshotId,
                                          reason: `snapshot "${input.snapshotId}" does not exist in this project`,
                                      })
                                  )
                        )
                    )
            }
            if (input.at === undefined) {
                return yield* Effect.fail(
                    new ProjectSnapshotInvalid({
                        code: 'snapshot_invalid',
                        reason: 'diff requires either snapshotId or at (ISO timestamp)',
                    })
                )
            }
            const parsed = new Date(input.at)
            if (Number.isNaN(parsed.getTime())) {
                return yield* Effect.fail(
                    new ProjectSnapshotInvalid({
                        code: 'snapshot_invalid',
                        reason: `"${input.at}" is not a valid ISO timestamp`,
                    })
                )
            }
            const row = yield* store.findSnapshotAtOrBefore(
                organizationId,
                projectId,
                parsed
            )
            if (!row) {
                return yield* Effect.fail(
                    new ProjectSnapshotNotFound({
                        code: 'snapshot_not_found',
                        reason: `no project snapshot exists at or before ${input.at}`,
                    })
                )
            }
            return row
        })
    }

    private parseSnapshot(
        value: unknown,
        snapshotId: string
    ): Effect.Effect<ProjectSnapshotDocument, ProjectSnapshotInvalid> {
        if (!isProjectSnapshotDocument(value)) {
            return Effect.fail(
                new ProjectSnapshotInvalid({
                    code: 'snapshot_invalid',
                    snapshotId,
                    reason: 'stored snapshot is not a valid version 1 project snapshot',
                })
            )
        }
        return Effect.succeed(value)
    }

    private verifyRestore(
        store: ProjectSnapshotStoreShape,
        organizationId: string,
        projectId: string,
        target: ProjectSnapshotDocument,
        outcome: ProjectSnapshotRestoreOutcome
    ) {
        return Effect.gen(function* () {
            const exit = yield* Effect.exit(
                store.sourceForProject(organizationId, projectId)
            )
            if (Exit.isFailure(exit) || exit.value === null) {
                return {
                    record: {
                        verified: false,
                        reason: 'post-restore state could not be read back',
                        applied: outcome.applied,
                    } as Record<string, unknown>,
                    unexpectedPaths: [] as string[],
                }
            }
            const post = buildProjectSnapshot(exit.value)
            const remaining = diffProjectSnapshots(target, post)
            const remainingPaths = remaining.changes.map(
                (change) => change.path
            )
            const skipped = new Set(outcome.skippedSecrets)
            const unexpectedPaths = remainingPaths.filter(
                (path) =>
                    !skipped.has(path) &&
                    !skippedRemovalMatches(path, outcome.skippedRemovals)
            )
            return {
                record: {
                    verified: unexpectedPaths.length === 0,
                    postSnapshotHash: projectSnapshotHash(post),
                    remainingChanges: remainingPaths,
                    unexpectedChanges: unexpectedPaths,
                    skippedSecrets: outcome.skippedSecrets,
                    skippedRemovals: outcome.skippedRemovals,
                    sectionCounts: remaining.sectionCounts,
                } as Record<string, unknown>,
                unexpectedPaths,
            }
        })
    }

    private recordActivity(input: {
        projectId: string
        actorId: string
        kind: 'time_machine_snapshot_captured' | 'time_machine_restored'
        detail: string
        metadata: Record<string, unknown>
    }) {
        return Effect.gen(function* () {
            const recorder = yield* Effect.serviceOption(ActivityRecorder)
            if (Option.isNone(recorder)) {
                yield* Effect.logWarning(
                    `${input.kind} activity for project ${input.projectId} could not be recorded: activity recorder not available`
                )
                return
            }
            yield* recorder.value
                .record({
                    projectId: input.projectId,
                    actorId: input.actorId,
                    actorKind: 'user',
                    kind: input.kind,
                    resourceKind: 'project',
                    resourceId: input.projectId,
                    resourceLabel: input.projectId,
                    href: `/projects/${input.projectId}/config-history`,
                    detail: input.detail,
                    metadata: input.metadata,
                })
                .pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `${input.kind} activity for project ${input.projectId} could not be recorded: ${String(cause)}`
                        )
                    )
                )
        })
    }
}

export type ProjectTimeMachineServiceShape = ProjectTimeMachineServiceImpl

export class ProjectTimeMachineService extends Context.Service<
    ProjectTimeMachineService,
    ProjectTimeMachineServiceShape
>()('project/ProjectTimeMachineService') {
    static readonly live = class ProjectTimeMachineServiceLive
        extends ProjectTimeMachineServiceImpl
        implements ProjectTimeMachineServiceShape {}
}

export { PROJECT_DIFF_SECTIONS }
export type { ProjectDiffSection }
