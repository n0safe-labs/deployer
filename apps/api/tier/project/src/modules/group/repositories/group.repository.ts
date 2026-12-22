import {
    and,
    asc,
    eq,
    inArray,
    isNotNull,
    isNull,
    ne,
    notInArray,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    GroupApplyView,
    GroupBindingView,
    GroupBlueprintView,
    GroupEnvironmentView,
    GroupNetworkPolicyView,
    GroupNodeView,
    GroupPortView,
    GroupSettingAllowView,
    GroupSettingView,
    GroupTreeView,
} from '@deployer/project-contracts'
import { projects, services } from '@deployer/schema/global/project/deployment'
import {
    groupBlueprints,
    groupEnvironments,
    groupGrants,
    groupServiceEnvironments,
    groupSettingAllows,
    groupSettings,
    groups,
    networkPolicies,
    serviceBindings,
    servicePorts,
} from '@deployer/schema/global/project/group'
import type {
    GroupBlueprintRow,
    GroupEnvironmentRow,
    GroupRow,
    GroupSettingAllowRow,
    GroupSettingRow,
} from '@deployer/schema/global/project/group'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    ProjectConflict,
    ProjectInvalid as GroupInvalid,
    ResourceNotFound,
} from '../../project/domain/project/project.errors'
import {
    checkAllowWrite,
    checkAncestorEnforced,
    checkSettingValueAllow,
    lineageOfGroups,
    validateGroupSettingsPatch,
} from '../group-settings-validation/group-setting-allows'
import {
    GroupSettingAllowViolationError,
    GroupSettingEnforcedError,
} from '../group-settings-validation/group-setting.errors'
import {
    isGroupSettableKey,
    validateGroupSettingRows,
    validateGroupSettingValues,
} from '../group-settings-validation/group-settings-validation'
import { validateGroupTree } from '../group-tree-validation/group-tree-validation'
import { containsSettingValue } from '../setting-value/setting-value'

const MAX_DEPTH = 8
const SLUG = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/

/** Lowercase slug for a group/project name. Shared so apply and the tree agree. */
export function slugOf(text: string): string {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
}

export function uniqueSlug(base: string, taken: readonly string[]): string {
    if (!taken.includes(base)) return base
    let index = 2
    while (taken.includes(`${base}-${String(index)}`)) index += 1
    return `${base}-${String(index)}`
}

function pathOf(byId: ReadonlyMap<string, GroupRow>, id: string): string {
    const parts: string[] = []
    const seen = new Set<string>()
    let current = byId.get(id)
    while (current !== undefined && !seen.has(current.id)) {
        seen.add(current.id)
        parts.unshift(current.slug)
        current =
            current.parentId === null ? undefined : byId.get(current.parentId)
    }
    return parts.join('/')
}

function depthOf(byId: ReadonlyMap<string, GroupRow>, id: string): number {
    const seen = new Set<string>()
    let depth = 0
    let current = byId.get(id)
    while (current !== undefined && !seen.has(current.id)) {
        seen.add(current.id)
        depth += 1
        current =
            current.parentId === null ? undefined : byId.get(current.parentId)
    }
    return depth
}

/**
 * Bump the root group's version so the whole tree's optimistic token moves on
 * every mutation. `apply` checks it conditionally inside its transaction; the
 * single-row writers call this before their write so a successful mutation can
 * never leave the tree version behind.
 */
async function bumpRootVersion(
    db: DatabaseShape['db'],
    ownerId: string
): Promise<void> {
    const [root] = await db
        .select({ id: groups.id })
        .from(groups)
        .where(
            and(
                eq(groups.ownerId, ownerId),
                eq(groups.organizationId, currentOrganizationId()),
                isNull(groups.parentId)
            )
        )
        .limit(1)
    if (root === undefined) return
    await db
        .update(groups)
        .set({
            version: sql`${groups.version} + 1`,
            updatedAt: new Date(),
        })
        .where(eq(groups.id, root.id))
}

export type ProjectGroupTree = {
    projectGroupId: string | null
    groups: {
        id: string
        name: string
        /** Parent group's name; null = the project group itself. */
        parent: string | null
        description: string | null
    }[]
}

/**
 * The groups BELOW one project's own group, with parents named rather than
 * referenced. Used by the manifest's plan and its git snapshot so both see the
 * same tree.
 */
export function projectGroupTree(
    rows: readonly {
        id: string
        parentId: string | null
        projectId: string | null
        name: string
        description: string | null
    }[],
    projectId: string
): ProjectGroupTree {
    const byId = new Map(rows.map((row) => [row.id, row]))
    const root = rows.find((row) => row.projectId === projectId)
    if (root === undefined) return { projectGroupId: null, groups: [] }
    const within = (groupId: string): boolean => {
        const seen = new Set<string>()
        let cursor: string | null = groupId
        while (cursor !== null) {
            if (cursor === root.id) return true
            if (seen.has(cursor)) return false
            seen.add(cursor)
            cursor = byId.get(cursor)?.parentId ?? null
        }
        return false
    }
    return {
        projectGroupId: root.id,
        groups: rows
            .filter((row) => row.id !== root.id && within(row.id))
            .map((row) => ({
                id: row.id,
                name: row.name,
                parent:
                    row.parentId === null || row.parentId === root.id
                        ? null
                        : (byId.get(row.parentId)?.name ?? null),
                description: row.description,
            })),
    }
}

// Value equality lives in one pure module so the dashboard's rule and this one cannot drift.
const keepsValue = containsSettingValue

const settingView = (row: GroupSettingRow): GroupSettingView => ({
    id: row.id,
    groupId: row.groupId,
    key: row.key,
    value: row.value as GroupSettingView['value'],
    enforced: row.enforced,
    envKind: row.envKind,
})

const allowView = (row: GroupSettingAllowRow): GroupSettingAllowView => ({
    id: row.id,
    groupId: row.groupId,
    key: row.key,
    envKind: row.envKind,
    allow: row.allow as GroupSettingAllowView['allow'],
})

const environmentView = (row: GroupEnvironmentRow): GroupEnvironmentView => ({
    id: row.id,
    groupId: row.groupId,
    name: row.name,
    kind: row.kind as GroupEnvironmentView['kind'],
    order: row.order,
    enforced: row.enforced,
})

const blueprintView = (row: GroupBlueprintRow): GroupBlueprintView => ({
    groupId: row.groupId,
    stack: row.stack,
    primitive: row.primitive,
    builder: row.builder,
    runnerKind: row.runnerKind,
    tier: row.tier,
    owner: row.owner,
})

/** Drizzle implementation of the tree. Every method yields the database at call time. */
class GroupStoreImpl {
    private rows(ownerId: string) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            return yield* Effect.promise(() =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.ownerId, ownerId),
                            eq(groups.organizationId, currentOrganizationId())
                        )
                    )
                    .orderBy(asc(groups.createdAt))
            )
        })
    }

    private owned(ownerId: string, groupId: string) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const [row] = yield* Effect.promise(() =>
                db
                    .select()
                    .from(groups)
                    .where(
                        and(
                            eq(groups.id, groupId),
                            eq(groups.ownerId, ownerId),
                            eq(groups.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
            )
            if (row === undefined)
                return yield* new ResourceNotFound({
                    entity: 'Group',
                    id: groupId,
                })
            return row
        })
    }

    private bumpTreeVersion(ownerId: string) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            yield* Effect.promise(() => bumpRootVersion(db, ownerId))
        })
    }

    tree(ownerId: string) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const rows = yield* this.rows(ownerId)
            const byId = new Map(rows.map((row) => [row.id, row]))
            const ids = rows.map((row) => row.id)
            const serviceRows =
                ids.length === 0
                    ? []
                    : yield* Effect.promise(() =>
                          db
                              .select({
                                  id: services.id,
                                  groupId: services.groupId,
                                  name: services.name,
                                  projectId: services.projectId,
                                  type: services.type,
                                  providerId: services.providerId,
                                  port: services.port,
                              })
                              .from(services)
                              .where(inArray(services.groupId, ids))
                      )
            const counts = new Map<string, number>()
            for (const row of serviceRows)
                if (row.groupId !== null)
                    counts.set(row.groupId, (counts.get(row.groupId) ?? 0) + 1)
            const slugCounts = new Map<string, number>()
            const serviceViews = serviceRows.flatMap((row) => {
                if (row.groupId === null) return []
                const base = slugOf(row.name) || 'service'
                const key = `${row.groupId}/${base}`
                const seen = (slugCounts.get(key) ?? 0) + 1
                slugCounts.set(key, seen)
                return [
                    {
                        id: row.id,
                        groupId: row.groupId,
                        slug: seen === 1 ? base : `${base}-${String(seen)}`,
                        name: row.name,
                        type: row.type,
                        providerId: row.providerId,
                        port: row.port,
                        projectId: row.projectId,
                    },
                ]
            })
            const childCounts = new Map<string, number>()
            for (const row of rows)
                if (row.parentId !== null)
                    childCounts.set(
                        row.parentId,
                        (childCounts.get(row.parentId) ?? 0) + 1
                    )
            const root = rows.find((row) => row.parentId === null)
            const view: GroupNodeView[] = rows.map((row) => ({
                id: row.id,
                parentId: row.parentId,
                name: row.name,
                slug: row.slug,
                path: pathOf(byId, row.id),
                description: row.description,
                projectId: row.projectId,
                reserved: row.reserved,
                depth: depthOf(byId, row.id),
                services: counts.get(row.id) ?? 0,
                groups: childCounts.get(row.id) ?? 0,
                version: row.version,
            }))
            const settings =
                ids.length === 0
                    ? []
                    : yield* Effect.promise(() =>
                          db
                              .select()
                              .from(groupSettings)
                              .where(inArray(groupSettings.groupId, ids))
                              .orderBy(asc(groupSettings.createdAt))
                      )
            const allows =
                ids.length === 0
                    ? []
                    : yield* Effect.promise(() =>
                          db
                              .select()
                              .from(groupSettingAllows)
                              .where(inArray(groupSettingAllows.groupId, ids))
                              .orderBy(asc(groupSettingAllows.createdAt))
                      )
            const environments =
                ids.length === 0
                    ? []
                    : yield* Effect.promise(() =>
                          db
                              .select()
                              .from(groupEnvironments)
                              .where(inArray(groupEnvironments.groupId, ids))
                              .orderBy(
                                  asc(groupEnvironments.order),
                                  asc(groupEnvironments.name)
                              )
                      )
            const blueprints =
                ids.length === 0
                    ? []
                    : yield* Effect.promise(() =>
                          db
                              .select()
                              .from(groupBlueprints)
                              .where(inArray(groupBlueprints.groupId, ids))
                      )
            const serviceEnvironments =
                serviceRows.length === 0
                    ? []
                    : yield* Effect.promise(() =>
                          db
                              .select()
                              .from(groupServiceEnvironments)
                              .where(
                                  inArray(
                                      groupServiceEnvironments.serviceId,
                                      serviceRows.map((row) => row.id)
                                  )
                              )
                      )
            const byService = new Map<string, string[]>()
            for (const entry of serviceEnvironments)
                byService.set(entry.serviceId, [
                    ...(byService.get(entry.serviceId) ?? []),
                    entry.environmentId,
                ])
            const serviceIds = serviceRows.map((row) => row.id)
            const portRows =
                serviceIds.length === 0
                    ? []
                    : yield* Effect.promise(() =>
                          db
                              .select()
                              .from(servicePorts)
                              .where(
                                  inArray(servicePorts.serviceId, serviceIds)
                              )
                      )
            const bindingRows =
                serviceIds.length === 0
                    ? []
                    : yield* Effect.promise(() =>
                          db
                              .select()
                              .from(serviceBindings)
                              .where(
                                  inArray(
                                      serviceBindings.consumerId,
                                      serviceIds
                                  )
                              )
                      )
            const policyRows =
                ids.length === 0
                    ? []
                    : yield* Effect.promise(() =>
                          db
                              .select()
                              .from(networkPolicies)
                              .where(inArray(networkPolicies.groupId, ids))
                      )
            return {
                version: root?.version ?? 1,
                groups: view,
                services: serviceViews,
                settings: settings.map(settingView),
                allows: allows.map(allowView),
                environments: environments.map(environmentView),
                serviceEnvironments: [...byService].map(
                    ([serviceId, environmentIds]) => ({
                        serviceId,
                        environmentIds,
                    })
                ),
                blueprints: blueprints.map(blueprintView),
                ports: portRows.map((row) => ({
                    ...row,
                    exposure:
                        row.exposureKind === 'ancestor'
                            ? {
                                  kind: 'ancestor' as const,
                                  groupId: row.exposureGroupId ?? '',
                              }
                            : {
                                  kind: row.exposureKind as
                                      | 'process'
                                      | 'service'
                                      | 'group'
                                      | 'public',
                              },
                })) as GroupPortView[],
                bindings: bindingRows as GroupBindingView[],
                policies: policyRows as GroupNetworkPolicyView[],
            } satisfies GroupTreeView
        })
    }

    /** Create the root, `_internal`, one group per legacy project, and attach services to them. Idempotent. */
    sync(ownerId: string) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const existing = yield* this.rows(ownerId)
            let root = existing.find((row) => row.parentId === null)
            if (root === undefined) {
                const inserted = yield* Effect.promise(() =>
                    db
                        .insert(groups)
                        .values({
                            ownerId,
                            organizationId: currentOrganizationId(),
                            name: 'Company',
                            slug: 'company',
                            parentId: null,
                            description: 'The whole company.',
                        })
                        .returning()
                )
                root = inserted[0]
                if (root === undefined)
                    return yield* new GroupInvalid({
                        reason: 'The root group could not be created.',
                    })
            }
            if (
                !existing.some(
                    (row) =>
                        row.parentId === root.id && row.slug === '_internal'
                )
            ) {
                yield* Effect.promise(() =>
                    db
                        .insert(groups)
                        .values({
                            ownerId,
                            organizationId: currentOrganizationId(),
                            name: '_internal',
                            slug: '_internal',
                            parentId: root.id,
                            description: 'Services the platform itself runs.',
                            reserved: true,
                        })
                        .onConflictDoNothing()
                )
            }

            // Membership is read from the granted model: a user grant on a project's
            // group is what makes that project appear in this account's tree. The
            // legacy collaborator rows are mirrored into grants by migration 0108
            // (and kept in sync while both models run), so this is the single read.
            const granted = db
                .select({ id: groups.projectId })
                .from(groupGrants)
                .innerJoin(
                    groups,
                    and(
                        eq(groups.id, groupGrants.groupId),
                        isNotNull(groups.projectId)
                    )
                )
                .where(
                    and(
                        eq(groupGrants.subjectType, 'user'),
                        eq(groupGrants.subjectId, ownerId)
                    )
                )
            const projectRows = yield* Effect.promise(() =>
                db
                    .select({ id: projects.id, name: projects.name })
                    .from(projects)
                    .where(
                        and(
                            eq(
                                projects.organizationId,
                                currentOrganizationId()
                            ),
                            or(
                                eq(projects.ownerId, ownerId),
                                inArray(projects.id, granted)
                            )
                        )
                    )
            )
            const current = yield* this.rows(ownerId)
            const siblings = current
                .filter((row) => row.parentId === root.id)
                .map((row) => row.slug)
            for (const project of projectRows) {
                let group = current.find((row) => row.projectId === project.id)
                if (group === undefined) {
                    const slug = uniqueSlug(
                        slugOf(project.name) || 'project',
                        siblings
                    )
                    siblings.push(slug)
                    const inserted = yield* Effect.promise(() =>
                        db
                            .insert(groups)
                            .values({
                                ownerId,
                                organizationId: currentOrganizationId(),
                                parentId: root.id,
                                projectId: project.id,
                                name: project.name,
                                slug,
                            })
                            .returning()
                    )
                    group = inserted[0]
                    if (group === undefined) continue
                    current.push(group)
                }
                // A service created after the group existed has no group yet; attach it on every sync.
                yield* Effect.promise(() =>
                    db
                        .update(services)
                        .set({ groupId: group.id })
                        .where(
                            and(
                                eq(services.projectId, project.id),
                                isNull(services.groupId)
                            )
                        )
                )
            }
            return yield* this.tree(ownerId)
        })
    }

    create(
        ownerId: string,
        input: { parentId: string | null; name: string; description?: string }
    ) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const slug = slugOf(input.name)
            if (!SLUG.test(slug))
                return yield* new GroupInvalid({
                    reason: 'Use letters, digits and dashes.',
                })
            const rows = yield* this.rows(ownerId)
            const parent =
                input.parentId === null
                    ? rows.find((row) => row.parentId === null)
                    : rows.find((row) => row.id === input.parentId)
            if (parent === undefined && input.parentId !== null)
                return yield* new ResourceNotFound({
                    entity: 'Group',
                    id: input.parentId,
                })
            if (parent !== undefined) {
                const byId = new Map(rows.map((row) => [row.id, row]))
                if (depthOf(byId, parent.id) >= MAX_DEPTH)
                    return yield* new GroupInvalid({
                        reason: `The tree can be ${String(MAX_DEPTH)} levels deep at most.`,
                    })
                if (parent.reserved)
                    return yield* new GroupInvalid({
                        reason: 'Reserved groups cannot hold new groups.',
                    })
            }
            const taken = rows
                .filter((row) => row.parentId === (parent?.id ?? null))
                .map((row) => row.slug)
            if (taken.includes(slug))
                return yield* new GroupInvalid({
                    reason: 'A group with that name already exists here.',
                })
            yield* this.bumpTreeVersion(ownerId)
            const inserted = yield* Effect.promise(() =>
                db
                    .insert(groups)
                    .values({
                        ownerId,
                        organizationId: currentOrganizationId(),
                        parentId: parent?.id ?? null,
                        name: input.name.trim(),
                        slug,
                        description: input.description?.trim() ?? null,
                    })
                    .returning()
            )
            const row = inserted[0]
            if (row === undefined)
                return yield* new GroupInvalid({
                    reason: 'The group could not be created.',
                })
            const byId = new Map(
                [...rows, row].map((entry) => [entry.id, entry])
            )
            return {
                id: row.id,
                parentId: row.parentId,
                name: row.name,
                slug: row.slug,
                path: pathOf(byId, row.id),
                description: row.description,
                projectId: row.projectId,
                reserved: row.reserved,
                depth: depthOf(byId, row.id),
                services: 0,
                groups: 0,
                version: row.version,
            } satisfies GroupNodeView
        })
    }

    update(
        ownerId: string,
        groupId: string,
        input: {
            name?: string
            description?: string | null
            parentId?: string | null
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const row = yield* this.owned(ownerId, groupId)
            if (row.reserved)
                return yield* new GroupInvalid({
                    reason: 'Reserved groups cannot be renamed or moved.',
                })
            const rows = yield* this.rows(ownerId)
            const byId = new Map(rows.map((entry) => [entry.id, entry]))
            const nextName = input.name?.trim() ?? row.name
            const nextSlug = slugOf(nextName)
            if (!SLUG.test(nextSlug))
                return yield* new GroupInvalid({
                    reason: 'Use letters, digits and dashes.',
                })
            const nextParent =
                input.parentId === undefined ? row.parentId : input.parentId
            if (nextParent !== null) {
                if (!byId.has(nextParent))
                    return yield* new ResourceNotFound({
                        entity: 'Group',
                        id: nextParent,
                    })
                if (nextParent === groupId)
                    return yield* new GroupInvalid({
                        reason: 'A group cannot contain itself.',
                    })
                let cursor: string | null = nextParent
                const seen = new Set<string>()
                while (cursor !== null) {
                    if (cursor === groupId)
                        return yield* new GroupInvalid({
                            reason: 'A group cannot be moved inside itself.',
                        })
                    if (seen.has(cursor))
                        return yield* new GroupInvalid({
                            reason: 'A group cannot contain itself or form a cycle.',
                        })
                    seen.add(cursor)
                    cursor = byId.get(cursor)?.parentId ?? null
                }
                const movedDepth = depthOf(byId, nextParent) + 1
                const height = Math.max(
                    ...rows
                        .filter(
                            (entry) =>
                                entry.id === groupId ||
                                entry.parentId === groupId
                        )
                        .map(
                            (entry) =>
                                depthOf(byId, entry.id) -
                                depthOf(byId, groupId) +
                                movedDepth
                        )
                )
                if (Number.isFinite(height) && height > MAX_DEPTH)
                    return yield* new GroupInvalid({
                        reason: `The tree can be ${String(MAX_DEPTH)} levels deep at most.`,
                    })
            }
            const clash = rows.find(
                (entry) =>
                    entry.id !== groupId &&
                    entry.parentId === nextParent &&
                    entry.slug === nextSlug
            )
            if (clash !== undefined)
                return yield* new GroupInvalid({
                    reason: 'A group with that name already exists there.',
                })
            yield* this.bumpTreeVersion(ownerId)
            yield* Effect.promise(() =>
                db
                    .update(groups)
                    .set({
                        name: nextName,
                        slug: nextSlug,
                        parentId: nextParent,
                        description:
                            input.description === undefined
                                ? row.description
                                : input.description,
                        version: sql`${groups.version} + 1`,
                        updatedAt: new Date(),
                    })
                    .where(eq(groups.id, groupId))
            )
            return { ok: true as const }
        })
    }

    remove(ownerId: string, groupId: string) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const row = yield* this.owned(ownerId, groupId)
            if (row.parentId === null)
                return yield* new GroupInvalid({
                    reason: 'The root group cannot be deleted.',
                })
            if (row.reserved)
                return yield* new GroupInvalid({
                    reason: 'Reserved groups cannot be deleted.',
                })
            const [child] = yield* Effect.promise(() =>
                db
                    .select({ id: groups.id })
                    .from(groups)
                    .where(eq(groups.parentId, groupId))
                    .limit(1)
            )
            const [service] = yield* Effect.promise(() =>
                db
                    .select({ id: services.id })
                    .from(services)
                    .where(eq(services.groupId, groupId))
                    .limit(1)
            )
            if (child !== undefined || service !== undefined)
                return yield* new GroupInvalid({
                    reason: 'Move or delete what is inside first.',
                })
            yield* this.bumpTreeVersion(ownerId)
            yield* Effect.promise(() =>
                db.delete(groups).where(eq(groups.id, groupId))
            )
            return { ok: true as const }
        })
    }

    setSetting(
        ownerId: string,
        input: {
            groupId: string
            key: string
            value: unknown
            enforced: boolean
            envKind: GroupSettingView['envKind']
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            if (!isGroupSettableKey(input.key)) {
                return yield* new GroupInvalid({
                    reason: `'${input.key}' is not a group setting.`,
                })
            }
            const { db } = yield* DatabasePort
            const row = yield* this.owned(ownerId, input.groupId)
            const rows = yield* this.rows(ownerId)
            const lineage = lineageOfGroups(rows, input.groupId)
            const lineageIds = lineage.map((entry) => entry.id)
            const lineageSettings = yield* Effect.promise(() =>
                db
                    .select()
                    .from(groupSettings)
                    .where(inArray(groupSettings.groupId, lineageIds))
            )
            const lineageAllows = yield* Effect.promise(() =>
                db
                    .select()
                    .from(groupSettingAllows)
                    .where(inArray(groupSettingAllows.groupId, lineageIds))
            )
            const settingRows = lineageSettings.map((entry) => ({
                groupId: entry.groupId,
                key: entry.key,
                value: entry.value,
                enforced: entry.enforced,
                envKind: entry.envKind,
            }))
            const enforced = checkAncestorEnforced({
                lineage,
                settings: settingRows,
                groupId: input.groupId,
                groupName: row.name,
                key: input.key,
                envKind: input.envKind,
                proposedValue: input.value,
            })
            if (enforced !== null) {
                return yield* Effect.fail(
                    new GroupSettingEnforcedError({ enforced })
                )
            }
            const violation = checkSettingValueAllow({
                lineage,
                allows: lineageAllows,
                settings: settingRows,
                groupId: input.groupId,
                groupName: row.name,
                key: input.key,
                envKind: input.envKind,
                value: input.value,
            })
            if (violation !== null) {
                return yield* Effect.fail(
                    new GroupSettingAllowViolationError({ violation })
                )
            }
            const existing = yield* Effect.promise(() =>
                db
                    .select()
                    .from(groupSettings)
                    .where(
                        and(
                            eq(groupSettings.groupId, input.groupId),
                            eq(groupSettings.key, input.key),
                            input.envKind === null
                                ? isNull(groupSettings.envKind)
                                : eq(groupSettings.envKind, input.envKind)
                        )
                    )
                    .limit(1)
            )
            const current = existing[0]
            yield* this.bumpTreeVersion(ownerId)
            if (current !== undefined) {
                const [updated] = yield* Effect.promise(() =>
                    db
                        .update(groupSettings)
                        .set({
                            value: input.value,
                            enforced: input.enforced,
                            updatedAt: new Date(),
                        })
                        .where(eq(groupSettings.id, current.id))
                        .returning()
                )
                if (updated === undefined)
                    return yield* new GroupInvalid({
                        reason: 'The setting could not be saved.',
                    })
                return settingView(updated)
            }
            const [created] = yield* Effect.promise(() =>
                db
                    .insert(groupSettings)
                    .values({
                        groupId: input.groupId,
                        key: input.key,
                        value: input.value,
                        enforced: input.enforced,
                        envKind: input.envKind,
                    })
                    .returning()
            )
            if (created === undefined)
                return yield* new GroupInvalid({
                    reason: 'The setting could not be saved.',
                })
            return settingView(created)
        })
    }

    resetSetting(ownerId: string, settingId: string) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const [row] = yield* Effect.promise(() =>
                db
                    .select()
                    .from(groupSettings)
                    .innerJoin(groups, eq(groupSettings.groupId, groups.id))
                    .where(
                        and(
                            eq(groupSettings.id, settingId),
                            eq(groups.ownerId, ownerId)
                        )
                    )
                    .limit(1)
            )
            if (row === undefined)
                return yield* new ResourceNotFound({
                    entity: 'Setting',
                    id: settingId,
                })
            const setting = row.group_settings
            const ownerGroup = row.groups
            const rows = yield* this.rows(ownerId)
            const lineage = lineageOfGroups(rows, setting.groupId)
            const lineageIds = lineage.map((entry) => entry.id)
            const lineageSettings = yield* Effect.promise(() =>
                db
                    .select()
                    .from(groupSettings)
                    .where(inArray(groupSettings.groupId, lineageIds))
            )
            const enforced = checkAncestorEnforced({
                lineage,
                settings: lineageSettings.map((entry) => ({
                    groupId: entry.groupId,
                    key: entry.key,
                    value: entry.value,
                    enforced: entry.enforced,
                    envKind: entry.envKind,
                })),
                groupId: setting.groupId,
                groupName: ownerGroup.name,
                key: setting.key,
                envKind: setting.envKind,
                reset: true,
            })
            if (enforced !== null) {
                return yield* Effect.fail(
                    new GroupSettingEnforcedError({ enforced })
                )
            }
            yield* this.bumpTreeVersion(ownerId)
            yield* Effect.promise(() =>
                db.delete(groupSettings).where(eq(groupSettings.id, settingId))
            )
            return { ok: true as const }
        })
    }

    /**
     * Apply every `set` and `unset` of one patch in a single transaction, re-validating the
     * whole proposed change first so a refusal leaves the tree, rows and version untouched.
     */
    patchSettings(
        ownerId: string,
        input: {
            readonly groupId: string
            readonly set: Readonly<Record<string, unknown>>
            readonly unset: readonly string[]
            readonly enforced: boolean
            readonly envKind: string | null
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            return yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const outcome = await db.transaction(async (tx) => {
                        const groupRows = await tx
                            .select()
                            .from(groups)
                            .where(
                                and(
                                    eq(groups.ownerId, ownerId),
                                    eq(
                                        groups.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                        const target = groupRows.find(
                            (entry) => entry.id === input.groupId
                        )
                        if (target === undefined)
                            return {
                                kind: 'error' as const,
                                error: new ResourceNotFound({
                                    entity: 'Group',
                                    id: input.groupId,
                                }),
                            }
                        const lineage = lineageOfGroups(
                            groupRows,
                            input.groupId
                        )
                        const lineageIds = lineage.map((entry) => entry.id)
                        const settingsResult =
                            lineageIds.length === 0
                                ? []
                                : await tx
                                      .select()
                                      .from(groupSettings)
                                      .where(
                                          inArray(
                                              groupSettings.groupId,
                                              lineageIds
                                          )
                                      )
                        const allowsResult =
                            lineageIds.length === 0
                                ? []
                                : await tx
                                      .select()
                                      .from(groupSettingAllows)
                                      .where(
                                          inArray(
                                              groupSettingAllows.groupId,
                                              lineageIds
                                          )
                                      )
                        const settingRows = settingsResult.map((entry) => ({
                            id: entry.id,
                            groupId: entry.groupId,
                            key: entry.key,
                            value: entry.value,
                            enforced: entry.enforced,
                            envKind: entry.envKind,
                        }))
                        const rowProblems = validateGroupSettingRows(
                            Object.keys(input.set).map((key) => ({
                                groupId: input.groupId,
                                key,
                                envKind: input.envKind,
                            }))
                        )
                        if (rowProblems.length > 0) {
                            return {
                                kind: 'error' as const,
                                error: new GroupInvalid({
                                    reason:
                                        rowProblems[0] ??
                                        'Invalid group settings.',
                                }),
                            }
                        }
                        const valueProblems = validateGroupSettingValues(
                            input.set
                        )
                        if (valueProblems.length > 0) {
                            return {
                                kind: 'error' as const,
                                error: new GroupInvalid({
                                    reason: valueProblems.slice(0, 3).join(' '),
                                }),
                            }
                        }
                        const rejection = validateGroupSettingsPatch({
                            lineage,
                            settings: settingRows,
                            allows: allowsResult,
                            groupId: input.groupId,
                            groupName: target.name,
                            envKind: input.envKind,
                            set: input.set,
                            unset: input.unset,
                        })
                        if (rejection !== null) {
                            return {
                                kind: 'error' as const,
                                error:
                                    rejection.kind === 'allow'
                                        ? new GroupSettingAllowViolationError({
                                              violation: rejection.violation,
                                          })
                                        : new GroupSettingEnforcedError({
                                              enforced: rejection.enforced,
                                          }),
                            }
                        }
                        let touched = false
                        for (const [key, value] of Object.entries(input.set)) {
                            const existing = settingRows.find(
                                (entry) =>
                                    entry.groupId === input.groupId &&
                                    entry.key === key &&
                                    entry.envKind === input.envKind
                            )
                            if (existing === undefined) {
                                await tx.insert(groupSettings).values({
                                    groupId: input.groupId,
                                    key,
                                    value,
                                    enforced: input.enforced,
                                    envKind: input.envKind,
                                })
                            } else {
                                await tx
                                    .update(groupSettings)
                                    .set({
                                        value,
                                        enforced: input.enforced,
                                        updatedAt: new Date(),
                                    })
                                    .where(eq(groupSettings.id, existing.id))
                            }
                            touched = true
                        }
                        for (const key of input.unset) {
                            const existing = settingRows.find(
                                (entry) =>
                                    entry.groupId === input.groupId &&
                                    entry.key === key &&
                                    entry.envKind === input.envKind
                            )
                            if (existing === undefined) continue
                            await tx
                                .delete(groupSettings)
                                .where(eq(groupSettings.id, existing.id))
                            touched = true
                        }
                        if (touched) {
                            const root = groupRows.find(
                                (entry) => entry.parentId === null
                            )
                            if (root !== undefined) {
                                await tx
                                    .update(groups)
                                    .set({
                                        version: sql`${groups.version} + 1`,
                                        updatedAt: new Date(),
                                    })
                                    .where(eq(groups.id, root.id))
                            }
                        }
                        return { kind: 'ok' as const }
                    })
                    return outcome
                },
                catch: (error) =>
                    error instanceof GroupInvalid ||
                    error instanceof ResourceNotFound ||
                    error instanceof GroupSettingAllowViolationError ||
                    error instanceof GroupSettingEnforcedError
                        ? error
                        : new GroupInvalid({ reason: String(error) }),
            }).pipe(
                Effect.flatMap((outcome) =>
                    outcome.kind === 'error'
                        ? Effect.fail(outcome.error)
                        : Effect.succeed({ ok: true as const })
                )
            )
        })
    }

    declareEnvironment(
        ownerId: string,
        input: {
            groupId: string
            name: string
            kind: GroupEnvironmentView['kind']
            order: number
            enforced: boolean
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            yield* this.owned(ownerId, input.groupId)
            const name = slugOf(input.name)
            if (!SLUG.test(name))
                return yield* new GroupInvalid({
                    reason: 'Use lowercase letters, digits and dashes.',
                })
            const [clash] = yield* Effect.promise(() =>
                db
                    .select({ id: groupEnvironments.id })
                    .from(groupEnvironments)
                    .where(
                        and(
                            eq(groupEnvironments.groupId, input.groupId),
                            eq(groupEnvironments.name, name)
                        )
                    )
                    .limit(1)
            )
            if (clash !== undefined)
                return yield* new GroupInvalid({
                    reason: 'This group already declares an environment with this name.',
                })
            yield* this.bumpTreeVersion(ownerId)
            const [created] = yield* Effect.promise(() =>
                db
                    .insert(groupEnvironments)
                    .values({
                        groupId: input.groupId,
                        name,
                        kind: input.kind,
                        order: input.order,
                        enforced: input.enforced,
                    })
                    .returning()
            )
            if (created === undefined)
                return yield* new GroupInvalid({
                    reason: 'The environment could not be declared.',
                })
            return environmentView(created)
        })
    }

    updateEnvironment(
        ownerId: string,
        environmentId: string,
        input: {
            name?: string
            kind?: GroupEnvironmentView['kind']
            order?: number
            enforced?: boolean
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const [row] = yield* Effect.promise(() =>
                db
                    .select()
                    .from(groupEnvironments)
                    .innerJoin(groups, eq(groupEnvironments.groupId, groups.id))
                    .where(
                        and(
                            eq(groupEnvironments.id, environmentId),
                            eq(groups.ownerId, ownerId)
                        )
                    )
                    .limit(1)
            )
            const environment = row?.group_environments
            if (environment === undefined)
                return yield* new ResourceNotFound({
                    entity: 'Environment',
                    id: environmentId,
                })
            const name =
                input.name === undefined ? environment.name : slugOf(input.name)
            if (!SLUG.test(name))
                return yield* new GroupInvalid({
                    reason: 'Use lowercase letters, digits and dashes.',
                })
            const [clash] = yield* Effect.promise(() =>
                db
                    .select({ id: groupEnvironments.id })
                    .from(groupEnvironments)
                    .where(
                        and(
                            eq(groupEnvironments.groupId, environment.groupId),
                            eq(groupEnvironments.name, name),
                            ne(groupEnvironments.id, environmentId)
                        )
                    )
                    .limit(1)
            )
            if (clash !== undefined)
                return yield* new GroupInvalid({
                    reason: 'This group already declares an environment with this name.',
                })
            yield* this.bumpTreeVersion(ownerId)
            yield* Effect.promise(() =>
                db
                    .update(groupEnvironments)
                    .set({
                        name,
                        kind: input.kind ?? environment.kind,
                        order: input.order ?? environment.order,
                        enforced: input.enforced ?? environment.enforced,
                    })
                    .where(eq(groupEnvironments.id, environmentId))
            )
            return { ok: true as const }
        })
    }

    removeEnvironment(ownerId: string, environmentId: string) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const [row] = yield* Effect.promise(() =>
                db
                    .select({ id: groupEnvironments.id })
                    .from(groupEnvironments)
                    .innerJoin(groups, eq(groupEnvironments.groupId, groups.id))
                    .where(
                        and(
                            eq(groupEnvironments.id, environmentId),
                            eq(groups.ownerId, ownerId)
                        )
                    )
                    .limit(1)
            )
            if (row === undefined)
                return yield* new ResourceNotFound({
                    entity: 'Environment',
                    id: environmentId,
                })
            yield* this.bumpTreeVersion(ownerId)
            yield* Effect.promise(() =>
                db
                    .delete(groupEnvironments)
                    .where(eq(groupEnvironments.id, environmentId))
            )
            return { ok: true as const }
        })
    }

    setBlueprint(ownerId: string, input: GroupBlueprintView) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            yield* this.owned(ownerId, input.groupId)
            const empty = [
                input.stack,
                input.primitive,
                input.builder,
                input.runnerKind,
                input.tier,
                input.owner,
            ].every((value) => value === null)
            yield* this.bumpTreeVersion(ownerId)
            if (empty) {
                yield* Effect.promise(() =>
                    db
                        .delete(groupBlueprints)
                        .where(eq(groupBlueprints.groupId, input.groupId))
                )
                return { ...input, groupId: input.groupId }
            }
            const [saved] = yield* Effect.promise(() =>
                db
                    .insert(groupBlueprints)
                    .values({
                        groupId: input.groupId,
                        stack: input.stack,
                        primitive: input.primitive,
                        builder: input.builder,
                        runnerKind: input.runnerKind,
                        tier: input.tier,
                        owner: input.owner,
                        updatedAt: new Date(),
                    })
                    .onConflictDoUpdate({
                        target: groupBlueprints.groupId,
                        set: {
                            stack: input.stack,
                            primitive: input.primitive,
                            builder: input.builder,
                            runnerKind: input.runnerKind,
                            tier: input.tier,
                            owner: input.owner,
                            updatedAt: new Date(),
                        },
                    })
                    .returning()
            )
            if (saved === undefined)
                return yield* new GroupInvalid({
                    reason: 'The blueprint could not be saved.',
                })
            return blueprintView(saved)
        })
    }

    /**
     * Replace the whole tree in one transaction: the browser's model and the stored tree cannot
     * disagree halfway through. Enforced settings from the current tree survive; a lower level
     * cannot drop them or remove what they set.
     */
    apply(ownerId: string, input: GroupApplyView) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const existing = yield* this.rows(ownerId)
            const existingIds = new Set(existing.map((row) => row.id))
            const byId = new Map(existing.map((row) => [row.id, row]))
            const ids = new Set(input.groups.map((group) => group.id))
            const roots = input.groups.filter(
                (group) => group.parentId === null
            )
            if (roots.length !== 1)
                return yield* new GroupInvalid({
                    reason: 'The tree has exactly one root group.',
                })

            const next = new Map(input.groups.map((group) => [group.id, group]))
            const validated = validateGroupTree(input.groups)
            if (!validated.ok)
                return yield* new GroupInvalid({ reason: validated.reason })
            const depth = validated.depths
            const siblings = new Map<string, string[]>()
            for (const group of input.groups) {
                if (!SLUG.test(group.slug) && !group.reserved)
                    return yield* new GroupInvalid({
                        reason: 'A group name must use letters, digits and dashes.',
                    })
                const parent = group.parentId ?? ''
                const taken = siblings.get(parent) ?? []
                if (taken.includes(group.slug))
                    return yield* new GroupInvalid({
                        reason: 'Two groups in one place share a name.',
                    })
                taken.push(group.slug)
                siblings.set(parent, taken)
                const current = byId.get(group.id)
                if (
                    current !== undefined &&
                    current.projectId !== group.projectId
                )
                    return yield* new GroupInvalid({
                        reason: 'A group cannot be repointed to another project.',
                    })
                if (current === undefined && group.projectId !== null)
                    return yield* new GroupInvalid({
                        reason: 'Only a real project creates a group with a project.',
                    })
            }
            for (const service of input.services) {
                if (!ids.has(service.groupId))
                    return yield* new GroupInvalid({
                        reason: 'Every service must sit in a group in the tree.',
                    })
            }

            // A whole-tree write is where a typo used to become permanent: every row is
            // checked against the declared group keys before anything is written.
            const settingProblems = validateGroupSettingRows(
                input.settings.map((entry) => ({
                    groupId: entry.groupId,
                    key: entry.key,
                    envKind: entry.envKind ?? null,
                }))
            )
            if (settingProblems.length > 0) {
                return yield* new GroupInvalid({
                    reason: settingProblems[0] ?? 'Invalid group settings.',
                })
            }

            // Enforced settings from the current tree cannot be dropped or loosened by a replace.
            const currentEnforced = yield* Effect.promise(() =>
                db
                    .select()
                    .from(groupSettings)
                    .where(
                        and(
                            inArray(groupSettings.groupId, [...existingIds]),
                            eq(groupSettings.enforced, true)
                        )
                    )
            )
            for (const setting of currentEnforced) {
                const kept = input.settings.find(
                    (entry) =>
                        entry.groupId === setting.groupId &&
                        entry.key === setting.key &&
                        entry.envKind === setting.envKind &&
                        entry.enforced &&
                        keepsValue(setting.value, entry.value)
                )
                if (kept === undefined)
                    return yield* new GroupInvalid({
                        reason: 'A group above enforces a setting, so it cannot be removed or loosened here.',
                    })
            }

            for (const setting of input.settings) {
                if (!ids.has(setting.groupId))
                    return yield* new GroupInvalid({
                        reason: 'A setting in the tree references a group that is not in the tree.',
                    })
            }
            for (const allow of input.allows) {
                if (!ids.has(allow.groupId))
                    return yield* new GroupInvalid({
                        reason: 'A narrowing in the tree references a group that is not in the tree.',
                    })
            }
            const allowScopes = new Set<string>()
            for (const allow of input.allows) {
                const scope = `${allow.groupId}|${allow.key}|${allow.envKind ?? '*'}`
                if (allowScopes.has(scope))
                    return yield* new GroupInvalid({
                        reason: `'${allow.key}' is narrowed twice for the same group and environment.`,
                    })
                allowScopes.add(scope)
            }
            const inputSettingRows = input.settings.map((setting) => ({
                groupId: setting.groupId,
                key: setting.key,
                value: setting.value,
                enforced: setting.enforced,
                envKind: setting.envKind,
            }))
            const inputValueProblems = validateGroupSettingValues(
                Object.fromEntries(
                    input.settings.map((setting) => [
                        setting.key,
                        setting.value,
                    ])
                )
            )
            if (inputValueProblems.length > 0) {
                return yield* new GroupInvalid({
                    reason: inputValueProblems.slice(0, 3).join(' '),
                })
            }
            for (const allow of input.allows) {
                const violation = checkAllowWrite({
                    groups: input.groups,
                    allows: input.allows,
                    settings: inputSettingRows,
                    groupId: allow.groupId,
                    groupName: next.get(allow.groupId)?.name ?? allow.groupId,
                    key: allow.key,
                    envKind: allow.envKind,
                    allow: allow.allow,
                })
                if (violation !== null) {
                    return yield* Effect.fail(
                        new GroupSettingAllowViolationError({ violation })
                    )
                }
            }
            for (const setting of input.settings) {
                const lineage = lineageOfGroups(input.groups, setting.groupId)
                const violation = checkSettingValueAllow({
                    lineage,
                    allows: input.allows,
                    settings: inputSettingRows,
                    groupId: setting.groupId,
                    groupName:
                        next.get(setting.groupId)?.name ?? setting.groupId,
                    key: setting.key,
                    envKind: setting.envKind,
                    value: setting.value,
                })
                if (violation !== null) {
                    return yield* Effect.fail(
                        new GroupSettingAllowViolationError({ violation })
                    )
                }
            }

            const serviceRows = yield* Effect.promise(() =>
                db
                    .select({ id: services.id, projectId: services.projectId })
                    .from(services)
                    .innerJoin(projects, eq(services.projectId, projects.id))
                    .where(eq(projects.ownerId, ownerId))
            )
            const ownedServices = new Map(
                serviceRows.map((row) => [row.id, row.projectId])
            )
            const projectOfInput = (id: string): string | null => {
                let current: string | null = id
                const seen = new Set<string>()
                while (current !== null && !seen.has(current)) {
                    seen.add(current)
                    const group = next.get(current)
                    if (group === undefined) return null
                    if (group.projectId !== null) return group.projectId
                    current = group.parentId
                }
                return null
            }
            for (const service of input.services) {
                const projectId = ownedServices.get(service.id)
                if (projectId === undefined)
                    return yield* new GroupInvalid({
                        reason: 'A service in the tree is not yours to move.',
                    })
                if (projectOfInput(service.groupId) !== projectId) {
                    return yield* new GroupInvalid({
                        reason: 'A service cannot move to another project.',
                    })
                }
            }

            const rootId = roots[0]?.id
            if (rootId === undefined)
                return yield* new GroupInvalid({
                    reason: 'The tree has exactly one root group.',
                })
            const outcome = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await db.transaction(async (tx) => {
                        signal.throwIfAborted()
                        // The version check and the bump are one conditional
                        // UPDATE: two racing saves cannot both pass, and a stale
                        // caller writes nothing.
                        if (existingIds.has(rootId)) {
                            const bumped = await tx
                                .update(groups)
                                .set({
                                    version: sql`${groups.version} + 1`,
                                    updatedAt: new Date(),
                                })
                                .where(
                                    and(
                                        eq(groups.id, rootId),
                                        eq(groups.ownerId, ownerId),
                                        eq(
                                            groups.organizationId,
                                            currentOrganizationId()
                                        ),
                                        eq(
                                            groups.version,
                                            input.expectedVersion
                                        )
                                    )
                                )
                                .returning({ id: groups.id })
                            if (bumped.length === 0)
                                return { kind: 'stale' as const }
                        } else if (input.expectedVersion !== 1) {
                            return { kind: 'stale' as const }
                        }
                        const ordered = [...input.groups].sort(
                            (a, b) =>
                                (depth.get(a.id) ?? 0) - (depth.get(b.id) ?? 0)
                        )
                        for (const group of ordered) {
                            signal.throwIfAborted()
                            if (existingIds.has(group.id)) {
                                await tx
                                    .update(groups)
                                    .set({
                                        parentId: group.parentId,
                                        name: group.name,
                                        slug: group.slug,
                                        description: group.description,
                                        ...(group.id === rootId
                                            ? {}
                                            : {
                                                  version: sql`${groups.version} + 1`,
                                              }),
                                        updatedAt: new Date(),
                                    })
                                    .where(
                                        and(
                                            eq(groups.id, group.id),
                                            eq(
                                                groups.organizationId,
                                                currentOrganizationId()
                                            )
                                        )
                                    )
                            } else {
                                await tx.insert(groups).values({
                                    id: group.id,
                                    ownerId,
                                    organizationId: currentOrganizationId(),
                                    parentId: group.parentId,
                                    name: group.name,
                                    slug: group.slug,
                                    description: group.description,
                                    reserved: group.reserved,
                                    version: group.id === rootId ? 2 : 1,
                                })
                            }
                        }
                        if (ids.size > 0) {
                            await tx
                                .delete(groups)
                                .where(
                                    and(
                                        eq(groups.ownerId, ownerId),
                                        eq(
                                            groups.organizationId,
                                            currentOrganizationId()
                                        ),
                                        notInArray(groups.id, [...ids])
                                    )
                                )
                            await tx
                                .delete(groupSettings)
                                .where(inArray(groupSettings.groupId, [...ids]))
                            await tx
                                .delete(groupSettingAllows)
                                .where(
                                    inArray(groupSettingAllows.groupId, [
                                        ...ids,
                                    ])
                                )
                            await tx
                                .delete(groupEnvironments)
                                .where(
                                    inArray(groupEnvironments.groupId, [...ids])
                                )
                            await tx
                                .delete(groupBlueprints)
                                .where(
                                    inArray(groupBlueprints.groupId, [...ids])
                                )
                        }
                        if (input.settings.length > 0) {
                            await tx.insert(groupSettings).values(
                                input.settings.map((setting) => ({
                                    id: setting.id,
                                    groupId: setting.groupId,
                                    key: setting.key,
                                    value: setting.value,
                                    enforced: setting.enforced,
                                    envKind: setting.envKind,
                                }))
                            )
                        }
                        if (input.allows.length > 0) {
                            await tx.insert(groupSettingAllows).values(
                                input.allows.map((entry) => ({
                                    id: entry.id,
                                    groupId: entry.groupId,
                                    key: entry.key,
                                    envKind: entry.envKind,
                                    allow: entry.allow,
                                }))
                            )
                        }
                        if (input.environments.length > 0) {
                            await tx.insert(groupEnvironments).values(
                                input.environments.map((environment) => ({
                                    id: environment.id,
                                    groupId: environment.groupId,
                                    name: environment.name,
                                    kind: environment.kind,
                                    order: environment.order,
                                    enforced: environment.enforced,
                                }))
                            )
                        }
                        const blueprints = input.blueprints.filter(
                            (blueprint) =>
                                [
                                    blueprint.stack,
                                    blueprint.primitive,
                                    blueprint.builder,
                                    blueprint.runnerKind,
                                    blueprint.tier,
                                    blueprint.owner,
                                ].some((value) => value !== null)
                        )
                        if (blueprints.length > 0) {
                            await tx.insert(groupBlueprints).values(
                                blueprints.map((blueprint) => ({
                                    groupId: blueprint.groupId,
                                    stack: blueprint.stack,
                                    primitive: blueprint.primitive,
                                    builder: blueprint.builder,
                                    runnerKind: blueprint.runnerKind,
                                    tier: blueprint.tier,
                                    owner: blueprint.owner,
                                    updatedAt: new Date(),
                                }))
                            )
                        }
                        for (const service of input.services) {
                            signal.throwIfAborted()
                            await tx
                                .update(services)
                                .set({ groupId: service.groupId })
                                .where(eq(services.id, service.id))
                        }
                        const serviceIds = input.services.map(
                            (service) => service.id
                        )
                        if (serviceIds.length > 0) {
                            await tx
                                .delete(groupServiceEnvironments)
                                .where(
                                    inArray(
                                        groupServiceEnvironments.serviceId,
                                        serviceIds
                                    )
                                )
                        }
                        const links = input.serviceEnvironments.flatMap(
                            (entry) =>
                                entry.environmentIds.map((environmentId) => ({
                                    serviceId: entry.serviceId,
                                    environmentId,
                                }))
                        )
                        if (links.length > 0)
                            await tx
                                .insert(groupServiceEnvironments)
                                .values(links)
                        await tx
                            .delete(serviceBindings)
                            .where(
                                inArray(serviceBindings.consumerId, serviceIds)
                            )
                        await tx
                            .delete(servicePorts)
                            .where(inArray(servicePorts.serviceId, serviceIds))
                        if (input.ports.length > 0) {
                            await tx.insert(servicePorts).values(
                                input.ports.map((port) => ({
                                    id: port.id,
                                    serviceId: port.serviceId,
                                    name: port.name,
                                    number: port.number,
                                    protocol: port.protocol,
                                    exposureKind: port.exposure.kind,
                                    exposureGroupId:
                                        port.exposure.kind === 'ancestor'
                                            ? port.exposure.groupId
                                            : null,
                                    confirmed: port.confirmed,
                                }))
                            )
                        }
                        if (input.bindings.length > 0) {
                            await tx.insert(serviceBindings).values(
                                input.bindings.map((binding) => ({
                                    id: binding.id,
                                    consumerId: binding.consumerId,
                                    providerPortId: binding.providerPortId,
                                    alias: binding.alias,
                                    envVar: binding.envVar,
                                    consumerEnvId: binding.consumerEnvId,
                                    providerEnvId: binding.providerEnvId,
                                }))
                            )
                        }
                        await tx
                            .delete(networkPolicies)
                            .where(inArray(networkPolicies.groupId, [...ids]))
                        if (input.policies.length > 0) {
                            await tx.insert(networkPolicies).values(
                                input.policies.map((policy) => ({
                                    id: policy.id,
                                    groupId: policy.groupId,
                                    effect: policy.effect,
                                    fromServiceId: policy.fromServiceId,
                                    toServiceId: policy.toServiceId,
                                    port: policy.port,
                                }))
                            )
                        }
                        signal.throwIfAborted()
                        return { kind: 'ok' as const }
                    })
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) =>
                    error instanceof GroupInvalid
                        ? error
                        : new GroupInvalid({ reason: String(error) }),
            })
            if (outcome.kind === 'stale') {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `The group tree changed since it was read (expected version ${String(input.expectedVersion)}); reload and try again.`,
                    })
                )
            }
            return yield* this.tree(ownerId)
        })
    }

    moveService(ownerId: string, serviceId: string, groupId: string) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            const target = yield* this.owned(ownerId, groupId)
            const [service] = yield* Effect.promise(() =>
                db
                    .select({ id: services.id, projectId: services.projectId })
                    .from(services)
                    .innerJoin(projects, eq(services.projectId, projects.id))
                    .where(
                        and(
                            eq(services.id, serviceId),
                            eq(projects.ownerId, ownerId)
                        )
                    )
                    .limit(1)
            )
            if (service === undefined)
                return yield* new GroupInvalid({
                    reason: 'That service was not found.',
                })
            const rows = yield* this.rows(ownerId)
            const byId = new Map(rows.map((row) => [row.id, row]))
            let cursor: typeof target | undefined = target
            const seen = new Set<string>()
            while (cursor?.projectId === null) {
                if (seen.has(cursor.id))
                    return yield* new GroupInvalid({
                        reason: 'The group tree contains a cycle.',
                    })
                seen.add(cursor.id)
                cursor =
                    cursor.parentId === null
                        ? undefined
                        : byId.get(cursor.parentId)
            }
            if (cursor?.projectId !== service.projectId)
                return yield* new GroupInvalid({
                    reason: 'A service cannot move to another project.',
                })
            yield* this.bumpTreeVersion(ownerId)
            yield* Effect.promise(() =>
                db
                    .update(services)
                    .set({ groupId, updatedAt: new Date() })
                    .where(eq(services.id, serviceId))
            )
            return { ok: true as const }
        })
    }
}

export type GroupStoreShape = GroupStoreImpl

export class GroupStore extends Context.Service<GroupStore, GroupStoreShape>()(
    'project/GroupStore'
) {
    static readonly live: GroupStoreShape = new GroupStoreImpl()
}
