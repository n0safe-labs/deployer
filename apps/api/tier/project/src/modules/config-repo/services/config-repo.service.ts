import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    ConfigApplyResult,
    ConfigCommit,
    ConfigManaged,
    ConfigPlan,
    ConfigPublishFileDiff,
    ConfigPublishMode,
    ConfigPublishPreview,
    ConfigPublishResult,
    ConfigRepoFileDraft,
    ConfigRepoProjectPlan,
} from '@deployer/project-contracts'
import { ApiEnvironment } from '@deployer/shared/config/env/env.module'

import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { redactedPaths } from '@/modules/config-history/domain/config-snapshot'
import {
    ConfigRevisionStore,
    type ConfigResourceType,
} from '@/modules/config-history/repositories/config-history.repository'
import { ConfigHistoryService } from '@/modules/config-history/services/config-history.service'
import {
    diffManifest,
    hashValue,
    readManifestLock,
    type ManifestDiff,
} from '@/modules/manifest/services/manifest-diff'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import { assertProjectAccess } from '@/modules/project/services/project-access'

import { redactConfigRepoRemoteUrl } from '../domain/config-repo-connection'
import {
    composeConfigRepository,
    type ComposedProject,
    type ConfigRepoFile,
} from '../domain/config-repo-documents'
import {
    describeTrustRefusal,
    evaluateCommitTrust,
    type ConfigRepoTrustPolicy,
} from '../domain/config-repo-trust'
import {
    ConfigRepoConflict,
    ConfigRepoForbidden,
    ConfigRepoInvalid,
    ConfigRepoUnavailable,
    ConfigRevisionMissing,
    ConfigRevisionNotFound,
} from '../domain/config-repo.errors'
import {
    ConfigRepoStore,
    type ConfigRepoProjectWrite,
    type ConfigRepoSnapshot,
} from '../repositories/config-revision.repository'

import {
    ConfigRepoGit,
    type ConfigRepoCommitInfo,
    type ConfigRepoGitShape,
} from './config-repo-git'
import { ConfigRepoGitResolver } from './config-repo-git-resolver'
import {
    createConfigRepoPullRequest,
    parseRemote,
    providerTokenFor,
    pullRequestBody,
    pullRequestTitle,
} from './config-repo-pull-request'

export type ConfigRepoActor = {
    readonly userId: string
    readonly role: string
}

type PlannedProject = {
    composed: ComposedProject
    diff: ManifestDiff
    ownerId: string
    projectId: string
    exists: boolean
}

type LoadedPlan = {
    plan: ConfigPlan
    projects: PlannedProject[]
}

const CONFIG_REPO_COMMIT_REFUSAL =
    'Commit the change in git first; a plan or apply against a dirty tree cannot be attributed to a commit.'

/** The provider's compare URL, derived from the remote without an API token. */
function compareUrlFor(
    remoteUrl: string | null,
    base: string,
    branch: string
): string | null {
    if (remoteUrl === null) return null
    const safeRemote = redactConfigRepoRemoteUrl(remoteUrl) ?? remoteUrl
    const normalized = safeRemote
        .replace(/^git@([^:]+):/, 'https://$1/')
        .replace(/\.git$/, '')
        .replace(/\/$/, '')
    const provider = parseRemote(remoteUrl)?.provider
    if (provider === 'github') {
        return `${normalized}/compare/${base}...${branch}?expand=1`
    }
    if (provider === 'gitlab') {
        return `${normalized}/-/compare/${base}...${branch}`
    }
    if (provider === 'bitbucket') {
        return `${normalized}/branches/compare/${branch}..${base}`
    }
    // Everything else is treated as Gitea (the provider client's fallback);
    // its compare page is the honest no-token path for a pull-request publish.
    if (provider === 'gitea') {
        return `${normalized}/compare/${base}...${branch}`
    }
    return null
}

/** Stable order for the publish preview's hash: path, then content. */
function sortDrafts(
    files: readonly ConfigRepoFileDraft[]
): ConfigRepoFileDraft[] {
    return [...files].sort((left, right) =>
        left.path === right.path
            ? left.content.localeCompare(right.content)
            : left.path.localeCompare(right.path)
    )
}

/**
 * The git-backed configuration repository (FEAT-160).
 *
 * `plan` is a pure read of a commit plus live state; `apply` recomputes it,
 * refuses a different hash (stale or dirty plan), writes the changes as one
 * transaction and records the commit in `config_revisions`. `rollback` re-applies
 * a PRIOR commit — it never rewrites git history. `drift` answers "has live state
 * left the applied commit?" without side effects.
 */
class ConfigRepoServiceImpl {
    /** Comma-separated, trimmed, empties dropped. */
    private list(value: string): string[] {
        return value
            .split(',')
            .map((entry) => entry.trim())
            .filter((entry) => entry !== '')
    }

    /**
     * Resolve the git instance for this call: the active tenant connection when
     * one exists (or the environment-configured repo when none does). Existing
     * specs provide a fake `ConfigRepoGit` directly and no resolver, so the
     * fallback keeps their behaviour unchanged.
     */
    private resolveGit(): Effect.Effect<
        ConfigRepoGitShape,
        ConfigRepoUnavailable,
        ConfigRepoGit
    > {
        return Effect.gen(function* () {
            const resolver = yield* Effect.serviceOption(ConfigRepoGitResolver)
            if (Option.isSome(resolver)) {
                return yield* resolver.value.resolve()
            }
            return yield* ConfigRepoGit
        })
    }

    private policy() {
        return Effect.gen({ self: this }, function* () {
            const env = yield* ApiEnvironment
            return {
                trustedSigners: this.list(
                    env.get('CONFIG_REPO_TRUSTED_SIGNERS')
                ),
                trustedAuthors: this.list(
                    env.get('CONFIG_REPO_TRUSTED_AUTHORS')
                ),
                allowUntrusted: env.get('CONFIG_REPO_ALLOW_UNTRUSTED'),
            } satisfies ConfigRepoTrustPolicy
        })
    }

    private readCommitFiles(git: ConfigRepoGitShape, sha: string) {
        return Effect.gen(function* () {
            const paths = (yield* git.listFiles(sha)).filter((path) =>
                path.endsWith('.yaml')
            )
            const files: ConfigRepoFile[] = []
            for (const path of paths) {
                files.push({
                    path,
                    content: yield* git.readFile(sha, path),
                })
            }
            return files
        })
    }

    /** Compose the commit and diff it against live state. No writes. */
    private loadPlan(
        git: ConfigRepoGitShape,
        snapshot: ConfigRepoSnapshot,
        commit: ConfigRepoCommitInfo,
        trust: ConfigPlan['trust']
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ConfigRepoStore
            const files = yield* this.readCommitFiles(git, commit.sha)
            const composed = composeConfigRepository(files)
            const errors = [...composed.errors]
            const planned: PlannedProject[] = []
            const projectPlans: ConfigRepoProjectPlan[] = []

            for (const project of composed.projects) {
                const existing = snapshot.projects.find(
                    (row) => row.name === project.name
                )
                const owner = yield* store.findUserByEmail(project.ownerEmail)
                if (!owner) {
                    errors.push({
                        file: `projects/${project.name}/project.yaml`,
                        message: `ownerEmail "${project.ownerEmail}" is not a user on this platform`,
                    })
                    continue
                }
                const projectId = existing?.id ?? randomUUID()
                const lock = existing
                    ? readManifestLock(existing.metadata)
                    : null
                const groupTree = snapshot.groups.find(
                    (entry) => entry.projectId === existing?.id
                )
                const state = {
                    project: {
                        name: existing?.name ?? project.name,
                        description: existing?.description ?? null,
                        baseDomain: existing?.baseDomain ?? null,
                        env: {},
                        lock,
                    },
                    environments: snapshot.environments
                        .filter((row) => row.projectId === existing?.id)
                        .map((row) => ({
                            id: row.id,
                            name: row.name,
                            kind: row.kind,
                            description: row.description,
                        })),
                    groups: groupTree?.groups ?? [],
                    projectGroupId: groupTree?.projectGroupId ?? null,
                    services: snapshot.services.filter(
                        (row) => row.projectId === existing?.id
                    ),
                    // Project domains are described by the manifest and
                    // verified elsewhere; this slice never provisions them.
                    projectDomains: [] as string[],
                }
                const diff = diffManifest(state, project.manifest, {
                    projectId,
                    lock,
                })
                planned.push({
                    composed: project,
                    diff,
                    ownerId: owner.id,
                    projectId,
                    exists: existing !== undefined,
                })
                projectPlans.push({
                    project: project.name,
                    projectId: existing?.id ?? null,
                    manifestHash: diff.manifestHash,
                    planHash: diff.view.planHash,
                    noop: diff.view.noop,
                    summary: diff.view.summary,
                    changes: diff.view.changes,
                    issues: diff.view.issues,
                    resolvedConfig: diff.view.resolvedConfig,
                    preview: diff.view.preview,
                })
            }

            const planHash = hashValue({
                commit: commit.sha,
                projects: projectPlans.map((entry) => ({
                    project: entry.project,
                    manifestHash: entry.manifestHash,
                    planHash: entry.planHash,
                })),
                errors,
            })

            const totals = projectPlans.reduce(
                (total, entry) => ({
                    create: total.create + entry.summary.create,
                    update: total.update + entry.summary.update,
                    unchanged: total.unchanged + entry.summary.unchanged,
                    errors: total.errors + entry.summary.errors,
                }),
                { create: 0, update: 0, unchanged: 0, errors: 0 }
            )
            const summary = {
                ...totals,
                errors: totals.errors + errors.length,
            }

            return {
                plan: {
                    commit: commit.sha,
                    planHash,
                    trust,
                    organization: composed.organization?.name ?? null,
                    projects: projectPlans,
                    errors,
                    summary,
                },
                projects: planned,
            } satisfies LoadedPlan
        })
    }

    private guardedCommit(
        info: ConfigRepoCommitInfo,
        policy: ConfigRepoTrustPolicy
    ) {
        const trust = evaluateCommitTrust(info, policy)
        if (trust.status !== 'trusted') {
            return Effect.fail(
                new ConfigRepoForbidden({
                    reason: describeTrustRefusal(info, policy),
                })
            )
        }
        return Effect.succeed(trust)
    }

    /** Ensure the repo exists and resolve a commit (HEAD by default). */
    private head(git: ConfigRepoGit['Service']) {
        return Effect.gen(function* () {
            yield* git.ensure()
            const sha = yield* git.head()
            if (sha === null) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: 'the config repository has no commits yet; commit a document before planning',
                    })
                )
            }
            return sha
        })
    }

    status() {
        return Effect.gen({ self: this }, function* () {
            const git = yield* this.resolveGit()
            const store = yield* ConfigRepoStore
            const policy = yield* this.policy()
            yield* git.ensure()
            const sha = yield* git.head()
            const info = sha === null ? null : yield* git.commitInfo(sha)
            const branch = yield* git.currentBranch()
            const [dirty, revisionCount] = yield* Effect.all([
                git.isDirty(),
                store.revisionCount(),
            ])
            return {
                head:
                    info === null
                        ? null
                        : {
                              ...this.commitView(info),
                              trust: evaluateCommitTrust(info, policy),
                          },
                remoteUrl: redactConfigRepoRemoteUrl(git.remoteUrl),
                branch,
                dirty,
                policy,
                revisionCount,
            }
        })
    }

    plan(commit?: string) {
        return Effect.gen({ self: this }, function* () {
            const git = yield* this.resolveGit()
            const store = yield* ConfigRepoStore
            const policy = yield* this.policy()
            yield* git.ensure()
            const sha =
                commit === undefined
                    ? yield* this.head(git)
                    : yield* git.resolveCommit(commit)

            if (commit === undefined) {
                const dirty = yield* git.isDirty()
                if (dirty) {
                    return yield* Effect.fail(
                        new ConfigRepoConflict({
                            reason: CONFIG_REPO_COMMIT_REFUSAL,
                        })
                    )
                }
            }

            const info = yield* git.commitInfo(sha)
            const trust = yield* this.guardedCommit(info, policy)
            const snapshot = yield* store.snapshot()
            const loaded = yield* this.loadPlan(git, snapshot, info, trust)
            return loaded.plan
        })
    }

    apply(input: { commit: string; planHash: string; actor: ConfigRepoActor }) {
        return Effect.gen({ self: this }, function* () {
            const git = yield* this.resolveGit()
            const store = yield* ConfigRepoStore
            const policy = yield* this.policy()
            yield* git.ensure()

            const info = yield* git.commitInfo(input.commit)
            const trust = yield* this.guardedCommit(info, policy)

            const head = yield* this.head(git)
            if (head !== input.commit) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason: `HEAD moved to ${head.slice(0, 12)}; re-plan against it before applying ${input.commit.slice(0, 12)}.`,
                    })
                )
            }
            const dirty = yield* git.isDirty()
            if (dirty) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason: CONFIG_REPO_COMMIT_REFUSAL,
                    })
                )
            }

            const snapshot = yield* store.snapshot()
            const loaded = yield* this.loadPlan(git, snapshot, info, trust)
            if (loaded.plan.errors.length > 0) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: loaded.plan.errors
                            .map((issue) => `${issue.file}: ${issue.message}`)
                            .join('; '),
                    })
                )
            }
            if (loaded.plan.planHash !== input.planHash) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason: `the plan for ${input.commit.slice(0, 12)} changed (expected ${input.planHash}, computed ${loaded.plan.planHash}); re-plan and re-approve.`,
                    })
                )
            }

            const previous = yield* store.findRevision(
                input.commit,
                loaded.plan.planHash
            )
            if (
                previous?.commitSha != null &&
                previous.actualPlanHash != null
            ) {
                return {
                    commit: previous.commitSha,
                    planHash: previous.actualPlanHash,
                    revisionId: previous.id,
                    applied: false,
                    projects: [],
                    appliedAt: previous.appliedAt.toISOString(),
                }
            }

            const result = yield* this.write(
                loaded,
                {
                    expectedPlanHash: input.planHash,
                    operation: 'apply',
                    rollbackOf: null,
                    actor: input.actor,
                },
                info,
                trust
            )

            // D05 §(g): one `config_applied` feed row per project this apply
            // actually changed. The set is enumerable from what the write
            // transaction returned (`result.projects` carries the real row ids,
            // including freshly created projects) — no speculative fan-out. A
            // project whose only "change" is the lock rewrite (`noop`) is not
            // claimed as affected. The idempotent re-apply above returned
            // before this point, so a re-applied commit records nothing twice.
            // Recording is best-effort per project: a feed failure must not
            // un-apply a committed config (mirrors the `comment_posted` and
            // `member_added` precedents). Rollback shares `write()` but is not
            // recorded here: it is a distinct operation with its own result.
            yield* Effect.forEach(
                result.projects.filter((project) =>
                    project.applied.some((change) => change.entity !== 'lock')
                ),
                (project) =>
                    Effect.gen(function* () {
                        const recorder = yield* ActivityRecorder
                        yield* recorder.record({
                            projectId: project.projectId,
                            actorId: input.actor.userId,
                            actorKind: 'user',
                            kind: 'config_applied',
                            resourceKind: 'project',
                            resourceId: project.projectId,
                            href: `/projects/${project.projectId}`,
                            detail: `Config applied from commit ${input.commit.slice(0, 12)}`,
                            metadata: {
                                commit: input.commit,
                                planHash: result.planHash,
                                revisionId: result.revisionId,
                            },
                        })
                    }).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `config_applied activity for project ${project.projectId} could not be recorded: ${String(cause)}`
                            )
                        )
                    ),
                { discard: true }
            )

            return result
        })
    }

    rollback(input: {
        toCommit: string
        planHash?: string
        actor: ConfigRepoActor
    }) {
        return Effect.gen({ self: this }, function* () {
            const git = yield* this.resolveGit()
            const store = yield* ConfigRepoStore
            const policy = yield* this.policy()
            yield* git.ensure()

            const target = yield* git.resolveCommit(input.toCommit)
            const info = yield* git.commitInfo(target)
            const trust = yield* this.guardedCommit(info, policy)
            const head = yield* this.head(git)

            if (head !== target) {
                const ancestor = yield* git.isAncestor(target, head)
                if (!ancestor) {
                    return yield* Effect.fail(
                        new ConfigRepoConflict({
                            reason: `${target.slice(0, 12)} is not an ancestor of HEAD (${head.slice(0, 12)}); a rollback replays history, it never rewrites it.`,
                        })
                    )
                }
            }

            const applied = yield* store.appliedCommit(target)
            if (!applied) {
                return yield* Effect.fail(
                    new ConfigRevisionNotFound({ commit: target })
                )
            }

            const dirty = yield* git.isDirty()
            if (dirty) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason: CONFIG_REPO_COMMIT_REFUSAL,
                    })
                )
            }

            const snapshot = yield* store.snapshot()
            const loaded = yield* this.loadPlan(git, snapshot, info, trust)
            if (loaded.plan.errors.length > 0) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: loaded.plan.errors
                            .map((issue) => `${issue.file}: ${issue.message}`)
                            .join('; '),
                    })
                )
            }
            if (
                input.planHash !== undefined &&
                loaded.plan.planHash !== input.planHash
            ) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason: `the rollback plan changed (expected ${input.planHash}, computed ${loaded.plan.planHash}); re-plan and re-approve.`,
                    })
                )
            }

            const result = yield* this.write(
                loaded,
                {
                    expectedPlanHash: input.planHash ?? loaded.plan.planHash,
                    operation: 'rollback',
                    rollbackOf: target,
                    actor: input.actor,
                },
                info,
                trust
            )
            return { ...result, rolledBackTo: target }
        })
    }

    drift(commit?: string) {
        return Effect.gen({ self: this }, function* () {
            const git = yield* this.resolveGit()
            const store = yield* ConfigRepoStore
            const policy = yield* this.policy()
            yield* git.ensure()
            // Drift is measured from the commit this platform last APPLIED,
            // not from HEAD: a newer commit that was never applied is a
            // pending change, not drift.
            const latest = yield* store.latestApplied()
            const target = commit ?? latest?.commitSha ?? null
            const sha =
                target === null
                    ? yield* this.head(git)
                    : yield* git.resolveCommit(target)
            const info = yield* git.commitInfo(sha)
            const trust = evaluateCommitTrust(info, policy)
            const snapshot = yield* store.snapshot()
            const loaded = yield* this.loadPlan(git, snapshot, info, trust)

            const declaredProjects = new Set(
                loaded.projects.map((entry) => entry.composed.name)
            )
            const declaredServices = new Set(
                loaded.projects.flatMap((entry) =>
                    entry.composed.manifest.services.map(
                        (service) =>
                            `${entry.composed.name}\u0000${service.name}`
                    )
                )
            )
            const declaredEnvironments = new Set(
                loaded.projects.flatMap((entry) =>
                    entry.composed.manifest.environments.map(
                        (environment) =>
                            `${entry.composed.name}\u0000${environment.name}`
                    )
                )
            )
            const projectNameById = new Map(
                snapshot.projects.map((project) => [project.id, project.name])
            )

            const driftedProjects = loaded.projects
                .filter((entry) => entry.exists)
                .map((entry) => ({
                    project: entry.composed.name,
                    projectId: entry.projectId,
                    managed: readManifestLock(
                        snapshot.projects.find(
                            (project) => project.id === entry.projectId
                        )?.metadata ?? null
                    )
                        ? true
                        : false,
                    changes: entry.diff.view.changes
                        .filter((change) => change.action !== 'unchanged')
                        .map((change) => ({
                            entity: change.entity,
                            name: change.name,
                            action: change.action,
                            fields: change.fields.map(
                                (field: { field: string }) => field.field
                            ),
                        })),
                }))

            return {
                commit: sha,
                planHash: loaded.plan.planHash,
                drifted:
                    loaded.plan.errors.length > 0 ||
                    driftedProjects.some(
                        (project) => project.changes.length > 0
                    ),
                projects: driftedProjects,
                unmanaged: {
                    projects: snapshot.projects
                        .filter(
                            (project) => !declaredProjects.has(project.name)
                        )
                        .map((project) => project.name),
                    services: snapshot.services
                        .filter(
                            (service) =>
                                !declaredServices.has(
                                    `${projectNameById.get(service.projectId) ?? ''}\u0000${service.name}`
                                )
                        )
                        .map((service) => ({
                            project:
                                projectNameById.get(service.projectId) ??
                                service.projectId,
                            name: service.name,
                        })),
                    environments: snapshot.environments
                        .filter(
                            (environment) =>
                                !declaredEnvironments.has(
                                    `${projectNameById.get(environment.projectId) ?? ''}\u0000${environment.name}`
                                )
                        )
                        .map((environment) => ({
                            project:
                                projectNameById.get(environment.projectId) ??
                                environment.projectId,
                            name: environment.name,
                        })),
                },
            }
        })
    }

    history(limit: number) {
        return Effect.gen(function* () {
            const store = yield* ConfigRepoStore
            const rows = yield* store.history(limit)
            return rows.map((row) => ({
                id: row.id,
                commit: row.commitSha,
                parents: row.parents,
                authorName: row.authorName,
                authorEmail: row.authorEmail,
                operation: row.operation,
                rollbackOf: row.rollbackOf,
                expectedPlanHash: row.expectedPlanHash,
                actualPlanHash: row.actualPlanHash,
                appliedAt: row.appliedAt.toISOString(),
                appliedBy: row.appliedBy,
            }))
        })
    }

    /** The dashboard revisions of one resource, newest first (PROJ-029). */
    revisions(
        input: {
            resourceType: ConfigResourceType
            resourceId: string
            limit: number
        },
        actor: ConfigRepoActor
    ) {
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* this.projectOf(
                input.resourceType,
                input.resourceId
            )
            yield* assertProjectAccess(projectId, actor.userId, 'read')

            const store = yield* ConfigRevisionStore
            const rows = yield* store.listFor(
                input.resourceType,
                input.resourceId,
                input.limit
            )
            return {
                revisions: rows
                    .filter(
                        (
                            row
                        ): row is typeof row & {
                            resourceType: ConfigResourceType
                            resourceId: string
                        } =>
                            row.resourceType !== null && row.resourceId !== null
                    )
                    .map((row) => ({
                        id: row.id,
                        resourceType: row.resourceType,
                        resourceId: row.resourceId,
                        operation: row.operation,
                        rollbackOf: row.rollbackOf,
                        parentRevisionId: row.parentRevisionId,
                        snapshotHash: row.snapshotHash,
                        appliedAt: row.appliedAt.toISOString(),
                        appliedBy: row.appliedBy,
                    })),
            }
        })
    }

    /** A field-level diff of two dashboard revisions of the same resource. */
    diff(input: { from: string; to: string }, actor: ConfigRepoActor) {
        return Effect.gen({ self: this }, function* () {
            const history = yield* ConfigHistoryService
            const result = yield* history.diff(input.from, input.to)
            const projectId = yield* this.projectOf(
                result.resourceType,
                result.resourceId
            )
            yield* assertProjectAccess(projectId, actor.userId, 'read')
            return result
        })
    }

    /**
     * E07: what restoring a revision WOULD change, with no effects — the
     * field-level diff from the CURRENT (latest) dashboard revision to the
     * target, the exact keys it names, and the redacted paths it will skip.
     * Computed only from `ConfigHistoryService.diff` and store reads; the
     * config-history bundle surface is not edited. Git revisions are
     * refused exactly as restore refuses them.
     *
     * Previewing a write is gated like the write: `admin` on the owning
     * project, the same level restore itself requires.
     */
    restorePreview(input: { revisionId: string }, actor: ConfigRepoActor) {
        return Effect.gen({ self: this }, function* () {
            const preview = yield* this.previewRestore(input.revisionId)
            const projectId = yield* this.projectOf(
                preview.resourceType,
                preview.resourceId
            )
            yield* assertProjectAccess(projectId, actor.userId, 'admin')
            return preview
        })
    }

    /**
     * The preview data for one revision, after the dashboard/git refusal.
     * Access is the caller's job (`restorePreview` and `restore` both gate
     * on `admin` before using it).
     */
    private previewRestore(revisionId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ConfigRevisionStore
            const target = yield* store.findById(revisionId)
            if (!target) {
                return yield* Effect.fail(
                    new ConfigRevisionMissing({ revisionId })
                )
            }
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

            const latest = yield* store.latestFor(
                target.resourceType,
                target.resourceId
            )
            if (!latest) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: 'No current dashboard revision exists to compare the restored revision against',
                    })
                )
            }

            const changes =
                latest.id === target.id
                    ? []
                    : (yield* (yield* ConfigHistoryService).diff(
                          latest.id,
                          target.id
                      )).changes
            return {
                targetRevisionId: target.id,
                currentRevisionId: latest.id,
                resourceType: target.resourceType,
                resourceId: target.resourceId,
                changes,
                keys: changes.map((change) => ({
                    key: change.path,
                    kind: change.kind,
                })),
                skippedSecrets: redactedPaths(target.snapshot),
            }
        })
    }

    /**
     * Restore a dashboard revision. Restoring is a config WRITE, so it needs
     * `admin` on the owning project — the same level as the edit it undoes. The
     * ledger only ever appends: the target revision is not rewritten.
     * The result states what changed (E07): the preview diff is taken BEFORE
     * the write, so the keys named are the ones this restore actually made.
     */
    restore(input: { revisionId: string }, actor: ConfigRepoActor) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ConfigRevisionStore
            const target = yield* store.findById(input.revisionId)
            if (!target) {
                return yield* Effect.fail(
                    new ConfigRevisionMissing({ revisionId: input.revisionId })
                )
            }
            if (!target.resourceType || !target.resourceId) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: 'Only a dashboard revision can be restored; a git revision is rolled back by re-applying its commit',
                    })
                )
            }

            const projectId = yield* this.projectOf(
                target.resourceType,
                target.resourceId
            )
            yield* assertProjectAccess(projectId, actor.userId, 'admin')

            const preview = yield* this.previewRestore(input.revisionId)
            const history = yield* ConfigHistoryService
            const restored = yield* history.restore(
                input.revisionId,
                actor.userId
            )
            return {
                ...restored,
                changes: preview.changes,
                keys: preview.keys,
            }
        })
    }

    /** The project a revision's resource belongs to, for the access check. */
    private projectOf(resourceType: ConfigResourceType, resourceId: string) {
        return Effect.gen(function* () {
            if (resourceType === 'project') return resourceId
            const projects = yield* ProjectStore
            const projectId =
                resourceType === 'service'
                    ? yield* projects.findServiceProjectId(resourceId)
                    : (yield* projects.findEnvironmentById(resourceId))
                          ?.projectId
            if (!projectId) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: `The ${resourceType} this revision belongs to no longer exists`,
                    })
                )
            }
            return projectId
        })
    }

    managed(input: { project?: string; service?: string }) {
        return Effect.gen(function* () {
            const store = yield* ConfigRepoStore
            const snapshot = yield* store.snapshot()
            const resources: ConfigManaged['resources'] = []

            for (const project of snapshot.projects) {
                if (
                    input.project !== undefined &&
                    input.project !== project.name
                ) {
                    continue
                }
                const lock = readManifestLock(project.metadata)
                if (!lock) continue
                const manifest = lock.manifest as {
                    project?: Record<string, unknown>
                    environments?: { name: string }[]
                    services?: { name: string; [key: string]: unknown }[]
                }
                resources.push({
                    resource: 'project',
                    name: project.name,
                    project: project.name,
                    fields: Object.keys(manifest.project ?? {}),
                })
                for (const environment of manifest.environments ?? []) {
                    resources.push({
                        resource: 'environment',
                        name: environment.name,
                        project: project.name,
                        fields: ['kind', 'description'],
                    })
                }
                for (const service of manifest.services ?? []) {
                    if (
                        input.service !== undefined &&
                        input.service !== service.name
                    ) {
                        continue
                    }
                    resources.push({
                        resource: 'service',
                        name: service.name,
                        project: project.name,
                        fields: Object.keys(service),
                    })
                }
            }
            return { resources }
        })
    }

    sync(branch?: string) {
        return Effect.gen({ self: this }, function* () {
            const git = yield* this.resolveGit()
            const policy = yield* this.policy()
            yield* git.ensure()
            if (git.remoteUrl === null) {
                return yield* Effect.fail(
                    new ConfigRepoInvalid({
                        reason: 'no config repository remote is configured (CONFIG_REPO_REMOTE_URL)',
                    })
                )
            }
            const dirty = yield* git.isDirty()
            if (dirty) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason: CONFIG_REPO_COMMIT_REFUSAL,
                    })
                )
            }

            const fetched = yield* git.fetch(branch ?? git.branch)
            const safeRemoteUrl =
                redactConfigRepoRemoteUrl(git.remoteUrl) ?? git.remoteUrl
            if (fetched.incoming === null) {
                return {
                    updated: false,
                    from: fetched.from,
                    to: fetched.from,
                    remoteUrl: safeRemoteUrl,
                }
            }
            if (fetched.incoming === fetched.from) {
                return {
                    updated: false,
                    from: fetched.from,
                    to: fetched.from,
                    remoteUrl: safeRemoteUrl,
                }
            }

            // Verify BEFORE moving HEAD: a fast-forward that lands an
            // untrusted commit would make the repository unusable until the
            // next apply refused it.
            const info = yield* git.commitInfo(fetched.incoming)
            yield* this.guardedCommit(info, policy)
            yield* git.mergeFastForward(fetched.incoming)
            return {
                updated: true,
                from: fetched.from,
                to: fetched.incoming,
                remoteUrl: safeRemoteUrl,
            }
        })
    }

    /** Write the loaded plan and record it. Shared by apply and rollback. */
    private write(
        loaded: LoadedPlan,
        revision: {
            expectedPlanHash: string
            operation: 'apply' | 'rollback'
            rollbackOf: string | null
            actor: ConfigRepoActor
        },
        commit: ConfigRepoCommitInfo,
        trust: ConfigPlan['trust']
    ) {
        return Effect.gen(function* () {
            const store = yield* ConfigRepoStore
            const appliedAt = new Date().toISOString()
            const writes: ConfigRepoProjectWrite[] = loaded.projects.map(
                (entry) => ({
                    project: entry.composed.name,
                    ownerId: entry.ownerId,
                    projectId: entry.exists ? entry.projectId : null,
                    manifest: entry.composed.manifest,
                    manifestHash: entry.diff.manifestHash,
                    resolvedConfig: entry.diff.resolvedConfig,
                    diff: entry.diff,
                    appliedAt,
                    appliedBy: revision.actor.userId,
                })
            )

            const result = yield* store.applyProjects(writes, {
                commitSha: commit.sha,
                parents: commit.parents,
                authorName: commit.authorName,
                authorEmail: commit.authorEmail,
                signature: trust,
                operation: revision.operation,
                rollbackOf: revision.rollbackOf,
                expectedPlanHash: revision.expectedPlanHash,
                actualPlanHash: loaded.plan.planHash,
                plan: {
                    organization: loaded.plan.organization,
                    projects: loaded.plan.projects.map((project) => ({
                        project: project.project,
                        manifestHash: project.manifestHash,
                        planHash: project.planHash,
                        summary: project.summary,
                    })),
                },
                appliedBy: revision.actor.userId,
            })
            const row = result.revision

            return {
                commit: commit.sha,
                planHash: loaded.plan.planHash,
                revisionId: row?.id ?? null,
                applied: true,
                projects: result.projects,
                appliedAt: row?.appliedAt.toISOString() ?? appliedAt,
            } satisfies ConfigApplyResult
        })
    }

    /** How each draft differs from the base commit; paths and status only. */
    private previewFileDiff(
        git: ConfigRepoGitShape,
        baseCommit: string | null,
        files: readonly ConfigRepoFileDraft[]
    ) {
        return Effect.gen(function* () {
            if (baseCommit === null) {
                return files.map((file): ConfigPublishFileDiff => ({
                    path: file.path,
                    status: 'added',
                }))
            }
            const basePaths = new Set(yield* git.listFiles(baseCommit))
            const diff: ConfigPublishFileDiff[] = []
            for (const file of files) {
                if (!basePaths.has(file.path)) {
                    diff.push({ path: file.path, status: 'added' })
                    continue
                }
                const existing = yield* git.readFile(baseCommit, file.path)
                diff.push({
                    path: file.path,
                    status:
                        existing === file.content ? 'unchanged' : 'modified',
                })
            }
            return diff
        })
    }

    /**
     * Render and validate the files a publish would write, with no effects.
     *
     * The hash covers the path AND content of every file, the publish mode and
     * the base commit, in stable order, so `publish` can refuse a file set the
     * operator did not review — and a set approved as a push cannot run as a
     * pull request against a moved HEAD. A dirty tree is a blocker here and a
     * refusal there: a commit must describe exactly the change that was
     * previewed.
     */
    publishPreview(input: {
        readonly files: readonly ConfigRepoFileDraft[]
        readonly mode: ConfigPublishMode
        readonly branch?: string | undefined
        readonly message?: string | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const git = yield* this.resolveGit()
            yield* git.ensure()
            const files = sortDrafts(input.files)
            const composed = composeConfigRepository(files)
            const baseCommit = yield* git.head()
            // `branch` is intentionally not in the hash for the derived
            // pull-request branch: it is named AFTER the hash. Mode and base
            // commit are, because they change what publish does.
            const previewHash = hashValue({
                files,
                mode: input.mode,
                baseCommit,
            })
            const fileDiff = yield* this.previewFileDiff(git, baseCommit, files)
            const dirty = yield* git.isDirty()
            const currentBranch = yield* git.currentBranch()
            const branch =
                input.branch !== undefined && input.branch.trim() !== ''
                    ? input.branch.trim()
                    : input.mode === 'push'
                      ? currentBranch
                      : `config/publish-${previewHash.slice(0, 12)}`

            const blockers: string[] = []
            if (dirty)
                blockers.push(
                    'The config repository has uncommitted changes; commit or discard them before publishing.'
                )
            for (const issue of composed.errors) {
                blockers.push(`${issue.file}: ${issue.message}`)
            }
            if (git.remoteUrl === null)
                blockers.push(
                    'The config repository has no remote URL, so there is nowhere to push.'
                )
            if (branch === currentBranch && input.mode === 'pull-request')
                blockers.push(
                    `A pull request needs a branch other than "${currentBranch}".`
                )

            return {
                files,
                fileDiff,
                previewHash,
                baseCommit,
                branch,
                mode: input.mode,
                dirty,
                canPublish: blockers.length === 0,
                blockers,
            } satisfies ConfigPublishPreview
        })
    }

    /**
     * The explicit write/push/pull-request path.
     *
     * `apply` reads commits and never creates one; this is the only method that
     * commits. In pull-request mode the branch is always pushed; when a
     * provider token is available the provider API opens a REAL pull/merge
     * request, and only its absence (or an unmappable remote) falls back to the
     * provider's compare URL — never a fabricated PR number.
     */
    publish(
        input: {
            readonly files: readonly ConfigRepoFileDraft[]
            readonly mode: ConfigPublishMode
            readonly branch?: string | undefined
            readonly message: string
            readonly previewHash: string
            readonly baseCommit?: string | null | undefined
        },
        actor: ConfigRepoActor
    ) {
        return Effect.gen({ self: this }, function* () {
            const git = yield* this.resolveGit()
            const preview = yield* this.publishPreview({
                files: input.files,
                mode: input.mode,
                branch: input.branch,
            })

            if (preview.previewHash !== input.previewHash) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason: 'The approved publish preview does not match the files being written. Preview again.',
                    })
                )
            }
            if (
                input.baseCommit !== undefined &&
                input.baseCommit !== null &&
                preview.baseCommit !== input.baseCommit
            ) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason: `The repository moved since the preview (HEAD is ${preview.baseCommit ?? 'empty'}); preview the change again.`,
                    })
                )
            }
            if (!preview.canPublish) {
                return yield* Effect.fail(
                    new ConfigRepoConflict({
                        reason:
                            preview.blockers.length === 1
                                ? (preview.blockers[0] ??
                                  'The publish is blocked.')
                                : `The publish is blocked: ${preview.blockers.join(' ')}`,
                    })
                )
            }

            const baseBranch = yield* git.currentBranch()
            let branch = preview.branch
            if (input.mode === 'pull-request') {
                branch = preview.branch
                yield* git.createBranch(branch)
            }

            const commit = yield* git.writeAndCommit(
                preview.files,
                input.message
            )
            yield* git.push(branch)

            if (input.mode === 'pull-request') {
                // Leave the local checkout where the operator was; the new
                // branch stays local and on the remote, so the PR can be opened.
                yield* git.switchBranch(baseBranch)
            }

            const compareUrl = compareUrlFor(git.remoteUrl, baseBranch, branch)
            let pullRequestUrl: string | null = null
            let pullRequestCreated = false

            if (input.mode === 'pull-request') {
                const remoteUrl = git.remoteUrl
                const remote =
                    git.provider === 'generic' ? null : parseRemote(remoteUrl)
                const connectionToken = git.accessToken ?? null
                const credentials =
                    git.provider === 'generic'
                        ? null
                        : connectionToken !== null && connectionToken !== ''
                          ? { token: connectionToken, username: null }
                          : providerTokenFor(remoteUrl)
                if (
                    remoteUrl !== null &&
                    remote !== null &&
                    credentials !== null
                ) {
                    const created = yield* fromAbortable(
                        (signal) =>
                            createConfigRepoPullRequest({
                                remoteUrl,
                                head: branch,
                                base: baseBranch,
                                title: pullRequestTitle(input.message),
                                body: pullRequestBody({
                                    commit,
                                    fileCount: preview.files.length,
                                    previewHash: preview.previewHash,
                                }),
                                credentials,
                                signal,
                            }),
                        (error) =>
                            error instanceof ConfigRepoInvalid ||
                            error instanceof ConfigRepoUnavailable
                                ? error
                                : new ConfigRepoUnavailable({
                                      reason: `The ${remote.provider} pull request could not be created.`,
                                  })
                    )
                    pullRequestUrl = created.url
                    pullRequestCreated = true
                    yield* Effect.logInfo(
                        `config publish opened ${remote.provider} pull request #${String(created.number)} (${branch} -> ${baseBranch})`
                    )
                } else {
                    // No token (or an unmappable remote) is the DEGRADED path:
                    // the branch is pushed and the compare URL is returned
                    // honestly, but no pull request exists yet.
                    pullRequestUrl = compareUrl
                    yield* Effect.logWarning(
                        `config publish pull-request by ${actor.userId} degraded to a compare URL: ${
                            credentials === null
                                ? 'no provider token is configured'
                                : 'the remote does not map to a supported provider'
                        }`
                    )
                }
            }
            yield* Effect.logInfo(
                `config publish ${input.mode} by ${actor.userId}: ${commit} on ${branch}` +
                    (preview.files.length === 1
                        ? ` (1 file)`
                        : ` (${String(preview.files.length)} files)`)
            )

            return {
                mode: input.mode,
                commit,
                branch,
                pushed: true,
                pullRequestUrl,
                pullRequestCreated,
                compareUrl,
                previewHash: preview.previewHash,
                publishedAt: new Date().toISOString(),
            } satisfies ConfigPublishResult
        })
    }

    private commitView(info: ConfigRepoCommitInfo): ConfigCommit {
        return {
            sha: info.sha,
            parents: info.parents,
            authorName: info.authorName,
            authorEmail: info.authorEmail,
            authoredAt: info.authoredAt,
            subject: info.subject,
            trust: {
                status: 'untrusted',
                via: null,
                signerFingerprint: info.signerFingerprint || null,
            },
        }
    }
}

export type ConfigRepoServiceShape = ConfigRepoServiceImpl

/** Effect key = NestJS token. */
export class ConfigRepoService extends Context.Service<
    ConfigRepoService,
    ConfigRepoServiceShape
>()('project/ConfigRepoService') {
    static readonly live: ConfigRepoServiceShape = new ConfigRepoServiceImpl()
}
