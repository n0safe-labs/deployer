import { Context, Effect } from 'effect'

import type {
    AttachVariableGroupInput,
    UpdateVariableGroupInput,
} from '@deployer/project-contracts/modules/project/variable-groups/shared'

import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '../../domain/project/project.errors'
import { refuse } from '../../project-effects'
import { ProjectStore } from '../../repositories/project.repository'
import {
    VariableGroupStore,
    type VariableGroupAggregate,
    type VariableGroupVariableWrite,
} from '../../repositories/variable-group.repository'

import { assertProjectAccess } from '../project-access'

function visibleTo(aggregate: VariableGroupAggregate, projectId: string) {
    // A NULL owner is a platform-global group: readable (and attachable) by
    // every project, mutable by none.
    return (
        aggregate.group.projectId === null ||
        aggregate.group.projectId === projectId
    )
}

function ownedBy(aggregate: VariableGroupAggregate, projectId: string) {
    return aggregate.group.projectId === projectId
}

/**
 * Map the write payload onto stored values: a secret sent with `value: null`
 * is the "keep the stored one" sentinel (the read side never returned it). A
 * NEW key has nothing to keep, so a null value is refused.
 */
function resolveWrites(
    input: readonly {
        key: string
        value: string | null
        isSecret: boolean
        description?: string | null
    }[],
    existing: EnvVariableWriteLookup
): VariableGroupVariableWrite[] | { error: string } {
    const seen = new Set<string>()
    const writes: VariableGroupVariableWrite[] = []
    for (const variable of input) {
        if (seen.has(variable.key)) {
            return { error: `Duplicate variable '${variable.key}'` }
        }
        seen.add(variable.key)
        if (variable.value === null && !existing.has(variable.key)) {
            return {
                error: `New variable '${variable.key}' needs a value`,
            }
        }
        writes.push({
            key: variable.key,
            value: variable.value ?? existing.get(variable.key) ?? '',
            isSecret: variable.isSecret,
            description: variable.description ?? null,
        })
    }
    return writes
}

type EnvVariableWriteLookup = ReadonlyMap<string, string>

/** Shared variable groups: store, attach/detach, deletion safety (PROJ-026). */
export class VariableGroupServiceImpl {
    list(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const store = yield* VariableGroupStore
            return { groups: yield* refuse(store.listVisible(projectId)) }
        })
    }

    create(
        projectId: string,
        requesterId: string,
        input: {
            name: string
            description?: string | null
            variables: readonly {
                key: string
                value: string | null
                isSecret: boolean
                description?: string | null
            }[]
        }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            const store = yield* VariableGroupStore

            const writes = resolveWrites(
                input.variables,
                new Map<string, string>()
            )
            if ('error' in writes) {
                return yield* Effect.fail(
                    new ProjectInvalid({ reason: writes.error })
                )
            }
            const group = yield* refuse(
                store.create({
                    projectId,
                    name: input.name,
                    description: input.description ?? null,
                    variables: writes,
                    createdBy: requesterId,
                })
            )
            if (!group) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Could not create the variable group',
                    })
                )
            }
            return group
        })
    }

    update(
        projectId: string,
        requesterId: string,
        groupId: string,
        patch: UpdateVariableGroupInput
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            const store = yield* VariableGroupStore

            const aggregate = yield* refuse(store.findById(groupId))
            // A foreign group is 404, never 403: existence is not theirs to learn.
            if (!aggregate || !visibleTo(aggregate, projectId)) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'VariableGroup',
                        id: groupId,
                    })
                )
            }
            if (!ownedBy(aggregate, projectId)) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'A platform variable group is read-only',
                    })
                )
            }

            let variables: VariableGroupVariableWrite[] | undefined
            if (patch.variables !== undefined) {
                const existing: EnvVariableWriteLookup = new Map(
                    aggregate.variables.map((variable) => [
                        variable.key,
                        variable.value,
                    ])
                )
                const writes = resolveWrites(patch.variables, existing)
                if ('error' in writes) {
                    return yield* Effect.fail(
                        new ProjectInvalid({ reason: writes.error })
                    )
                }
                variables = writes
            }

            const updated = yield* refuse(
                store.update(groupId, projectId, {
                    ...patch,
                    variables,
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'VariableGroup',
                        id: groupId,
                    })
                )
            }
            return updated
        })
    }

    /**
     * Deletion safety: a group still attached to a service or environment is
     * NOT deleted silently. The caller has to pass `detach: true`, which
     * detaches every attachment in the same transaction and reports the
     * affected targets — so "delete the group" can never remove variables from
     * a running service without an explicit, visible decision.
     */
    delete(
        projectId: string,
        requesterId: string,
        groupId: string,
        input: { detach?: boolean }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            const store = yield* VariableGroupStore

            const aggregate = yield* refuse(store.findById(groupId))
            if (!aggregate || !visibleTo(aggregate, projectId)) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'VariableGroup',
                        id: groupId,
                    })
                )
            }
            if (!ownedBy(aggregate, projectId)) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'A platform variable group cannot be deleted',
                    })
                )
            }

            const result = yield* refuse(
                store.delete(groupId, projectId, input.detach === true)
            )
            if (!result) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'VariableGroup',
                        id: groupId,
                    })
                )
            }
            if (!result.deleted) {
                const services = result.attachments.filter(
                    (attachment) => attachment.serviceId !== null
                ).length
                const environments = result.attachments.filter(
                    (attachment) => attachment.environmentId !== null
                ).length
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason:
                            `Variable group '${aggregate.group.name}' is attached to ` +
                            `${String(services)} service(s) and ${String(environments)} environment(s); ` +
                            'detach it first, or delete with detach=true',
                    })
                )
            }
            return {
                success: true,
                message: `Variable group '${aggregate.group.name}' deleted`,
                detachedServiceIds: result.detachedServiceIds,
                detachedEnvironmentIds: result.detachedEnvironmentIds,
            }
        })
    }

    /**
     * Attach a group to exactly one target. The target must belong to the
     * project the caller was checked on; a global group may be attached
     * anywhere, a project group only inside its own project.
     */
    attach(
        projectId: string,
        requesterId: string,
        groupId: string,
        input: AttachVariableGroupInput
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            const store = yield* VariableGroupStore
            const projects = yield* ProjectStore

            const aggregate = yield* refuse(store.findById(groupId))
            if (!aggregate || !visibleTo(aggregate, projectId)) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'VariableGroup',
                        id: groupId,
                    })
                )
            }

            if (input.serviceId !== undefined) {
                const serviceProject = yield* projects.findServiceProjectId(
                    input.serviceId
                )
                if (serviceProject !== projectId) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Service',
                            id: `${input.serviceId} in project`,
                        })
                    )
                }
            }
            if (input.environmentId !== undefined) {
                const environment = yield* projects.findEnvironmentById(
                    input.environmentId
                )
                if (environment?.projectId !== projectId) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Environment',
                            id: `${input.environmentId} in project`,
                        })
                    )
                }
            }

            const duplicate = aggregate.attachments.some((attachment) =>
                input.serviceId !== undefined
                    ? attachment.serviceId === input.serviceId
                    : attachment.environmentId === input.environmentId
            )
            if (duplicate) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `Variable group '${aggregate.group.name}' is already attached to that target`,
                    })
                )
            }

            const attachment = yield* refuse(store.attach(groupId, input))
            if (!attachment) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Could not attach the variable group',
                    })
                )
            }
            return attachment
        })
    }

    detach(
        projectId: string,
        requesterId: string,
        groupId: string,
        attachmentId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            const store = yield* VariableGroupStore

            const aggregate = yield* refuse(store.findById(groupId))
            if (!aggregate || !visibleTo(aggregate, projectId)) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'VariableGroup',
                        id: groupId,
                    })
                )
            }

            const detached = yield* refuse(store.detach(groupId, attachmentId))
            if (!detached) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'VariableGroupAttachment',
                        id: attachmentId,
                    })
                )
            }
            return {
                success: true,
                message: `Detached '${aggregate.group.name}'`,
            }
        })
    }
}

/** The service's public surface is exactly the implementation's methods. */
export type VariableGroupServiceShape = VariableGroupServiceImpl

/** Effect key = NestJS token. */
export class VariableGroupService extends Context.Service<
    VariableGroupService,
    VariableGroupServiceShape
>()('project/VariableGroupService') {
    static readonly live: VariableGroupServiceShape =
        new VariableGroupServiceImpl()
}
