import type {
    projectRoleSchema,
    ProjectPlan,
} from '@deployer/contracts-entities'
import type { platformPlans } from '@deployer/schema/global/platform/app-config'
import type {
    projectCollaborators,
    projects,
} from '@deployer/schema/global/project/deployment'
import type {
    environments,
    variableTemplates,
} from '@deployer/schema/global/project/environment'
import type { projectInvitations } from '@deployer/schema/global/project/invitation'
import type { projectTransferOffers } from '@deployer/schema/global/project/transfer-offer'
import type { deployments } from '@deployer/schema/global/runtime/deployment'

import type { z } from 'zod/v4'

// ---------------------------------------------------------------------------
// Row types (derived from Drizzle schema)
// ---------------------------------------------------------------------------

export type ProjectRow = typeof projects.$inferSelect
export type PlanRow = typeof platformPlans.$inferSelect
export type CollaboratorRow = typeof projectCollaborators.$inferSelect
export type EnvironmentRow = typeof environments.$inferSelect
export type TemplateRow = typeof variableTemplates.$inferSelect
export type InvitationRow = typeof projectInvitations.$inferSelect
export type TransferOfferRow = typeof projectTransferOffers.$inferSelect

/** The canonical project role, derived from the contract. */
export type ProjectRole = z.infer<typeof projectRoleSchema>

/**
 * The list/overview projection: per-project aggregates computed in SQL.
 *
 * `members` counts the owner too — the owner is a property of the project row,
 * not a collaborator record, so `collaborators + 1` is the team table's row
 * count and never under-reports it.
 */
export interface ProjectStats {
    _count: {
        services: number
        environments: number
        members: number
    }
    latestDeployment: {
        id: string
        status: (typeof deployments.$inferSelect)['status']
        createdAt: string
    } | null
    /** The plan row joined in the stats read. */
    plan: ProjectPlan
    /** Calendar-month and live deployment counters the entitlement gates compare. */
    usage: {
        deploymentsThisMonth: number
        liveDeployments: number
    }
}

// ---------------------------------------------------------------------------
// Input types (derived from the Drizzle schema)
// ---------------------------------------------------------------------------

export type ProjectCreateInput = Pick<ProjectRow, 'name' | 'ownerId'> & {
    /** Optional so internal callers keep the column default; the service always names a plan. */
    planId?: ProjectRow['planId']
    description?: string | null
    baseDomain?: string | null
    network?: ProjectRow['network']
    settings?: ProjectRow['settings']
}

export type ProjectUpdateInput = Partial<
    Pick<
        ProjectRow,
        | 'name'
        | 'description'
        | 'baseDomain'
        | 'network'
        | 'planId'
        | 'settings'
        | 'metadata'
    >
> & {
    /** `null` restores; any string archives. Stored in the `metadata` JSONB. */
    archivedAt?: string | null
}

export type CollaboratorCreateInput = {
    projectId: string
    userId: string
    role: ProjectRole
    permissions?: CollaboratorRow['permissions']
    invitedBy: string
}

export type CollaboratorUpdateInput = Partial<{
    role: ProjectRole
    permissions: CollaboratorRow['permissions']
}>

/** A minted copy-link invitation: only the token HASH is stored, never the token. */
export type InvitationCreateInput = {
    projectId: string
    email: string
    role: ProjectRole
    permissions?: InvitationRow['permissions']
    tokenHash: string
    invitedBy: string
    expiresAt: Date
}

/** A proposed ownership hand-over with the preview frozen on the row. */
export type TransferOfferCreateInput = {
    projectId: string
    fromUserId: string
    toUserId: string
    preview: Record<string, unknown>
    expiresAt: Date
}

export type EnvironmentCreateInput = {
    projectId: string
    name: string
    /** The primitive KIND: stable | preview | ephemeral. */
    kind: 'stable' | 'preview' | 'ephemeral'
    /**
     * Legacy built-in name (back-compat). REQUIRED so the writer never invents
     * one: the caller maps the environment's name/kind to it explicitly.
     */
    type: 'production' | 'staging' | 'preview' | 'development'
    /** Per-env rules (profiles, autoDeploy, strategy…). */
    rules?: EnvironmentRow['rules']
    /** Trigger for preview/ephemeral envs. */
    trigger?: EnvironmentRow['trigger']
    description?: string | null
    domainConfig?: EnvironmentRow['domainConfig']
    networkConfig?: EnvironmentRow['networkConfig']
    deploymentConfig?: EnvironmentRow['deploymentConfig']
    resourceLimits?: EnvironmentRow['resourceLimits']
    previewSettings?: EnvironmentRow['previewSettings']
    metadata?: EnvironmentRow['metadata']
    /** Require an approval before a deploy into this environment. */
    requireApproval?: boolean
    createdBy: string
}

export type EnvironmentUpdateInput = Partial<{
    name: string
    kind: 'stable' | 'preview' | 'ephemeral'
    type: 'production' | 'staging' | 'preview' | 'development'
    rules: EnvironmentRow['rules']
    trigger: EnvironmentRow['trigger']
    description: string | null
    isActive: boolean
    /** E03: the derived status column; pause writes `inactive`, resume restores. */
    status: EnvironmentRow['status']
    /** E03 pause stamp (see `environments.paused_at` in the schema). */
    pausedAt: Date | null
    pausedBy: string | null
    /**
     * The pre-pause `status` (`environments.paused_status`, the
     * `environment_status` enum). Spelled out rather than indexed off the
     * row until the schema dist types are rebuilt with the 0215 columns.
     */
    pausedStatus:
        'healthy' | 'updating' | 'error' | 'pending' | 'inactive' | null
    requireApproval: boolean
    domainConfig: EnvironmentRow['domainConfig']
    networkConfig: EnvironmentRow['networkConfig']
    deploymentConfig: EnvironmentRow['deploymentConfig']
    resourceLimits: EnvironmentRow['resourceLimits']
    previewSettings: EnvironmentRow['previewSettings']
    metadata: EnvironmentRow['metadata']
}>

export type TemplateCreateInput = {
    name: string
    description?: string | null
    variables?: TemplateRow['variables']
    /** The owning project (PROJ-008). Absent/null writes a global template. */
    projectId?: string | null
    createdBy: string
}

export type TemplateUpdateInput = Partial<{
    name: string
    description: string | null
    variables: TemplateRow['variables']
}>
