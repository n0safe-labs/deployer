import { randomUUID } from 'node:crypto'

import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    environmentRulesSchema,
    environmentTypeSchema,
} from '@deployer/contracts-entities'
import {
    normalizeReleasePolicy,
    type ConfigRepoAppliedProject,
} from '@deployer/project-contracts'
import {
    configRevisions,
    type ConfigRevisionRow,
} from '@deployer/schema/global/project/config-revision'
import {
    projects,
    serviceDependencies,
    services,
} from '@deployer/schema/global/project/deployment'
import { environments } from '@deployer/schema/global/project/environment'
import { groups } from '@deployer/schema/global/project/group'
import { serviceReleasePolicies } from '@deployer/schema/global/project/release-policy'
import type { GlobalTransaction } from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    identityInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    projectGroupTree,
    slugOf,
    uniqueSlug,
} from '@/modules/group/repositories/group.repository'
import { upsertReleasePolicy } from '@/modules/manifest/repositories/release-policy-write'
import type {
    ManifestDiff,
    ManifestState,
} from '@/modules/manifest/services/manifest-diff'
import type { ProjectManifestLock } from '@/modules/project/services/project/project.service'
import { maskEnvValues } from '@/modules/service/services/env-secrets/env-secrets'
import {
    defaultProviderConfig,
    defaultRunnerConfig,
} from '@/modules/service/services/service-config-defaults'

import {
    projectStorage,
    projectTransaction,
} from '@project/core/database/project-db'

const defaultEnvironmentRules = environmentRulesSchema.parse({})

function asStorageFailure<A, E>(
    effect: Effect.Effect<A, E | StorageFailure>
): Effect.Effect<A, StorageFailure> {
    return Effect.mapError(effect, (cause) =>
        cause instanceof StorageFailure ? cause : new StorageFailure({ cause })
    )
}

/**
 * The pre-`kind` `type` column only knows the four built-in names. A custom
 * environment keeps `type: null` and relies on `kind` — the schema says exactly
 * that (`projectEnvironmentSchema.type` is nullable for new envs).
 */
function legacyEnvironmentType(
    name: string
): 'production' | 'staging' | 'preview' | 'development' | null {
    const parsed = environmentTypeSchema.safeParse(name)
    return parsed.success ? parsed.data : null
}

export type ConfigRepoLiveProject = {
    id: string
    name: string
    description: string | null
    baseDomain: string | null
    ownerId: string
    metadata: Record<string, unknown> | null
}

export type ConfigRepoLiveEnvironment = {
    id: string
    projectId: string
    name: string
    kind: string
    description: string | null
}

export type ConfigRepoLiveService = ManifestState['services'][number] & {
    projectId: string
}

/** Everything one plan/apply needs from the database, read once. */
export type ConfigRepoSnapshot = {
    projects: ConfigRepoLiveProject[]
    environments: ConfigRepoLiveEnvironment[]
    services: ConfigRepoLiveService[]
    /** One entry per project whose group tree exists. */
    groups: {
        projectId: string
        projectGroupId: string
        groups: ManifestState['groups']
    }[]
}

export type ConfigRepoProjectWrite = {
    project: string
    ownerId: string
    /** Null → create the project row. */
    projectId: string | null
    manifest: Record<string, unknown>
    manifestHash: string
    resolvedConfig: ProjectManifestLock['resolvedConfig']
    diff: ManifestDiff
    appliedAt: string
    appliedBy: string
}

export type ConfigRepoRevisionInput = {
    commitSha: string
    parents: string[]
    authorName: string
    authorEmail: string
    signature: ConfigRevisionRow['signature']
    operation: 'apply' | 'rollback'
    rollbackOf: string | null
    expectedPlanHash: string
    actualPlanHash: string
    plan: Record<string, unknown>
    appliedBy: string | null
}

/**
 * The config repository's database half: the revision ledger, the live snapshot
 * plan compares against, and the ONE transactional writer both apply paths use.
 *
 * ── WHY THE WRITER LIVES HERE ───────────────────────────────────────────────
 * The manifest agent owns the diff (`diffManifest` produces these exact writes).
 * Applying a diff through per-resource stores would open a transaction per
 * resource, so a failure halfway would leave a partial state. `applyProjects`
 * therefore writes the whole diff (and, for a git commit, its revision row) in
 * ONE transaction; the project-scoped manifest apply calls the same method.
 */
export class ConfigRepoStoreImpl {
    constructor(private readonly peer?: PeerReads) {}

    snapshot() {
        return Effect.gen(function* () {
            const [
                projectRows,
                environmentRows,
                serviceRows,
                dependencyRows,
                groupRows,
                releasePolicyRows,
            ] = yield* projectStorage((db) =>
                Effect.gen(function* () {
                    const projectRows = yield* db.select().from(projects)
                    const environmentRows = yield* db
                        .select()
                        .from(environments)
                    const serviceRows = yield* db.select().from(services)
                    const dependencyRows = yield* db
                        .select()
                        .from(serviceDependencies)
                    const groupRows = yield* db.select().from(groups)
                    const releasePolicyRows = yield* db
                        .select({
                            serviceId: serviceReleasePolicies.serviceId,
                            policy: serviceReleasePolicies.policy,
                        })
                        .from(serviceReleasePolicies)
                    return [
                        projectRows,
                        environmentRows,
                        serviceRows,
                        dependencyRows,
                        groupRows,
                        releasePolicyRows,
                    ] as const
                })
            )

            const releasePolicyByService = new Map(
                releasePolicyRows.map((row) => [
                    row.serviceId,
                    normalizeReleasePolicy(row.policy),
                ])
            )

            const serviceNameById = new Map(
                serviceRows.map((row) => [row.id, row.name])
            )
            const dependenciesByService = new Map<
                string,
                ManifestState['services'][number]['dependsOn']
            >()
            for (const dependency of dependencyRows) {
                const name = serviceNameById.get(dependency.dependsOnServiceId)
                if (!name) continue
                const list =
                    dependenciesByService.get(dependency.serviceId) ?? []
                list.push({
                    name,
                    id: dependency.id,
                    targetConfig: dependency.targetConfig,
                })
                dependenciesByService.set(dependency.serviceId, list)
            }

            return {
                projects: projectRows.map((row) => ({
                    id: row.id,
                    name: row.name,
                    description: row.description,
                    baseDomain: row.baseDomain,
                    ownerId: row.ownerId,
                    metadata: row.metadata ?? null,
                })),
                environments: environmentRows.map((row) => ({
                    id: row.id,
                    projectId: row.projectId,
                    name: row.name,
                    kind: row.kind,
                    description: row.description,
                })),
                services: serviceRows.map((row) => ({
                    id: row.id,
                    projectId: row.projectId,
                    name: row.name,
                    groupId: row.groupId,
                    type: row.type,
                    description: row.description,
                    providerId: row.providerId,
                    providerConfig: row.providerConfig ?? null,
                    builderId: row.builderId,
                    builderConfig: row.builderConfig ?? null,
                    port: row.port,
                    // PROJ-021: same rule as the service read seam — a secret
                    // value never leaves this process, so a plan, a diff field
                    // or the revision ledger cannot carry it.
                    environmentVariables: maskEnvValues(
                        row.environmentVariables ?? null,
                        row.secretEnvironmentVariables
                    ),
                    secretEnvironmentVariables:
                        row.secretEnvironmentVariables ?? null,
                    resourceLimits: row.resourceLimits ?? null,
                    healthCheckPath: row.healthCheckPath,
                    healthCheckInterval: row.healthCheckInterval,
                    healthCheckTimeout: row.healthCheckTimeout,
                    healthCheckRetries: row.healthCheckRetries,
                    customDomains: row.customDomains ?? null,
                    preview: row.preview,
                    release: releasePolicyByService.get(row.id) ?? null,
                    metadata: row.metadata ?? null,
                    dependsOn: dependenciesByService.get(row.id) ?? [],
                })),
                groups: projectRows.flatMap((project) => {
                    const tree = projectGroupTree(groupRows, project.id)
                    return tree.projectGroupId === null
                        ? []
                        : [
                              {
                                  projectId: project.id,
                                  projectGroupId: tree.projectGroupId,
                                  groups: tree.groups,
                              },
                          ]
                }),
            }
        })
    }

    findUserByEmail(email: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { userId } = yield* asStorageFailure(
                peer.call(
                    'identity',
                    identityInternalReadsContract,
                    (client) => client.userByEmail({ email })
                )
            )
            return userId === null ? null : { id: userId }
        })
    }

    findRevision(commitSha: string, planHash: string) {
        return Effect.gen(function* () {
            const [row] = yield* projectStorage((db) =>
                db
                    .select()
                    .from(configRevisions)
                    .where(
                        and(
                            eq(configRevisions.commitSha, commitSha),
                            eq(configRevisions.actualPlanHash, planHash)
                        )
                    )
                    .limit(1)
            )
            return row ?? null
        })
    }

    appliedCommit(commitSha: string) {
        return Effect.gen(function* () {
            const [row] = yield* projectStorage((db) =>
                db
                    .select()
                    .from(configRevisions)
                    .where(eq(configRevisions.commitSha, commitSha))
                    .limit(1)
            )
            return row ?? null
        })
    }

    /**
     * The git history: applied commits only. Dashboard revisions (PROJ-029) have
     * their own slot (`ConfigRevisionStore.listFor`), because a commit-shaped
     * reader must not be handed a row with no commit.
     */
    history(limit: number) {
        return Effect.gen(function* () {
            const rows = yield* projectStorage((db) =>
                db
                    .select()
                    .from(configRevisions)
                    .where(eq(configRevisions.source, 'git'))
                    .orderBy(desc(configRevisions.appliedAt))
                    .limit(limit)
            )
            // Every git row has these by construction (the writer sets them); the
            // columns are nullable only because dashboard rows leave them empty.
            return rows.flatMap((row) =>
                row.commitSha === null ||
                row.authorName === null ||
                row.authorEmail === null ||
                row.expectedPlanHash === null ||
                row.actualPlanHash === null
                    ? []
                    : [
                          {
                              ...row,
                              commitSha: row.commitSha,
                              authorName: row.authorName,
                              authorEmail: row.authorEmail,
                              expectedPlanHash: row.expectedPlanHash,
                              actualPlanHash: row.actualPlanHash,
                          },
                      ]
            )
        })
    }

    revisionCount() {
        return Effect.gen(function* () {
            const rows = yield* projectStorage((db) =>
                db.select({ id: configRevisions.id }).from(configRevisions)
            )
            return rows.length
        })
    }

    /** The newest applied revision: what drift is measured from. */
    latestApplied() {
        return Effect.gen(function* () {
            const [row] = yield* projectStorage((db) =>
                db
                    .select()
                    .from(configRevisions)
                    .orderBy(desc(configRevisions.appliedAt))
                    .limit(1)
            )
            return row ?? null
        })
    }

    /**
     * Apply a diff set AND record its revision in ONE transaction.
     *
     * The ledger row is written in the same transaction as the resources: a
     * crash cannot leave live state applied but unledgered (or the reverse), and
     * a failure rolls the whole commit back instead of half-applying it.
     */
    applyProjects(
        writes: readonly ConfigRepoProjectWrite[],
        revision?: ConfigRepoRevisionInput
    ) {
        return Effect.gen(function* () {
            const applied: ConfigRepoAppliedProject[] = []
            const outcome: { revision: ConfigRevisionRow | null } = {
                revision: null,
            }
            yield* projectTransaction((tx) =>
                Effect.gen(function* () {
                    for (const write of writes) {
                        yield* applyProject(tx, write, applied)
                    }
                    if (revision) {
                        const inserted = yield* tx
                            .insert(configRevisions)
                            .values(revision)
                            .onConflictDoNothing()
                            .returning()
                        outcome.revision = inserted[0] ?? null
                    }
                })
            )
            return { projects: applied, revision: outcome.revision }
        })
    }
}

function applyProject(
    db: GlobalTransaction,
    write: ConfigRepoProjectWrite,
    applied: ConfigRepoAppliedProject[]
) {
    return Effect.gen(function* () {
        const lock: ProjectManifestLock = {
            managed: true,
            manifestHash: write.manifestHash,
            manifest: write.manifest,
            resolvedConfig: write.resolvedConfig,
            appliedAt: write.appliedAt,
            appliedBy: write.appliedBy,
        }
        const projectMetadata = { manifest: lock } as Record<string, unknown>

        const appliedChanges: ConfigRepoAppliedProject['applied'] = []
        const skipped: ConfigRepoAppliedProject['skipped'] = []

        let projectId = write.projectId
        const existing =
            projectId === null
                ? undefined
                : (
                      yield* db
                          .select()
                          .from(projects)
                          .where(
                              and(
                                  eq(projects.id, projectId),
                                  eq(
                                      projects.organizationId,
                                      currentOrganizationId()
                                  )
                              )
                          )
                          .limit(1)
                  )[0]

        if (!existing) {
            const inserted = yield* db
                .insert(projects)
                .values({
                    id: randomUUID(),
                    organizationId: currentOrganizationId(),
                    name: write.project,
                    description: write.diff.projectWrite?.description ?? null,
                    baseDomain: write.diff.projectWrite?.baseDomain ?? null,
                    ownerId: write.ownerId,
                    metadata: projectMetadata,
                })
                .returning()
            projectId = inserted[0]?.id ?? randomUUID()
            appliedChanges.push({
                entity: 'project',
                name: write.project,
                action: 'create',
            })
        } else {
            yield* db
                .update(projects)
                .set({
                    ...(write.diff.projectWrite ?? {}),
                    metadata: {
                        ...(existing.metadata ?? {}),
                        ...projectMetadata,
                    },
                    updatedAt: new Date(),
                })
                .where(eq(projects.id, existing.id))
            projectId = existing.id
            if (write.diff.projectWrite) {
                appliedChanges.push({
                    entity: 'project',
                    name: write.project,
                    action: 'update',
                })
            }
        }

        // Groups: created/updated in parent order BEFORE services, because a
        // service write names its group. The project's own group is implicit in the
        // file, so it is ensured here and never renamed by a plan.
        const ownedGroups = yield* db
            .select()
            .from(groups)
            .where(
                and(
                    eq(groups.ownerId, write.ownerId),
                    eq(groups.organizationId, currentOrganizationId())
                )
            )
        let projectGroup = ownedGroups.find((row) => row.projectId === projectId)
        if (!projectGroup) {
            let root = ownedGroups.find((row) => row.parentId === null)
            if (!root) {
                const inserted = yield* db
                    .insert(groups)
                    .values({
                        ownerId: write.ownerId,
                        organizationId: currentOrganizationId(),
                        name: 'Company',
                        slug: 'company',
                        parentId: null,
                        description: 'The whole company.',
                    })
                    .returning()
                root = inserted[0]
                if (root) ownedGroups.push(root)
            }
            if (root) {
                const siblingSlugs = ownedGroups
                    .filter((row) => row.parentId === root.id)
                    .map((row) => row.slug)
                const [created] = yield* db
                    .insert(groups)
                    .values({
                        ownerId: write.ownerId,
                        organizationId: currentOrganizationId(),
                        parentId: root.id,
                        projectId,
                        name: write.project,
                        slug: uniqueSlug(
                            slugOf(write.project) || 'project',
                            siblingSlugs
                        ),
                    })
                    .returning()
                if (created) {
                    projectGroup = created
                    ownedGroups.push(created)
                }
            }
        }
        const projectGroupId = projectGroup?.id ?? null
        const groupIdByName = new Map(
            write.diff.groupWrites.existing.map(
                (entry) => [entry.name, entry.id] as const
            )
        )
        for (const group of [...write.diff.groupWrites.create].sort(
            (a, b) => a.depth - b.depth
        )) {
            const parentId =
                group.parent === null
                    ? projectGroupId
                    : (groupIdByName.get(group.parent) ?? null)
            if (parentId === null) continue
            const siblingSlugs = ownedGroups
                .filter((row) => row.parentId === parentId)
                .map((row) => row.slug)
            const [created] = yield* db
                .insert(groups)
                .values({
                    ownerId: write.ownerId,
                    organizationId: currentOrganizationId(),
                    parentId,
                    name: group.name,
                    slug: uniqueSlug(slugOf(group.name), siblingSlugs),
                    description: group.description,
                })
                .returning()
            if (!created) continue
            groupIdByName.set(group.name, created.id)
            ownedGroups.push(created)
            appliedChanges.push({
                entity: 'group',
                name: group.name,
                action: 'create',
            })
        }
        for (const group of write.diff.groupWrites.update) {
            const parentId =
                group.parent === null
                    ? projectGroupId
                    : (groupIdByName.get(group.parent) ?? null)
            yield* db
                .update(groups)
                .set({
                    ...(parentId !== null ? { parentId } : {}),
                    description: group.description,
                    updatedAt: new Date(),
                })
                .where(
                    and(
                        eq(groups.id, group.id),
                        eq(groups.organizationId, currentOrganizationId())
                    )
                )
            groupIdByName.set(group.name, group.id)
            appliedChanges.push({
                entity: 'group',
                name: group.name,
                action: 'update',
            })
        }
        const resolveGroupId = (name: string | null): string | null =>
            name === null ? projectGroupId : (groupIdByName.get(name) ?? null)

        for (const environment of write.diff.environmentWrites.create) {
            yield* db
                .insert(environments)
                .values({
                    id: randomUUID(),
                    organizationId: currentOrganizationId(),
                    projectId,
                    name: environment.name,
                    slug: environment.name,
                    // The legacy `type` column is NOT NULL; a custom env name falls
                    // back to `development` (kind is what the platform reads).
                    type: legacyEnvironmentType(environment.name) ?? 'development',
                    kind: environment.kind as 'stable' | 'preview' | 'ephemeral',
                    description: environment.description,
                    rules: defaultEnvironmentRules,
                    status: 'pending',
                    isActive: true,
                    createdBy: write.ownerId,
                })
                .onConflictDoNothing()
            appliedChanges.push({
                entity: 'environment',
                name: environment.name,
                action: 'create',
            })
        }
        for (const environment of write.diff.environmentWrites.update) {
            yield* db
                .update(environments)
                .set({
                    ...(environment.kind !== undefined
                        ? {
                              kind: environment.kind as
                                  'stable' | 'preview' | 'ephemeral',
                          }
                        : {}),
                    ...(environment.description !== undefined
                        ? { description: environment.description }
                        : {}),
                    updatedAt: new Date(),
                })
                .where(
                    and(
                        eq(environments.projectId, projectId),
                        eq(environments.organizationId, currentOrganizationId()),
                        eq(environments.name, environment.name)
                    )
                )
            appliedChanges.push({
                entity: 'environment',
                name: environment.name,
                action: 'update',
            })
        }

        for (const service of write.diff.serviceWrites) {
            const current = (
                yield* db
                    .select()
                    .from(services)
                    .where(
                        and(
                            eq(services.projectId, projectId),
                            eq(services.organizationId, currentOrganizationId()),
                            eq(services.name, service.name)
                        )
                    )
                    .limit(1)
            )[0]

            if (!current) {
                const create = service.create
                if (!create) continue
                yield* db.insert(services).values({
                    id: randomUUID(),
                    organizationId: currentOrganizationId(),
                    projectId,
                    name: create.name,
                    type: create.type as typeof services.$inferInsert.type,
                    description: create.description,
                    providerId:
                        create.providerId as typeof services.$inferInsert.providerId,
                    providerConfig: {
                        ...defaultProviderConfig(
                            create.providerId as Parameters<
                                typeof defaultProviderConfig
                            >[0]
                        ),
                        ...create.providerConfig,
                    },
                    builderId:
                        create.builderId as typeof services.$inferInsert.builderId,
                    builderConfig: {
                        ...defaultRunnerConfig(
                            create.builderId as Parameters<
                                typeof defaultRunnerConfig
                            >[0]
                        ),
                        ...create.builderConfig,
                    },
                    port: create.port,
                    environmentVariables: create.environmentVariables,
                    resourceLimits: create.resourceLimits,
                    healthCheckPath: create.healthCheckPath,
                    healthCheckInterval: create.healthCheckInterval,
                    healthCheckTimeout: create.healthCheckTimeout,
                    healthCheckRetries: create.healthCheckRetries,
                    customDomains: create.customDomains,
                    preview: create.preview as never,
                    metadata: service.metadata,
                    groupId: resolveGroupId(service.group ?? null),
                    isActive: true,
                })
                appliedChanges.push({
                    entity: 'service',
                    name: service.name,
                    action: 'create',
                })
                continue
            }

            yield* db
                .update(services)
                .set({
                    ...service.update,
                    ...(service.group !== undefined
                        ? { groupId: resolveGroupId(service.group) }
                        : {}),
                    metadata: service.metadata,
                    updatedAt: new Date(),
                })
                .where(
                    and(
                        eq(services.id, current.id),
                        eq(services.organizationId, currentOrganizationId())
                    )
                )
            appliedChanges.push({
                entity: 'service',
                name: service.name,
                action: 'update',
            })
        }

        // Dependency edges are names in the manifest; the rows need ids.
        const serviceRows = yield* db
            .select({ id: services.id, name: services.name })
            .from(services)
            .where(
                and(
                    eq(services.projectId, projectId),
                    eq(services.organizationId, currentOrganizationId())
                )
            )
        const idByName = new Map(
            serviceRows.map((row) => [row.name, row.id] as const)
        )

        // Release policies are their own rows plus a mirror onto the service's
        // provider/builder config and service_settings. A release-only edit emits
        // no service write, so this must run after the names resolve and before
        // the edges — the policy only needs its service row, and the whole apply
        // shares this transaction.
        for (const release of write.diff.releaseWrites) {
            const serviceId = idByName.get(release.service)
            if (!serviceId) continue
            yield* upsertReleasePolicy(db, serviceId, release.policy, {
                updatedBy: write.appliedBy,
            })
            appliedChanges.push({
                entity: 'release',
                name: release.service,
                action: release.action,
            })
        }

        const serviceIds = serviceRows.map((row) => row.id)
        const existingEdges =
            serviceIds.length === 0
                ? []
                : yield* db
                      .select()
                      .from(serviceDependencies)
                      .where(
                          and(
                              ...serviceIds.map((id) =>
                                  eq(serviceDependencies.serviceId, id)
                              )
                          )
                      )
        const edgeKeys = new Set(
            existingEdges.map(
                (edge) => `${edge.serviceId}\u0000${edge.dependsOnServiceId}`
            )
        )

        for (const edge of write.diff.dependencyWrites.add) {
            const serviceId = idByName.get(edge.service)
            const dependsOnServiceId = idByName.get(edge.dependsOn)
            if (!serviceId || !dependsOnServiceId) continue
            if (edgeKeys.has(`${serviceId}\u0000${dependsOnServiceId}`)) continue
            yield* db.insert(serviceDependencies).values({
                id: randomUUID(),
                serviceId,
                dependsOnServiceId,
                targetConfig: edge.targetConfig,
            })
            appliedChanges.push({
                entity: 'dependency',
                name: `${edge.service} -> ${edge.dependsOn}`,
                action: 'create',
            })
        }
        for (const edge of write.diff.dependencyWrites.update) {
            yield* db
                .update(serviceDependencies)
                .set({ targetConfig: edge.targetConfig })
                .where(eq(serviceDependencies.id, edge.dependencyId))
            appliedChanges.push({
                entity: 'dependency',
                name: `${edge.service} -> ${edge.dependsOn}`,
                action: 'update',
            })
        }
        for (const edge of write.diff.dependencyWrites.remove) {
            yield* db
                .delete(serviceDependencies)
                .where(eq(serviceDependencies.id, edge.dependencyId))
            appliedChanges.push({
                entity: 'dependency',
                name: `${edge.service} -> ${edge.dependsOn}`,
                action: 'update',
            })
        }

        // Removal never deletes (IDEA-064): report what the file no longer declares
        // instead of deleting a live resource behind the operator.
        for (const change of write.diff.view.changes) {
            if (change.action !== 'remove') continue
            skipped.push({
                name: `${change.entity}:${change.name}`,
                reason: 'removal never deletes; remove it here and archive it from the dashboard',
            })
        }

        appliedChanges.push({
            entity: 'lock',
            name: 'project',
            action: existing ? 'update' : 'create',
        })

        applied.push({
            project: write.project,
            projectId,
            applied: appliedChanges,
            skipped,
        })
        return projectId
    })
}

export type ConfigRepoStoreShape = ConfigRepoStoreImpl

/** Effect key = NestJS token. One class declares the shape and its implementation. */
export class ConfigRepoStore extends Context.Service<
    ConfigRepoStore,
    ConfigRepoStoreShape
>()('project/ConfigRepoStore') {
    static readonly live: ConfigRepoStoreShape = new ConfigRepoStoreImpl()
}
