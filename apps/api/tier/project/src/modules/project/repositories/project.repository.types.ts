import type { projectRoleSchema } from '@deployer/contracts-entities'
import type {
    projectCollaborators,
    projects,
} from '@deployer/nest-schema/global/project/deployment'
import type {
    environments,
    environmentVariables,
    variableTemplates,
} from '@deployer/nest-schema/global/project/environment'
import type { deployments } from '@deployer/nest-schema/global/runtime/deployment'

import type { z } from 'zod/v4'

// ---------------------------------------------------------------------------
// Row types (derived from Drizzle schema)
// ---------------------------------------------------------------------------

export type ProjectRow = typeof projects.$inferSelect
export type CollaboratorRow = typeof projectCollaborators.$inferSelect
export type EnvironmentRow = typeof environments.$inferSelect
export type EnvironmentVariableRow = typeof environmentVariables.$inferSelect
export type TemplateRow = typeof variableTemplates.$inferSelect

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
}

// ---------------------------------------------------------------------------
// Input types (derived from the Drizzle schema)
// ---------------------------------------------------------------------------

export type ProjectCreateInput = Pick<ProjectRow, 'name' | 'ownerId'> & {
    description?: string | null
    baseDomain?: string | null
    network?: ProjectRow['network']
    settings?: ProjectRow['settings']
}

export type ProjectUpdateInput = Partial<
    Pick<
        ProjectRow,
        'name' | 'description' | 'baseDomain' | 'network' | 'settings'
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

export type EnvironmentCreateInput = {
    projectId: string
    name: string
    /** The primitive KIND: stable | preview | ephemeral. */
    kind: 'stable' | 'preview' | 'ephemeral'
    /** Legacy built-in name (back-compat), e.g. development for custom envs. */
    type?: 'production' | 'staging' | 'preview' | 'development'
    /** Per-env rules (profiles, autoDeploy, strategy…). */
    rules?: EnvironmentRow['rules']
    /** Trigger for preview/ephemeral envs. */
    trigger?: EnvironmentRow['trigger']
    description?: string | null
    domainConfig?: EnvironmentRow['domainConfig']
    deploymentConfig?: EnvironmentRow['deploymentConfig']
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
    requireApproval: boolean
    domainConfig: EnvironmentRow['domainConfig']
    deploymentConfig: EnvironmentRow['deploymentConfig']
    metadata: EnvironmentRow['metadata']
}>

export type EnvironmentVariableCreateInput = {
    environmentId: string
    key: string
    value: string
    isSecret: boolean
    description?: string | null
    category?: string | null
    createdBy: string
}

export type EnvironmentVariableUpdateInput = Partial<{
    key: string
    value: string
    isSecret: boolean
    description: string | null
    category: string | null
}>

export type TemplateCreateInput = {
    name: string
    description?: string | null
    variables?: TemplateRow['variables']
    createdBy: string
}

export type TemplateUpdateInput = Partial<{
    name: string
    description: string | null
    variables: TemplateRow['variables']
}>
