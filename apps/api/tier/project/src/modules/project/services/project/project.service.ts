import { Context, Effect, Stream } from 'effect'

import {
    ENV_NAME_VALUES,
    environmentTriggerSchema,
    type EnvName,
} from '@deployer/contracts-common'
import {
    DEFAULT_PROJECT_PLAN_ID,
    PROJECT_DEPLOYMENT_CONCURRENCY_DEFAULTS,
    environmentRulesSchema,
    projectPlanById,
    serviceEnvironmentExecutionOverrideSchema,
    type ProjectNetworkConfig,
    type ProjectPlanId,
} from '@deployer/contracts-entities'
import { mergeFilters } from '@deployer/orpc-utils'
import type { ProjectListInput } from '@deployer/project-contracts/modules/project/list'
import type { ProjectStreamQueryInput } from '@deployer/project-contracts/modules/project/stream'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'
import { resolvePreviewPolicy } from '@deployer/shared/core/modules/deployment/preview-policy'
import { maskTarget } from '@deployer/shared/core/modules/notifications/channels-service'

import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { recordConfigRevision } from '@/modules/config-history/record'

import type { DatabasePort } from '@project/core/database/database.port'
import type { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'
import { type Actor, isPlatformAdmin } from '@project/core/utils/actor.utils'
import { ProjectEventService } from '@project/modules/project/services/project-event.service'

import { readManifestLockFromMetadata } from '../../domain/managed'
import {
    checkProjectCreation,
    checkSeatAllocation,
    collaboratorSeatLimit,
} from '../../domain/plan/plan.policy'
import { projectRules } from '../../domain/project/project.entity'
import {
    ResourceNotFound,
    ProjectConflict,
    ProjectEntitlementExceeded,
    ProjectForbidden,
    ProjectInvalid,
} from '../../domain/project/project.errors'
import { configurationRule, rule } from '../../project-effects'
import {
    environmentSlug,
    ProjectStore,
} from '../../repositories/project.repository'

import {
    describeEnvironmentConfigIssues,
    environmentRulesIssues,
    serviceEnvironmentLinkIssues,
} from '../environment-config-validation/environment-config-validation'
import {
    assertProjectAccess,
    assertProjectAccessWithRole,
} from '../project-access'
import {
    streamProjectEvents,
    type SequencedProjectEvent,
} from '../project-stream'

import type {
    EnvironmentCreateInput,
    EnvironmentUpdateInput,
    ProjectStats,
    ProjectUpdateInput,
    TemplateCreateInput,
    TemplateUpdateInput,
} from '../../repositories/project.repository.types'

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
 * The `deployer.yaml` lock, stored in `projects.metadata.manifest` (JSONB — no
 * migration). The APPLIED manifest is kept beside its hash so drift is measured
 * against the file that was applied, not against "roughly what is live"
 * (`FEAT-087`, `DEC-FEAT-4`).
 */
export type ProjectManifestLock = {
    managed: true
    manifestHash: string
    manifest: Record<string, unknown>
    resolvedConfig: {
        project: Record<string, unknown>
        services: Record<string, Record<string, unknown>>
    }
    appliedAt: string
    appliedBy: string
}

function readProjectManifestLock(
    metadata: unknown
): ProjectManifestLock | null {
    return readManifestLockFromMetadata(metadata) as ProjectManifestLock | null
}

/**
 * The notification config as the API shows it.
 *
 * `slackWebhookUrl` is a write-only secret: it grants posting to the channel, so the
 * read returns the same masked form a channel returns (`maskTarget`), never the URL
 * that a viewer could POST with. `slackWebhookConfigured` is the durable fact a form
 * needs when the value itself is hidden.
 */
function notificationConfigView(settings: ProjectSettings) {
    const slackWebhookUrl = settings.slackWebhookUrl?.trim() ?? ''
    return {
        enableEmailNotifications: settings.enableEmailNotifications ?? true,
        enableSlackNotifications: settings.enableSlackNotifications ?? false,
        ...(slackWebhookUrl === ''
            ? {}
            : { slackWebhookUrl: maskTarget(slackWebhookUrl) ?? undefined }),
        slackWebhookConfigured: slackWebhookUrl !== '',
        emailRecipients: settings.emailRecipients,
        notifyOnDeploymentSuccess: settings.notifyOnDeploymentSuccess ?? false,
        notifyOnDeploymentFailure: settings.notifyOnDeploymentFailure ?? true,
        notifyOnServiceDown: settings.notifyOnServiceDown ?? true,
    }
}

/** Dashboard writes are refused on a file-managed project; apply passes `manifest`. */
type ManifestWriteOrigin = 'ui' | 'manifest'

/**
 * The legacy `environments.type` column is NOT NULL, but an environment is now
 * a free-form `name` + a `kind`. Choose its value explicitly here instead of
 * defaulting to `development` at the DB write: a legacy name maps to itself, a
 * preview env is `preview`, and any other custom env is `development`.
 *
 * ponytail: `type` only matters while deployments still speak the 4-name enum
 * (PROJ-066). Once they key on the environment id, drop this helper and let the
 * column be nullable.
 */
function legacyEnvironmentType(
    name: string,
    kind: 'stable' | 'preview' | 'ephemeral'
): EnvName {
    const normalized = name.trim().toLowerCase()
    const legacy = ENV_NAME_VALUES.find((candidate) => candidate === normalized)
    if (legacy) return legacy
    return kind === 'preview' ? 'preview' : 'development'
}

/** What the template ownership checks need — the row's owner, nothing else. */
type TemplateOwnership = { projectId?: string | null; isSystem: boolean }

/** Readable: a global (ownerless) template, or one this project owns. */
function isTemplateVisibleTo(
    template: TemplateOwnership,
    projectId: string
): boolean {
    return template.projectId === null || template.projectId === projectId
}

/** Mutable: only a template THIS project owns; a global one has no owner. */
function isTemplateOwnedBy(
    template: TemplateOwnership,
    projectId: string
): boolean {
    return template.projectId === projectId
}

/**
 * The project use cases, composed as Effects over the store.
 */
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
            // `mergeFilters` ANDs a client-supplied filter with the scope, so a
            // client-supplied `memberId` can only ever narrow the result further.
            const page = yield* isPlatformAdmin(actor.role)
                ? projects.findMany(query)
                : projects.findMany({
                      ...query,
                      filter: mergeFilters(query.filter, {
                          memberId: { operator: 'eq', value: actor.userId },
                      }),
                  })

            // Counts and the latest run are properties of each project, computed
            // for the whole row in SQL. The page never folds a services /
            // deployments window to invent them.
            const stats = yield* projects.getProjectStatsMany(
                page.data.map((project) => project.id)
            )
            const empty: ProjectStats = {
                _count: { services: 0, environments: 0, members: 1 },
                latestDeployment: null,
                plan: projectPlanById('free'),
                usage: {
                    deploymentsThisMonth: 0,
                    liveDeployments: 0,
                },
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

    createProject(
        data: {
            name: string
            description?: string | null
            baseDomain?: string | null
            network?: ProjectNetworkConfig | null
            settings?: Record<string, unknown> | null
            /** Platform-admin only: create directly on another plan. */
            planId?: ProjectPlanId
            ownerId: string
        },
        actorRole?: string
    ) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            // The plan is a capacity decision, not a form field. A caller with no
            // explicit plan inherits the owner's current plan (so adding a project
            // never silently changes the account's capacity); a different plan is
            // a platform-admin action.
            const ownerPlanId = yield* projects.findOwnerPlanId(data.ownerId)
            const planId = data.planId ?? ownerPlanId ?? DEFAULT_PROJECT_PLAN_ID
            if (
                data.planId !== undefined &&
                data.planId !== (ownerPlanId ?? DEFAULT_PROJECT_PLAN_ID) &&
                !isPlatformAdmin(actorRole)
            ) {
                return yield* Effect.fail(
                    new ProjectForbidden({
                        reason: 'Only a platform administrator can create a project on a different plan',
                    })
                )
            }
            const plan = yield* projects.findPlanById(planId)
            if (plan === null) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Unknown plan "${planId}"`,
                    })
                )
            }

            const usedProjects = yield* projects.countOwnedLiveProjects(
                data.ownerId
            )
            const violation = checkProjectCreation({
                planId: plan.id,
                entitlements: plan.entitlements,
                used: usedProjects,
            })
            if (violation !== null) {
                return yield* Effect.fail(
                    new ProjectEntitlementExceeded(violation)
                )
            }

            const created = yield* projects.create({
                name: data.name,
                description: data.description ?? null,
                baseDomain: data.baseDomain ?? null,
                network: data.network,
                ownerId: data.ownerId,
                planId: plan.id,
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

            yield* recordConfigRevision('project', created.id, data.ownerId)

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
            network?: ProjectNetworkConfig | null
            /** Kept for contract compatibility; the service refuses a change. */
            planId?: ProjectPlanId
            settings?: Record<string, unknown> | null
            /** `null` restores; a timestamp archives. Stamped here, not by the caller. */
            archivedAt?: string | null
        },
        origin: ManifestWriteOrigin = 'ui'
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(
                id,
                requesterId,
                origin === 'manifest' ? 'manage' : 'admin'
            )

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            // File-managed (`DEC-FEAT-4`): the manifest owns the project fields,
            // so a dashboard write would be silently undone by the next apply.
            const existing = yield* projects.findById(id)
            if (!existing) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id })
                )
            }
            if (origin === 'ui' && readProjectManifestLock(existing.metadata)) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'This project is managed by deployer.yaml. Edit the file and run apply; dashboard edits to file-managed projects are refused.',
                    })
                )
            }

            // Capacity is not a project-settings field: a plan move has its own
            // platform-admin procedure (`setPlan`), so a maintainer cannot widen
            // the limits by editing the project.
            if (data.planId !== undefined && data.planId !== existing.planId) {
                return yield* Effect.fail(
                    new ProjectForbidden({
                        reason: 'Change the plan through the platform plan procedure, not the project update',
                    })
                )
            }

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
                network: data.network,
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
                return value !== undefined && value !== null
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

            yield* recordConfigRevision('project', id, requesterId)

            return updated
        })
    }

    /**
     * Move a project onto another plan.
     *
     * Platform-administrator only at the controller; the service still validates
     * the plan exists and emits the same project.updated fact the generic update
     * writes, so the audit trail has one shape for a capacity change.
     */
    setPlan(projectId: string, planId: ProjectPlanId, requesterId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const plan = yield* projects.findPlanById(planId)
            if (plan === null) {
                return yield* Effect.fail(
                    new ProjectInvalid({ reason: `Unknown plan "${planId}"` })
                )
            }
            const updated = yield* projects.setPlan(projectId, plan.id)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }

            yield* events.emitEffect(
                'projectUpdated',
                { projectId },
                {
                    projectId,
                    ownerId: updated.ownerId,
                    changedFields: ['planId'],
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordConfigRevision('project', projectId, requesterId)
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

            // Removal never deletes (`FEAT-087`): a file-managed project leaves
            // the platform by removing its manifest, not by a dashboard delete.
            if (readProjectManifestLock(project.metadata)) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'This project is managed by deployer.yaml; removal never deletes. Remove the manifest and run apply, then delete it explicitly.',
                    })
                )
            }

            // The contract's `delete` is 409 while the project owns services:
            // deleting it would cascade those rows (and their deployments), which
            // is a different operation from deleting the project itself.
            const serviceCount = yield* projects.countServices(id)
            if (serviceCount > 0) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `This project still owns ${String(serviceCount)} service${
                            serviceCount === 1 ? '' : 's'
                        }; deleting it would destroy them (and their deployment history). Delete the services first.`,
                    })
                )
            }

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

            // Ownership is a property of the project row, not of a membership.
            // Inviting the owner as a collaborator writes a second, contradictory
            // role for them, so refuse it like any other ownership transfer.
            if (targetUser.id === project.ownerId) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'That user owns this project; ownership is not a collaborator role.',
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

            // Seats come from the project's plan, not a platform constant. The
            // owner occupies one, so the collaborator cap is `seats - 1`.
            const plan =
                (yield* projects.findPlanForProject(projectId)) ??
                projectPlanById(DEFAULT_PROJECT_PLAN_ID)
            const seatLimit = collaboratorSeatLimit(plan.entitlements)
            const usedSeats = yield* projects.countCollaborators(projectId)
            const seatViolation = checkSeatAllocation({
                planId: plan.id,
                entitlements: plan.entitlements,
                usedCollaborators: usedSeats,
            })
            if (seatViolation !== null) {
                return yield* Effect.fail(
                    new ProjectEntitlementExceeded(seatViolation)
                )
            }

            const outcome = yield* projects.createCollaborator(
                {
                    projectId,
                    userId: targetUser.id,
                    role,
                    permissions: data.permissions,
                    invitedBy: requesterId,
                },
                seatLimit
            )
            // The insert decides atomically: the reads above can be stale when two
            // invites of the same person (or of the last open seat) race.
            if (!outcome.ok) {
                if (outcome.reason === 'missing') {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Project',
                            id: projectId,
                        })
                    )
                }
                if (outcome.reason === 'limit') {
                    return yield* Effect.fail(
                        new ProjectEntitlementExceeded({
                            entitlement: 'seats',
                            planId: plan.id,
                            limit: seatLimit,
                            used: seatLimit,
                            requested: 1,
                            reason:
                                `The ${plan.id} plan has ${String(plan.entitlements.seats)} ` +
                                `seats including the owner, and all ${String(seatLimit)} ` +
                                'collaborator seats are taken. Remove a collaborator or ' +
                                'ask an administrator to move the project to a larger plan.',
                        })
                    )
                }
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'User is already a collaborator on this project',
                    })
                )
            }
            const collaborator = outcome.collaborator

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

            // The feed entry is a consequence of the grant, not a condition of
            // it — and only this point is reachable when a membership was
            // actually added: the already-member refusal above and the atomic
            // insert's duplicate/limit/missing outcomes all fail earlier, so a
            // re-invite records nothing. The recorder is obtained inside the
            // guarded effect so even a missing service degrades to a warning
            // instead of failing an invite that already succeeded (mirrors the
            // `comment_posted` precedent in comments.service.ts).
            yield* Effect.gen(function* () {
                const recorder = yield* ActivityRecorder
                yield* recorder.record({
                    kind: 'member_added',
                    resourceKind: 'project',
                    resourceId: projectId,
                    href: `/projects/${projectId}`,
                    projectId,
                    actorKind: 'user',
                    actorId: requesterId,
                    detail: `${targetUser.email} joined as ${role}`,
                    metadata: { userId: targetUser.id, role },
                })
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `member_added activity for project ${projectId} could not be recorded: ${String(cause)}`
                    )
                )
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

            // The owner identity is on the PROJECT row, so refuse it before the
            // membership lookup: a missing row must not turn "cannot demote the
            // owner" into a 404.
            yield* rule(() => {
                projectRules.assertNotOwner(
                    project.ownerId,
                    targetUserId,
                    'modify'
                )
            })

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
                projectRules.assertNotOwnerMembership(
                    collaborator,
                    project.ownerId,
                    'modify'
                )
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

            // Last owner: the project row always names one, and removal through
            // the membership API is refused before any lookup (see `assertNotOwner`).
            yield* rule(() => {
                projectRules.assertNotOwner(
                    project.ownerId,
                    targetUserId,
                    'remove'
                )
            })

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
                projectRules.assertNotOwnerMembership(
                    collaborator,
                    project.ownerId,
                    'remove'
                )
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
     * Hand the project to another member.
     *
     * Owner-only, not `admin`: ownership is the `ownerId` column, and
     * `maintainer` administers membership without owning the project. The target
     * must already be a collaborator — a transfer is not an invitation. The store
     * moves `ownerId` and the membership rows in one transaction, so there is no
     * state with two owners or none, and the previous owner keeps a `maintainer`
     * role instead of being dropped from the team.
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
            domainConfig?: unknown
            deploymentConfig?: unknown
            metadata?: unknown
            /** Require an approval before a deploy into this environment. */
            requireApproval?: boolean
        },
        origin: ManifestWriteOrigin = 'ui'
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(
                projectId,
                requesterId,
                origin === 'manifest' ? 'manage' : 'admin'
            )

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            // Environments are part of the manifest when the project is
            // file-managed; an undeclared one is drift by construction.
            const managedProject = yield* projects.findById(projectId)
            if (
                origin === 'ui' &&
                readProjectManifestLock(managedProject?.metadata)
            ) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'This project is managed by deployer.yaml; declare environments in the file and run apply.',
                    })
                )
            }

            // PROJ-061: rules are read by the deploy path, so an incoherent set
            // is refused with a named field before it is stored.
            const issues = environmentRulesIssues(data.rules)
            if (issues.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: describeEnvironmentConfigIssues(issues),
                    })
                )
            }

            // A stable environment always exists; only preview/ephemeral envs are
            // brought to life by a trigger (the schema states the same rule).
            const trigger = data.trigger
                ? yield* rule(() =>
                      environmentTriggerSchema.parse(data.trigger)
                  )
                : null
            if (data.kind === 'stable' && trigger !== null) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'A stable environment cannot have a trigger; only preview/ephemeral environments are triggered.',
                    })
                )
            }

            // PROJ-050: name and slug address the environment, so both are
            // unique per project; the DB index is the race-proof half.
            const slug = environmentSlug(data.name)
            const duplicate =
                yield* projects.findEnvironmentNameOrSlugInProject(
                    projectId,
                    data.name,
                    slug
                )
            if (duplicate) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason:
                            duplicate.slug === slug
                                ? `An environment with the slug "${slug}" already exists in this project`
                                : `An environment named "${data.name}" already exists in this project`,
                    })
                )
            }

            const created = yield* projects.createEnvironment({
                projectId,
                name: data.name,
                kind: data.kind,
                // Explicit, derived legacy name; never a silent DB-write default.
                type: legacyEnvironmentType(data.name, data.kind),
                // Parse loose input rules through the SSOT schema so the DB always
                // stores the full canonical EnvironmentRules (defaults filled).
                rules: data.rules
                    ? yield* rule(() =>
                          environmentRulesSchema.parse(data.rules)
                      )
                    : null,
                // Parse trigger the same way (source required by the schema).
                trigger,
                description: data.description ?? null,
                domainConfig:
                    data.domainConfig as EnvironmentCreateInput['domainConfig'],
                deploymentConfig:
                    data.deploymentConfig as EnvironmentCreateInput['deploymentConfig'],
                metadata: data.metadata as EnvironmentCreateInput['metadata'],
                requireApproval: data.requireApproval,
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

            yield* recordConfigRevision('environment', created.id, requesterId)

            return created
        })
    }

    updateEnvironment(
        projectId: string,
        requesterId: string,
        environmentId: string,
        data: EnvironmentUpdateInput,
        origin: ManifestWriteOrigin = 'ui'
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(
                projectId,
                requesterId,
                origin === 'manifest' ? 'manage' : 'admin'
            )

            const projects = yield* ProjectStore
            const project = yield* projects.findById(projectId)
            if (origin === 'ui' && readProjectManifestLock(project?.metadata)) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'This project is managed by deployer.yaml; edit the file and run apply.',
                    })
                )
            }
            const env = yield* projects.findEnvironmentById(environmentId)
            if (env?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            // PROJ-050: a rename inherits the same uniqueness rule as a create;
            // `excludeId` keeps the row's own name/slug from colliding with it.
            if (data.name !== undefined) {
                const slug = environmentSlug(data.name)
                const duplicate =
                    yield* projects.findEnvironmentNameOrSlugInProject(
                        projectId,
                        data.name,
                        slug,
                        environmentId
                    )
                if (duplicate) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason:
                                duplicate.slug === slug
                                    ? `An environment with the slug "${slug}" already exists in this project`
                                    : `An environment named "${data.name}" already exists in this project`,
                        })
                    )
                }
            }
            // PROJ-061: an incoherent rule set is unreachable config, so it is
            // refused with a named field instead of stored for deploy to miss.
            // Only when this patch carries rules: a legacy inconsistent row must
            // still allow an unrelated rename.
            if (data.rules !== undefined) {
                const ruleIssues = environmentRulesIssues(data.rules)
                if (ruleIssues.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: describeEnvironmentConfigIssues(ruleIssues),
                        })
                    )
                }
            }
            // A patch carries only the keys the caller set: absent fields are
            // left untouched. `rules`/`trigger` are re-parsed through the entity
            // schemas so a non-HTTP writer (manifest apply) gets the same
            // rejection an HTTP body would.
            const patch: EnvironmentUpdateInput = { ...data }
            if (data.rules !== undefined) {
                patch.rules = yield* rule(() =>
                    environmentRulesSchema.parse(data.rules)
                )
            }
            if (data.trigger !== undefined && data.trigger !== null) {
                patch.trigger = yield* rule(() =>
                    environmentTriggerSchema.parse(data.trigger)
                )
            }
            // Keep the entity invariant on edits too: a stable environment has no
            // trigger. Only check it when this patch touches kind or trigger, so a
            // legacy row does not fail an unrelated rename.
            if (data.kind !== undefined || data.trigger !== undefined) {
                const effectiveKind = data.kind ?? env.kind
                const effectiveTrigger =
                    data.trigger !== undefined ? patch.trigger : env.trigger
                if (effectiveKind === 'stable' && effectiveTrigger != null) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: 'A stable environment cannot have a trigger; only preview/ephemeral environments are triggered.',
                        })
                    )
                }
            }
            const updated = yield* projects.updateEnvironment(
                environmentId,
                patch
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            yield* recordConfigRevision(
                'environment',
                environmentId,
                requesterId
            )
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

            const project = yield* projects.findById(projectId)
            if (readProjectManifestLock(project?.metadata)) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'This project is managed by deployer.yaml; removal never deletes. Edit the file and run apply.',
                    })
                )
            }

            const env = yield* projects.findEnvironmentById(environmentId)
            if (env?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }

            // The delete contract is 409 while service links exist: deleting the
            // environment cascades their per-env overrides with them.
            const linkCount =
                yield* projects.countServiceEnvironmentLinks(environmentId)
            if (linkCount > 0) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `This environment is still linked to ${String(linkCount)} service${
                            linkCount === 1 ? '' : 's'
                        }; disabling or removing those links first keeps their overrides explicit.`,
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

            // PROJ-061: a clone copies the source rule set verbatim, so the copy
            // must be as consistent as a direct write — including a kind change
            // that would leave a stable environment carrying a preview trigger.
            const kind = data.kind ?? source.kind
            const issues = environmentRulesIssues(source.rules)
            if (kind === 'stable' && source.trigger != null) {
                issues.push({
                    field: 'trigger',
                    issues: [
                        'a cloned stable environment cannot keep the source trigger; clone it as preview/ephemeral instead',
                    ],
                })
            }
            if (issues.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: describeEnvironmentConfigIssues(issues),
                    })
                )
            }

            return yield* projects.createEnvironment({
                projectId,
                name: data.name,
                kind,
                type: source.type,
                rules: source.rules,
                trigger: source.trigger,
                description: source.description,
                domainConfig: source.domainConfig,
                deploymentConfig: source.deploymentConfig,
                metadata: null, // do not copy runtime metadata
                createdBy: requesterId,
            })
        })
    }

    // ========================================
    // SERVICE × ENVIRONMENT LINKS
    // ========================================

    listServiceEnvironmentLinks(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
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

            // PROJ-061: overrides are applied at deploy (DEPLOY-008), so a link
            // whose two "off" switches disagree, or whose override tree does not
            // match the schema, is refused instead of stored.
            const issues = serviceEnvironmentLinkIssues({
                isEnabled: data.isEnabled,
                overrides: data.overrides,
            })
            if (issues.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: describeEnvironmentConfigIssues(issues),
                    })
                )
            }
            // Store the canonical override tree (unknown keys dropped) rather
            // than the loose patch the caller sent.
            const overrides =
                data.overrides === undefined || data.overrides === null
                    ? data.overrides
                    : yield* rule(() =>
                          serviceEnvironmentExecutionOverrideSchema.parse(
                              data.overrides
                          )
                      )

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
            return yield* projects.upsertServiceEnvironmentLink({
                ...data,
                overrides,
            })
        })
    }

    // ========================================
    // VARIABLE TEMPLATES
    // ========================================

    /**
     * Ownership: `variable_templates.project_id` is the owner. NULL is a
     * platform-curated template — readable by every project, writable by none;
     * a project may only read, update or delete a row whose `projectId` is its
     * own. A foreign id is 404, never 403: existence is not the caller's to learn.
     *
     * Resolution order when variables are applied to a service environment,
     * most specific first:
     *   1. service override   — the value set on the service row
     *   2. project template    — a row owned by the service's project
     *   3. platform default    — an ownerless (NULL-owner) row
     */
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
            const template = yield* projects.findTemplateById(
                templateId,
                projectId
            )
            // PROJ-008: a global template (no owner) is readable everywhere; a
            // project's own template is invisible to every other project. 404,
            // not 403 — existence itself is not theirs to learn.
            if (!template || !isTemplateVisibleTo(template, projectId)) {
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
                // The template belongs to the project the caller was checked on.
                projectId,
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

            const template = yield* projects.findTemplateById(
                templateId,
                projectId
            )
            if (!template) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id: templateId })
                )
            }
            if (template.isSystem) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'Cannot modify a system template',
                    })
                )
            }
            // PROJ-008: a global template is read-only, and another project's
            // template does not exist as far as this caller is concerned.
            if (!isTemplateOwnedBy(template, projectId)) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id: templateId })
                )
            }

            const updated = yield* projects.updateTemplate(
                templateId,
                projectId,
                {
                    name: data.name,
                    description: data.description,
                    variables:
                        data.variables as TemplateUpdateInput['variables'],
                }
            )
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

            const template = yield* projects.findTemplateById(
                templateId,
                projectId
            )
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
            // PROJ-008: another project's template does not exist for this caller.
            if (!isTemplateOwnedBy(template, projectId)) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id: templateId })
                )
            }
            yield* projects.deleteTemplate(templateId, projectId)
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
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore

            const settingsPatch: ProjectSettings = {}
            if (patch.defaultBranch !== undefined)
                settingsPatch.defaultBranch = patch.defaultBranch
            if (patch.autoDeployEnabled !== undefined)
                settingsPatch.autoDeployEnabled = patch.autoDeployEnabled
            if (patch.enablePreviewEnvironments !== undefined)
                settingsPatch.enablePreviewEnvironments =
                    patch.enablePreviewEnvironments

            // A JSONB merge on the stored row, not a copy read above: two people editing
            // different settings concurrently must both survive (`patchSettings`).
            const updated = yield* projects.patchSettings(
                projectId,
                settingsPatch,
                {
                    name: patch.name,
                    description: patch.description,
                    baseDomain: patch.baseDomain,
                }
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            yield* recordConfigRevision('project', projectId, requesterId)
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
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore

            // JSONB merge on the stored row: a concurrent edit of a DIFFERENT key survives.
            const updated = yield* projects.patchSettings(projectId, patch)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            yield* recordConfigRevision('project', projectId, requesterId)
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
            // PROJ-071: the policy shown here is the one `resolvePreviewPolicy`
            // enforces in the fleet, including its defaults and clamping.
            const preview = resolvePreviewPolicy(project.settings ?? null)

            return {
                autoCleanupDays: preview.autoCleanupDays,
                maxPreviewEnvironments: preview.maxPreviews,
                deploymentStrategy: resolved.effective.deployment.strategy,
                healthCheckTimeout: s.healthCheckTimeout ?? 60,
                deploymentTimeout: s.deploymentTimeout ?? 600,
                maxConcurrentDeployments:
                    s.maxConcurrentDeployments ??
                    PROJECT_DEPLOYMENT_CONCURRENCY_DEFAULTS.maxConcurrentDeployments,
                enableRollback: s.enableRollback ?? true,
                requireApprovalForProduction:
                    resolved.effective.deployment.requireApprovalForProduction,
                allowForkPrPreviews: s.allowForkPrPreviews ?? false,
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
                | 'maxConcurrentDeployments'
                | 'enableRollback'
                | 'requireApprovalForProduction'
                | 'allowForkPrPreviews'
            >
        >
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore

            // JSONB merge on the stored row: a concurrent edit of a DIFFERENT key survives.
            const updated = yield* projects.patchSettings(projectId, patch)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            yield* recordConfigRevision('project', projectId, requesterId)
            const s = (updated.settings ?? {}) as ProjectSettings
            const preview = resolvePreviewPolicy(updated.settings ?? null)
            return {
                autoCleanupDays: preview.autoCleanupDays,
                maxPreviewEnvironments: preview.maxPreviews,
                deploymentStrategy: s.deploymentStrategy ?? 'rolling',
                healthCheckTimeout: s.healthCheckTimeout ?? 60,
                deploymentTimeout: s.deploymentTimeout ?? 600,
                maxConcurrentDeployments:
                    s.maxConcurrentDeployments ??
                    PROJECT_DEPLOYMENT_CONCURRENCY_DEFAULTS.maxConcurrentDeployments,
                enableRollback: s.enableRollback ?? true,
                requireApprovalForProduction:
                    s.requireApprovalForProduction ?? false,
                allowForkPrPreviews: s.allowForkPrPreviews ?? false,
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
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore

            // JSONB merge on the stored row: a concurrent edit of a DIFFERENT key survives.
            const updated = yield* projects.patchSettings(projectId, patch)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            yield* recordConfigRevision('project', projectId, requesterId)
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
                maxCpuLimit: s.maxCpuLimit ?? null,
                maxMemoryLimit: s.maxMemoryLimit ?? null,
                maxReplicasPerService: s.maxReplicasPerService ?? null,
                maxStorageBytes: s.maxStorageBytes ?? null,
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
                | 'maxCpuLimit'
                | 'maxMemoryLimit'
                | 'maxReplicasPerService'
                | 'maxStorageBytes'
            >
        >
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore

            // JSONB merge on the stored row: a concurrent edit of a DIFFERENT key survives.
            const updated = yield* projects.patchSettings(projectId, patch)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            yield* recordConfigRevision('project', projectId, requesterId)
            const s = (updated.settings ?? {}) as ProjectSettings
            return {
                defaultCpuLimit: s.defaultCpuLimit ?? '0.5',
                defaultMemoryLimit: s.defaultMemoryLimit ?? '512MB',
                defaultStorageLimit: s.defaultStorageLimit ?? '10GB',
                maxServicesPerProject: s.maxServicesPerProject ?? 20,
                maxCpuLimit: s.maxCpuLimit ?? null,
                maxMemoryLimit: s.maxMemoryLimit ?? null,
                maxReplicasPerService: s.maxReplicasPerService ?? null,
                maxStorageBytes: s.maxStorageBytes ?? null,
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
            return notificationConfigView(s)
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

            // A form that loaded the masked value sends it back unchanged; storing the
            // mask would replace the webhook with a URL nobody can post to. Only a value
            // that differs from the mask is a new secret (an empty string clears it).
            const next = { ...patch }
            const current = (project.settings ?? {}) as ProjectSettings
            const currentUrl = current.slackWebhookUrl?.trim() ?? ''
            if (
                next.slackWebhookUrl !== undefined &&
                currentUrl !== '' &&
                next.slackWebhookUrl === maskTarget(currentUrl)
            ) {
                delete next.slackWebhookUrl
            }

            // JSONB merge on the stored row: a concurrent edit of a DIFFERENT key survives.
            const updated = yield* projects.patchSettings(projectId, next)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            yield* recordConfigRevision('project', projectId, requesterId)
            const s = (updated.settings ?? {}) as ProjectSettings
            return notificationConfigView(s)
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

            // Deprecated generic patch: same JSONB merge, so it cannot lose a concurrent edit.
            const updated = yield* projects.patchSettings(projectId, patch)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            yield* recordConfigRevision('project', projectId, requesterId)
            return updated.settings ?? patch
        })
    }

    // ========================================
    // FILE-MANAGED LOCK (`deployer.yaml`)
    // ========================================

    /** The manifest lock, or null when the project is dashboard-managed. */
    getManifestLock(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            return readProjectManifestLock(project.metadata)
        })
    }

    /**
     * Write the applied manifest + its hash. `deploy` (not `admin`): applying a
     * file is a deploy-level action, and this is the only path that writes it —
     * no public procedure exposes it.
     */
    setManifestLock(
        projectId: string,
        requesterId: string,
        lock: ProjectManifestLock
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            const projects = yield* ProjectStore
            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const metadata = {
                ...(project.metadata ?? {}),
                manifest: lock,
            } as NonNullable<ProjectUpdateInput['metadata']>
            yield* projects.update(projectId, { metadata })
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
        Stream.Stream<SequencedProjectEvent>,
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
            const stream = yield* streamProjectEvents(input, visible)
            // The contract's output is a non-failing stream: a mid-stream failure is a defect, not a
            // rejected procedure (the SSE has already started).
            return stream.pipe(Stream.orDie)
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
