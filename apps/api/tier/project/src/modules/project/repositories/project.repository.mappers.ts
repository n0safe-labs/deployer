import {
    environmentRulesSchema,
    projectNetworkConfigSchema,
    projectPlanIdSchema,
    projectPlanSchema,
    type ProjectPlan,
} from '@deployer/contracts-entities'

import type { ProjectInvitation } from '@deployer/project-contracts/modules/project/collaborators/invitation.schema'
import type {
    ProjectTransferOffer,
    ProjectTransferPreview,
} from '@deployer/project-contracts/modules/project/collaborators/transfer.schema'

import type {
    CollaboratorRow,
    EnvironmentRow,
    InvitationRow,
    PlanRow,
    ProjectRole,
    ProjectRow,
    TemplateRow,
    TransferOfferRow,
} from './project.repository.types'

/**
 * Map legacy DB role names to the canonical project roles (SSOT:
 * `PROJECT_ROLES` from `@deployer/auth` → `projectRoleSchema`). The DB enum now
 * stores canonical names; the map preserves any legacy (`admin`, `developer`)
 * rows and guarantees the result is a canonical `ProjectRole`.
 */
const LEGACY_TO_CANONICAL_ROLE: Partial<
    Record<CollaboratorRow['role'], ProjectRole>
> = {
    admin: 'maintainer',
    developer: 'deployer',
    owner: 'owner',
    maintainer: 'maintainer',
    deployer: 'deployer',
    viewer: 'member',
}

/** DB project row → the entity shape (dates as ISO strings, network defaults filled). */
export function transformProject(row: ProjectRow) {
    const planId = projectPlanIdSchema.safeParse(row.planId)
    return {
        ...row,
        // The DB column is text (an operator can add a plan row), but the read
        // model is the known plan vocabulary; an unknown id falls back to free
        // rather than widening the type or failing a list.
        planId: planId.success ? planId.data : 'free',
        // Fill per-project network defaults (DB null → entity requires the
        // full network object).
        network: row.network
            ? projectNetworkConfigSchema.safeParse(row.network).success
                ? row.network
                : projectNetworkConfigSchema.parse({})
            : null,
        // Archive state has no column: it lives in the `metadata` JSONB.
        archivedAt: row.metadata?.archivedAt ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/** DB plan row → the contract plan shape. */
export function transformPlan(row: PlanRow): ProjectPlan {
    return projectPlanSchema.parse({
        id: row.id,
        name: row.name,
        description: row.description ?? null,
        entitlements: {
            seats: row.seats,
            projects: row.projects,
            services: row.services,
            concurrency: row.concurrency,
            deploysPerMonth: row.deploysPerMonth,
            storageBytes: row.storageBytes,
        },
    })
}

export function transformCollaborator(row: CollaboratorRow) {
    // ── THE FALLBACK WAS A TYPE HOLE *AND* A DATA BUG ──────────────────────
    // This used to be `LEGACY_TO_CANONICAL_ROLE[row.role] ?? (row.role)`. For an
    // unmapped legacy value (`admin`, `developer`) that returned the RAW legacy
    // string, so the mapped type widened to `string` — which is why every caller
    // expecting `ProjectRole` failed — and, at runtime, a caller could receive a role
    // the rest of the platform does not recognise.
    //
    // Every member of the legacy enum IS mapped above, so the fallback is unreachable
    // for a well-formed row. `viewer` is the safe landing place: it is the column's own
    // default and the least-privileged role, so an unexpected value fails closed.
    const role: ProjectRole = LEGACY_TO_CANONICAL_ROLE[row.role] ?? 'member'
    return {
        ...row,
        role,
        invitedAt: row.invitedAt.toISOString(),
        acceptedAt: row.acceptedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function transformEnvironment(row: EnvironmentRow) {
    return {
        ...row,
        projectId: row.projectId,
        // Fill per-env rule defaults (the DB may store null → entity requires
        // the full rules object). `parse` yields a guaranteed EnvironmentRules
        // (defaults filled), so the returned `rules` is never null.
        rules: environmentRulesSchema.parse(row.rules ?? undefined),
        // No column: the approval gate lives in the `metadata` JSONB.
        requireApproval: row.metadata?.requireApproval ?? false,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * Invitation lifecycle from the row's three facts, in precedence order:
 * accepted, then revoked, then expired past `expiresAt`, else pending.
 */
export function invitationStatus(
    row: Pick<InvitationRow, 'acceptedAt' | 'revokedAt' | 'expiresAt'>,
    now: Date = new Date()
): ProjectInvitation['status'] {
    if (row.acceptedAt) return 'accepted'
    if (row.revokedAt) return 'revoked'
    if (row.expiresAt.getTime() <= now.getTime()) return 'expired'
    return 'pending'
}

/** DB invitation row → the listed wire shape (never carries the token or its hash). */
export function transformInvitation(row: InvitationRow): ProjectInvitation {
    const role: ProjectRole = LEGACY_TO_CANONICAL_ROLE[row.role] ?? 'member'
    return {
        id: row.id,
        projectId: row.projectId,
        email: row.email,
        // Ownership is transferred, never invited, so a stored `owner` row
        // cannot exist (DB check); the cast is the assignable-only wire type.
        role: role as ProjectInvitation['role'],
        permissions: row.permissions ?? null,
        invitedBy: row.invitedBy,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        status: invitationStatus(row),
        acceptedAt: row.acceptedAt?.toISOString() ?? null,
        revokedAt: row.revokedAt?.toISOString() ?? null,
    }
}

/** DB transfer-offer row → the wire shape, preview exactly as frozen at proposal time. */
export function transformTransferOffer(
    row: TransferOfferRow
): ProjectTransferOffer {
    return {
        id: row.id,
        projectId: row.projectId,
        fromUserId: row.fromUserId,
        toUserId: row.toUserId,
        status: row.status,
        preview: row.preview as unknown as ProjectTransferPreview,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
    }
}

export function transformTemplate(row: TemplateRow) {
    return {
        ...row,
        variables: (row.variables ?? []).map((v) => ({
            key: v.key,
            template: v.template,
            description: v.description ?? null,
            category: v.category ?? null,
            required: v.required ?? false,
            defaultValue: v.defaultValue ?? null,
        })),
        lastUsed: row.lastUsed?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}
