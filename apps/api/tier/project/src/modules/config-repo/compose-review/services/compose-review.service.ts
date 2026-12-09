import { Context, Effect } from 'effect'

import type {
    ComposeReviewApplyInput,
    ComposeReviewPlanInput,
    ServiceComposeReviewView,
} from '@deployer/project-contracts'

import {
    ProjectConflict,
    ProjectInvalid,
    ResourceMissing,
} from '@/modules/project/domain/project.errors'
import type { AttemptFailure } from '@/modules/project/project-effects'

import { DatabasePort } from '@project/core/database/database.port'

import {
    composeReviewStatus,
    fingerprintOf,
    planComposeCheck,
    sameComposeSource,
    serviceComposeConfigHash,
    type ComposeSourceIdentity,
} from '../domain/compose-review'
import type {
    ComposeDiff,
    ComposeSnapshot,
} from '../domain/compose-snapshot'
import {
    ServiceComposeReviewRepository,
    type ComposeReviewServiceFacts,
    type ServiceComposeReviewRecord,
} from '../repositories/service-compose-review.repository'

/**
 * The compose review rules, server-side.
 *
 * `plan` is the block plan: it records what a fresh read found and turns a
 * difference into a pending review; it never moves the baseline. `apply` is the
 * reviewer's accept and is version- and fingerprint-guarded.
 *
 * The runtime queue worker is the enforcement point; this service is what the
 * screen (through the BFF) and the manifest/CLI write.
 */
export type ComposeReviewServiceShape = {
    readonly read: (
        projectId: string,
        serviceId: string
    ) => Effect.Effect<
        ServiceComposeReviewView,
        AttemptFailure,
        ServiceComposeReviewRepository | DatabasePort
    >
    readonly plan: (
        projectId: string,
        serviceId: string,
        input: ComposeReviewPlanInput
    ) => Effect.Effect<
        ServiceComposeReviewView,
        AttemptFailure,
        ServiceComposeReviewRepository | DatabasePort
    >
    readonly apply: (
        projectId: string,
        serviceId: string,
        input: ComposeReviewApplyInput,
        reviewedBy: string | null
    ) => Effect.Effect<
        ServiceComposeReviewView,
        AttemptFailure,
        ServiceComposeReviewRepository | DatabasePort
    >
}

function emptyDiff(): ComposeDiff {
    return {
        sourceChanged: false,
        pathChanged: false,
        volumesChanged: false,
        networksChanged: false,
        added: [],
        removed: [],
        changed: [],
        hasChanges: false,
    }
}

function pendingOf(
    row: ServiceComposeReviewRecord
): ServiceComposeReviewView['pending'] {
    if (row.pendingFingerprint === null || row.pendingSnapshot === null)
        return null
    return {
        snapshot: row.pendingSnapshot,
        diff: row.pendingDiff ?? emptyDiff(),
        fingerprint: row.pendingFingerprint,
        at: row.pendingAt ?? row.checkedAt ?? new Date(0).toISOString(),
    }
}

function viewOf(row: ServiceComposeReviewRecord): ServiceComposeReviewView {
    return {
        serviceId: row.serviceId,
        status: composeReviewStatus(row),
        provider: row.provider,
        appId: row.appId,
        owner: row.owner,
        repo: row.repo,
        branch: row.branch,
        path: row.path,
        fingerprint: row.fingerprint,
        reviewedFingerprint: row.reviewedFingerprint,
        serviceConfigHash: row.serviceConfigHash,
        baselineSnapshot: row.baselineSnapshot,
        pending: pendingOf(row),
        version: row.version,
        checkedAt: row.checkedAt,
        reviewedAt: row.reviewedAt,
        reviewedBy: row.reviewedBy,
    }
}

function missingView(input: {
    serviceId: string
    source: ComposeSourceIdentity
    snapshot?: ComposeSnapshot
    serviceConfigHash: string
}): ServiceComposeReviewView {
    return {
        serviceId: input.serviceId,
        status: 'missing',
        provider: input.source.provider,
        appId: input.source.appId,
        owner: input.source.owner,
        repo: input.source.repo,
        branch: input.source.branch,
        path: input.source.path,
        fingerprint:
            input.snapshot === undefined
                ? null
                : fingerprintOf(input.snapshot),
        reviewedFingerprint: null,
        serviceConfigHash: input.serviceConfigHash,
        baselineSnapshot: null,
        pending: null,
        version: 0,
        checkedAt: null,
        reviewedAt: null,
        reviewedBy: null,
    }
}

function emptyView(serviceId: string): ServiceComposeReviewView {
    return {
        serviceId,
        status: 'missing',
        provider: 'github',
        appId: '',
        owner: '',
        repo: '',
        branch: '',
        path: '',
        fingerprint: null,
        reviewedFingerprint: null,
        serviceConfigHash: null,
        baselineSnapshot: null,
        pending: null,
        version: 0,
        checkedAt: null,
        reviewedAt: null,
        reviewedBy: null,
    }
}

function serviceComposeHash(facts: ComposeReviewServiceFacts): string {
    return serviceComposeConfigHash({
        builderId: facts.builderId,
        builderConfig: facts.builderConfig,
    })
}

/**
 * A snapshot describes one file and the source names which one. They must
 * agree, or a plan would record one identity and compare another.
 */
function assertSnapshotSource(
    snapshot: ComposeSnapshot,
    source: ComposeSourceIdentity
): Effect.Effect<void, ProjectInvalid> {
    if (snapshot.path !== source.path) {
        return Effect.fail(
            new ProjectInvalid({
                reason: `The snapshot names '${snapshot.path}', but the compose source names '${source.path}'.`,
            })
        )
    }
    return Effect.void
}

export class ComposeReviewService extends Context.Service<
    ComposeReviewService,
    ComposeReviewServiceShape
>()('project/ComposeReviewService') {
    static readonly live = class ComposeReviewServiceImpl implements ComposeReviewServiceShape {
        private factsFor(
            projectId: string,
            serviceId: string
        ): Effect.Effect<
            ComposeReviewServiceFacts,
            AttemptFailure,
            ServiceComposeReviewRepository | DatabasePort
        > {
            return Effect.gen(function* () {
                const repository = yield* ServiceComposeReviewRepository
                const facts = yield* repository.serviceFacts(serviceId)
                if (facts === null) {
                    return yield* Effect.fail(
                        new ResourceMissing({
                            reason: `Service '${serviceId}' does not exist.`,
                        })
                    )
                }
                if (facts.projectId !== projectId) {
                    return yield* Effect.fail(
                        new ResourceMissing({
                            reason: `Service '${serviceId}' is not in project '${projectId}'.`,
                        })
                    )
                }
                return facts
            })
        }

        read(
            projectId: string,
            serviceId: string
        ): ReturnType<ComposeReviewServiceShape['read']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.factsFor(projectId, serviceId)
                const repository = yield* ServiceComposeReviewRepository
                const row = yield* repository.read(serviceId)
                return row === null ? emptyView(serviceId) : viewOf(row)
            })
        }

        plan(
            projectId: string,
            serviceId: string,
            input: ComposeReviewPlanInput
        ): ReturnType<ComposeReviewServiceShape['plan']> {
            return Effect.gen({ self: this }, function* () {
                const facts = yield* this.factsFor(projectId, serviceId)
                yield* assertSnapshotSource(input.snapshot, input.source)
                const repository = yield* ServiceComposeReviewRepository
                const existing = yield* repository.read(serviceId)
                const at = new Date().toISOString()
                const configHash = serviceComposeHash(facts)
                if (existing === null) {
                    return missingView({
                        serviceId,
                        source: input.source,
                        snapshot: input.snapshot,
                        serviceConfigHash: configHash,
                    })
                }
                const result = planComposeCheck({
                    baseline: existing.baselineSnapshot,
                    reviewedFingerprint: existing.reviewedFingerprint,
                    snapshot: input.snapshot,
                    sourceChanged: !sameComposeSource(existing, input.source),
                    at,
                })
                if (result.pending === null) {
                    const row = yield* repository.setChecked(serviceId, {
                        source: input.source,
                        fingerprint: result.fingerprint,
                        serviceConfigHash: configHash,
                        checkedAt: at,
                    })
                    return viewOf(row)
                }
                const row = yield* repository.upsertPlan(serviceId, {
                    source: input.source,
                    fingerprint: result.fingerprint,
                    serviceConfigHash: configHash,
                    checkedAt: at,
                    pending: result.pending,
                })
                return viewOf(row)
            })
        }

        apply(
            projectId: string,
            serviceId: string,
            input: ComposeReviewApplyInput,
            reviewedBy: string | null
        ): ReturnType<ComposeReviewServiceShape['apply']> {
            return Effect.gen({ self: this }, function* () {
                const facts = yield* this.factsFor(projectId, serviceId)
                yield* assertSnapshotSource(input.snapshot, input.source)
                const fingerprint = fingerprintOf(input.snapshot)
                if (fingerprint !== input.fingerprint) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason:
                                'The snapshot does not match the fingerprint the review was planned with. Check the file again.',
                        })
                    )
                }
                const repository = yield* ServiceComposeReviewRepository
                const existing = yield* repository.read(serviceId)
                const at = new Date().toISOString()
                const configHash = serviceComposeHash(facts)

                if (existing === null) {
                    if (input.expectedVersion !== 0) {
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason:
                                    'No compose review exists yet; expected version 0 for the first review.',
                            })
                        )
                    }
                    const row = yield* repository.applyBaseline(
                        serviceId,
                        0,
                        {
                            source: input.source,
                            snapshot: input.snapshot,
                            fingerprint,
                            serviceConfigHash: configHash,
                            reviewedBy,
                            at,
                        }
                    )
                    if (row === null) {
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason:
                                    'Another reviewer recorded the first compose review at the same time. Reload and review again.',
                            })
                        )
                    }
                    return viewOf(row)
                }

                if (input.expectedVersion !== existing.version) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: `The compose review changed since it was read (version ${String(existing.version)}, expected ${String(input.expectedVersion)}). Reload and review the current state.`,
                        })
                    )
                }
                if (
                    existing.pendingFingerprint !== null &&
                    existing.pendingFingerprint !== fingerprint
                ) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason:
                                'The compose file changed again since this change was planned. Check for changes and review the current file.',
                        })
                    )
                }
                if (
                    existing.pendingFingerprint === null &&
                    fingerprint !== existing.reviewedFingerprint
                ) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason:
                                'There is no planned change to accept. Check the compose file for changes first.',
                        })
                    )
                }
                if (!sameComposeSource(existing, input.source)) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason:
                                'The repository, branch or file changed since the review was planned. Check for changes and review the current file.',
                        })
                    )
                }
                if (existing.serviceConfigHash !== configHash) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason:
                                'The service’s compose configuration (builder, file or profiles) changed since the review was planned. Check for changes and review the current configuration.',
                        })
                    )
                }
                const row = yield* repository.applyBaseline(
                    serviceId,
                    input.expectedVersion,
                    {
                        source: input.source,
                        snapshot: input.snapshot,
                        fingerprint,
                        serviceConfigHash: configHash,
                        reviewedBy,
                        at,
                    }
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason:
                                'The compose review changed while it was being accepted. Reload and review the current state.',
                        })
                    )
                }
                return viewOf(row)
            })
        }
    }
}
