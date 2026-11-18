import { Context, Effect, type Stream } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import { environmentTriggerSchema } from '@deployer/contracts-common'
import { environmentRulesSchema } from '@deployer/contracts-entities'
import type { ProjectListInput } from '@deployer/project-contracts/modules/project/list'
import type { ProjectStreamQueryInput } from '@deployer/project-contracts/modules/project/stream'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'

import type { DatabasePort } from '@project/core/database/database.port'
import type { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'
import { type Actor, isPlatformAdmin } from '@project/core/utils/actor.utils'
import { ProjectEventService } from '@project/modules/project/services/project-event.service'

import { projectRules } from '../domain/project.entity'
import {
    maskEnvironmentVariable,
    resolveEnvironmentVariables,
} from '../domain/environment-variable-resolution'
import {
    ResourceNotFound,
    ProjectConflict,
    ProjectForbidden,
    ProjectInvalid,
} from '../domain/project.errors'
import { configurationRule, rule } from '../project-effects'
import { ProjectStore } from '../repositories/project.repository'

import {
    assertProjectAccess,
    assertProjectAccessWithRole,
} from './project-access'
import {
    streamProjectEvents,
    type SequencedProjectEvent,
} from './project-stream'

import type {
    EnvironmentCreateInput,
    ProjectStats,
    TemplateCreateInput,
    TemplateUpdateInput,
} from '../repositories/project.repository.types'
import type { ProjectStoreShape } from '../repositories/project.repository'

// ---------------------------------------------------------------------------
// Typed settings stored in project.settings JSONB
// ---------------------------------------------------------------------------
// The FLAT storage shape — sourced from the contract package (single source of
// truth) so the DB/API shape and the contract output schema can never drift.

type ProjectSettings = import('@deployer/contracts-entities').ProjectSettings

/** Collaborator permissions — SSOT is the `collaboratorSchema` (contracts-entities). */
type CollaboratorPermissions = import('zod/v4').infer<
    typeof import('@deployer/contracts-entities').collaboratorSchema
>['permissions']

/**
 * Every environment read/write names a project AND an environment. A pair that does
 * not match is a not-found, never a forbidden: answering "forbidden" would confirm
 * that an environment id from another project exists.
 */
function requireEnvironment(
    store: ProjectStoreShape,
    projectId: string,
    environmentId: string
) {
    return Effect.gen(function* () {
        const environment = yield* store.findEnvironmentById(environmentId)
        if (environment?.projectId !== projectId) {
            return yield* Effect.fail(
                new ResourceNotFound({
                    entity: 'Environment',
                    id: environmentId,
                })
            )
        }
        return environment
    })
}

/** The project use cases, composed as Effects over the store. */
export class ProjectServiceImpl {
    // ========================================
    // PROJECT CRUD
    // ========================================

    listProjects(
        query: ProjectListInput = {} as ProjectListInput,
        actor: Actor
    ) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            // Every caller sees only their membership, EXCEPT a platform admin.
            // The filter is forced (not defaulted), so a client-supplied
            // `memberId` can only ever narrow the result further.
            const page = yield* (isPlatformAdmin(actor.role)
                ? projects.findMany(query)
                : projects.findMany({
                      ...query,
                      filter: {
                          ...query.filter,
                          memberId: { operator: 'eq', value: actor.userId },
                      },
                  }))

            // Counts and the latest run are properties of each project, computed
            // for the whole row in SQL. The page never folds a services /
            // deployments window to invent them.
            const stats = yield* projects.getProjectStatsMany(
                page.data.map((project) => project.id)
            )
            const empty: ProjectStats = {
                _count: { services: 0, environments: 0, members: 1 },
                latestDeployment: null,
            }
            return {
                ...page,
                data: page.data.map((project) => ({
                    ...project,
                    ...(stats.get(project.id) ?? empty),
                })),
            }
        })
    }

    getProjectById(id: string, requesterId: string) {
        return Effect.gen(function* () {
            // A non-member must not be able to read the project (or its stats).
            const project = yield* assertProjectAccess(id, requesterId, 'read')

            const projects = yield* ProjectStore
            const stats = yield* projects.getProjectStats(id)
            return { ...project, ...stats }
        })
    }

    createProject(data: {
        name: string
        description?: string | null
        baseDomain?: string | null
        settings?: Record<string, unknown> | null
        ownerId: string
    }) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            const created = yield* projects.create({
                name: data.name,
                description: data.description ?? null,
                baseDomain: data.baseDomain ?? null,
                ownerId: data.ownerId,
                settings: data.settings,
            })

            yield* events.emitEffect(
                'projectCreated',
                { ownerId: data.ownerId },
                {
                    projectId: created.id,
                    ownerId: created.ownerId,
                    name: created.name,
                    timestamp: new Date().toISOString(),
                }
            )

            return created
        })
    }

    updateProject(
        id: string,
        requesterId: string,
        data: {
            name?: string
            description?: string | null
            baseDomain?: string | null
            settings?: Record<string, unknown> | null
            /** `null` restores; a timestamp archives. Stamped here, not by the caller. */
            archivedAt?: string | null
        }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(id, requesterId, 'admin')

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            // The client says WHETHER to archive; the server says WHEN.
            const archivedAt =
                data.archivedAt === undefined
                    ? undefined
                    : data.archivedAt === null
                      ? null
                      : new Date().toISOString()

            const updated = yield* projects.update(id, {
                name: data.name,
                description: data.description,
                baseDomain: data.baseDomain,
                settings: data.settings,
                archivedAt,
            })
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: id })
                )
            }

            const changedFields = Object.keys(data).filter((key) => {
                const value = (data as Record<string, unknown>)[key]
                // `null` is a real change here (restore clears `archivedAt`).
                return value !== undefined
            })
            yield* events.emitEffect(
                'projectUpdated',
                { projectId: id },
                {
                    projectId: id,
                    ownerId: updated.ownerId,
                    changedFields,
                    timestamp: new Date().toISOString(),
                }
            )

            return updated
        })
    }

    deleteProject(id: string, requesterId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            const project = yield* projects.findById(id)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: id })
                )
            }
            // Ownership is not an access level: `maintainer` is defined as management
            // WITHOUT deletion, so this cannot be folded into `assertProjectAccess`.
            yield* rule(() => {
                projectRules.assertCanDelete(project, requesterId)
            })

            // Deleting a project is destructive and irreversible: whoever lacks `project:delete` needs a second person's
            // approval for THIS id, consumed atomically before the delete (`SEC-072`).
            const guard = yield* ApprovalGuard
            yield* guard.require(
                requesterId,
                'project:delete',
                'project.delete',
                [id]
            )

            yield* projects.delete(id)

            yield* events.emitEffect(
                'projectDeleted',
                { projectId: id },
                {
                    projectId: id,
                    ownerId: project.ownerId,
                    timestamp: new Date().toISOString(),
                }
            )
        })
    }

    // ========================================
    // COLLABORATORS
    // ========================================

    getCollaborators(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            return yield* projects.findCollaboratorsByProject(projectId)
        })
    }

    inviteCollaborator(
        projectId: string,
        requesterId: string,
        data: {
            email: string
            role: string
            permissions?: CollaboratorPermissions | null
        }
    ) {
        return Effect.gen(function* () {
            const { project, role: actorRole } =
                yield* assertProjectAccessWithRole(
                    projectId,
                    requesterId,
                    'admin'
                )

            // Guard BEFORE the store call: an unknown role or one at/above the
            // granter's own must never reach the database.
            const role = yield* rule(() =>
                projectRules.assertCanGrant(actorRole, data.role)
            )

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            const targetUser = yield* projects.findUserByEmail(data.email)
            if (!targetUser) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'User', id: data.email })
                )
            }

            // The owner is a member by virtue of `ownerId`; a collaborator row for them
            // would be a second, weaker statement of the same fact (`P1-10`).
            if (targetUser.id === project.ownerId) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'The project owner already has full access',
                    })
                )
            }

            const existing = yield* projects.findCollaboratorByUserAndProject(
                targetUser.id,
                projectId
            )
            if (existing) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'User is already a collaborator on this project',
                    })
                )
            }

            const collaborator = yield* projects.createCollaborator({
                projectId,
                userId: targetUser.id,
                role,
                permissions: data.permissions,
                invitedBy: requesterId,
            })

            yield* events.emitEffect(
                'projectCollaboratorInvited',
                { projectId },
                {
                    projectId,
                    userId: targetUser.id,
                    role,
                    timestamp: new Date().toISOString(),
                }
            )

            return {
                inviteId: collaborator.id,
                message: `${targetUser.email} has been invited as ${role}`,
            }
        })
    }

    updateCollaborator(
        projectId: string,
        requesterId: string,
        targetUserId: string,
        data: { role?: string; permissions?: CollaboratorPermissions | null }
    ) {
        return Effect.gen(function* () {
            const { project, role: actorRole } =
                yield* assertProjectAccessWithRole(
                    projectId,
                    requesterId,
                    'admin'
                )

            // Ownership is the `ownerId` column, not a role on a row: changing the owner's
            // access here would leave the project owned by somebody with a weaker role
            // (`P1-10`). Hand-over is the transfer path, and the last owner cannot lose it.
            if (targetUserId === project.ownerId) {
                return yield* Effect.fail(
                    new ProjectForbidden({
                        reason: "The project owner's access cannot be changed here; transfer ownership first",
                    })
                )
            }

            const projects = yield* ProjectStore
            const collaborator =
                yield* projects.findCollaboratorByUserAndProject(
                    targetUserId,
                    projectId
                )
            if (!collaborator) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Collaborator',
                        id: targetUserId,
                    })
                )
            }

            yield* rule(() => {
                projectRules.assertNotOwnerMembership(collaborator, 'modify')
                projectRules.assertOutranks(actorRole, collaborator, 'modify')
            })

            // A role patch is a grant, so it obeys the same guards as an invite.
            const requestedRole = data.role
            const role =
                requestedRole === undefined
                    ? undefined
                    : yield* rule(() =>
                          projectRules.assertCanGrant(actorRole, requestedRole)
                      )

            const updated = yield* projects.updateCollaborator(
                collaborator.id,
                {
                    role,
                    permissions: data.permissions,
                }
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Collaborator',
                        id: targetUserId,
                    })
                )
            }
            return updated
        })
    }

    removeCollaborator(
        projectId: string,
        requesterId: string,
        targetUserId: string
    ) {
        return Effect.gen(function* () {
            const { project, role: actorRole } =
                yield* assertProjectAccessWithRole(
                    projectId,
                    requesterId,
                    'admin'
                )

            // The owner's membership is the project row. Removing that row — somebody
            // else's action or the owner's own exit — would leave an ownerless project
            // (`P1-10`): hand ownership over first.
            if (targetUserId === project.ownerId) {
                return yield* Effect.fail(
                    new ProjectForbidden({
                        reason: 'The project owner cannot be removed; transfer ownership first',
                    })
                )
            }

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            const collaborator =
                yield* projects.findCollaboratorByUserAndProject(
                    targetUserId,
                    projectId
                )
            if (!collaborator) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Collaborator',
                        id: targetUserId,
                    })
                )
            }
            yield* rule(() => {
                projectRules.assertNotOwnerMembership(collaborator, 'remove')
                projectRules.assertOutranks(actorRole, collaborator, 'remove')
            })

            yield* projects.deleteCollaboratorByUserAndProject(
                targetUserId,
                projectId
            )

            yield* events.emitEffect(
                'projectCollaboratorRemoved',
                { projectId },
                {
                    projectId,
                    userId: targetUserId,
                    timestamp: new Date().toISOString(),
                }
            )
        })
    }

    /**
     * Hand the project to another member (`P10`).
     *
     * Owner-only, not `admin`: ownership is the `ownerId` column, and `maintainer`
     * administers membership without owning the project. The target must already
     * be a collaborator — a transfer is not an invitation — and the previous owner
     * is demoted to `maintainer` by the store in the same transaction that moves
     * `ownerId`, leaving no state where the project has two owners or none.
     */
    transferOwnership(
        projectId: string,
        requesterId: string,
        targetUserId: string
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'admin'
            )
            yield* rule(() => {
                projectRules.assertCanTransfer(project, requesterId)
            })

            if (targetUserId === requesterId) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'The project is already yours',
                    })
                )
            }

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            const target = yield* projects.findCollaboratorByUserAndProject(
                targetUserId,
                projectId
            )
            if (!target) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Ownership can only be transferred to an existing member',
                    })
                )
            }

            const updated = yield* projects.transferOwnership(
                projectId,
                requesterId,
                targetUserId
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }

            yield* events.emitEffect(
                'projectOwnershipTransferred',
                { projectId },
                {
                    projectId,
                    previousOwnerId: requesterId,
                    ownerId: targetUserId,
                    timestamp: new Date().toISOString(),
                }
            )

            return updated
        })
    }

    // ========================================
    // ENVIRONMENTS
    // ========================================

    listEnvironments(projectId: string, requesterId: string, kind?: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            return yield* projects.findEnvironmentsByProject(projectId, kind)
        })
    }

    getEnvironment(
        projectId: string,
        requesterId: string,
        environmentId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            const env = yield* projects.findEnvironmentById(environmentId)
            if (env?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            return env
        })
    }

    createEnvironment(
        projectId: string,
        requesterId: string,
        data: {
            name: string
            kind: 'stable' | 'preview' | 'ephemeral'
            description?: string | null
            rules?: Record<string, unknown>
            trigger?: Record<string, unknown> | null
            requireApproval?: boolean
            domainConfig?: unknown
            deploymentConfig?: unknown
            metadata?: unknown
        }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            const created = yield* projects.createEnvironment({
                projectId,
                name: data.name,
                kind: data.kind,
                // Parse loose input rules through the SSOT schema so the DB always
                // stores the full canonical EnvironmentRules (defaults filled).
                rules: data.rules
                    ? yield* rule(() =>
                          environmentRulesSchema.parse(data.rules)
                      )
                    : null,
                // Parse trigger the same way (source required by the schema).
                trigger: data.trigger
                    ? yield* rule(() =>
                          environmentTriggerSchema.parse(data.trigger)
                      )
                    : null,
                description: data.description ?? null,
                requireApproval: data.requireApproval ?? false,
                domainConfig:
                    data.domainConfig as EnvironmentCreateInput['domainConfig'],
                deploymentConfig:
                    data.deploymentConfig as EnvironmentCreateInput['deploymentConfig'],
                metadata: data.metadata as EnvironmentCreateInput['metadata'],
                createdBy: requesterId,
            })

            yield* events.emitEffect(
                'projectEnvironmentCreated',
                { projectId },
                {
                    projectId,
                    environmentId: created.id,
                    environmentName: created.name,
                    timestamp: new Date().toISOString(),
                }
            )

            return created
        })
    }

    updateEnvironment(
        projectId: string,
        requesterId: string,
        environmentId: string,
        data: Record<string, unknown>
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')

            // Pause/resume is the only boolean patch here; reject a non-boolean
            // instead of letting SQL store a truthy string ("false" would pause).
            if (
                data.isActive !== undefined &&
                typeof data.isActive !== 'boolean'
            ) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'isActive must be a boolean',
                    })
                )
            }

            const projects = yield* ProjectStore
            const env = yield* projects.findEnvironmentById(environmentId)
            if (env?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            const updated = yield* projects.updateEnvironment(
                environmentId,
                data
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            return updated
        })
    }

    deleteEnvironment(
        projectId: string,
        requesterId: string,
        environmentId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            const env = yield* projects.findEnvironmentById(environmentId)
            if (env?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            yield* projects.deleteEnvironment(environmentId)

            yield* events.emitEffect(
                'projectEnvironmentDeleted',
                { projectId },
                {
                    projectId,
                    environmentId,
                    timestamp: new Date().toISOString(),
                }
            )
        })
    }

    cloneEnvironment(
        projectId: string,
        requesterId: string,
        sourceEnvironmentId: string,
        data: { name: string; kind?: 'stable' | 'preview' | 'ephemeral' }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')

            const projects = yield* ProjectStore
            const source =
                yield* projects.findEnvironmentById(sourceEnvironmentId)
            if (source?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: sourceEnvironmentId,
                    })
                )
            }

            return yield* projects.createEnvironment({
                projectId,
                name: data.name,
                kind: data.kind ?? source.kind,
                type: source.type,
                rules: source.rules,
                trigger: source.trigger,
                description: source.description,
                domainConfig: source.domainConfig,
                deploymentConfig: source.deploymentConfig,
                // The manifest promises "deployment rules": the approval gate is one.
                requireApproval: source.requireApproval,
                metadata: null, // do not copy runtime metadata
                createdBy: requesterId,
            })
        })
    }

    // ========================================
    // ENVIRONMENT VARIABLES
    // ========================================

    listEnvironmentVariables(
        projectId: string,
        requesterId: string,
        environmentId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            yield* requireEnvironment(projects, projectId, environmentId)
            const rows = yield* projects.findEnvironmentVariables(environmentId)
            return rows.map(maskEnvironmentVariable)
        })
    }

    createEnvironmentVariable(
        projectId: string,
        requesterId: string,
        environmentId: string,
        data: {
            key: string
            value: string
            isSecret: boolean
            description?: string
            category?: string
        }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore
            yield* requireEnvironment(projects, projectId, environmentId)

            const existing = yield* projects.findEnvironmentVariableByKey(
                environmentId,
                data.key
            )
            if (existing) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `'${data.key}' is already set in this environment`,
                    })
                )
            }

            const created = yield* projects.createEnvironmentVariable({
                environmentId,
                key: data.key,
                value: data.value,
                isSecret: data.isSecret,
                description: data.description ?? null,
                category: data.category ?? null,
                createdBy: requesterId,
            })
            if (!created) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Failed to create environment variable',
                    })
                )
            }
            return maskEnvironmentVariable(created)
        })
    }

    updateEnvironmentVariable(
        projectId: string,
        requesterId: string,
        environmentId: string,
        variableId: string,
        data: {
            key?: string
            value?: string
            isSecret?: boolean
            description?: string | null
            category?: string | null
        }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore
            yield* requireEnvironment(projects, projectId, environmentId)

            const existing = yield* projects.findEnvironmentVariableById(
                environmentId,
                variableId
            )
            if (!existing) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }

            // Renaming into another row's key is a conflict, not a silent overwrite.
            if (data.key !== undefined && data.key !== existing.key) {
                const clash = yield* projects.findEnvironmentVariableByKey(
                    environmentId,
                    data.key
                )
                if (clash) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: `'${data.key}' is already set in this environment`,
                        })
                    )
                }
            }

            const updated = yield* projects.updateEnvironmentVariable(
                variableId,
                data
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            return maskEnvironmentVariable(updated)
        })
    }

    deleteEnvironmentVariable(
        projectId: string,
        requesterId: string,
        environmentId: string,
        variableId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore
            yield* requireEnvironment(projects, projectId, environmentId)

            const existing = yield* projects.findEnvironmentVariableById(
                environmentId,
                variableId
            )
            if (!existing) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            yield* projects.deleteEnvironmentVariable(variableId)
        })
    }

    /**
     * Project → environment → service, one value per key with the winning layer named.
     *
     * `serviceId` is optional: without it the answer is the environment's own view.
     * Secrets never leave with their plaintext, in any layer.
     */
    resolveEnvironmentVariables(
        projectId: string,
        requesterId: string,
        environmentId: string,
        serviceId?: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            yield* requireEnvironment(projects, projectId, environmentId)

            const projectDefaults =
                yield* projects.findProjectDefaultEnvironmentVariables(projectId)
            const rows = yield* projects.findEnvironmentVariables(environmentId)

            let serviceVariables: Record<string, string> | null = null
            if (serviceId !== undefined) {
                const serviceProject =
                    yield* projects.findServiceProjectId(serviceId)
                if (serviceProject !== projectId) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Service',
                            id: `${serviceId} in project`,
                        })
                    )
                }
                serviceVariables =
                    yield* projects.findServiceEnvironmentVariables(serviceId)
            }

            return resolveEnvironmentVariables({
                project: projectDefaults,
                environment: rows,
                service: serviceVariables,
            })
        })
    }

    // ========================================
    // SERVICE × ENVIRONMENT LINKS
    // ========================================

    listServiceEnvironmentLinks(projectId: string, requesterId: string) {        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            return yield* projects.findServiceEnvironmentLinksByProject(
                projectId
            )
        })
    }

    upsertServiceEnvironmentLink(
        projectId: string,
        requesterId: string,
        data: {
            serviceId: string
            environmentId: string
            isEnabled: boolean
            overrides?: Record<string, unknown> | null
        }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')

            const projects = yield* ProjectStore
            const serviceProject = yield* projects.findServiceProjectId(
                data.serviceId
            )
            if (serviceProject !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Service',
                        id: `${data.serviceId} in project`,
                    })
                )
            }
            const env = yield* projects.findEnvironmentById(data.environmentId)
            if (env?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: `${data.environmentId} in project`,
                    })
                )
            }
            return yield* projects.upsertServiceEnvironmentLink(data)
        })
    }

    // ========================================
    // VARIABLE TEMPLATES
    // ========================================

    listVariableTemplates(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            return yield* projects.findTemplatesByProject(projectId)
        })
    }

    getVariableTemplate(
        projectId: string,
        requesterId: string,
        templateId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            const template = yield* projects.findTemplateById(templateId)
            if (!template) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id: templateId })
                )
            }
            return template
        })
    }

    createVariableTemplate(
        projectId: string,
        requesterId: string,
        data: {
            name: string
            description?: string | null
            variables?: unknown[]
        }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore
            return yield* projects.createTemplate({
                name: data.name,
                description: data.description ?? null,
                variables: data.variables as TemplateCreateInput['variables'],
                createdBy: requesterId,
            })
        })
    }

    updateVariableTemplate(
        projectId: string,
        requesterId: string,
        templateId: string,
        data: {
            name?: string
            description?: string | null
            variables?: unknown[]
        }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore

            const template = yield* projects.findTemplateById(templateId)
            if (!template) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id: templateId })
                )
            }

            const updated = yield* projects.updateTemplate(templateId, {
                name: data.name,
                description: data.description,
                variables: data.variables as TemplateUpdateInput['variables'],
            })
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id: templateId })
                )
            }
            return updated
        })
    }

    deleteVariableTemplate(
        projectId: string,
        requesterId: string,
        templateId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore

            const template = yield* projects.findTemplateById(templateId)
            if (!template) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id: templateId })
                )
            }
            if (template.isSystem) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'Cannot delete a system template',
                    })
                )
            }
            yield* projects.deleteTemplate(templateId)
        })
    }

    // ========================================
    // CONFIGURATION (stored in project.settings)
    // ========================================

    getGeneralConfig(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'read'
            )
            const s = (project.settings ?? {}) as ProjectSettings
            return {
                name: project.name,
                description: project.description ?? undefined,
                baseDomain: project.baseDomain ?? undefined,
                defaultBranch: s.defaultBranch ?? 'main',
                autoDeployEnabled: s.autoDeployEnabled ?? true,
                enablePreviewEnvironments: s.enablePreviewEnvironments ?? true,
            }
        })
    }

    updateGeneralConfig(
        projectId: string,
        requesterId: string,
        patch: {
            name?: string
            description?: string | null
            baseDomain?: string | null
            defaultBranch?: string
            autoDeployEnabled?: boolean
            enablePreviewEnvironments?: boolean
        }
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'admin'
            )
            const projects = yield* ProjectStore

            const currentSettings = (project.settings ?? {}) as ProjectSettings
            const settingsPatch: ProjectSettings = {}
            if (patch.defaultBranch !== undefined)
                settingsPatch.defaultBranch = patch.defaultBranch
            if (patch.autoDeployEnabled !== undefined)
                settingsPatch.autoDeployEnabled = patch.autoDeployEnabled
            if (patch.enablePreviewEnvironments !== undefined)
                settingsPatch.enablePreviewEnvironments =
                    patch.enablePreviewEnvironments

            const updateData: Parameters<typeof projects.update>[1] = {
                settings: { ...currentSettings, ...settingsPatch },
            }
            if (patch.name !== undefined) updateData.name = patch.name
            if (patch.description !== undefined)
                updateData.description = patch.description
            if (patch.baseDomain !== undefined)
                updateData.baseDomain = patch.baseDomain

            const updated = yield* projects.update(projectId, updateData)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const s = (updated.settings ?? {}) as ProjectSettings
            return {
                name: updated.name,
                description: updated.description ?? undefined,
                baseDomain: updated.baseDomain ?? undefined,
                defaultBranch: s.defaultBranch ?? 'main',
                autoDeployEnabled: s.autoDeployEnabled ?? true,
                enablePreviewEnvironments: s.enablePreviewEnvironments ?? true,
            }
        })
    }

    getEnvironmentConfig(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'read'
            )
            const s = (project.settings ?? {}) as ProjectSettings
            return {
                defaultEnvironmentVariables: s.defaultEnvironmentVariables,
                productionEnvironmentVariables:
                    s.productionEnvironmentVariables,
                stagingEnvironmentVariables: s.stagingEnvironmentVariables,
                developmentEnvironmentVariables:
                    s.developmentEnvironmentVariables,
            }
        })
    }

    updateEnvironmentConfig(
        projectId: string,
        requesterId: string,
        patch: {
            defaultEnvironmentVariables?: Record<string, string>
            productionEnvironmentVariables?: Record<string, string>
            stagingEnvironmentVariables?: Record<string, string>
            developmentEnvironmentVariables?: Record<string, string>
        }
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'admin'
            )
            const projects = yield* ProjectStore

            const current = (project.settings ?? {}) as ProjectSettings
            const merged = { ...current, ...patch }
            const updated = yield* projects.update(projectId, {
                settings: merged,
            })
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const s = (updated.settings ?? {}) as ProjectSettings
            return {
                defaultEnvironmentVariables: s.defaultEnvironmentVariables,
                productionEnvironmentVariables:
                    s.productionEnvironmentVariables,
                stagingEnvironmentVariables: s.stagingEnvironmentVariables,
                developmentEnvironmentVariables:
                    s.developmentEnvironmentVariables,
            }
        })
    }

    getDeploymentConfig(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'read'
            )
            const configuration = yield* RuntimeConfigurationAccessor
            const s = (project.settings ?? {}) as ProjectSettings

            const projectConfig = configuration.projectConfigFromSettings(
                project.settings ?? null
            )
            const resolved = yield* configurationRule(
                configuration.resolveStrict({
                    scope: 'project',
                    context: {
                        projectId,
                    },
                    project: projectConfig,
                })
            )

            return {
                autoCleanupDays: s.autoCleanupDays ?? 30,
                maxPreviewEnvironments: s.maxPreviewEnvironments ?? 10,
                deploymentStrategy: resolved.effective.deployment.strategy,
                healthCheckTimeout: s.healthCheckTimeout ?? 60,
                deploymentTimeout: s.deploymentTimeout ?? 600,
                enableRollback: s.enableRollback ?? true,
                requireApprovalForProduction:
                    resolved.effective.deployment.requireApprovalForProduction,
            }
        })
    }

    updateDeploymentConfig(
        projectId: string,
        requesterId: string,
        patch: Partial<
            Pick<
                ProjectSettings,
                | 'autoCleanupDays'
                | 'maxPreviewEnvironments'
                | 'deploymentStrategy'
                | 'healthCheckTimeout'
                | 'deploymentTimeout'
                | 'enableRollback'
                | 'requireApprovalForProduction'
            >
        >
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'admin'
            )
            const projects = yield* ProjectStore

            const current = (project.settings ?? {}) as ProjectSettings
            const merged = { ...current, ...patch }
            const updated = yield* projects.update(projectId, {
                settings: merged,
            })
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const s = (updated.settings ?? {}) as ProjectSettings
            return {
                autoCleanupDays: s.autoCleanupDays ?? 30,
                maxPreviewEnvironments: s.maxPreviewEnvironments ?? 10,
                deploymentStrategy: s.deploymentStrategy ?? 'rolling',
                healthCheckTimeout: s.healthCheckTimeout ?? 60,
                deploymentTimeout: s.deploymentTimeout ?? 600,
                enableRollback: s.enableRollback ?? true,
                requireApprovalForProduction:
                    s.requireApprovalForProduction ?? false,
            }
        })
    }

    getSecurityConfig(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'read'
            )
            const configuration = yield* RuntimeConfigurationAccessor
            const s = (project.settings ?? {}) as ProjectSettings

            const projectConfig = configuration.projectConfigFromSettings(
                project.settings ?? null
            )
            const resolved = yield* configurationRule(
                configuration.resolveStrict({
                    scope: 'project',
                    context: {
                        projectId,
                    },
                    project: projectConfig,
                })
            )

            return {
                webhookSecret: null,
                enableHttpsRedirect: resolved.effective.routing.forceHttps,
                allowedDomains: s.allowedDomains,
                ipWhitelist: s.ipWhitelist,
                enableBasicAuth: s.enableBasicAuth ?? false,
                basicAuthUsername: s.basicAuthUsername,
                basicAuthPassword: null,
                hasWebhookSecret: Boolean(s.webhookSecret),
                hasBasicAuthPassword: Boolean(s.basicAuthPassword),
            }
        })
    }

    updateSecurityConfig(
        projectId: string,
        requesterId: string,
        patch: Partial<
            Pick<
                ProjectSettings,
                | 'webhookSecret'
                | 'enableHttpsRedirect'
                | 'allowedDomains'
                | 'ipWhitelist'
                | 'enableBasicAuth'
                | 'basicAuthUsername'
                | 'basicAuthPassword'
            >
        >
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'admin'
            )
            const projects = yield* ProjectStore

            const current = (project.settings ?? {}) as ProjectSettings
            const merged = { ...current, ...patch }
            const updated = yield* projects.update(projectId, {
                settings: merged,
            })
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const s = (updated.settings ?? {}) as ProjectSettings
            return {
                webhookSecret: null,
                enableHttpsRedirect: s.enableHttpsRedirect ?? true,
                allowedDomains: s.allowedDomains,
                ipWhitelist: s.ipWhitelist,
                enableBasicAuth: s.enableBasicAuth ?? false,
                basicAuthUsername: s.basicAuthUsername,
                basicAuthPassword: null,
                hasWebhookSecret: Boolean(s.webhookSecret),
                hasBasicAuthPassword: Boolean(s.basicAuthPassword),
            }
        })
    }

    getResourceConfig(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'read'
            )
            const s = (project.settings ?? {}) as ProjectSettings
            return {
                defaultCpuLimit: s.defaultCpuLimit ?? '0.5',
                defaultMemoryLimit: s.defaultMemoryLimit ?? '512MB',
                defaultStorageLimit: s.defaultStorageLimit ?? '10GB',
                maxServicesPerProject: s.maxServicesPerProject ?? 20,
            }
        })
    }

    updateResourceConfig(
        projectId: string,
        requesterId: string,
        patch: Partial<
            Pick<
                ProjectSettings,
                | 'defaultCpuLimit'
                | 'defaultMemoryLimit'
                | 'defaultStorageLimit'
                | 'maxServicesPerProject'
            >
        >
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'admin'
            )
            const projects = yield* ProjectStore

            const current = (project.settings ?? {}) as ProjectSettings
            const merged = { ...current, ...patch }
            const updated = yield* projects.update(projectId, {
                settings: merged,
            })
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const s = (updated.settings ?? {}) as ProjectSettings
            return {
                defaultCpuLimit: s.defaultCpuLimit ?? '0.5',
                defaultMemoryLimit: s.defaultMemoryLimit ?? '512MB',
                defaultStorageLimit: s.defaultStorageLimit ?? '10GB',
                maxServicesPerProject: s.maxServicesPerProject ?? 20,
            }
        })
    }

    getNotificationConfig(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'read'
            )
            const s = (project.settings ?? {}) as ProjectSettings
            return {
                enableEmailNotifications: s.enableEmailNotifications ?? true,
                enableSlackNotifications: s.enableSlackNotifications ?? false,
                slackWebhookUrl: s.slackWebhookUrl,
                emailRecipients: s.emailRecipients,
                notifyOnDeploymentSuccess: s.notifyOnDeploymentSuccess ?? false,
                notifyOnDeploymentFailure: s.notifyOnDeploymentFailure ?? true,
                notifyOnServiceDown: s.notifyOnServiceDown ?? true,
            }
        })
    }

    updateNotificationConfig(
        projectId: string,
        requesterId: string,
        patch: Partial<
            Pick<
                ProjectSettings,
                | 'enableEmailNotifications'
                | 'enableSlackNotifications'
                | 'slackWebhookUrl'
                | 'emailRecipients'
                | 'notifyOnDeploymentSuccess'
                | 'notifyOnDeploymentFailure'
                | 'notifyOnServiceDown'
            >
        >
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'admin'
            )
            const projects = yield* ProjectStore

            const current = (project.settings ?? {}) as ProjectSettings
            const merged = { ...current, ...patch }
            const updated = yield* projects.update(projectId, {
                settings: merged,
            })
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const s = (updated.settings ?? {}) as ProjectSettings
            return {
                enableEmailNotifications: s.enableEmailNotifications ?? true,
                enableSlackNotifications: s.enableSlackNotifications ?? false,
                slackWebhookUrl: s.slackWebhookUrl,
                emailRecipients: s.emailRecipients,
                notifyOnDeploymentSuccess: s.notifyOnDeploymentSuccess ?? false,
                notifyOnDeploymentFailure: s.notifyOnDeploymentFailure ?? true,
                notifyOnServiceDown: s.notifyOnServiceDown ?? true,
            }
        })
    }

    /** @deprecated Use typed config methods instead */
    getProjectSettings(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            return project.settings ?? {}
        })
    }

    /** @deprecated Use typed config methods instead */
    updateProjectSettings(
        projectId: string,
        requesterId: string,
        patch: Record<string, unknown>
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore

            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }

            const current = isRecord(project.settings ?? {})
                ? (project.settings ?? {})
                : {}
            const merged = { ...current, ...patch }

            const updated = yield* projects.update(projectId, {
                settings: merged,
            })
            return updated?.settings ?? merged
        })
    }

    // ========================================
    // UTILITIES
    // ========================================

    /** The event stream: an Effect that builds the Stream, so a request context provides its services. */
    streamQueryEvents(
        input: ProjectStreamQueryInput,
        actor: Actor
    ): Effect.Effect<
        Stream.Stream<SequencedProjectEvent, Error>,
        Error,
        ProjectStore | ProjectEventService | CoreEventSync | DatabasePort
    > {
        return Effect.gen(function* () {
            let visible: ReadonlySet<string> | null = null
            if (!isPlatformAdmin(actor.role)) {
                // Selecting one project IS a read: refuse before opening the stream.
                if (input.projectId) {
                    yield* assertProjectAccess(
                        input.projectId,
                        actor.userId,
                        'read'
                    )
                }
                const projects = yield* ProjectStore
                visible = new Set(
                    yield* projects.findAccessibleProjectIds(actor.userId)
                )
            }
            return yield* streamProjectEvents(input, visible)
        })
    }
}

/** The service's public surface is exactly the implementation's methods. */
export type ProjectServiceShape = ProjectServiceImpl

/** Effect key = NestJS token. */
export class ProjectService extends Context.Service<
    ProjectService,
    ProjectServiceShape
>()('project/ProjectService') {
    /** Resolves the requirements the methods name when the layer is built. */
    static readonly live: ProjectServiceShape = new ProjectServiceImpl()
}
