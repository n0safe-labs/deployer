import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    variableGroupAttachments,
    variableGroupVariables,
    variableGroups,
} from '@deployer/nest-schema/global/project/variable-group'
import type {
    AttachVariableGroupInput,
    UpdateVariableGroupInput,
    VariableGroup,
    VariableGroupAttachment,
    VariableGroupVariable,
} from '@deployer/project-contracts/modules/project/variable-groups/shared'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ProjectDb } from '@project/core/database/project-db'

export type VariableGroupVariableWrite = {
    key: string
    value: string
    isSecret: boolean
    description?: string | null
}

export type VariableGroupRecord = {
    id: string
    projectId: string | null
    name: string
    description: string | null
    createdBy: string | null
    createdAt: Date
    updatedAt: Date
}

export type VariableGroupVariableRecord = {
    id: string
    key: string
    value: string
    isSecret: boolean
    description: string | null
}

export type VariableGroupAttachmentRecord = {
    id: string
    serviceId: string | null
    environmentId: string | null
    priority: number
}

/** The group plus its rows, as the service and resolver consume it. */
export type VariableGroupAggregate = {
    group: VariableGroupRecord
    variables: readonly VariableGroupVariableRecord[]
    attachments: readonly VariableGroupAttachmentRecord[]
}

/**
 * A group that applies to a target, with the variables to layer. Ordered by
 * `priority` then name, so the LAST entry wins a shared key.
 */
export type AttachedVariableGroup = {
    groupId: string
    name: string
    priority: number
    variables: readonly VariableGroupVariableRecord[]
}

function maskVariable(row: VariableGroupVariableRecord): VariableGroupVariable {
    return {
        key: row.key,
        isSecret: row.isSecret,
        value: row.isSecret ? null : row.value,
        ref: `groupvar:${row.id}`,
        masked: row.isSecret ? '••••••' : row.value,
        description: row.description,
    }
}

function toGroup(aggregate: VariableGroupAggregate): VariableGroup {
    return {
        id: aggregate.group.id,
        projectId: aggregate.group.projectId,
        name: aggregate.group.name,
        description: aggregate.group.description,
        isGlobal: aggregate.group.projectId === null,
        variables: aggregate.variables.map(maskVariable),
        attachments: aggregate.attachments.map(
            (attachment): VariableGroupAttachment => ({
                id: attachment.id,
                serviceId: attachment.serviceId,
                environmentId: attachment.environmentId,
                priority: attachment.priority,
            })
        ),
        createdBy: aggregate.group.createdBy,
        createdAt: aggregate.group.createdAt.toISOString(),
        updatedAt: aggregate.group.updatedAt.toISOString(),
    }
}

/** Drizzle implementation of the shared variable group store (PROJ-026). */
export class VariableGroupStoreImpl {
    /** Every group visible to a project: its own plus platform-global ones. */
    listVisible(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const groups = yield* database.use((db) =>
                db
                    .select()
                    .from(variableGroups)
                    .where(
                        and(
                            eq(
                                variableGroups.organizationId,
                                currentOrganizationId()
                            ),
                            or(
                                eq(variableGroups.projectId, projectId),
                                isNull(variableGroups.projectId)
                            )
                        )
                    )
                    .orderBy(asc(variableGroups.name))
            )
            if (groups.length === 0) return [] as VariableGroup[]
            const ids = groups.map((group) => group.id)
            const variables = yield* database.use((db) =>
                db
                    .select()
                    .from(variableGroupVariables)
                    .where(inArray(variableGroupVariables.groupId, ids))
                    .orderBy(asc(variableGroupVariables.key))
            )
            const attachments = yield* database.use((db) =>
                db
                    .select()
                    .from(variableGroupAttachments)
                    .where(inArray(variableGroupAttachments.groupId, ids))
                    .orderBy(asc(variableGroupAttachments.priority))
            )
            return groups.map((group) =>
                toGroup({
                    group,
                    variables: variables.filter(
                        (variable) => variable.groupId === group.id
                    ),
                    attachments: attachments.filter(
                        (attachment) => attachment.groupId === group.id
                    ),
                })
            )
        })
    }

    /** One group, with its rows. Visibility/ownership is the service's call. */
    findById(groupId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [group] = yield* database.use((db) =>
                db
                    .select()
                    .from(variableGroups)
                    .where(
                        and(
                            eq(variableGroups.id, groupId),
                            eq(
                                variableGroups.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            if (!group) return null
            const variables = yield* database.use((db) =>
                db
                    .select()
                    .from(variableGroupVariables)
                    .where(eq(variableGroupVariables.groupId, groupId))
                    .orderBy(asc(variableGroupVariables.key))
            )
            const attachments = yield* database.use((db) =>
                db
                    .select()
                    .from(variableGroupAttachments)
                    .where(eq(variableGroupAttachments.groupId, groupId))
                    .orderBy(asc(variableGroupAttachments.priority))
            )
            return {
                group,
                variables,
                attachments,
            } satisfies VariableGroupAggregate
        })
    }

    /**
     * Groups attached to a service (all environments) or to an environment
     * (all services), inside the project or platform-global. Ordered by
     * `priority` ascending then group name, so later groups win shared keys.
     */
    findAttachedForTarget(input: {
        projectId: string
        serviceId: string
        environmentId: string
    }) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select({
                        groupId: variableGroups.id,
                        name: variableGroups.name,
                        priority: variableGroupAttachments.priority,
                        variableId: variableGroupVariables.id,
                        key: variableGroupVariables.key,
                        value: variableGroupVariables.value,
                        isSecret: variableGroupVariables.isSecret,
                        description: variableGroupVariables.description,
                    })
                    .from(variableGroupAttachments)
                    .innerJoin(
                        variableGroups,
                        eq(variableGroups.id, variableGroupAttachments.groupId)
                    )
                    .leftJoin(
                        variableGroupVariables,
                        eq(variableGroupVariables.groupId, variableGroups.id)
                    )
                    .where(
                        and(
                            eq(
                                variableGroups.organizationId,
                                currentOrganizationId()
                            ),
                            or(
                                eq(variableGroups.projectId, input.projectId),
                                isNull(variableGroups.projectId)
                            ),
                            or(
                                eq(
                                    variableGroupAttachments.serviceId,
                                    input.serviceId
                                ),
                                eq(
                                    variableGroupAttachments.environmentId,
                                    input.environmentId
                                )
                            )
                        )
                    )
                    .orderBy(
                        asc(variableGroupAttachments.priority),
                        asc(variableGroups.name)
                    )
            )

            const groups = new Map<
                string,
                {
                    groupId: string
                    name: string
                    priority: number
                    variables: VariableGroupVariableRecord[]
                }
            >()
            for (const row of rows) {
                let group = groups.get(row.groupId)
                if (!group) {
                    group = {
                        groupId: row.groupId,
                        name: row.name,
                        priority: row.priority,
                        variables: [],
                    }
                    groups.set(row.groupId, group)
                }
                if (row.variableId && row.key) {
                    group.variables.push({
                        id: row.variableId,
                        key: row.key,
                        value: row.value ?? '',
                        isSecret: row.isSecret ?? false,
                        description: row.description ?? null,
                    })
                }
            }
            return [...groups.values()]
        })
    }

    create(input: {
        projectId: string
        name: string
        description: string | null
        variables: readonly VariableGroupVariableWrite[]
        createdBy: string
    }) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const aggregate = yield* database.transaction(
                Effect.gen(function* () {
                    const [group] = yield* database.use((db) =>
                        db
                            .insert(variableGroups)
                            .values({
                                id: randomUUID(),
                                organizationId: currentOrganizationId(),
                                projectId: input.projectId,
                                name: input.name,
                                description: input.description,
                                createdBy: input.createdBy,
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            })
                            .returning()
                    )
                    if (!group) return null
                    if (input.variables.length > 0) {
                        yield* database.use((db) =>
                            db.insert(variableGroupVariables).values(
                                input.variables.map((variable) => ({
                                    id: randomUUID(),
                                    groupId: group.id,
                                    key: variable.key,
                                    value: variable.value,
                                    isSecret: variable.isSecret,
                                    description: variable.description ?? null,
                                    createdAt: new Date(),
                                    updatedAt: new Date(),
                                }))
                            )
                        )
                    }
                    const variables = yield* database.use((db) =>
                        db
                            .select()
                            .from(variableGroupVariables)
                            .where(eq(variableGroupVariables.groupId, group.id))
                            .orderBy(asc(variableGroupVariables.key))
                    )
                    return {
                        group,
                        variables,
                        attachments: [],
                    } satisfies VariableGroupAggregate
                })
            )
            return aggregate ? toGroup(aggregate) : null
        })
    }

    /**
     * Patch the group. An omitted `variables` keeps the stored rows; a provided
     * one replaces them, and a secret sent with `value: null` keeps its stored
     * value. Ownership is checked by the caller.
     */
    update(
        groupId: string,
        projectId: string,
        patch: UpdateVariableGroupInput
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const aggregate = yield* database.transaction(
                Effect.gen(function* () {
                    const [group] = yield* database.use((db) =>
                        db
                            .update(variableGroups)
                            .set({
                                ...(patch.name !== undefined
                                    ? { name: patch.name }
                                    : {}),
                                ...(patch.description !== undefined
                                    ? { description: patch.description }
                                    : {}),
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(variableGroups.id, groupId),
                                    eq(variableGroups.projectId, projectId),
                                    eq(
                                        variableGroups.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .returning()
                    )
                    if (!group) return null

                    if (patch.variables !== undefined) {
                        const existing = yield* database.use((db) =>
                            db
                                .select()
                                .from(variableGroupVariables)
                                .where(
                                    eq(variableGroupVariables.groupId, groupId)
                                )
                        )
                        const byKey = new Map(
                            existing.map((row) => [row.key, row])
                        )
                        for (const variable of patch.variables) {
                            const current = byKey.get(variable.key)
                            if (current) {
                                yield* database.use((db) =>
                                    db
                                        .update(variableGroupVariables)
                                        .set({
                                            // A masked secret (`value: null`) keeps
                                            // the stored value; the caller that
                                            // wants to clear a key omits it.
                                            value:
                                                variable.value ?? current.value,
                                            isSecret: variable.isSecret,
                                            description:
                                                variable.description ?? null,
                                            updatedAt: new Date(),
                                        })
                                        .where(
                                            eq(
                                                variableGroupVariables.id,
                                                current.id
                                            )
                                        )
                                )
                                byKey.delete(variable.key)
                                continue
                            }
                            yield* database.use((db) =>
                                db.insert(variableGroupVariables).values({
                                    id: randomUUID(),
                                    groupId,
                                    key: variable.key,
                                    value: variable.value ?? '',
                                    isSecret: variable.isSecret,
                                    description: variable.description ?? null,
                                    createdAt: new Date(),
                                    updatedAt: new Date(),
                                })
                            )
                        }
                        const stale = [...byKey.values()].map((row) => row.id)
                        if (stale.length > 0) {
                            yield* database.use((db) =>
                                db
                                    .delete(variableGroupVariables)
                                    .where(
                                        inArray(
                                            variableGroupVariables.id,
                                            stale
                                        )
                                    )
                            )
                        }
                    }

                    const variables = yield* database.use((db) =>
                        db
                            .select()
                            .from(variableGroupVariables)
                            .where(eq(variableGroupVariables.groupId, groupId))
                            .orderBy(asc(variableGroupVariables.key))
                    )
                    const attachments = yield* database.use((db) =>
                        db
                            .select()
                            .from(variableGroupAttachments)
                            .where(
                                eq(variableGroupAttachments.groupId, groupId)
                            )
                            .orderBy(asc(variableGroupAttachments.priority))
                    )
                    return {
                        group,
                        variables,
                        attachments,
                    } satisfies VariableGroupAggregate
                })
            )
            return aggregate ? toGroup(aggregate) : null
        })
    }

    /**
     * Delete a group. Attachments cascade with it; when `detach` is false and
     * the group is attached, nothing is deleted and the current attachments are
     * returned so the caller can report what would break.
     */
    delete(groupId: string, projectId: string, detach: boolean) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            return yield* database.transaction(
                Effect.gen(function* () {
                    const [group] = yield* database.use((db) =>
                        db
                            .select()
                            .from(variableGroups)
                            .where(
                                and(
                                    eq(variableGroups.id, groupId),
                                    eq(variableGroups.projectId, projectId),
                                    eq(
                                        variableGroups.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .limit(1)
                    )
                    if (!group) return null

                    const attachments = yield* database.use((db) =>
                        db
                            .select()
                            .from(variableGroupAttachments)
                            .where(
                                eq(variableGroupAttachments.groupId, groupId)
                            )
                    )
                    if (attachments.length > 0 && !detach) {
                        return { deleted: false as const, attachments }
                    }

                    yield* database.use((db) =>
                        db
                            .delete(variableGroups)
                            .where(
                                and(
                                    eq(variableGroups.id, groupId),
                                    eq(
                                        variableGroups.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                    )
                    return {
                        deleted: true as const,
                        detachedServiceIds: attachments
                            .map((attachment) => attachment.serviceId)
                            .filter((id): id is string => id !== null),
                        detachedEnvironmentIds: attachments
                            .map((attachment) => attachment.environmentId)
                            .filter((id): id is string => id !== null),
                    }
                })
            )
        })
    }

    /** Attach a group to a service or an environment. Duplicate is refused above. */
    attach(groupId: string, input: AttachVariableGroupInput) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .insert(variableGroupAttachments)
                    .values({
                        id: randomUUID(),
                        groupId,
                        serviceId: input.serviceId ?? null,
                        environmentId: input.environmentId ?? null,
                        priority: input.priority,
                        createdAt: new Date(),
                    })
                    .returning()
            )
            if (!row) return null
            return {
                id: row.id,
                serviceId: row.serviceId,
                environmentId: row.environmentId,
                priority: row.priority,
            } satisfies VariableGroupAttachment
        })
    }

    detach(groupId: string, attachmentId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .delete(variableGroupAttachments)
                    .where(
                        and(
                            eq(variableGroupAttachments.id, attachmentId),
                            eq(variableGroupAttachments.groupId, groupId)
                        )
                    )
                    .returning()
            )
            return rows.length > 0
        })
    }
}

/** The store's public surface is exactly the implementation's methods. */
export type VariableGroupStoreShape = VariableGroupStoreImpl

/** Effect key = NestJS token. */
export class VariableGroupStore extends Context.Service<
    VariableGroupStore,
    VariableGroupStoreShape
>()('project/VariableGroupStore') {
    static readonly live: VariableGroupStoreShape = new VariableGroupStoreImpl()
}
