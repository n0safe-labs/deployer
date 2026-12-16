import { createHash, randomBytes } from 'crypto'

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
import { maskTarget } from '@deployer/shared/core/modules/notifications/channels-service/channels-service'

import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { recordConfigRevision } from '@/modules/config-history/record'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'
import {
    type Actor,
    isPlatformAdmin,
} from '@deployer/shared/core/utils/actor.utils'
import { ProjectEventService } from '@project/modules/project/services/project-event.service'

import { readManifestLockFromMetadata } from '../../domain/managed'
import {
    checkProjectCreation,
    checkSeatAllocation,
    collaboratorSeatLimit,
} from '../../domain/plan/plan.policy'
import {
    projectRules,
    type ProjectRole,
} from '../../domain/project/project.entity'
import {
    InvitationConflict,
    InvitationForbidden,
    ProjectArchived,
    ResourceMissing,
    ResourceNotFound,
    ProjectConflict,
    ProjectEntitlementExceeded,
    ProjectForbidden,
    ProjectInvalid,
    TransferConflict,
    TransferForbidden,
} from '../../domain/project/project.errors'
import { configurationRule, rule } from '../../project-effects'
import {
    environmentSlug,
    ProjectStore,
    type ProjectStoreShape,
} from '../../repositories/project.repository'

import {
    describeEnvironmentConfigIssues,
    environmentRulesIssues,
    serviceEnvironmentLinkIssues,
} from '../environment-config-validation/environment-config-validation'
import {
    assertProjectAccess,
    assertProjectAccessWithRole,
    isProjectArchived,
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
import type {
    ProjectTransferPreview,
    ProjectTransferRefusalCode,
} from '@deployer/project-contracts/modules/project/collaborators/transfer.schema'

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

// ---------------------------------------------------------------------------
// Archive / copy-link invitations / transfer offers (E02)
// ---------------------------------------------------------------------------

/** Copy-link invitation lifetime: 7 days from mint. */
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Transfer-offer lifetime: 7 days from proposal. */
export const TRANSFER_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * What an archive stops — honest about its limits: archiving refuses new
 * work and hides the project, but running workloads are NOT stopped.
 */
export const ARCHIVE_STOPS: readonly string[] = [
    'The project is hidden from default lists',
    'Project settings, invitations and ownership transfers are refused',
    'Running workloads are not stopped automatically',
]

/** The SHA-256 (hex) stored for a raw invitation token; the token itself is never stored. */
export function invitationTokenHash(token: string): string {
    return createHash('sha256').update(token).digest('hex')
}

/**
 * Record a feed entry as a consequence of a write that already succeeded:
 * a missing/broken recorder degrades to a warning, never a failed write
 * (the `member_added` precedent from the old immediate invite).
 */
function recordActivityQuiet(input: {
    kind: string
    projectId: string
    actorId: string
    detail: string
    metadata: Record<string, unknown>
}) {
    return Effect.gen(function* () {
        const recorder = yield* ActivityRecorder
        yield* recorder.record({
            kind: input.kind,
            resourceKind: 'project',
            resourceId: input.projectId,
            href: `/projects/${input.projectId}`,
            projectId: input.projectId,
            actorKind: 'user',
            actorId: input.actorId,
            detail: input.detail,
            metadata: input.metadata,
        })
    }).pipe(
        Effect.catchCause((cause) =>
            Effect.logWarning(
                `${input.kind} activity for project ${input.projectId} could not be recorded: ${String(cause)}`
            )
        )
    )
}

/** Capability names per role, for the transfer preview's gains/loses diff. */
const ROLE_CAPABILITIES: Readonly<Record<ProjectRole, readonly string[]>> = {
    owner: [
        'read the project',
        'update the project',
        'manage collaborators',
        'deploy services',
        'delete the project',
        'transfer ownership',
    ],
    maintainer: [
        'read the project',
        'update the project',
        'manage collaborators',
        'deploy services',
    ],
    deployer: ['read the project', 'deploy services'],
    member: ['read the project'],
}

function capabilityChange(
    from: ProjectRole | null,
    to: ProjectRole
): { gains: string[]; loses: string[] } {
    const fromCaps = from ? ROLE_CAPABILITIES[from] : []
    const toCaps = ROLE_CAPABILITIES[to]
    return {
        gains: toCaps.filter((cap) => !fromCaps.includes(cap)),
        loses: fromCaps.filter((cap) => !toCaps.includes(cap)),
    }
}

/**
 * The refusal sentences, keyed by the preview's refusal code and carrying
 * the stable machine-readable prefix the thrown errors also use.
 */
export const TRANSFER_REFUSAL_MESSAGES: Readonly<
    Record<ProjectTransferRefusalCode, string>
> = {
    NOT_OWNER:
        'TRANSFER_NOT_OWNER: only the project owner can transfer ownership.',
    TARGET_NOT_MEMBER:
        'TRANSFER_TARGET_NOT_MEMBER: the target must already be a project member.',
    TARGET_ROLE_TOO_LOW:
        'TRANSFER_TARGET_ROLE_TOO_LOW: the target must be at least a maintainer to take ownership.',
    PROJECT_ARCHIVED:
        'PROJECT_ARCHIVED: this project is archived. Restore it before changing it.',
    TRANSFER_PENDING:
        'TRANSFER_PENDING: an ownership transfer is already pending for this project.',
}

/** The typed error a preview refusal becomes when an offer is proposed. */
function transferRefusalError(
    projectId: string,
    refusal: NonNullable<ProjectTransferPreview['refusal']>
): TransferForbidden | TransferConflict | ProjectArchived {
    const message = TRANSFER_REFUSAL_MESSAGES[refusal.code]
    switch (refusal.code) {
        case 'NOT_OWNER':
            return new TransferForbidden({ reason: message })
        case 'PROJECT_ARCHIVED':
            return new ProjectArchived({ projectId })
        default:
            return new TransferConflict({ reason: message })
    }
}

/**
 * The exact transfer preview, pure: role/capability changes for both
 * parties, the plan quota, the billing attribution note, and — when the
 * hand-over cannot proceed — `canTransfer: false` with the refusal code.
 * Precedence: not-owner, archived, pending, target membership, target rank.
 */
export function buildTransferPreview(input: {
    project: {
        id: string
        name: string
        ownerId: string
        planId: string
        archivedAt?: string | null
        metadata?: { archivedAt?: string } | null
    }
    requesterId: string
    targetUserId: string
    targetRole: ProjectRole | null
    pendingOffer: boolean
    collaboratorCount: number
    seatsLimit: number
}): ProjectTransferPreview {
    const { project, targetRole } = input
    const archived = isProjectArchived(project)
    let refusal: ProjectTransferPreview['refusal'] = null
    if (input.requesterId !== project.ownerId) {
        refusal = {
            code: 'NOT_OWNER',
            message: TRANSFER_REFUSAL_MESSAGES.NOT_OWNER,
        }
    } else if (archived) {
        refusal = {
            code: 'PROJECT_ARCHIVED',
            message: TRANSFER_REFUSAL_MESSAGES.PROJECT_ARCHIVED,
        }
    } else if (input.pendingOffer) {
        refusal = {
            code: 'TRANSFER_PENDING',
            message: TRANSFER_REFUSAL_MESSAGES.TRANSFER_PENDING,
        }
    } else if (targetRole === null) {
        refusal = {
            code: 'TARGET_NOT_MEMBER',
            message: TRANSFER_REFUSAL_MESSAGES.TARGET_NOT_MEMBER,
        }
    } else if (input.targetUserId === project.ownerId) {
        refusal = {
            code: 'TARGET_NOT_MEMBER',
            message:
                'TRANSFER_TARGET_NOT_MEMBER: the target is already the project owner.',
        }
    } else if (
        projectRules.roleRank(targetRole) < projectRules.roleRank('maintainer')
    ) {
        refusal = {
            code: 'TARGET_ROLE_TOO_LOW',
            message: TRANSFER_REFUSAL_MESSAGES.TARGET_ROLE_TOO_LOW,
        }
    }
    return {
        projectId: project.id,
        projectName: project.name,
        archived,
        from: {
            userId: project.ownerId,
            role: 'owner',
            becomes: 'maintainer',
            capabilities: capabilityChange('owner', 'maintainer'),
        },
        to: {
            userId: input.targetUserId,
            role: targetRole,
            becomes: 'owner',
            requiredRole: 'maintainer',
            capabilities: capabilityChange(targetRole, 'owner'),
        },
        quota: {
            planId: project.planId,
            seatsUsed: input.collaboratorCount + 1,
            seatsLimit: input.seatsLimit,
            note: `Seats are counted against the ${project.planId} plan, which stays with the project; a transfer does not change the seat count.`,
        },
        billing: {
            attributionFrom: project.ownerId,
            attributionTo: input.targetUserId,
            note: 'Metering and quota attribution follow ownerId: attribution moves from the current owner to the target user, while the project keeps its current plan.',
        },
        canTransfer: refusal === null,
        refusal,
        warnings: [
            'The target will be able to delete the project.',
            'The current owner becomes a maintainer and keeps access to the project.',
        ],
    }
}

/**
 * The project's live pending offer, lazily expiring a stale pending row
 * (status `expired`, resolved now) before answering.
 */
function livePendingTransferOffer(
    projects: ProjectStoreShape,
    projectId: string,
    resolvedBy: string
) {
    return Effect.gen(function* () {
        const raw = yield* projects.findPendingTransferOfferByProject(projectId)
        if (!raw) return null
        if (new Date(raw.expiresAt).getTime() <= Date.now()) {
            yield* projects.resolveTransferOffer(raw.id, 'expired', resolvedBy)
            return null
        }
        return raw
    })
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
            // An update that IS an archive/restore request must reach an
            // archived project (to restore it, or to refuse re-archiving):
            // the dedicated checks below owner-gate it before anything writes.
            yield* assertProjectAccess(
                id,
                requesterId,
                origin === 'manifest' ? 'manage' : 'admin',
                data.archivedAt !== undefined
                    ? { allowArchived: true }
                    : undefined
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

            // Archive/restore through the generic update stays contract
            // compatible but routes through the same owner-only guard as the
            // dedicated endpoints: a maintainer may not archive via PATCH.
            if (data.archivedAt !== undefined) {
                yield* rule(() => {
                    projectRules.assertCanArchive(existing, requesterId)
                })
                if (data.archivedAt !== null && isProjectArchived(existing)) {
                    return yield* Effect.fail(
                        new ProjectArchived({ projectId: id })
                    )
                }
                if (data.archivedAt === null && !isProjectArchived(existing)) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: 'PROJECT_NOT_ARCHIVED: this project is not archived.',
                        })
                    )
                }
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
                // `archivedAt: null` (a restore) is a change too.
                return (
                    value !== undefined &&
                    (key === 'archivedAt' || value !== null)
                )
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
    // ARCHIVE / RESTORE
    // ========================================

    /**
     * Archive the project (owner-only): stamp `metadata.archivedAt` server
     * side. The project disappears from default lists and refuses writes,
     * deploys, scale operations, invitations and ownership transfers until
     * restored; running workloads are NOT stopped (see `ARCHIVE_STOPS`).
     */
    archiveProject(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const { project } = yield* assertProjectAccessWithRole(
                projectId,
                requesterId,
                'admin',
                { allowArchived: true }
            )
            yield* rule(() => {
                projectRules.assertCanArchive(project, requesterId)
            })
            if (isProjectArchived(project)) {
                return yield* Effect.fail(new ProjectArchived({ projectId }))
            }

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService
            const updated = yield* projects.update(projectId, {
                archivedAt: new Date().toISOString(),
            })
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
                    changedFields: ['archivedAt'],
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordActivityQuiet({
                kind: 'project_archived',
                projectId,
                actorId: requesterId,
                detail: 'Project archived',
                metadata: {},
            })
            return { project: updated, stops: [...ARCHIVE_STOPS] }
        })
    }

    /** Restore an archived project (owner-only): clear the archive stamp. */
    restoreProject(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const { project } = yield* assertProjectAccessWithRole(
                projectId,
                requesterId,
                'admin',
                { allowArchived: true }
            )
            yield* rule(() => {
                projectRules.assertCanArchive(project, requesterId)
            })
            if (!isProjectArchived(project)) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'PROJECT_NOT_ARCHIVED: this project is not archived.',
                    })
                )
            }

            const projects = yield* ProjectStore
            const events = yield* ProjectEventService
            const updated = yield* projects.update(projectId, {
                archivedAt: null,
            })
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
                    changedFields: ['archivedAt'],
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordActivityQuiet({
                kind: 'project_restored',
                projectId,
                actorId: requesterId,
                detail: 'Project restored',
                metadata: {},
            })
            return updated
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

    /**
     * Mint a copy-link invitation (NO collaborator row, NO event, NO mail):
     * the raw token is returned once in `acceptPath`, only its SHA-256 hash
     * is stored. Membership — and the `projectCollaboratorInvited` event —
     * happen only when the target accepts ({@link acceptInvitation}).
     */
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

            const email = targetUser.email
            const pending = yield* projects.findPendingInvitationByEmail(
                projectId,
                email
            )
            if (pending) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'INVITATION_ALREADY_PENDING: an invitation for this email is already pending for this project.',
                    })
                )
            }

            // Seats come from the project's plan, not a platform constant. The
            // owner occupies one, so the collaborator cap is `seats - 1`, and
            // every live pending invitation already holds one of those seats.
            const plan =
                (yield* projects.findPlanForProject(projectId)) ??
                projectPlanById(DEFAULT_PROJECT_PLAN_ID)
            const usedCollaborators =
                yield* projects.countCollaborators(projectId)
            const usedPending =
                yield* projects.countPendingInvitations(projectId)
            const seatViolation = checkSeatAllocation({
                planId: plan.id,
                entitlements: plan.entitlements,
                usedCollaborators: usedCollaborators + usedPending,
            })
            if (seatViolation !== null) {
                return yield* Effect.fail(
                    new ProjectEntitlementExceeded({
                        ...seatViolation,
                        reason: `INVITATION_SEAT_LIMIT: ${seatViolation.reason}`,
                    })
                )
            }

            const token = randomBytes(32).toString('base64url')
            const expiresAt = new Date(Date.now() + INVITATION_TTL_MS)
            const invitation = yield* projects.createInvitation({
                projectId,
                email,
                role,
                permissions: data.permissions ?? null,
                tokenHash: invitationTokenHash(token),
                invitedBy: requesterId,
                expiresAt,
            })

            return {
                invitation,
                token,
                acceptPath: `/projects/invitations/${token}`,
                delivery: {
                    method: 'link' as const,
                    mailSent: false as const,
                    note: `No email is sent. Copy the link and share it; it is single-use and expires ${expiresAt.toISOString()}.`,
                },
            }
        })
    }

    /** Pending, unexpired invitations of a project (admin access; never carries a token). */
    listInvitations(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore
            const invitations =
                yield* projects.findInvitationsByProject(projectId)
            return {
                invitations: invitations.filter(
                    (invitation) => invitation.status === 'pending'
                ),
            }
        })
    }

    /** Revoke a pending invitation (admin access); its token stops resolving at once. */
    revokeInvitation(
        projectId: string,
        invitationId: string,
        requesterId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')
            const projects = yield* ProjectStore
            const invitation = yield* projects.findInvitationById(
                projectId,
                invitationId
            )
            if (!invitation) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Invitation',
                        id: invitationId,
                    })
                )
            }
            if (invitation.status === 'accepted') {
                return yield* Effect.fail(
                    new InvitationConflict({
                        reason: 'INVITATION_ALREADY_USED: this invitation has already been accepted.',
                    })
                )
            }
            if (invitation.status === 'revoked') {
                return yield* Effect.fail(
                    new InvitationConflict({
                        reason: 'INVITATION_ALREADY_USED: this invitation has already been revoked.',
                    })
                )
            }
            const revoked = yield* projects.revokeInvitation(
                invitationId,
                requesterId
            )
            if (!revoked) {
                return yield* Effect.fail(
                    new InvitationConflict({
                        reason: 'INVITATION_ALREADY_USED: this invitation has already been accepted or revoked.',
                    })
                )
            }
            return { success: true as const, message: 'Invitation revoked.' }
        })
    }

    /**
     * What a token points at, for the accept screen. Public: the token is
     * the credential. Unknown/expired/revoked/accepted tokens answer
     * `valid: false` with a reason, never a 404.
     */
    previewInvitation(token: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            const invitation = yield* projects.findInvitationByTokenHash(
                invitationTokenHash(token)
            )
            if (!invitation) {
                // Never invent a project, address or role for an unknown
                // token: the link is either real or it is not. The 404 body
                // says only that, and does not echo the token.
                return yield* Effect.fail(
                    new ResourceMissing({
                        reason: 'INVITATION_UNKNOWN: this invitation link is not valid.',
                    })
                )
            }
            const project = yield* projects.findById(invitation.projectId)
            const valid = invitation.status === 'pending'
            const reason =
                invitation.status === 'expired'
                    ? 'This invitation has expired.'
                    : invitation.status === 'revoked'
                      ? 'This invitation has been revoked.'
                      : invitation.status === 'accepted'
                        ? 'This invitation has already been accepted.'
                        : null
            return {
                projectId: invitation.projectId,
                projectName: project?.name ?? '',
                email: invitation.email,
                role: invitation.role,
                expiresAt: invitation.expiresAt,
                valid,
                reason,
            }
        })
    }

    /**
     * Redeem a copy-link invitation: the signed-in holder joins the project.
     * The caller's email must match the invitation's, the project must not be
     * archived, and the seat re-check + membership insert + acceptance stamp
     * commit in one store transaction. The grant moment — only here — emits
     * `projectCollaboratorInvited` and records `member_added`.
     */
    acceptInvitation(token: string, requesterId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            const events = yield* ProjectEventService

            const invitation = yield* projects.findInvitationByTokenHash(
                invitationTokenHash(token)
            )
            if (!invitation) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Invitation',
                        id: 'the provided token',
                    })
                )
            }
            if (invitation.status === 'accepted') {
                return yield* Effect.fail(
                    new InvitationConflict({
                        reason: 'INVITATION_ALREADY_USED: this invitation has already been accepted.',
                    })
                )
            }
            if (invitation.status === 'revoked') {
                return yield* Effect.fail(
                    new InvitationConflict({
                        reason: 'INVITATION_ALREADY_USED: this invitation has already been revoked.',
                    })
                )
            }
            if (invitation.status === 'expired') {
                return yield* Effect.fail(
                    new InvitationConflict({
                        reason: 'INVITATION_EXPIRED: this invitation has expired.',
                    })
                )
            }

            const project = yield* projects.findById(invitation.projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Project',
                        id: invitation.projectId,
                    })
                )
            }
            if (isProjectArchived(project)) {
                return yield* Effect.fail(
                    new ProjectArchived({ projectId: project.id })
                )
            }

            const caller = yield* projects.findUserById(requesterId)
            if (!caller) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'User', id: requesterId })
                )
            }
            if (caller.email.toLowerCase() !== invitation.email.toLowerCase()) {
                return yield* Effect.fail(
                    new InvitationForbidden({
                        reason: `INVITATION_EMAIL_MISMATCH: this invitation was issued to ${invitation.email}.`,
                    })
                )
            }

            const plan =
                (yield* projects.findPlanForProject(invitation.projectId)) ??
                projectPlanById(DEFAULT_PROJECT_PLAN_ID)
            const seatLimit = collaboratorSeatLimit(plan.entitlements)

            // The owner is already a member by definition of the row: stamp
            // the acceptance and answer, without writing a membership row.
            if (requesterId === project.ownerId) {
                const stamped = yield* projects.markInvitationAccepted(
                    invitation.id,
                    requesterId
                )
                if (!stamped) {
                    return yield* Effect.fail(
                        new InvitationConflict({
                            reason: 'INVITATION_ALREADY_USED: this invitation has already been accepted or revoked.',
                        })
                    )
                }
                return {
                    projectId: project.id,
                    projectName: project.name,
                    role: invitation.role,
                }
            }

            // Already a collaborator: accepting again just stamps the token.
            const existing = yield* projects.findCollaboratorByUserAndProject(
                requesterId,
                invitation.projectId
            )
            if (existing) {
                const outcome = yield* projects.acceptInvitation({
                    invitationId: invitation.id,
                    userId: requesterId,
                    seatLimit,
                })
                if (!outcome.ok) {
                    return yield* Effect.fail(
                        new InvitationConflict({
                            reason: 'INVITATION_ALREADY_USED: this invitation has already been accepted or revoked.',
                        })
                    )
                }
                return {
                    projectId: project.id,
                    projectName: project.name,
                    role: invitation.role,
                }
            }

            const outcome = yield* projects.acceptInvitation({
                invitationId: invitation.id,
                userId: requesterId,
                seatLimit,
            })
            if (!outcome.ok) {
                if (outcome.reason === 'missing') {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Invitation',
                            id: invitation.id,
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
                            reason: `INVITATION_SEAT_LIMIT: The ${plan.id} plan has ${String(plan.entitlements.seats)} seats including the owner, and all collaborator seats are taken. Remove a collaborator or ask an administrator to move the project to a larger plan.`,
                        })
                    )
                }
                if (outcome.reason === 'archived') {
                    return yield* Effect.fail(
                        new ProjectArchived({ projectId: project.id })
                    )
                }
                if (outcome.reason === 'expired') {
                    return yield* Effect.fail(
                        new InvitationConflict({
                            reason: 'INVITATION_EXPIRED: this invitation has expired.',
                        })
                    )
                }
                return yield* Effect.fail(
                    new InvitationConflict({
                        reason: 'INVITATION_ALREADY_USED: this invitation has already been accepted or revoked.',
                    })
                )
            }

            yield* events.emitEffect(
                'projectCollaboratorInvited',
                { projectId: invitation.projectId },
                {
                    projectId: invitation.projectId,
                    userId: requesterId,
                    role: invitation.role,
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordActivityQuiet({
                kind: 'member_added',
                projectId: invitation.projectId,
                actorId: requesterId,
                detail: `${invitation.email} joined as ${invitation.role}`,
                metadata: { userId: requesterId, role: invitation.role },
            })

            return {
                projectId: project.id,
                projectName: project.name,
                role: invitation.role,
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
     * What a hand-over to this member would do, without creating anything.
     * Read access suffices to VIEW the preview: a non-owner member gets
     * `canTransfer: false` with `NOT_OWNER` instead of a thrown refusal,
     * while a non-member is refused by the access guard (403).
     */
    previewTransfer(
        projectId: string,
        requesterId: string,
        targetUserId: string
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'read'
            )
            const projects = yield* ProjectStore
            const target = yield* projects.findCollaboratorByUserAndProject(
                targetUserId,
                projectId
            )
            const targetRole: ProjectRole | null =
                target?.role ??
                (targetUserId === project.ownerId ? 'owner' : null)
            const pending = yield* livePendingTransferOffer(
                projects,
                projectId,
                requesterId
            )
            const plan = yield* projects.findPlanForProject(projectId)
            const collaboratorCount =
                yield* projects.countCollaborators(projectId)
            return buildTransferPreview({
                project,
                requesterId,
                targetUserId,
                targetRole,
                pendingOffer: pending !== null,
                collaboratorCount,
                seatsLimit:
                    plan?.entitlements.seats ??
                    projectPlanById(DEFAULT_PROJECT_PLAN_ID).entitlements.seats,
            })
        })
    }

    /**
     * Propose a hand-over (owner-only): recompute the preview and throw its
     * typed refusal when it cannot proceed, else persist ONE pending offer
     * with the preview frozen on it for 7 days. Ownership does not move
     * here — it moves when the target accepts. The optional `note` is
     * accepted for contract compatibility; the offer row has no note column
     * and the frozen preview is exactly what `previewTransfer` computed.
     */
    offerTransfer(
        projectId: string,
        requesterId: string,
        targetUserId: string,
        _note?: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const preview = yield* this.previewTransfer(
                projectId,
                requesterId,
                targetUserId
            )
            if (!preview.canTransfer && preview.refusal) {
                return yield* Effect.fail(
                    transferRefusalError(projectId, preview.refusal)
                )
            }
            const projects = yield* ProjectStore
            return yield* projects.createTransferOffer({
                projectId,
                fromUserId: requesterId,
                toUserId: targetUserId,
                preview,
                expiresAt: new Date(Date.now() + TRANSFER_TTL_MS),
            })
        })
    }

    /**
     * Back-compat alias for the old immediate hand-over name: it now
     * proposes an offer (and returns it) instead of moving ownership.
     */
    transferOwnership(
        projectId: string,
        requesterId: string,
        targetUserId: string
    ) {
        return this.offerTransfer(projectId, requesterId, targetUserId)
    }

    /** The project's live pending offer, if any (read access; lazily expires a stale row). */
    getTransferOffer(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            const projects = yield* ProjectStore
            const offer = yield* livePendingTransferOffer(
                projects,
                projectId,
                requesterId
            )
            return { offer }
        })
    }

    /**
     * The TARGET accepts: the store re-proves every preview condition under
     * lock and moves `ownerId` + both membership rows in the same
     * transaction as the offer stamp and the `project.ownerTransferred`
     * outbox row. The previous owner keeps a `maintainer` membership.
     */
    acceptTransfer(transferId: string, requesterId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            const events = yield* ProjectEventService
            const outcome = yield* projects.acceptTransferOffer(
                transferId,
                requesterId
            )
            if (!outcome.ok) {
                if (outcome.reason === 'missing') {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TransferOffer',
                            id: transferId,
                        })
                    )
                }
                if (outcome.reason === 'not_target') {
                    return yield* Effect.fail(
                        new TransferForbidden({
                            reason: 'TRANSFER_FORBIDDEN: only the offer target can accept this transfer.',
                        })
                    )
                }
                if (outcome.reason === 'not_pending') {
                    return yield* Effect.fail(
                        new TransferConflict({
                            reason: 'TRANSFER_OFFER_NOT_PENDING: this transfer offer is no longer pending.',
                        })
                    )
                }
                if (outcome.reason === 'expired') {
                    return yield* Effect.fail(
                        new TransferConflict({
                            reason: 'TRANSFER_EXPIRED: this transfer offer has expired.',
                        })
                    )
                }
                if (outcome.reason === 'owner_changed') {
                    return yield* Effect.fail(
                        new TransferConflict({
                            reason: 'TRANSFER_OWNER_CHANGED: the project owner has changed since this offer was made.',
                        })
                    )
                }
                if (outcome.reason === 'archived') {
                    return yield* Effect.fail(
                        new ProjectArchived({
                            projectId: outcome.projectId,
                        })
                    )
                }
                return yield* Effect.fail(
                    new TransferConflict({
                        reason: 'TRANSFER_TARGET_ROLE_TOO_LOW: the target must still be at least a maintainer to take ownership.',
                    })
                )
            }

            yield* events.emitEffect(
                'projectOwnershipTransferred',
                { projectId: outcome.projectId },
                {
                    projectId: outcome.projectId,
                    previousOwnerId: outcome.previousOwnerId,
                    ownerId: outcome.ownerId,
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordActivityQuiet({
                kind: 'ownership_transferred',
                projectId: outcome.projectId,
                actorId: requesterId,
                detail: 'Project ownership transferred',
                metadata: {
                    previousOwnerId: outcome.previousOwnerId,
                    ownerId: outcome.ownerId,
                },
            })
            return {
                projectId: outcome.projectId,
                previousOwnerId: outcome.previousOwnerId,
                ownerId: outcome.ownerId,
            }
        })
    }

    /** The TARGET declines a pending offer; ownership stays put. */
    declineTransfer(transferId: string, requesterId: string) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            const offer = yield* projects.findTransferOfferById(transferId)
            if (!offer) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'TransferOffer',
                        id: transferId,
                    })
                )
            }
            if (requesterId !== offer.toUserId) {
                return yield* Effect.fail(
                    new TransferForbidden({
                        reason: 'TRANSFER_FORBIDDEN: only the offer target can decline this transfer.',
                    })
                )
            }
            if (offer.status !== 'pending') {
                return yield* Effect.fail(
                    new TransferConflict({
                        reason: 'TRANSFER_OFFER_NOT_PENDING: this transfer offer is no longer pending.',
                    })
                )
            }
            if (new Date(offer.expiresAt).getTime() <= Date.now()) {
                yield* projects.resolveTransferOffer(
                    transferId,
                    'expired',
                    requesterId
                )
                return yield* Effect.fail(
                    new TransferConflict({
                        reason: 'TRANSFER_EXPIRED: this transfer offer has expired.',
                    })
                )
            }
            const resolved = yield* projects.resolveTransferOffer(
                transferId,
                'declined',
                requesterId
            )
            if (!resolved) {
                return yield* Effect.fail(
                    new TransferConflict({
                        reason: 'TRANSFER_OFFER_NOT_PENDING: this transfer offer is no longer pending.',
                    })
                )
            }
            return { success: true as const, message: 'Transfer declined.' }
        })
    }

    /** The OWNER cancels the project's pending offer (404 when none is live). */
    cancelTransfer(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'admin'
            )
            if (project.ownerId !== requesterId) {
                return yield* Effect.fail(
                    new TransferForbidden({
                        reason: TRANSFER_REFUSAL_MESSAGES.NOT_OWNER,
                    })
                )
            }
            const projects = yield* ProjectStore
            const offer = yield* livePendingTransferOffer(
                projects,
                projectId,
                requesterId
            )
            if (!offer) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'TransferOffer',
                        id: projectId,
                    })
                )
            }
            const resolved = yield* projects.resolveTransferOffer(
                offer.id,
                'cancelled',
                requesterId
            )
            if (!resolved) {
                return yield* Effect.fail(
                    new TransferConflict({
                        reason: 'TRANSFER_OFFER_NOT_PENDING: this transfer offer is no longer pending.',
                    })
                )
            }
            return { success: true as const, message: 'Transfer cancelled.' }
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
            networkConfig?: unknown
            deploymentConfig?: unknown
            resourceLimits?: unknown
            previewSettings?: unknown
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
                networkConfig:
                    data.networkConfig as EnvironmentCreateInput['networkConfig'],
                deploymentConfig:
                    data.deploymentConfig as EnvironmentCreateInput['deploymentConfig'],
                resourceLimits:
                    data.resourceLimits as EnvironmentCreateInput['resourceLimits'],
                previewSettings:
                    data.previewSettings as EnvironmentCreateInput['previewSettings'],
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
                networkConfig: source.networkConfig,
                deploymentConfig: source.deploymentConfig,
                resourceLimits: source.resourceLimits,
                previewSettings: source.previewSettings,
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
