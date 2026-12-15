/**
 * GENERATED FILE - DO NOT EDIT BY HAND.
 *
 * Regenerate with `bun run sdk:generate` (packages/sdk/scripts/generate-sdk.ts).
 * Source document: apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json (fnv1a64:bf5ab06346d0f948).
 * Operations generated: 961.
 * Refused operations (generator refused these; see report):
 * - uploads.create (POST /uploads/archives): uploads.create (POST /uploads/archives) has no application/json request body schema (content types: multipart/form-data)
 */

export type Schema0 =
    | {
          all: Schema0[]
      }
    | {
          any: Schema0[]
      }
    | {
          not: Schema0
      }
    | {
          key: string
          op: 'set' | 'unset'
          scope: 'self' | 'ancestors' | 'descendants'
      }
    | {
          key: string
          op: 'eq' | 'ne'
          scope: 'self' | 'ancestors' | 'descendants'
          value: string | number | boolean | string[] | Record<string, string>
      }
    | {
          key: string
          op: 'in'
          scope: 'self' | 'ancestors' | 'descendants'
          values: string[]
      }
    | {
          kind?: 'production' | 'staging' | 'development' | 'custom'
          op: 'has-environment'
      }
    | {
          op: 'is-group'
          value: boolean
      }
    | {
          op: 'has-provider'
          provider:
              | 'dns'
              | 'registry'
              | 'git'
              | 'secrets'
              | 'notification'
              | 'certificate'
      }

export interface Schema02 {
    children?: Schema02[]
    dependencies: {
        createdAt: string
        dependsOnService: {
            id: string
            name: string
            type: string
        }
        dependsOnServiceId: string
        id: string
        isRequired: boolean
        serviceId: string
        targetConfig: {
            environment: string | null
            lifecycle: 'destroy' | 'keep'
            link: Record<string, string>
            mode: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
            seed: 'none' | 'schema' | 'latest-backup'
        }
    }[]
    serviceId: string
    serviceName: string
    serviceType: string
}

export interface Schema03 {
    _and?: Schema03[]
    _or?: Schema03[]
    engine?:
        | {
              operator: 'eq'
              value: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
          }
        | {
              operator: 'ne'
              value: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
          }
        | {
              operator: 'in'
              value: ('postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis')[]
          }
        | {
              operator: 'notIn'
              value: ('postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis')[]
          }
    name?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'like'
              value: string
          }
        | {
              operator: 'ilike'
              value: string
          }
    projectId?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'ne'
              value: string
          }
        | {
              operator: 'in'
              value: string[]
          }
        | {
              operator: 'notIn'
              value: string[]
          }
    status?:
        | {
              operator: 'eq'
              value:
                  'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
          }
        | {
              operator: 'ne'
              value:
                  'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
          }
        | {
              operator: 'in'
              value: (
                  'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
              )[]
          }
        | {
              operator: 'notIn'
              value: (
                  'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
              )[]
          }
}

export interface Schema04 {
    _and?: Schema04[]
    _or?: Schema04[]
    createdAt?:
        | {
              operator: 'gt'
              value: string
          }
        | {
              operator: 'gte'
              value: string
          }
        | {
              operator: 'lt'
              value: string
          }
        | {
              operator: 'lte'
              value: string
          }
        | {
              operator: 'between'
              value: [string, string, ...unknown[]]
          }
    id?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'ne'
              value: string
          }
        | {
              operator: 'in'
              value: string[]
          }
        | {
              operator: 'notIn'
              value: string[]
          }
    isSystem?:
        | {
              operator: 'eq'
              value: boolean
          }
        | {
              operator: 'ne'
              value: boolean
          }
    key?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'like'
              value: string
          }
        | {
              operator: 'ilike'
              value: string
          }
    kind?:
        | {
              operator: 'eq'
              value:
                  | 'provider'
                  | 'build'
                  | 'deploy'
                  | 'route'
                  | 'preview'
                  | 'dependency'
                  | 'app'
                  | 'database'
          }
        | {
              operator: 'ne'
              value:
                  | 'provider'
                  | 'build'
                  | 'deploy'
                  | 'route'
                  | 'preview'
                  | 'dependency'
                  | 'app'
                  | 'database'
          }
        | {
              operator: 'in'
              value: (
                  | 'provider'
                  | 'build'
                  | 'deploy'
                  | 'route'
                  | 'preview'
                  | 'dependency'
                  | 'app'
                  | 'database'
              )[]
          }
        | {
              operator: 'notIn'
              value: (
                  | 'provider'
                  | 'build'
                  | 'deploy'
                  | 'route'
                  | 'preview'
                  | 'dependency'
                  | 'app'
                  | 'database'
              )[]
          }
    name?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'like'
              value: string
          }
        | {
              operator: 'ilike'
              value: string
          }
    scope?:
        | {
              operator: 'eq'
              value: 'global' | 'provider' | 'project' | 'environment' | 'run'
          }
        | {
              operator: 'ne'
              value: 'global' | 'provider' | 'project' | 'environment' | 'run'
          }
        | {
              operator: 'in'
              value: (
                  'global' | 'provider' | 'project' | 'environment' | 'run'
              )[]
          }
        | {
              operator: 'notIn'
              value: (
                  'global' | 'provider' | 'project' | 'environment' | 'run'
              )[]
          }
    status?:
        | {
              operator: 'eq'
              value: 'draft' | 'active' | 'deprecated' | 'archived'
          }
        | {
              operator: 'ne'
              value: 'draft' | 'active' | 'deprecated' | 'archived'
          }
        | {
              operator: 'in'
              value: ('draft' | 'active' | 'deprecated' | 'archived')[]
          }
        | {
              operator: 'notIn'
              value: ('draft' | 'active' | 'deprecated' | 'archived')[]
          }
    updatedAt?:
        | {
              operator: 'gt'
              value: string
          }
        | {
              operator: 'gte'
              value: string
          }
        | {
              operator: 'lt'
              value: string
          }
        | {
              operator: 'lte'
              value: string
          }
        | {
              operator: 'between'
              value: [string, string, ...unknown[]]
          }
    version?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'like'
              value: string
          }
}

export interface Schema0Input {
    _and?: Schema0Input[]
    _or?: Schema0Input[]
    id?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'in'
              value: string[]
          }
    isActive?: {
        operator: 'eq'
        value: boolean
    }
    name?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'like'
              value: string
          }
        | {
              operator: 'ilike'
              value: string
          }
    parentId?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'isNull'
              value: boolean
          }
    projectId?:
        | {
              operator: 'eq'
              value: string
          }
        | {
              operator: 'in'
              value: string[]
          }
    type?: {
        operator: 'eq'
        value:
            | 'application'
            | 'compose'
            | 'sub-services'
            | 'database'
            | 'static'
            | 'worker'
            | 'kubernetes'
            | 'nomad'
    }
}

export type Schema0Output =
    | null
    | boolean
    | number
    | string
    | Schema0Output[]
    | { [key: string]: Schema0Output }

export interface StandardDomainErrorData {
    code: string
    correlationId?: string
    message: string
    orpcCode: string
    statusCode: number
}

export type StandardError400 =
    | {
          code: 'BAD_REQUEST'
          data: StandardDomainErrorData
          defined: true
          message: string
      }
    | {
          code: string
          data?: unknown
          defined: false
          message: string
      }

export type StandardError401 =
    | {
          code: 'UNAUTHORIZED'
          data: StandardDomainErrorData
          defined: true
          message: string
      }
    | {
          code: string
          data?: unknown
          defined: false
          message: string
      }

export type StandardError403 =
    | {
          code: 'FORBIDDEN'
          data: StandardDomainErrorData
          defined: true
          message: string
      }
    | {
          code: string
          data?: unknown
          defined: false
          message: string
      }

export type StandardError404 =
    | {
          code: 'NOT_FOUND'
          data: StandardDomainErrorData
          defined: true
          message: string
      }
    | {
          code: string
          data?: unknown
          defined: false
          message: string
      }

export type StandardError409 =
    | {
          code: 'CONFLICT'
          data: StandardDomainErrorData
          defined: true
          message: string
      }
    | {
          code: string
          data?: unknown
          defined: false
          message: string
      }

export type StandardError424 =
    | {
          code: 'FAILED_DEPENDENCY'
          data: StandardDomainErrorData
          defined: true
          message: string
      }
    | {
          code: string
          data?: unknown
          defined: false
          message: string
      }

export type StandardError502 =
    | {
          code: 'BAD_GATEWAY'
          data: StandardDomainErrorData
          defined: true
          message: string
      }
    | {
          code: string
          data?: unknown
          defined: false
          message: string
      }

export interface AccessAuditExportRequest {
    query?: {
        action?: string
        actorId?: string
        targetId?: string
    }
}

export type AccessAuditExportResponse = {
    csv: string
    rows: number
    truncated: boolean
}

export interface AccessAuditListRequest {
    query?: {
        action?: string
        actorId?: string
        beforeId?: number
        limit?: number
        targetId?: string
    }
}

export type AccessAuditListResponse = {
    hasMore: boolean
    items: {
        action: string
        actor: {
            id: string | null
            kind: 'user' | 'mesh-member' | 'system' | 'none'
            label: string
        }
        createdAt: string
        detail: {
            key: string
            redacted: boolean
            value: string | null
        }[]
        id: number
        ip: string | null
        result: 'success' | 'refused'
        sentence: string
        targetId: string | null
        userAgent: string | null
    }[]
    nextBeforeId: number | null
}

export interface AccessDecisionLogRequest {
    query?: {
        limit?: number
    }
}

export type AccessDecisionLogResponse = {
    bounded: number
    items: {
        action: string
        actorId: string
        actorKind: string
        actorRole: string | null
        at: string
        correlationId: string | null
        decision: 'allow' | 'deny'
        enforced: boolean
        id: number
        mode: 'shadow' | 'enforce'
        permission: string
        reason: string
        resource: string
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId: string | null
        undeclared: boolean
        wouldStatus: number
    }[]
}

export interface AccessEffectiveRequest {
    query: {
        permission?: string
        requestEnvironmentKind?: string
        requestIp?: string
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId?: string
        subjectId: string
    }
}

export type AccessEffectiveResponse = {
    allowed: boolean | null
    builtIn: string[]
    custom: string[]
    decisions: {
        allowed: boolean
        conditionRefusal:
            | 'missing-request-fact'
            | 'unknown-condition'
            | 'condition-not-met'
            | null
        conditions: string[]
        expiresAt: string | null
        grantId: string | null
        permission: string
        reason: string
    }[]
    denied: string[]
    grants: {
        condition: {
            kind: 'owner' | 'environment' | 'time' | 'ip' | 'unknown'
            summary: string
        } | null
        effect: 'allow' | 'deny'
        expiresAt: string | null
        id: string
        inherited: boolean
        notBefore: string | null
        permissions: string[]
        role: string | null
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId: string | null
        source: 'built-in' | 'role' | 'direct' | 'group'
    }[]
    permission: string | null
    permissions: string[]
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    scopeId: string | null
    sources: string[]
    subjectId: string
    unattributed: {
        detail: string
        permissions: string[]
        source: 'group' | 'undeclared' | 'unresolved-role'
    }[]
}

export interface AccessInvitationsAcceptRequest {
    body: {
        name: string
        password: string
        token: string
    }
}

export type AccessInvitationsAcceptResponse = {
    ok: true
    redirectTo: string
}

export interface AccessInvitationsCreateRequest {
    body: {
        email: string
        role: string
    }
}

export type AccessInvitationsCreateResponse = {
    emailDelivered: boolean
    emailReason: string | null
    invitation: {
        createdAt: string
        email: string
        emailDelivered: boolean | null
        expiresAt: string
        id: string
        invitedBy: string | null
        revokedAt: string | null
        role: string
        roleLabel: string
        status: 'pending' | 'used' | 'expired' | 'revoked'
        usedAt: string | null
    }
    token: string
}

export type AccessInvitationsListResponse = {
    grantableRoles: {
        label: string
        name: string
        rank: number
    }[]
    items: {
        createdAt: string
        email: string
        emailDelivered: boolean | null
        expiresAt: string
        id: string
        invitedBy: string | null
        revokedAt: string | null
        role: string
        roleLabel: string
        status: 'pending' | 'used' | 'expired' | 'revoked'
        usedAt: string | null
    }[]
    notChecked: (
        | 'accounts'
        | 'roles'
        | 'invitations'
        | 'stepUp'
        | 'sessions'
        | 'security'
        | 'history'
        | 'projects'
        | 'environments'
        | 'nodes'
    )[]
    ttlHours: number
}

export interface AccessInvitationsPreviewRequest {
    params: {
        token: string
    }
}

export type AccessInvitationsPreviewResponse = {
    email: string
    expiresAt: string
    invitedBy: string | null
    role: string
    roleLabel: string
    state: 'pending' | 'expired' | 'used' | 'revoked'
}

export interface AccessInvitationsRevokeRequest {
    params: {
        id: string
    }
}

export type AccessInvitationsRevokeResponse = {
    revoked: true
}

export interface AccessKeysCreateRequest {
    body: {
        expiresInDays: number
        name: string
        role: string
        scope:
            | {
                  type: 'platform'
              }
            | {
                  projectId: string
                  type: 'project'
              }
            | {
                  environmentId: string
                  projectId: string
                  type: 'environment'
              }
    }
}

export type AccessKeysCreateResponse = {
    apiKey: {
        createdAt: string
        expiresAt: string | null
        id: string
        lastUsedAt: string | null
        name: string
        permissions: string[]
        prefix: string | null
        revokedAt: string | null
        role: string
        roleLabel: string
        rotatedFromId: string | null
        rotatedToId: string | null
        rotationEndsAt: string | null
        scope: {
            environmentId: string | null
            environmentName: string | null
            projectId: string | null
            projectName: string | null
            type: 'platform' | 'project' | 'environment'
        }
        state: 'active' | 'expired' | 'disabled'
    }
    key: string
}

export type AccessKeysListResponse = {
    grantableRoles: {
        label: string
        name: string
        rank: number
    }[]
    items: {
        createdAt: string
        expiresAt: string | null
        id: string
        lastUsedAt: string | null
        name: string
        permissions: string[]
        prefix: string | null
        revokedAt: string | null
        role: string
        roleLabel: string
        rotatedFromId: string | null
        rotatedToId: string | null
        rotationEndsAt: string | null
        scope: {
            environmentId: string | null
            environmentName: string | null
            projectId: string | null
            projectName: string | null
            type: 'platform' | 'project' | 'environment'
        }
        state: 'active' | 'expired' | 'disabled'
    }[]
    maxExpiryDays: number
    notChecked: (
        | 'accounts'
        | 'roles'
        | 'invitations'
        | 'stepUp'
        | 'sessions'
        | 'security'
        | 'history'
        | 'projects'
        | 'environments'
        | 'nodes'
    )[]
}

export interface AccessKeysRenameRequest {
    params: {
        id: string
    }
    body: {
        name: string
    }
}

export type AccessKeysRenameResponse = {
    createdAt: string
    expiresAt: string | null
    id: string
    lastUsedAt: string | null
    name: string
    permissions: string[]
    prefix: string | null
    revokedAt: string | null
    role: string
    roleLabel: string
    rotatedFromId: string | null
    rotatedToId: string | null
    rotationEndsAt: string | null
    scope: {
        environmentId: string | null
        environmentName: string | null
        projectId: string | null
        projectName: string | null
        type: 'platform' | 'project' | 'environment'
    }
    state: 'active' | 'expired' | 'disabled'
}

export interface AccessKeysRevokeRequest {
    params: {
        id: string
    }
}

export type AccessKeysRevokeResponse = {
    revoked: true
}

export interface AccessKeysRotateRequest {
    params: {
        id: string
    }
    body?: {
        expiresInDays?: number
        overlapHours?: number
    }
}

export type AccessKeysRotateResponse = {
    apiKey: {
        createdAt: string
        expiresAt: string | null
        id: string
        lastUsedAt: string | null
        name: string
        permissions: string[]
        prefix: string | null
        revokedAt: string | null
        role: string
        roleLabel: string
        rotatedFromId: string | null
        rotatedToId: string | null
        rotationEndsAt: string | null
        scope: {
            environmentId: string | null
            environmentName: string | null
            projectId: string | null
            projectName: string | null
            type: 'platform' | 'project' | 'environment'
        }
        state: 'active' | 'expired' | 'disabled'
    }
    key: string
}

export type AccessOverviewResponse = {
    counts: {
        accounts: number | null
        admins: number | null
        pendingInvitations: number | null
        platformRoles: number | null
        superAdmins: number | null
        suspended: number | null
    }
    generatedAt: string
    notChecked: (
        | 'accounts'
        | 'roles'
        | 'invitations'
        | 'stepUp'
        | 'sessions'
        | 'security'
        | 'history'
        | 'projects'
        | 'environments'
        | 'nodes'
    )[]
    stepUp: {
        critical: boolean
        expiresAt: string | null
        method: 'passkey' | 'totp' | null
        steppedUp: boolean
        windowSeconds: number
    } | null
    viewer: {
        administrator: boolean
        capabilities: string[]
        rank: number | null
        role: string | null
        userId: string
    }
}

export interface AccessReviewCancelRequest {
    params: {
        id: string
    }
}

export type AccessReviewCancelResponse = {
    completedAt: string | null
    counts: {
        applied: number
        decided: number
        failed: number
        flag: number
        keep: number
        revoke: number
        total: number
        undecided: number
    }
    createdAt: string
    createdBy: string
    dueAt: string | null
    id: string
    name: string
    nextDueAt: string | null
    organizationId: string
    overdue: boolean
    previousCampaignId: string | null
    projectId: string | null
    recurrence: 'none' | 'monthly' | 'quarterly' | 'annual'
    reviewerUserIds: string[]
    roleId: string | null
    roleName: string | null
    scope: 'organization' | 'project' | 'role'
    startedAt: string | null
    status: 'draft' | 'active' | 'completed' | 'cancelled'
    updatedAt: string
}

export interface AccessReviewCompleteRequest {
    params: {
        id: string
    }
}

export type AccessReviewCompleteResponse = {
    campaign: {
        completedAt: string | null
        counts: {
            applied: number
            decided: number
            failed: number
            flag: number
            keep: number
            revoke: number
            total: number
            undecided: number
        }
        createdAt: string
        createdBy: string
        dueAt: string | null
        id: string
        name: string
        nextDueAt: string | null
        organizationId: string
        overdue: boolean
        previousCampaignId: string | null
        projectId: string | null
        recurrence: 'none' | 'monthly' | 'quarterly' | 'annual'
        reviewerUserIds: string[]
        roleId: string | null
        roleName: string | null
        scope: 'organization' | 'project' | 'role'
        startedAt: string | null
        status: 'draft' | 'active' | 'completed' | 'cancelled'
        updatedAt: string
    }
    failed: {
        error: string
        itemId: string
        subjectLabel: string
    }[]
    nextCampaignId: string | null
    outcome: 'completed' | 'partial'
    revoked: number
}

export interface AccessReviewCreateRequest {
    body: {
        dueAt?: string | null
        name: string
        projectId?: string | null
        recurrence?: 'none' | 'monthly' | 'quarterly' | 'annual'
        reviewerUserIds: string[]
        roleId?: string | null
        scope: 'organization' | 'project' | 'role'
    }
}

export type AccessReviewCreateResponse = {
    campaign: {
        completedAt: string | null
        counts: {
            applied: number
            decided: number
            failed: number
            flag: number
            keep: number
            revoke: number
            total: number
            undecided: number
        }
        createdAt: string
        createdBy: string
        dueAt: string | null
        id: string
        name: string
        nextDueAt: string | null
        organizationId: string
        overdue: boolean
        previousCampaignId: string | null
        projectId: string | null
        recurrence: 'none' | 'monthly' | 'quarterly' | 'annual'
        reviewerUserIds: string[]
        roleId: string | null
        roleName: string | null
        scope: 'organization' | 'project' | 'role'
        startedAt: string | null
        status: 'draft' | 'active' | 'completed' | 'cancelled'
        updatedAt: string
    }
    items: {
        appliedAt: string | null
        applyError: string | null
        campaignId: string
        createdAt: string
        decidedAt: string | null
        decidedBy: string | null
        decision: 'keep' | 'revoke' | 'flag' | null
        grantKey: string
        grantKind:
            | 'organization_member'
            | 'role_grant'
            | 'platform_role'
            | 'project_collaborator'
            | 'group_grant'
        grantRef: {
            grantId: string | null
            organizationId: string
            role: string
            scopeId: string | null
            scopeType:
                | 'organization'
                | 'platform'
                | 'project'
                | 'group'
                | 'environment'
                | 'service'
        }
        grantSnapshot: {
            effect: 'allow' | 'deny' | null
            email: string | null
            groupName: string | null
            kind:
                | 'organization_member'
                | 'role_grant'
                | 'platform_role'
                | 'project_collaborator'
                | 'group_grant'
            lastUsedAt: string | null
            name: string
            revocable: boolean
            revokeBlockedReason: string | null
            role: string
            roleLabel: string | null
            scope:
                | 'organization'
                | 'platform'
                | 'project'
                | 'group'
                | 'environment'
                | 'service'
                | null
            scopeId: string | null
            source: string | null
        }
        id: string
        note: string | null
        subjectLabel: string
        subjectUserId: string
    }[]
}

export interface AccessReviewDecideRequest {
    params: {
        id: string
        itemId: string
    }
    body: {
        decision: 'keep' | 'revoke' | 'flag'
        note?: string | null
    }
}

export type AccessReviewDecideResponse = {
    appliedAt: string | null
    applyError: string | null
    campaignId: string
    createdAt: string
    decidedAt: string | null
    decidedBy: string | null
    decision: 'keep' | 'revoke' | 'flag' | null
    grantKey: string
    grantKind:
        | 'organization_member'
        | 'role_grant'
        | 'platform_role'
        | 'project_collaborator'
        | 'group_grant'
    grantRef: {
        grantId: string | null
        organizationId: string
        role: string
        scopeId: string | null
        scopeType:
            | 'organization'
            | 'platform'
            | 'project'
            | 'group'
            | 'environment'
            | 'service'
    }
    grantSnapshot: {
        effect: 'allow' | 'deny' | null
        email: string | null
        groupName: string | null
        kind:
            | 'organization_member'
            | 'role_grant'
            | 'platform_role'
            | 'project_collaborator'
            | 'group_grant'
        lastUsedAt: string | null
        name: string
        revocable: boolean
        revokeBlockedReason: string | null
        role: string
        roleLabel: string | null
        scope:
            | 'organization'
            | 'platform'
            | 'project'
            | 'group'
            | 'environment'
            | 'service'
            | null
        scopeId: string | null
        source: string | null
    }
    id: string
    note: string | null
    subjectLabel: string
    subjectUserId: string
}

export interface AccessReviewExportRequest {
    params: {
        id: string
    }
    query?: {
        format?: 'json' | 'csv'
    }
}

export type AccessReviewExportResponse = {
    campaignId: string
    content: string
    contentHash: string
    filename: string
    format: 'json' | 'csv'
    generatedAt: string
    itemCount: number
}

export interface AccessReviewGetRequest {
    params: {
        id: string
    }
}

export type AccessReviewGetResponse = {
    campaign: {
        completedAt: string | null
        counts: {
            applied: number
            decided: number
            failed: number
            flag: number
            keep: number
            revoke: number
            total: number
            undecided: number
        }
        createdAt: string
        createdBy: string
        dueAt: string | null
        id: string
        name: string
        nextDueAt: string | null
        organizationId: string
        overdue: boolean
        previousCampaignId: string | null
        projectId: string | null
        recurrence: 'none' | 'monthly' | 'quarterly' | 'annual'
        reviewerUserIds: string[]
        roleId: string | null
        roleName: string | null
        scope: 'organization' | 'project' | 'role'
        startedAt: string | null
        status: 'draft' | 'active' | 'completed' | 'cancelled'
        updatedAt: string
    }
    items: {
        appliedAt: string | null
        applyError: string | null
        campaignId: string
        createdAt: string
        decidedAt: string | null
        decidedBy: string | null
        decision: 'keep' | 'revoke' | 'flag' | null
        grantKey: string
        grantKind:
            | 'organization_member'
            | 'role_grant'
            | 'platform_role'
            | 'project_collaborator'
            | 'group_grant'
        grantRef: {
            grantId: string | null
            organizationId: string
            role: string
            scopeId: string | null
            scopeType:
                | 'organization'
                | 'platform'
                | 'project'
                | 'group'
                | 'environment'
                | 'service'
        }
        grantSnapshot: {
            effect: 'allow' | 'deny' | null
            email: string | null
            groupName: string | null
            kind:
                | 'organization_member'
                | 'role_grant'
                | 'platform_role'
                | 'project_collaborator'
                | 'group_grant'
            lastUsedAt: string | null
            name: string
            revocable: boolean
            revokeBlockedReason: string | null
            role: string
            roleLabel: string | null
            scope:
                | 'organization'
                | 'platform'
                | 'project'
                | 'group'
                | 'environment'
                | 'service'
                | null
            scopeId: string | null
            source: string | null
        }
        id: string
        note: string | null
        subjectLabel: string
        subjectUserId: string
    }[]
}

export interface AccessReviewListRequest {
    query?: {
        beforeId?: string
        limit?: number
        roleId?: string
        scope?: 'organization' | 'project' | 'role'
        status?: 'draft' | 'active' | 'completed' | 'cancelled'
    }
}

export type AccessReviewListResponse = {
    items: {
        completedAt: string | null
        counts: {
            applied: number
            decided: number
            failed: number
            flag: number
            keep: number
            revoke: number
            total: number
            undecided: number
        }
        createdAt: string
        createdBy: string
        dueAt: string | null
        id: string
        name: string
        nextDueAt: string | null
        organizationId: string
        overdue: boolean
        previousCampaignId: string | null
        projectId: string | null
        recurrence: 'none' | 'monthly' | 'quarterly' | 'annual'
        reviewerUserIds: string[]
        roleId: string | null
        roleName: string | null
        scope: 'organization' | 'project' | 'role'
        startedAt: string | null
        status: 'draft' | 'active' | 'completed' | 'cancelled'
        updatedAt: string
    }[]
    nextBeforeId: string | null
}

export interface AccessReviewRetryRequest {
    params: {
        id: string
    }
}

export type AccessReviewRetryResponse = {
    campaign: {
        completedAt: string | null
        counts: {
            applied: number
            decided: number
            failed: number
            flag: number
            keep: number
            revoke: number
            total: number
            undecided: number
        }
        createdAt: string
        createdBy: string
        dueAt: string | null
        id: string
        name: string
        nextDueAt: string | null
        organizationId: string
        overdue: boolean
        previousCampaignId: string | null
        projectId: string | null
        recurrence: 'none' | 'monthly' | 'quarterly' | 'annual'
        reviewerUserIds: string[]
        roleId: string | null
        roleName: string | null
        scope: 'organization' | 'project' | 'role'
        startedAt: string | null
        status: 'draft' | 'active' | 'completed' | 'cancelled'
        updatedAt: string
    }
    failed: {
        error: string
        itemId: string
        subjectLabel: string
    }[]
    nextCampaignId: string | null
    outcome: 'completed' | 'partial'
    revoked: number
}

export type AccessReviewReviewersResponse = {
    organizationId: string | null
    reviewers: {
        email: string
        id: string
        name: string
        role: string
        roleLabel: string
    }[]
}

export interface AccessReviewStartRequest {
    params: {
        id: string
    }
}

export type AccessReviewStartResponse = {
    campaign: {
        completedAt: string | null
        counts: {
            applied: number
            decided: number
            failed: number
            flag: number
            keep: number
            revoke: number
            total: number
            undecided: number
        }
        createdAt: string
        createdBy: string
        dueAt: string | null
        id: string
        name: string
        nextDueAt: string | null
        organizationId: string
        overdue: boolean
        previousCampaignId: string | null
        projectId: string | null
        recurrence: 'none' | 'monthly' | 'quarterly' | 'annual'
        reviewerUserIds: string[]
        roleId: string | null
        roleName: string | null
        scope: 'organization' | 'project' | 'role'
        startedAt: string | null
        status: 'draft' | 'active' | 'completed' | 'cancelled'
        updatedAt: string
    }
    items: {
        appliedAt: string | null
        applyError: string | null
        campaignId: string
        createdAt: string
        decidedAt: string | null
        decidedBy: string | null
        decision: 'keep' | 'revoke' | 'flag' | null
        grantKey: string
        grantKind:
            | 'organization_member'
            | 'role_grant'
            | 'platform_role'
            | 'project_collaborator'
            | 'group_grant'
        grantRef: {
            grantId: string | null
            organizationId: string
            role: string
            scopeId: string | null
            scopeType:
                | 'organization'
                | 'platform'
                | 'project'
                | 'group'
                | 'environment'
                | 'service'
        }
        grantSnapshot: {
            effect: 'allow' | 'deny' | null
            email: string | null
            groupName: string | null
            kind:
                | 'organization_member'
                | 'role_grant'
                | 'platform_role'
                | 'project_collaborator'
                | 'group_grant'
            lastUsedAt: string | null
            name: string
            revocable: boolean
            revokeBlockedReason: string | null
            role: string
            roleLabel: string | null
            scope:
                | 'organization'
                | 'platform'
                | 'project'
                | 'group'
                | 'environment'
                | 'service'
                | null
            scopeId: string | null
            source: string | null
        }
        id: string
        note: string | null
        subjectLabel: string
        subjectUserId: string
    }[]
}

export interface AccessRolesAssignRequest {
    body: {
        condition?: {
            kind: 'owner' | 'environment' | 'time' | 'ip'
            params?: Record<string, unknown>
        } | null
        effect?: 'allow' | 'deny'
        expiresAt?: string | null
        reason?: string | null
        roleId: string
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId?: string | null
        subjectId: string
        subjectType?: 'user' | 'organization'
    }
}

export type AccessRolesAssignResponse = {
    condition: {
        kind: 'owner' | 'environment' | 'time' | 'ip'
        params: Record<string, unknown>
        summary: string
    } | null
    createdAt: string
    effect: 'allow' | 'deny'
    expiresAt: string | null
    id: string
    notBefore: string | null
    reason: string | null
    resourceId: string | null
    roleId: string
    roleLabel: string
    roleName: string
    roleScope: 'global' | 'project' | 'group' | 'environment' | 'node'
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    scopeId: string | null
    scopeLabel: string | null
    subjectId: string
    subjectLabel: string | null
    subjectType: 'user' | 'organization'
}

export interface AccessRolesAssignmentsRequest {
    query?: {
        roleId?: string
        subjectId?: string
    }
}

export type AccessRolesAssignmentsResponse = {
    assignments: {
        condition: {
            kind: 'owner' | 'environment' | 'time' | 'ip'
            params: Record<string, unknown>
            summary: string
        } | null
        createdAt: string
        effect: 'allow' | 'deny'
        expiresAt: string | null
        id: string
        notBefore: string | null
        reason: string | null
        resourceId: string | null
        roleId: string
        roleLabel: string
        roleName: string
        roleScope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId: string | null
        scopeLabel: string | null
        subjectId: string
        subjectLabel: string | null
        subjectType: 'user' | 'organization'
    }[]
}

export interface AccessRolesCreateRequest {
    body: {
        description?: string | null
        label: string
        name: string
        permissions: string[]
        rank?: number
        resourceId?: string | null
        scope?: 'global' | 'project' | 'group' | 'environment' | 'node'
        template?: string | null
    }
}

export type AccessRolesCreateResponse = {
    assignedCount: number
    description: string | null
    id: string
    isSystem: boolean
    label: string
    name: string
    permissions: string[]
    rank: number
    resourceId: string | null
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    template: string | null
}

export interface AccessRolesDeleteRequest {
    params: {
        id: string
    }
}

export type AccessRolesDeleteResponse = {
    deleted: true
}

export interface AccessRolesEffectiveRequest {
    query: {
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId?: string
        subjectId: string
    }
}

export type AccessRolesEffectiveResponse = {
    builtIn: string[]
    custom: string[]
    denied: string[]
    permissions: string[]
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    scopeId: string | null
    sources: string[]
    subjectId: string
}

export type AccessRolesListResponse = {
    assignments: {
        condition: {
            kind: 'owner' | 'environment' | 'time' | 'ip'
            params: Record<string, unknown>
            summary: string
        } | null
        createdAt: string
        effect: 'allow' | 'deny'
        expiresAt: string | null
        id: string
        notBefore: string | null
        reason: string | null
        resourceId: string | null
        roleId: string
        roleLabel: string
        roleName: string
        roleScope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId: string | null
        scopeLabel: string | null
        subjectId: string
        subjectLabel: string | null
        subjectType: 'user' | 'organization'
    }[]
    catalog: {
        label: string
        permissions: {
            action: string
            description: string
            grantable: boolean
            key: string
            label: string
            resource: string
            risk: 'read' | 'write' | 'admin' | 'destructive' | 'reveal'
            scopes: ('global' | 'project' | 'group' | 'environment' | 'node')[]
        }[]
        resource: string
    }[]
    notChecked: (
        | 'accounts'
        | 'roles'
        | 'invitations'
        | 'stepUp'
        | 'sessions'
        | 'security'
        | 'history'
        | 'projects'
        | 'environments'
        | 'nodes'
    )[]
    roles: {
        assignedCount: number
        description: string | null
        grantable: boolean
        holders: number | null
        id: string
        isSystem: boolean
        label: string
        name: string
        permissions: string[]
        rank: number
        resourceId: string | null
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        template: string | null
    }[]
}

export type AccessRolesScopeOptionsResponse = {
    notChecked: (
        | 'accounts'
        | 'roles'
        | 'invitations'
        | 'stepUp'
        | 'sessions'
        | 'security'
        | 'history'
        | 'projects'
        | 'environments'
        | 'nodes'
    )[]
    options: {
        id: string
        label: string
        parentId: string | null
        scope: 'project' | 'environment' | 'node'
    }[]
}

export interface AccessRolesTemplateDiffRequest {
    params: {
        slug: string
    }
    query?: {
        roleId?: string
    }
}

export type AccessRolesTemplateDiffResponse = {
    added: string[]
    current: string[]
    proposed: string[]
    refused: {
        permission: string
        reason: string
    }[]
    removed: string[]
    retained: string[]
    roleId: string | null
    templateSlug: string
}

export interface AccessRolesTemplatesRequest {
    query?: {
        scope?: 'global' | 'project' | 'group' | 'environment' | 'node'
    }
}

export type AccessRolesTemplatesResponse = {
    templates: {
        baseRole: string | null
        description: string | null
        id: string | null
        label: string
        name: string
        permissions: string[]
        rank: number
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        slug: string
        source: 'system' | 'database'
        system: boolean
    }[]
}

export interface AccessRolesUnassignRequest {
    params: {
        id: string
    }
}

export type AccessRolesUnassignResponse = {
    revoked: true
}

export interface AccessRolesUpdateRequest {
    params: {
        id: string
    }
    body?: {
        description?: string | null
        label?: string
        permissions?: string[]
        rank?: number
        resourceId?: string | null
        scope?: 'global' | 'project' | 'group' | 'environment' | 'node'
    }
}

export type AccessRolesUpdateResponse = {
    assignedCount: number
    description: string | null
    id: string
    isSystem: boolean
    label: string
    name: string
    permissions: string[]
    rank: number
    resourceId: string | null
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    template: string | null
}

export interface AccessSimulateRequest {
    body: {
        change: {
            condition: {
                kind: 'owner' | 'environment' | 'time' | 'ip'
                params: Record<string, unknown>
            } | null
            effect: 'allow' | 'deny'
            expiresAt: string | null
            kind: 'grant' | 'revoke'
            permissions: string[]
            roleId: string | null
        }
        requestEnvironmentKind?: string
        requestIp?: string
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId?: string
        subjectId: string
    }
}

export type AccessSimulateResponse = {
    added: string[]
    after: string[]
    applied: false
    before: string[]
    decisions: {
        allowed: boolean
        conditionRefusal:
            | 'missing-request-fact'
            | 'unknown-condition'
            | 'condition-not-met'
            | null
        conditions: string[]
        expiresAt: string | null
        grantId: string | null
        permission: string
        reason: string
    }[]
    denied: string[]
    removed: string[]
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    scopeId: string | null
    subjectId: string
    unattributed: {
        detail: string
        permissions: string[]
        source: 'group' | 'undeclared' | 'unresolved-role'
    }[]
}

export interface AccessUsersDeleteRequest {
    params: {
        id: string
    }
}

export type AccessUsersDeleteResponse = {
    deleted: true
}

export interface AccessUsersGetRequest {
    params: {
        id: string
    }
}

export type AccessUsersGetResponse = {
    history: {
        action: string
        createdAt: string
        id: number
    }[]
    notChecked: (
        | 'accounts'
        | 'roles'
        | 'invitations'
        | 'stepUp'
        | 'sessions'
        | 'security'
        | 'history'
        | 'projects'
        | 'environments'
        | 'nodes'
    )[]
    role: {
        description: string | null
        label: string
        name: string
        permissions: string[]
        rank: number
    } | null
    sessions: {
        createdAt: string
        device: string | null
        expiresAt: string
        id: string
        impersonated: boolean
        ipAddress: string | null
        isCurrent: boolean
    }[]
    user: {
        createdAt: string
        email: string
        emailVerified: boolean
        id: string
        isYou: boolean
        lastActiveAt: string | null
        name: string
        role: string | null
        roleLabel: string | null
        roleRank: number | null
        suspended: boolean
        twoFactorEnabled: boolean | null
    } | null
}

export interface AccessUsersListRequest {
    query?: {
        direction?: 'asc' | 'desc'
        limit?: number
        offset?: number
        q?: string
        role?: string
        sort?: 'name' | 'email' | 'createdAt'
        status?: 'all' | 'suspended'
    }
}

export type AccessUsersListResponse = {
    items: {
        createdAt: string
        email: string
        emailVerified: boolean
        id: string
        isYou: boolean
        lastActiveAt: string | null
        name: string
        role: string | null
        roleLabel: string | null
        roleRank: number | null
        suspended: boolean
        twoFactorEnabled: boolean | null
    }[]
    limit: number
    notChecked: (
        | 'accounts'
        | 'roles'
        | 'invitations'
        | 'stepUp'
        | 'sessions'
        | 'security'
        | 'history'
        | 'projects'
        | 'environments'
        | 'nodes'
    )[]
    offset: number
    roles: {
        label: string
        name: string
        rank: number
    }[]
    total: number
}

export interface AccessUsersRevokeSessionRequest {
    params: {
        id: string
        sessionId: string
    }
}

export type AccessUsersRevokeSessionResponse = {
    revoked: true
}

export interface AccessUsersSetPasswordRequest {
    params: {
        id: string
    }
    body: {
        password: string
    }
}

export type AccessUsersSetPasswordResponse = {
    updated: true
}

export interface AccessUsersSetRoleRequest {
    params: {
        id: string
    }
    body: {
        role: string
    }
}

export type AccessUsersSetRoleResponse = {
    id: string
    role: string
}

export interface AccessUsersSetSuspensionRequest {
    params: {
        id: string
    }
    body: {
        suspended: boolean
    }
}

export type AccessUsersSetSuspensionResponse = {
    id: string
    suspended: boolean
}

export interface ActivityListRequest {
    query: {
        actorId?: string
        from?: string
        kinds?: string[]
        page?: number
        pageSize?: number
        projectId: string
        to?: string
    }
}

export type ActivityListResponse = {
    items: {
        actorId: string | null
        actorKind: 'user' | 'system'
        actorName: string | null
        createdAt: string
        detail: string | null
        href: string
        id: string
        isOwn: boolean
        kind: string
        projectId: string
        resourceId: string
        resourceKind:
            | 'project'
            | 'service'
            | 'release'
            | 'incident'
            | 'deployment'
            | 'environment'
        resourceLabel: string | null
    }[]
    page: number
    pageSize: number
    total: number
}

export interface ActivityWatchesListRequest {
    query?: {
        projectId?: string
    }
}

export type ActivityWatchesListResponse = {
    items: {
        createdAt: string
        id: string
        projectId: string
        resourceId: string
        resourceKind: 'project' | 'service'
        resourceLabel: string | null
    }[]
    total: number
}

export interface ActivityWatchesUnwatchRequest {
    body: {
        resourceId: string
        resourceKind: 'project' | 'service'
    }
}

export type ActivityWatchesUnwatchResponse = {
    ok: boolean
}

export interface ActivityWatchesWatchRequest {
    body: {
        projectId: string
        resourceId: string
        resourceKind: 'project' | 'service'
    }
}

export type ActivityWatchesWatchResponse = {
    subscription: {
        createdAt: string
        id: string
        projectId: string
        resourceId: string
        resourceKind: 'project' | 'service'
    }
}

export type AiControlResponse = {
    enabled: boolean
    envDisabled: boolean
    reason: string | null
    storedEnabled: boolean
    updatedAt: string | null
    updatedBy: string | null
}

export interface AiControlSetRequest {
    body: {
        enabled: boolean
        reason?: string
    }
}

export type AiControlSetResponse = {
    enabled: boolean
    envDisabled: boolean
    reason: string | null
    storedEnabled: boolean
    updatedAt: string | null
    updatedBy: string | null
}

export type AiStatusResponse = {
    baseUrl: string | null
    canSuggest: boolean
    configured: boolean
    control: {
        enabled: boolean
        envDisabled: boolean
        reason: string | null
        storedEnabled: boolean
        updatedAt: string | null
        updatedBy: string | null
    }
    degradation: string[]
    generatedAt: string
    keyPresent: boolean
    maxOutputTokens: number
    model: string | null
    pricing: {
        inputPer1mUsd: number | null
        outputPer1mUsd: number | null
    }
    problems: string[]
    provider: 'openai' | 'anthropic' | 'local' | null
    timeoutMs: number
}

export interface AiSuggestRequest {
    body: {
        incidentId?: string
        kind: 'incident_summary' | 'failure_explanation' | 'runbook_step'
        logExcerpt?: string
        question?: string
        releaseId?: string
    }
}

export type AiSuggestResponse = {
    completionTokens: number | null
    costUsd: number | null
    createdAt: string
    evidence:
        | {
              label: string
              source: string
              text: string
          }[]
        | null
    id: string
    inputHash: string
    inputKind: 'incident' | 'release' | 'logs'
    inputRef: {
        incidentId?: string
        logExcerptChars?: number
        logExcerptHash?: string
        logExcerptTruncated?: boolean
        questionHash: string | null
        releaseId?: string
    }
    kind: 'incident_summary' | 'failure_explanation' | 'runbook_step'
    latencyMs: number
    model: string
    promptChars: number
    promptHash: string | null
    promptTokens: number | null
    provider: string
    redactionCount: number
    refusalCode: string | null
    status: 'succeeded' | 'refused' | 'failed'
    suggestion: string | null
    truncated: boolean
}

export interface AiSuggestionRequest {
    params: {
        suggestionId: string
    }
}

export type AiSuggestionResponse = {
    completionTokens: number | null
    costUsd: number | null
    createdAt: string
    evidence:
        | {
              label: string
              source: string
              text: string
          }[]
        | null
    id: string
    inputHash: string
    inputKind: 'incident' | 'release' | 'logs'
    inputRef: {
        incidentId?: string
        logExcerptChars?: number
        logExcerptHash?: string
        logExcerptTruncated?: boolean
        questionHash: string | null
        releaseId?: string
    }
    kind: 'incident_summary' | 'failure_explanation' | 'runbook_step'
    latencyMs: number
    model: string
    promptChars: number
    promptHash: string | null
    promptTokens: number | null
    provider: string
    redactionCount: number
    refusalCode: string | null
    status: 'succeeded' | 'refused' | 'failed'
    suggestion: string | null
    truncated: boolean
}

export interface AiSuggestionsRequest {
    query?: {
        incidentId?: string
        inputKind?: 'incident' | 'release' | 'logs'
        kind?: 'incident_summary' | 'failure_explanation' | 'runbook_step'
        limit?: number
        offset?: number
        releaseId?: string
    }
}

export type AiSuggestionsResponse = {
    generatedAt: string
    items: {
        completionTokens: number | null
        costUsd: number | null
        createdAt: string
        evidence:
            | {
                  label: string
                  source: string
                  text: string
              }[]
            | null
        id: string
        inputHash: string
        inputKind: 'incident' | 'release' | 'logs'
        inputRef: {
            incidentId?: string
            logExcerptChars?: number
            logExcerptHash?: string
            logExcerptTruncated?: boolean
            questionHash: string | null
            releaseId?: string
        }
        kind: 'incident_summary' | 'failure_explanation' | 'runbook_step'
        latencyMs: number
        model: string
        promptChars: number
        promptHash: string | null
        promptTokens: number | null
        provider: string
        redactionCount: number
        refusalCode: string | null
        status: 'succeeded' | 'refused' | 'failed'
        suggestion: string | null
        truncated: boolean
    }[]
    meta: {
        hasMore: boolean
        limit: number
        offset: number
        total: number
    }
}

export interface AiUsageRequest {
    query?: {
        limit?: number
        since?: string
    }
}

export type AiUsageResponse = {
    bounded: boolean
    generatedAt: string
    priced: boolean
    recent: {
        costUsd: number | null
        createdAt: string
        id: string
        inputTokens: number | null
        kind: string
        latencyMs: number
        model: string
        outcome: 'succeeded' | 'refused' | 'failed'
        outputTokens: number | null
        provider: string
        refusalCode: string | null
        suggestionId: string | null
    }[]
    since: string
    totals: {
        attempts: number
        costUsd: number | null
        failed: number
        inputTokens: number | null
        outputTokens: number | null
        refused: number
        succeeded: number
        unknownCostAttempts: number
        unknownTokenAttempts: number
    }
}

export interface AlertsCreateMaintenanceRequest {
    body: {
        days?: number[]
        deploymentAction?: 'allow' | 'block' | 'queue'
        enabled?: boolean
        endsAt?: string | null
        from?: string
        name: string
        nodeId?: string | null
        projectId?: string | null
        reason?: string | null
        scheduleKind?: 'one_off' | 'recurring'
        scope: 'platform' | 'project' | 'service' | 'node'
        serviceId?: string | null
        startsAt?: string | null
        suppressNotifications?: boolean
        timezone?: string
        to?: string
    }
}

export type AlertsCreateMaintenanceResponse = {
    active: boolean
    createdAt: string
    createdBy: string | null
    days: number[]
    deploymentAction: 'allow' | 'block' | 'queue'
    enabled: boolean
    endsAt: string | null
    from: string
    id: string
    name: string
    nodeId: string | null
    projectId: string | null
    reason: string | null
    scheduleKind: 'one_off' | 'recurring'
    scope: 'platform' | 'project' | 'service' | 'node'
    serviceId: string | null
    startsAt: string | null
    suppressNotifications: boolean
    timezone: string
    to: string
    until: string | null
    updatedAt: string
}

export interface AlertsCreateRuleRequest {
    body: {
        condition?: {
            comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | null
            durationSeconds: number
            eventType: string | null
            kind: 'event' | 'metric' | 'health' | 'slo' | 'budget' | 'engine'
            metric: string | null
            threshold: number | null
        }
        conditions?: {
            comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'
            durationSeconds?: number
            enabled?: boolean
            kind?: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
            metric: string
            threshold: number
        }[]
        cooldownSeconds?: number
        description?: string | null
        enabled?: boolean
        environmentId?: string | null
        escalationPolicyId?: string | null
        labels?: Record<string, string>
        name: string
        projectId?: string | null
        routing: {
            allChannels: boolean
            channelIds: string[]
        }
        scope: 'platform' | 'project' | 'service'
        serviceId?: string | null
        severity: 'critical' | 'warning' | 'info'
    }
}

export type AlertsCreateRuleResponse = {
    condition: {
        comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | null
        durationSeconds: number
        eventType: string | null
        kind: 'event' | 'metric' | 'health' | 'slo' | 'budget' | 'engine'
        metric: string | null
        threshold: number | null
    }
    conditions: {
        comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'
        durationSeconds: number
        enabled: boolean
        id: string
        kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
        metric: string
        position: number
        threshold: number
    }[]
    cooldownSeconds: number
    createdAt: string
    createdBy: string | null
    description: string | null
    enabled: boolean
    environmentId: string | null
    escalationPolicyId: string | null
    firing: boolean
    id: string
    labels: Record<string, string>
    name: string
    projectId: string | null
    routing: {
        allChannels: boolean
        channelIds: string[]
    }
    scope: 'platform' | 'project' | 'service'
    serviceId: string | null
    severity: 'critical' | 'warning' | 'info'
    updatedAt: string
}

export interface AlertsCreateSilenceRequest {
    body: {
        endsAt: string
        labelKey?: string | null
        labelValue?: string | null
        name: string
        projectId?: string | null
        reason: string
        ruleId?: string | null
        scope: 'platform' | 'project' | 'service' | 'rule' | 'label'
        serviceId?: string | null
        startsAt: string
    }
}

export type AlertsCreateSilenceResponse = {
    active: boolean
    createdAt: string
    createdBy: string | null
    endsAt: string
    id: string
    labelKey: string | null
    labelValue: string | null
    name: string
    projectId: string | null
    reason: string
    ruleId: string | null
    scope: 'platform' | 'project' | 'service' | 'rule' | 'label'
    serviceId: string | null
    startsAt: string
    until: string
    updatedAt: string
}

export interface AlertsDeleteMaintenanceRequest {
    params: {
        id: string
    }
}

export type AlertsDeleteMaintenanceResponse = {
    deleted: true
}

export interface AlertsDeleteRuleRequest {
    params: {
        id: string
    }
}

export type AlertsDeleteRuleResponse = {
    deleted: true
}

export interface AlertsDeleteSilenceRequest {
    params: {
        id: string
    }
}

export type AlertsDeleteSilenceResponse = {
    deleted: true
}

export interface AlertsDryRunRuleRequest {
    body: {
        rule?: {
            condition?: {
                comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | null
                durationSeconds: number
                eventType: string | null
                kind:
                    'event' | 'metric' | 'health' | 'slo' | 'budget' | 'engine'
                metric: string | null
                threshold: number | null
            }
            conditions?: {
                comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'
                durationSeconds?: number
                enabled?: boolean
                kind?: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
                metric: string
                threshold: number
            }[]
            cooldownSeconds?: number
            description?: string | null
            enabled?: boolean
            environmentId?: string | null
            escalationPolicyId?: string | null
            labels?: Record<string, string>
            name: string
            projectId?: string | null
            routing: {
                allChannels: boolean
                channelIds: string[]
            }
            scope: 'platform' | 'project' | 'service'
            serviceId?: string | null
            severity: 'critical' | 'warning' | 'info'
        }
        ruleId?: string
    }
}

export type AlertsDryRunRuleResponse = {
    conditionSince: string | null
    evaluatedAt: string
    firing: boolean
    held: boolean
    missing: string[]
    mode: 'saved' | 'draft'
    notChecked: {
        conditionId: string | null
        kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine' | null
        reason: string
        ruleId: string | null
        source: string
        subjectKey: string | null
    }[]
    projectId: string | null
    ruleEnabled: boolean
    ruleId: string | null
    ruleName: string
    ruleScope: 'platform' | 'project' | 'service'
    serviceId: string | null
    subjects: {
        conditionSince: string | null
        conditions: {
            comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'
            conditionId: string
            conditionSince: string | null
            durationSeconds: number
            enabled: boolean
            firing: boolean
            held: boolean
            kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
            lastValue: number | null
            metric: string
            missing: boolean
            notChecked: {
                reason: string
                source: string
            } | null
            position: number
            threshold: number
        }[]
        firing: boolean
        held: boolean
        missing: string[]
        notChecked: {
            conditionId: string | null
            kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine' | null
            reason: string
            ruleId: string | null
            source: string
            subjectKey: string | null
        }[]
        projectId: string | null
        serviceId: string | null
        subjectKey: string
    }[]
    testRunId: string
    wouldFire: boolean
}

export type AlertsMaintenanceResponse = {
    activeCount: number
    deploymentHoldingCount: number
    generatedAt: string
    suppressingCount: number
    windows: {
        active: boolean
        createdAt: string
        createdBy: string | null
        days: number[]
        deploymentAction: 'allow' | 'block' | 'queue'
        enabled: boolean
        endsAt: string | null
        from: string
        id: string
        name: string
        nodeId: string | null
        projectId: string | null
        reason: string | null
        scheduleKind: 'one_off' | 'recurring'
        scope: 'platform' | 'project' | 'service' | 'node'
        serviceId: string | null
        startsAt: string | null
        suppressNotifications: boolean
        timezone: string
        to: string
        until: string | null
        updatedAt: string
    }[]
}

export interface AlertsRuleHistoryRequest {
    query?: {
        limit?: number
        ruleId?: string
        source?: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
    }
}

export type AlertsRuleHistoryResponse = {
    evaluator: {
        activeMatches: number
        evaluatedRules: number
        generatedAt: string
        intervalSeconds: number
        lastError: string | null
        lastFinishedAt: string | null
        lastStartedAt: string | null
        lastSuccessAt: string | null
        leaseHeld: boolean
        notChecked: {
            conditionId: string | null
            kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine' | null
            reason: string
            ruleId: string | null
            source: string
            subjectKey: string | null
        }[]
        platformDenied: string[]
        platformNotChecked: string[]
        running: boolean
    }
    generatedAt: string
    matches: {
        condition: string
        evaluatedAt: string
        fired: boolean
        id: string
        message: string
        resourceKey: string
        ruleId: string | null
        ruleName: string
        ruleScope: 'platform' | 'project' | 'service'
        severity: 'critical' | 'warning' | 'info'
        since: string | null
        source: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
        subjectKey: string
        title: string
    }[]
    testRuns: {
        actorLabel: string | null
        actorUserId: string | null
        evaluatedAt: string
        id: string
        input: unknown
        mode: 'saved' | 'draft'
        notChecked: {
            conditionId: string | null
            kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine' | null
            reason: string
            ruleId: string | null
            source: string
            subjectKey: string | null
        }[]
        result: {
            conditionSince: string | null
            evaluatedAt: string
            firing: boolean
            held: boolean
            missing: string[]
            mode: 'saved' | 'draft'
            notChecked: {
                conditionId: string | null
                kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine' | null
                reason: string
                ruleId: string | null
                source: string
                subjectKey: string | null
            }[]
            projectId: string | null
            ruleEnabled: boolean
            ruleId: string | null
            ruleName: string
            ruleScope: 'platform' | 'project' | 'service'
            serviceId: string | null
            subjects: {
                conditionSince: string | null
                conditions: {
                    comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'
                    conditionId: string
                    conditionSince: string | null
                    durationSeconds: number
                    enabled: boolean
                    firing: boolean
                    held: boolean
                    kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
                    lastValue: number | null
                    metric: string
                    missing: boolean
                    notChecked: {
                        reason: string
                        source: string
                    } | null
                    position: number
                    threshold: number
                }[]
                firing: boolean
                held: boolean
                missing: string[]
                notChecked: {
                    conditionId: string | null
                    kind:
                        'metric' | 'health' | 'slo' | 'budget' | 'engine' | null
                    reason: string
                    ruleId: string | null
                    source: string
                    subjectKey: string | null
                }[]
                projectId: string | null
                serviceId: string | null
                subjectKey: string
            }[]
            wouldFire: boolean
        }
        ruleId: string | null
        ruleName: string
    }[]
}

export type AlertsRulesResponse = {
    activeSilenceCount: number
    channels: {
        enabled: boolean
        id: string
        kind: string
        name: string
    }[]
    escalationPolicies: {
        id: string
        isDefault: boolean
        name: string
    }[]
    evaluator: {
        activeMatches: number
        evaluatedRules: number
        generatedAt: string
        intervalSeconds: number
        lastError: string | null
        lastFinishedAt: string | null
        lastStartedAt: string | null
        lastSuccessAt: string | null
        leaseHeld: boolean
        notChecked: {
            conditionId: string | null
            kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine' | null
            reason: string
            ruleId: string | null
            source: string
            subjectKey: string | null
        }[]
        platformDenied: string[]
        platformNotChecked: string[]
        running: boolean
    }
    events: {
        producer: string
        severity: string
        type: string
    }[]
    firingCount: number
    generatedAt: string
    matches: {
        condition: string
        fired: boolean
        message: string
        ruleId: string
        ruleName: string
        severity: 'critical' | 'warning' | 'info'
        since: string | null
        subject: string
        title: string
    }[]
    rules: {
        condition: {
            comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | null
            durationSeconds: number
            eventType: string | null
            kind: 'event' | 'metric' | 'health' | 'slo' | 'budget' | 'engine'
            metric: string | null
            threshold: number | null
        }
        conditions: {
            comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'
            durationSeconds: number
            enabled: boolean
            id: string
            kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
            metric: string
            position: number
            threshold: number
        }[]
        cooldownSeconds: number
        createdAt: string
        createdBy: string | null
        description: string | null
        enabled: boolean
        environmentId: string | null
        escalationPolicyId: string | null
        firing: boolean
        id: string
        labels: Record<string, string>
        name: string
        projectId: string | null
        routing: {
            allChannels: boolean
            channelIds: string[]
        }
        scope: 'platform' | 'project' | 'service'
        serviceId: string | null
        severity: 'critical' | 'warning' | 'info'
        updatedAt: string
    }[]
    silences: {
        active: boolean
        createdAt: string
        createdBy: string | null
        endsAt: string
        id: string
        labelKey: string | null
        labelValue: string | null
        name: string
        projectId: string | null
        reason: string
        ruleId: string | null
        scope: 'platform' | 'project' | 'service' | 'rule' | 'label'
        serviceId: string | null
        startsAt: string
        until: string
        updatedAt: string
    }[]
}

export interface AlertsUpdateMaintenanceRequest {
    params: {
        id: string
    }
    body?: {
        days?: number[]
        deploymentAction?: 'allow' | 'block' | 'queue'
        enabled?: boolean
        endsAt?: string | null
        from?: string
        name?: string
        nodeId?: string | null
        projectId?: string | null
        reason?: string | null
        scheduleKind?: 'one_off' | 'recurring'
        scope?: 'platform' | 'project' | 'service' | 'node'
        serviceId?: string | null
        startsAt?: string | null
        suppressNotifications?: boolean
        timezone?: string
        to?: string
    }
}

export type AlertsUpdateMaintenanceResponse = {
    active: boolean
    createdAt: string
    createdBy: string | null
    days: number[]
    deploymentAction: 'allow' | 'block' | 'queue'
    enabled: boolean
    endsAt: string | null
    from: string
    id: string
    name: string
    nodeId: string | null
    projectId: string | null
    reason: string | null
    scheduleKind: 'one_off' | 'recurring'
    scope: 'platform' | 'project' | 'service' | 'node'
    serviceId: string | null
    startsAt: string | null
    suppressNotifications: boolean
    timezone: string
    to: string
    until: string | null
    updatedAt: string
}

export interface AlertsUpdateRuleRequest {
    params: {
        id: string
    }
    body?: {
        condition?: {
            comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | null
            durationSeconds: number
            eventType: string | null
            kind: 'event' | 'metric' | 'health' | 'slo' | 'budget' | 'engine'
            metric: string | null
            threshold: number | null
        }
        conditions?: {
            comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'
            durationSeconds?: number
            enabled?: boolean
            kind?: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
            metric: string
            threshold: number
        }[]
        cooldownSeconds?: number
        description?: string | null
        enabled?: boolean
        environmentId?: string | null
        escalationPolicyId?: string | null
        labels?: Record<string, string>
        name?: string
        projectId?: string | null
        routing?: {
            allChannels: boolean
            channelIds: string[]
        }
        scope?: 'platform' | 'project' | 'service'
        serviceId?: string | null
        severity?: 'critical' | 'warning' | 'info'
    }
}

export type AlertsUpdateRuleResponse = {
    condition: {
        comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | null
        durationSeconds: number
        eventType: string | null
        kind: 'event' | 'metric' | 'health' | 'slo' | 'budget' | 'engine'
        metric: string | null
        threshold: number | null
    }
    conditions: {
        comparator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'
        durationSeconds: number
        enabled: boolean
        id: string
        kind: 'metric' | 'health' | 'slo' | 'budget' | 'engine'
        metric: string
        position: number
        threshold: number
    }[]
    cooldownSeconds: number
    createdAt: string
    createdBy: string | null
    description: string | null
    enabled: boolean
    environmentId: string | null
    escalationPolicyId: string | null
    firing: boolean
    id: string
    labels: Record<string, string>
    name: string
    projectId: string | null
    routing: {
        allChannels: boolean
        channelIds: string[]
    }
    scope: 'platform' | 'project' | 'service'
    serviceId: string | null
    severity: 'critical' | 'warning' | 'info'
    updatedAt: string
}

export interface AlertsUpdateSilenceRequest {
    params: {
        id: string
    }
    body?: {
        endsAt?: string
        labelKey?: string | null
        labelValue?: string | null
        name?: string
        projectId?: string | null
        reason?: string
        ruleId?: string | null
        scope?: 'platform' | 'project' | 'service' | 'rule' | 'label'
        serviceId?: string | null
        startsAt?: string
    }
}

export type AlertsUpdateSilenceResponse = {
    active: boolean
    createdAt: string
    createdBy: string | null
    endsAt: string
    id: string
    labelKey: string | null
    labelValue: string | null
    name: string
    projectId: string | null
    reason: string
    ruleId: string | null
    scope: 'platform' | 'project' | 'service' | 'rule' | 'label'
    serviceId: string | null
    startsAt: string
    until: string
    updatedAt: string
}

export interface AuditDsarErasureRequest {
    body: {
        organizationId?: string
        reason: string
        subjectEmail: string
        subjectUserId?: string
    }
}

export type AuditDsarErasureResponse = {
    decision:
        | {
              allowed: true
          }
        | {
              allowed: false
              code:
                  | 'legal-hold'
                  | 'sole-organization-owner'
                  | 'self-request'
                  | 'open-access-review'
              holdIds?: string[]
              reason: string
          }
        | null
    redactions: {
        redactions: {
            fields: string[]
            note: string
            strategy: 'anonymise' | 'delete'
            table: string
        }[]
        retained: {
            fields: string[]
            legalBasis: string
            note: string
            table: string
        }[]
        subjectUserId: string
    } | null
    request: {
        artifact: Record<string, unknown> | null
        artifactHash: string | null
        completedAt: string | null
        createdAt: string
        id: string
        kind: 'export' | 'erasure'
        organizationId: string | null
        reason: string | null
        refusalCode:
            | 'legal-hold'
            | 'sole-organization-owner'
            | 'self-request'
            | 'open-access-review'
            | null
        refusalReason: string | null
        requestedBy: string
        sources: {
            reason?: string
            source: string
            status: 'collected' | 'unavailable'
        }[]
        status: 'completed' | 'refused' | 'failed'
        subjectEmail: string
        subjectUserId: string | null
        updatedAt: string
    }
}

export interface AuditDsarExportRequest {
    body: {
        organizationId?: string
        subjectEmail: string
        subjectUserId?: string
    }
}

export type AuditDsarExportResponse = {
    plan: {
        caveats: string[]
        complete: boolean
        sources: {
            reason?: string
            source: string
            status: 'collected' | 'unavailable'
        }[]
    }
    request: {
        artifact: Record<string, unknown> | null
        artifactHash: string | null
        completedAt: string | null
        createdAt: string
        id: string
        kind: 'export' | 'erasure'
        organizationId: string | null
        reason: string | null
        refusalCode:
            | 'legal-hold'
            | 'sole-organization-owner'
            | 'self-request'
            | 'open-access-review'
            | null
        refusalReason: string | null
        requestedBy: string
        sources: {
            reason?: string
            source: string
            status: 'collected' | 'unavailable'
        }[]
        status: 'completed' | 'refused' | 'failed'
        subjectEmail: string
        subjectUserId: string | null
        updatedAt: string
    }
}

export interface AuditDsarGetRequest {
    params: {
        id: string
    }
}

export type AuditDsarGetResponse = {
    artifact: Record<string, unknown> | null
    artifactHash: string | null
    completedAt: string | null
    createdAt: string
    id: string
    kind: 'export' | 'erasure'
    organizationId: string | null
    reason: string | null
    refusalCode:
        | 'legal-hold'
        | 'sole-organization-owner'
        | 'self-request'
        | 'open-access-review'
        | null
    refusalReason: string | null
    requestedBy: string
    sources: {
        reason?: string
        source: string
        status: 'collected' | 'unavailable'
    }[]
    status: 'completed' | 'refused' | 'failed'
    subjectEmail: string
    subjectUserId: string | null
    updatedAt: string
}

export interface AuditDsarListRequest {
    query?: {
        beforeId?: string
        kind?: 'export' | 'erasure'
        limit?: number
        status?: 'completed' | 'refused' | 'failed'
    }
}

export type AuditDsarListResponse = {
    hasMore: boolean
    items: {
        artifact: Record<string, unknown> | null
        artifactHash: string | null
        completedAt: string | null
        createdAt: string
        id: string
        kind: 'export' | 'erasure'
        organizationId: string | null
        reason: string | null
        refusalCode:
            | 'legal-hold'
            | 'sole-organization-owner'
            | 'self-request'
            | 'open-access-review'
            | null
        refusalReason: string | null
        requestedBy: string
        sources: {
            reason?: string
            source: string
            status: 'collected' | 'unavailable'
        }[]
        status: 'completed' | 'refused' | 'failed'
        subjectEmail: string
        subjectUserId: string | null
        updatedAt: string
    }[]
    nextCursor: string | null
}

export interface AuditEvidenceGenerateRequest {
    body: {
        from: string
        organizationId?: string
        to: string
    }
}

export type AuditEvidenceGenerateResponse = {
    bundle: {
        attestation: 'self-attestation-not-a-certification'
        caveats: string[]
        controlMapVersion: string
        createdAt: string
        generatedAt: string
        generatedBy: string
        id: string
        organizationId: string | null
        payload: Record<string, unknown>
        payloadHash: string
        periodFrom: string
        periodTo: string
        schemaVersion: string
        signature: string
        signatureAlgorithm: 'hmac-sha256' | 'sha256-unkeyed'
        signingKeyId: string | null
        summary: {
            chainOk: boolean
            controlsNotEvidenced: number
            controlsPartial: number
            controlsSatisfied: number
            controlsTotal: number
            evidenceItems: number
            evidenceUnavailable: number
        }
    }
    verification: {
        checks: {
            detail: string
            id: string
            ok: boolean
        }[]
        ok: boolean
    }
}

export interface AuditEvidenceGetRequest {
    params: {
        id: string
    }
}

export type AuditEvidenceGetResponse = {
    attestation: 'self-attestation-not-a-certification'
    caveats: string[]
    controlMapVersion: string
    createdAt: string
    generatedAt: string
    generatedBy: string
    id: string
    organizationId: string | null
    payload: Record<string, unknown>
    payloadHash: string
    periodFrom: string
    periodTo: string
    schemaVersion: string
    signature: string
    signatureAlgorithm: 'hmac-sha256' | 'sha256-unkeyed'
    signingKeyId: string | null
    summary: {
        chainOk: boolean
        controlsNotEvidenced: number
        controlsPartial: number
        controlsSatisfied: number
        controlsTotal: number
        evidenceItems: number
        evidenceUnavailable: number
    }
}

export interface AuditEvidenceListRequest {
    query?: {
        beforeId?: string
        limit?: number
    }
}

export type AuditEvidenceListResponse = {
    hasMore: boolean
    items: {
        attestation: 'self-attestation-not-a-certification'
        caveats: string[]
        controlMapVersion: string
        createdAt: string
        generatedAt: string
        generatedBy: string
        id: string
        organizationId: string | null
        payload: Record<string, unknown>
        payloadHash: string
        periodFrom: string
        periodTo: string
        schemaVersion: string
        signature: string
        signatureAlgorithm: 'hmac-sha256' | 'sha256-unkeyed'
        signingKeyId: string | null
        summary: {
            chainOk: boolean
            controlsNotEvidenced: number
            controlsPartial: number
            controlsSatisfied: number
            controlsTotal: number
            evidenceItems: number
            evidenceUnavailable: number
        }
    }[]
    nextCursor: string | null
}

export interface AuditEvidenceVerifyRequest {
    params: {
        id: string
    }
}

export type AuditEvidenceVerifyResponse = {
    bundle: {
        attestation: 'self-attestation-not-a-certification'
        caveats: string[]
        controlMapVersion: string
        createdAt: string
        generatedAt: string
        generatedBy: string
        id: string
        organizationId: string | null
        payload: Record<string, unknown>
        payloadHash: string
        periodFrom: string
        periodTo: string
        schemaVersion: string
        signature: string
        signatureAlgorithm: 'hmac-sha256' | 'sha256-unkeyed'
        signingKeyId: string | null
        summary: {
            chainOk: boolean
            controlsNotEvidenced: number
            controlsPartial: number
            controlsSatisfied: number
            controlsTotal: number
            evidenceItems: number
            evidenceUnavailable: number
        }
    }
    verification: {
        checks: {
            detail: string
            id: string
            ok: boolean
        }[]
        ok: boolean
    }
}

export interface AuditExportRequest {
    query?: {
        action?: string
        actorUserId?: string
        format?: 'ndjson' | 'csv'
        from?: string
        limit?: number
        projectId?: string
        resourceId?: string
        resourceType?: string
        serviceId?: string
        text?: string
        to?: string
    }
}

export type AuditExportResponse = {
    contentDisposition: string
    filename: string
    manifest: {
        complete: boolean
        count: number
        filters: {
            action?: string
            actorUserId?: string
            from?: string
            projectId?: string
            resourceId?: string
            resourceType?: string
            serviceId?: string
            text?: string
            to?: string
        }
        first: {
            hash: string
            id: number
            occurredAt: string
            prevHash: string | null
        } | null
        format: 'ndjson' | 'csv'
        generatedAt: string
        last: {
            hash: string
            id: number
            occurredAt: string
            prevHash: string | null
        } | null
        rowCap: number
        truncated: boolean
    }
    mediaType: string
    text: string
}

export interface AuditHoldCreateRequest {
    body: {
        actorUserId?: string
        projectId?: string
        reason: string
        resourceId?: string
        resourceType?: string
        scope: 'platform_audit' | 'auth_audit'
        windowFrom?: string
        windowTo?: string
    }
}

export type AuditHoldCreateResponse = {
    active: boolean
    actorUserId: string | null
    createdAt: string
    createdBy: string
    id: string
    projectId: string | null
    reason: string
    releasedAt: string | null
    releasedBy: string | null
    resourceId: string | null
    resourceType: string | null
    scope: 'platform_audit' | 'auth_audit'
    windowFrom: string | null
    windowTo: string | null
}

export interface AuditHoldReleaseRequest {
    params: {
        id: string
    }
    body: {
        reason: string
    }
}

export type AuditHoldReleaseResponse = {
    active: boolean
    actorUserId: string | null
    createdAt: string
    createdBy: string
    id: string
    projectId: string | null
    reason: string
    releasedAt: string | null
    releasedBy: string | null
    resourceId: string | null
    resourceType: string | null
    scope: 'platform_audit' | 'auth_audit'
    windowFrom: string | null
    windowTo: string | null
}

export interface AuditHoldsRequest {
    query?: {
        active?: 'true' | 'false'
        scope?: 'platform_audit' | 'auth_audit'
    }
}

export type AuditHoldsResponse = {
    items: {
        active: boolean
        actorUserId: string | null
        createdAt: string
        createdBy: string
        id: string
        projectId: string | null
        reason: string
        releasedAt: string | null
        releasedBy: string | null
        resourceId: string | null
        resourceType: string | null
        scope: 'platform_audit' | 'auth_audit'
        windowFrom: string | null
        windowTo: string | null
    }[]
}

export interface AuditListRequest {
    query?: {
        action?: string
        actorUserId?: string
        beforeId?: number
        from?: string
        limit?: number
        projectId?: string
        resourceId?: string
        resourceType?: string
        serviceId?: string
        text?: string
        to?: string
    }
}

export type AuditListResponse = {
    hasMore: boolean
    items: {
        action: string
        actorLabel: string
        actorUserId: string | null
        hash: string
        id: number
        ip: string | null
        metadata: {
            changedKeys?: string[]
            method?: string
            path?: string
            reason?: string
            status?: number
        }
        occurredAt: string
        prevHash: string | null
        projectId: string | null
        resourceId: string | null
        resourceType: string
        serviceId: string | null
        summary: string
        userAgent: string | null
    }[]
    nextCursor: number | null
}

export interface AuditPruneRequest {
    body: {
        confirm?: boolean
        dryRun?: boolean
    }
}

export type AuditPruneResponse = {
    blockedByHold: number
    checkpoint: {
        checkpointHash: string
        createdAt: string | null
        cutoff: string
        id: number | null
        lastPrunedHash: string
        lastPrunedId: number
        previousCheckpointHash: string | null
        prunedCount: number
    } | null
    cutoff: string
    deleted: number
    dryRun: boolean
    eligible: number
    generatedAt: string
    retentionDays: number
    skippedByLock: boolean
    truncated: boolean
}

export type AuditRetentionResponse = {
    checkpointCount: number
    configurationError: string | null
    cutoff: string | null
    enabled: boolean
    eventCount: number
    holds: {
        active: boolean
        actorUserId: string | null
        createdAt: string
        createdBy: string
        id: string
        projectId: string | null
        reason: string
        releasedAt: string | null
        releasedBy: string | null
        resourceId: string | null
        resourceType: string | null
        scope: 'platform_audit' | 'auth_audit'
        windowFrom: string | null
        windowTo: string | null
    }[]
    lastFailure: {
        blockedByHold: number | null
        checkpointId: number | null
        cutoff: string | null
        deleted: number | null
        eligible: number | null
        error: string | null
        finishedAt: string | null
        id: number
        notChecked: string[]
        scope:
            | 'platform_audit'
            | 'auth_audit'
            | 'runtime_logs'
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
        startedAt: string
        status: 'succeeded' | 'failed' | 'partial' | 'degraded'
        trigger: 'scheduled' | 'manual'
    } | null
    lastRun: {
        blockedByHold: number | null
        checkpointId: number | null
        cutoff: string | null
        deleted: number | null
        eligible: number | null
        error: string | null
        finishedAt: string | null
        id: number
        notChecked: string[]
        scope:
            | 'platform_audit'
            | 'auth_audit'
            | 'runtime_logs'
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
        startedAt: string
        status: 'succeeded' | 'failed' | 'partial' | 'degraded'
        trigger: 'scheduled' | 'manual'
    } | null
    latestCheckpoint: {
        checkpointHash: string
        createdAt: string | null
        cutoff: string
        id: number | null
        lastPrunedHash: string
        lastPrunedId: number
        previousCheckpointHash: string | null
        prunedCount: number
    } | null
    maxRows: number | null
    maximumRetentionDays: number
    minimumRetentionDays: number
    newest: {
        hash: string
        id: number
        occurredAt: string
        prevHash: string | null
    } | null
    oldest: {
        hash: string
        id: number
        occurredAt: string
        prevHash: string | null
    } | null
    retentionDays: number | null
    rowCap: number
    source: 'policy' | 'environment' | 'disabled'
    usable: boolean
}

export interface AuditRetentionEnforceRequest {
    body: {
        scope?:
            | 'platform_audit'
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
    }
}

export type AuditRetentionEnforceResponse = {
    blockedByHold: number | null
    checkpointId: number | null
    cutoff: string | null
    deleted: number | null
    eligible: number | null
    error: string | null
    finishedAt: string | null
    id: number
    notChecked: string[]
    scope:
        | 'platform_audit'
        | 'auth_audit'
        | 'runtime_logs'
        | 'metric_samples'
        | 'metric_rollups'
        | 'docker_activity'
        | 'request_events'
        | 'log_drain_deliveries'
    startedAt: string
    status: 'succeeded' | 'failed' | 'partial' | 'degraded'
    trigger: 'scheduled' | 'manual'
}

export interface AuditRetentionEnforceAllRequest {
    body: Record<string, never>
}

export type AuditRetentionEnforceAllResponse = {
    runs: {
        blockedByHold: number | null
        checkpointId: number | null
        cutoff: string | null
        deleted: number | null
        eligible: number | null
        error: string | null
        finishedAt: string | null
        id: number
        notChecked: string[]
        scope:
            | 'platform_audit'
            | 'auth_audit'
            | 'runtime_logs'
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
        startedAt: string
        status: 'succeeded' | 'failed' | 'partial' | 'degraded'
        trigger: 'scheduled' | 'manual'
    }[]
}

export type AuditRetentionPoliciesResponse = {
    items: {
        createdAt: string
        enabled: boolean
        id: string
        maxRows: number | null
        retentionDays: number
        retentionHours: number | null
        scope:
            | 'platform_audit'
            | 'auth_audit'
            | 'runtime_logs'
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
        updatedAt: string
        updatedBy: string | null
    }[]
}

export interface AuditRetentionUpdateRequest {
    body: {
        enabled: boolean
        maxRows?: number | null
        retentionDays: number
        retentionHours?: number | null
        scope:
            | 'platform_audit'
            | 'auth_audit'
            | 'runtime_logs'
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
    }
}

export type AuditRetentionUpdateResponse = {
    createdAt: string
    enabled: boolean
    id: string
    maxRows: number | null
    retentionDays: number
    retentionHours: number | null
    scope:
        | 'platform_audit'
        | 'auth_audit'
        | 'runtime_logs'
        | 'metric_samples'
        | 'metric_rollups'
        | 'docker_activity'
        | 'request_events'
        | 'log_drain_deliveries'
    updatedAt: string
    updatedBy: string | null
}

export interface AuditVerifyRequest {
    query?: {
        fromId?: number
        limit?: number
        toId?: number
    }
}

export type AuditVerifyResponse = {
    broken: {
        action: string
        checkpointId?: number
        id: number
        occurredAt: string
        reason:
            | 'hash-mismatch'
            | 'prev-hash-mismatch'
            | 'missing-chain-start'
            | 'checkpoint-hash-mismatch'
            | 'checkpoint-chain-mismatch'
            | 'checkpoint-missing'
            | 'checkpoint-gap'
    } | null
    checked: number
    ok: boolean
}

export type AuthSessionResponse = {
    assurance: {
        aal: number
        critical: boolean
        stepUp: boolean
        verifiedAt: string | null
    }
    capabilities: string[]
    credential: 'session' | 'api_token' | 'device_session'
    session: {
        createdAt: string
        expiresAt: string
        id: string
        impersonatedBy: string | null
        ipAddress: string | null
        userAgent: string | null
    }
    user: {
        email: string
        id: string
        name: string
        role: string | null
    }
}

export interface BackupsCopyRequest {
    params: {
        backupId: string
    }
}

export type BackupsCopyResponse = {
    backup: {
        createdAt: string
        database: string
        encryption: {
            algorithm: 'aes-256-gcm' | null
            kdfVersion: number | null
            keyVersion: number | null
            status: 'encrypted' | 'unencrypted'
            version: number | null
        }
        error: string | null
        format: 'custom'
        id: string
        lastDrill: {
            durationMs: number
            fileCount: number | null
            finishedAt: string
            kind: 'database' | 'volume'
            message: string
            scratchName: string | null
            startedAt: string
            status: 'passed' | 'failed'
            tableCount: number | null
        } | null
        remote: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        secondary: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        sha256: string | null
        sizeBytes: number
        source: 'local' | 'remote'
        sourceDestination: 'primary' | 'secondary' | null
        status: 'creating' | 'completed' | 'failed'
    }
    message: string
}

export interface BackupsCreateRequest {
    body: Record<string, never>
}

export type BackupsCreateResponse = {
    createdAt: string
    database: string
    encryption: {
        algorithm: 'aes-256-gcm' | null
        kdfVersion: number | null
        keyVersion: number | null
        status: 'encrypted' | 'unencrypted'
        version: number | null
    }
    error: string | null
    format: 'custom'
    id: string
    lastDrill: {
        durationMs: number
        fileCount: number | null
        finishedAt: string
        kind: 'database' | 'volume'
        message: string
        scratchName: string | null
        startedAt: string
        status: 'passed' | 'failed'
        tableCount: number | null
    } | null
    remote: {
        destination: string | null
        error: string | null
        etag: string | null
        objectKey: string | null
        sizeBytes: number | null
        status: 'not-configured' | 'ok' | 'unverified' | 'failed'
        uploadedAt: string | null
    }
    secondary: {
        destination: string | null
        error: string | null
        etag: string | null
        objectKey: string | null
        sizeBytes: number | null
        status: 'not-configured' | 'ok' | 'unverified' | 'failed'
        uploadedAt: string | null
    }
    sha256: string | null
    sizeBytes: number
    source: 'local' | 'remote'
    sourceDestination: 'primary' | 'secondary' | null
    status: 'creating' | 'completed' | 'failed'
}

export interface BackupsDeleteRequest {
    params: {
        backupId: string
    }
}

export type BackupsDeleteResponse = {
    message: string
    success: boolean
}

export interface BackupsDownloadRequest {
    params: {
        backupId: string
    }
}

export type BackupsDownloadResponse = {
    backupId: string
    content: string
    contentType: 'application/octet-stream'
    filename: string
    sizeBytes: number
    source: 'local' | 'primary' | 'secondary'
}

export interface BackupsDrillRequest {
    params: {
        backupId: string
    }
}

export type BackupsDrillResponse = {
    backup: {
        createdAt: string
        database: string
        encryption: {
            algorithm: 'aes-256-gcm' | null
            kdfVersion: number | null
            keyVersion: number | null
            status: 'encrypted' | 'unencrypted'
            version: number | null
        }
        error: string | null
        format: 'custom'
        id: string
        lastDrill: {
            durationMs: number
            fileCount: number | null
            finishedAt: string
            kind: 'database' | 'volume'
            message: string
            scratchName: string | null
            startedAt: string
            status: 'passed' | 'failed'
            tableCount: number | null
        } | null
        remote: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        secondary: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        sha256: string | null
        sizeBytes: number
        source: 'local' | 'remote'
        sourceDestination: 'primary' | 'secondary' | null
        status: 'creating' | 'completed' | 'failed'
    }
    drill: {
        durationMs: number
        fileCount: number | null
        finishedAt: string
        kind: 'database' | 'volume'
        message: string
        scratchName: string | null
        startedAt: string
        status: 'passed' | 'failed'
        tableCount: number | null
    }
    message: string
}

export type BackupsListResponse = {
    backups: {
        createdAt: string
        database: string
        encryption: {
            algorithm: 'aes-256-gcm' | null
            kdfVersion: number | null
            keyVersion: number | null
            status: 'encrypted' | 'unencrypted'
            version: number | null
        }
        error: string | null
        format: 'custom'
        id: string
        lastDrill: {
            durationMs: number
            fileCount: number | null
            finishedAt: string
            kind: 'database' | 'volume'
            message: string
            scratchName: string | null
            startedAt: string
            status: 'passed' | 'failed'
            tableCount: number | null
        } | null
        remote: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        secondary: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        sha256: string | null
        sizeBytes: number
        source: 'local' | 'remote'
        sourceDestination: 'primary' | 'secondary' | null
        status: 'creating' | 'completed' | 'failed'
    }[]
    copyCounts: {
        bothRemote: number
        local: number
        localOnly: number
        primary: number
        primaryOnly: number
        remoteOnly: number
        secondary: number
        secondaryOnly: number
        total: number
    }
    destination: {
        bucket: string | null
        configured: boolean
        endpoint: string | null
        healthy: boolean | null
        misconfigured: boolean
        prefix: string | null
        reason: string | null
    }
    encryption: {
        activeKeyVersion?: number
        algorithm: 'aes-256-gcm' | null
        configured: boolean
        keyVersions?: number[]
        misconfigured: boolean
        reason: string | null
    }
    lastBackup: {
        createdAt: string
        database: string
        encryption: {
            algorithm: 'aes-256-gcm' | null
            kdfVersion: number | null
            keyVersion: number | null
            status: 'encrypted' | 'unencrypted'
            version: number | null
        }
        error: string | null
        format: 'custom'
        id: string
        lastDrill: {
            durationMs: number
            fileCount: number | null
            finishedAt: string
            kind: 'database' | 'volume'
            message: string
            scratchName: string | null
            startedAt: string
            status: 'passed' | 'failed'
            tableCount: number | null
        } | null
        remote: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        secondary: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        sha256: string | null
        sizeBytes: number
        source: 'local' | 'remote'
        sourceDestination: 'primary' | 'secondary' | null
        status: 'creating' | 'completed' | 'failed'
    } | null
    retentionKeep: number
    secondaryDestination: {
        bucket: string | null
        configured: boolean
        endpoint: string | null
        healthy: boolean | null
        misconfigured: boolean
        prefix: string | null
        reason: string | null
    }
    totalSizeBytes: number
}

export interface BackupsRestoreRequest {
    params: {
        backupId: string
    }
    body?: {
        confirm?: boolean
    }
}

export type BackupsRestoreResponse = {
    backupId: string
    database: string
    message: string
    restoredAt: string
    source: 'local' | 'primary' | 'secondary'
}

export interface BackupsRunsRequest {
    query?: {
        limit?: number
    }
}

export type BackupsRunsResponse = {
    runs: {
        backupId: string | null
        drillMessage: string | null
        drillStatus: 'not-requested' | 'passed' | 'failed'
        error: string | null
        finishedAt: string | null
        id: string
        pruned: number
        sha256: string | null
        sizeBytes: number | null
        startedAt: string
        status: 'running' | 'completed' | 'failed'
        trigger: 'scheduled' | 'manual'
    }[]
}

export type BackupsScheduleResponse = {
    backgroundCredentialConfigured: boolean
    drillAfter: boolean
    enabled: boolean
    intervalSeconds: number
    lastAttemptAt: string | null
    lastBackupId: string | null
    lastError: string | null
    lastSuccessAt: string | null
    nextRunAt: string | null
    retentionKeep: number
    updatedAt: string
}

export interface BackupsUpdateScheduleRequest {
    body: {
        drillAfter: boolean
        enabled: boolean
        intervalSeconds: number
        retentionKeep: number
    }
}

export type BackupsUpdateScheduleResponse = {
    backgroundCredentialConfigured: boolean
    drillAfter: boolean
    enabled: boolean
    intervalSeconds: number
    lastAttemptAt: string | null
    lastBackupId: string | null
    lastError: string | null
    lastSuccessAt: string | null
    nextRunAt: string | null
    retentionKeep: number
    updatedAt: string
}

export interface BillingAccountsCreateRequest {
    body: {
        address?: Record<string, unknown>
        billingEmail?: string
        currency?: string
        displayName: string
        provider?: 'manual' | 'stripe'
        taxExempt?: boolean
        taxId?: string | null
        taxRateBps?: number
    }
}

export type BillingAccountsCreateResponse = {
    address: Record<string, unknown>
    billingEmail: string | null
    createdAt: string
    currency: string
    displayName: string
    id: string
    provider: 'manual' | 'stripe'
    status: 'active' | 'suspended' | 'closed'
    taxExempt: boolean
    taxId: string | null
    taxRateBps: number
    updatedAt: string
}

export type BillingAccountsGetResponse = {
    address: Record<string, unknown>
    billingEmail: string | null
    createdAt: string
    currency: string
    displayName: string
    id: string
    provider: 'manual' | 'stripe'
    status: 'active' | 'suspended' | 'closed'
    taxExempt: boolean
    taxId: string | null
    taxRateBps: number
    updatedAt: string
} | null

export type BillingAccountsPaymentMethodsResponse = {
    paymentMethods: {
        brand: string | null
        expMonth: number | null
        expYear: number | null
        id: string
        isDefault: boolean
        last4: string | null
        provider: 'manual' | 'stripe'
        type: 'card' | 'bank_transfer' | 'manual'
    }[]
    total: number
}

export interface BillingAccountsUpdateRequest {
    body: {
        address?: Record<string, unknown>
        billingEmail?: string | null
        currency?: string
        displayName?: string
        metadata?: Record<string, unknown>
        taxExempt?: boolean
        taxId?: string | null
        taxRateBps?: number
    }
}

export type BillingAccountsUpdateResponse = {
    address: Record<string, unknown>
    billingEmail: string | null
    createdAt: string
    currency: string
    displayName: string
    id: string
    provider: 'manual' | 'stripe'
    status: 'active' | 'suspended' | 'closed'
    taxExempt: boolean
    taxId: string | null
    taxRateBps: number
    updatedAt: string
}

export interface BillingBudgetsAlertsRequest {
    query?: {
        range?: '7d' | '30d' | '90d'
    }
}

export type BillingBudgetsAlertsResponse = {
    alerts: {
        budgetId: string
        createdAt: string
        currency: string
        id: string
        observedAmountMinor: number
        periodEnd: string
        periodStart: string
        status: 'recorded' | 'acknowledged'
        thresholdPercent: number
    }[]
    total: number
}

export interface BillingBudgetsCreateRequest {
    body: {
        amountMinor: number
        costCentreId?: string
        currency: string
        environment?: string
        name: string
        notifyEmails?: string[]
        period?: 'monthly' | 'quarterly' | 'annual'
        projectId?: string
        scope: 'organization' | 'project' | 'cost_centre'
        thresholds?: number[]
    }
}

export type BillingBudgetsCreateResponse = {
    amountMinor: number
    costCentreId: string | null
    createdAt: string
    currency: string
    enabled: boolean
    environment: string | null
    id: string
    name: string
    notifyEmails: string[]
    period: 'monthly' | 'quarterly' | 'annual'
    projectId: string | null
    scope: 'organization' | 'project' | 'cost_centre'
    thresholds: number[]
    updatedAt: string
}

export interface BillingBudgetsEvaluateRequest {
    body: {
        range?: '7d' | '30d' | '90d'
    }
}

export type BillingBudgetsEvaluateResponse = {
    generatedAt: string
    statuses: {
        alerts: {
            budgetId: string
            createdAt: string
            currency: string
            id: string
            observedAmountMinor: number
            periodEnd: string
            periodStart: string
            status: 'recorded' | 'acknowledged'
            thresholdPercent: number
        }[]
        budget: {
            amountMinor: number
            costCentreId: string | null
            createdAt: string
            currency: string
            enabled: boolean
            environment: string | null
            id: string
            name: string
            notifyEmails: string[]
            period: 'monthly' | 'quarterly' | 'annual'
            projectId: string | null
            scope: 'organization' | 'project' | 'cost_centre'
            thresholds: number[]
            updatedAt: string
        }
        notChecked: boolean
        observedAmountMinor: number | null
        periodEnd: string
        periodStart: string
        reason: string | null
        state: 'under' | 'warning' | 'exceeded' | 'not_checked'
        utilizationBps: number | null
    }[]
}

export type BillingBudgetsListResponse = {
    budgets: {
        amountMinor: number
        costCentreId: string | null
        createdAt: string
        currency: string
        enabled: boolean
        environment: string | null
        id: string
        name: string
        notifyEmails: string[]
        period: 'monthly' | 'quarterly' | 'annual'
        projectId: string | null
        scope: 'organization' | 'project' | 'cost_centre'
        thresholds: number[]
        updatedAt: string
    }[]
    total: number
}

export interface BillingBudgetsRemoveRequest {
    body: {
        id: string
    }
}

export type BillingBudgetsRemoveResponse = {
    deleted: boolean
}

export interface BillingBudgetsStatusRequest {
    query?: {
        range?: '7d' | '30d' | '90d'
    }
}

export type BillingBudgetsStatusResponse = {
    generatedAt: string
    statuses: {
        alerts: {
            budgetId: string
            createdAt: string
            currency: string
            id: string
            observedAmountMinor: number
            periodEnd: string
            periodStart: string
            status: 'recorded' | 'acknowledged'
            thresholdPercent: number
        }[]
        budget: {
            amountMinor: number
            costCentreId: string | null
            createdAt: string
            currency: string
            enabled: boolean
            environment: string | null
            id: string
            name: string
            notifyEmails: string[]
            period: 'monthly' | 'quarterly' | 'annual'
            projectId: string | null
            scope: 'organization' | 'project' | 'cost_centre'
            thresholds: number[]
            updatedAt: string
        }
        notChecked: boolean
        observedAmountMinor: number | null
        periodEnd: string
        periodStart: string
        reason: string | null
        state: 'under' | 'warning' | 'exceeded' | 'not_checked'
        utilizationBps: number | null
    }[]
}

export interface BillingBudgetsUpdateRequest {
    body: {
        amountMinor?: number
        currency?: string
        enabled?: boolean
        environment?: string | null
        id: string
        name?: string
        notifyEmails?: string[]
        period?: 'monthly' | 'quarterly' | 'annual'
        thresholds?: number[]
    }
}

export type BillingBudgetsUpdateResponse = {
    amountMinor: number
    costCentreId: string | null
    createdAt: string
    currency: string
    enabled: boolean
    environment: string | null
    id: string
    name: string
    notifyEmails: string[]
    period: 'monthly' | 'quarterly' | 'annual'
    projectId: string | null
    scope: 'organization' | 'project' | 'cost_centre'
    thresholds: number[]
    updatedAt: string
}

export interface BillingCheckoutCreateRequest {
    body: {
        cancelUrl: string
        idempotencyKey: string
        planId: string
        successUrl: string
    }
}

export type BillingCheckoutCreateResponse = {
    amountMinor: number | null
    createdAt: string
    currency: string
    expiresAt: string | null
    id: string
    instructions: string | null
    manual: boolean
    planId: string
    provider: 'manual' | 'stripe'
    status: 'open' | 'completed' | 'expired' | 'canceled' | 'failed'
    url: string | null
}

export interface BillingCheckoutGetRequest {
    query: {
        id: string
    }
}

export type BillingCheckoutGetResponse = {
    amountMinor: number | null
    createdAt: string
    currency: string
    expiresAt: string | null
    id: string
    instructions: string | null
    manual: boolean
    planId: string
    provider: 'manual' | 'stripe'
    status: 'open' | 'completed' | 'expired' | 'canceled' | 'failed'
    url: string | null
}

export interface BillingCostCentresAssignRequest {
    body: {
        costCentreId: string
        environment?: string
        projectId: string
    }
}

export type BillingCostCentresAssignResponse = {
    createdAt: string
    environment: string
    id: string
    projectId: string
}

export interface BillingCostCentresCreateRequest {
    body: {
        code: string
        description?: string
        name: string
    }
}

export type BillingCostCentresCreateResponse = {
    assignments: {
        createdAt: string
        environment: string
        id: string
        projectId: string
    }[]
    code: string
    createdAt: string
    description: string | null
    id: string
    name: string
    updatedAt: string
}

export type BillingCostCentresListResponse = {
    costCentres: {
        assignments: {
            createdAt: string
            environment: string
            id: string
            projectId: string
        }[]
        code: string
        createdAt: string
        description: string | null
        id: string
        name: string
        updatedAt: string
    }[]
    total: number
}

export interface BillingCostCentresRemoveRequest {
    body: {
        id: string
    }
}

export type BillingCostCentresRemoveResponse = {
    deleted: boolean
}

export interface BillingCostCentresUnassignRequest {
    body: {
        assignmentId: string
    }
}

export type BillingCostCentresUnassignResponse = {
    deleted: boolean
}

export interface BillingCostCentresUpdateRequest {
    body: {
        code?: string
        description?: string | null
        id: string
        name?: string
    }
}

export type BillingCostCentresUpdateResponse = {
    assignments: {
        createdAt: string
        environment: string
        id: string
        projectId: string
    }[]
    code: string
    createdAt: string
    description: string | null
    id: string
    name: string
    updatedAt: string
}

export interface BillingInvoicesCreateDraftRequest {
    body: {
        notes?: string
        periodEnd: string
        periodStart: string
        taxRateBps?: number
    }
}

export type BillingInvoicesCreateDraftResponse = {
    amountDueMinor: number
    amountPaidMinor: number
    createdAt: string
    currency: string
    dueAt: string | null
    dunning: {
        attemptNumber: number
        attemptedAt: string | null
        error: string | null
        id: string
        nextRetryAt: string | null
        scheduledFor: string | null
        status: 'scheduled' | 'attempted' | 'succeeded' | 'failed' | 'skipped'
    }[]
    events: {
        actor: 'manual' | 'webhook' | 'system'
        createdAt: string
        fromStatus: string | null
        id: number
        reason: string | null
        toStatus: string
    }[]
    id: string
    issuedAt: string | null
    lines: {
        amountMinor: number
        costCentreId: string | null
        currency: string
        description: string
        environment: string | null
        id: string
        kind: 'usage' | 'subscription' | 'adjustment' | 'tax'
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
            | null
        projectId: string | null
        quantity: number
        unit: string | null
        unitPriceMinor: number | null
        unitSize: number | null
    }[]
    notes: string | null
    number: string
    paidAt: string | null
    periodEnd: string
    periodStart: string
    provider: 'manual' | 'stripe'
    status: 'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'
    subtotalMinor: number
    taxBehavior: 'exclusive' | 'inclusive'
    taxMinor: number
    taxRateBps: number
    taxReverseCharge: boolean
    totalMinor: number
    updatedAt: string
    voidedAt: string | null
}

export interface BillingInvoicesExportCsvRequest {
    body: {
        id: string
    }
}

export type BillingInvoicesExportCsvResponse = {
    filename: string
    mediaType: string
    text: string
}

export interface BillingInvoicesGetRequest {
    query: {
        id: string
    }
}

export type BillingInvoicesGetResponse = {
    amountDueMinor: number
    amountPaidMinor: number
    createdAt: string
    currency: string
    dueAt: string | null
    dunning: {
        attemptNumber: number
        attemptedAt: string | null
        error: string | null
        id: string
        nextRetryAt: string | null
        scheduledFor: string | null
        status: 'scheduled' | 'attempted' | 'succeeded' | 'failed' | 'skipped'
    }[]
    events: {
        actor: 'manual' | 'webhook' | 'system'
        createdAt: string
        fromStatus: string | null
        id: number
        reason: string | null
        toStatus: string
    }[]
    id: string
    issuedAt: string | null
    lines: {
        amountMinor: number
        costCentreId: string | null
        currency: string
        description: string
        environment: string | null
        id: string
        kind: 'usage' | 'subscription' | 'adjustment' | 'tax'
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
            | null
        projectId: string | null
        quantity: number
        unit: string | null
        unitPriceMinor: number | null
        unitSize: number | null
    }[]
    notes: string | null
    number: string
    paidAt: string | null
    periodEnd: string
    periodStart: string
    provider: 'manual' | 'stripe'
    status: 'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'
    subtotalMinor: number
    taxBehavior: 'exclusive' | 'inclusive'
    taxMinor: number
    taxRateBps: number
    taxReverseCharge: boolean
    totalMinor: number
    updatedAt: string
    voidedAt: string | null
}

export interface BillingInvoicesIssueRequest {
    body: {
        id: string
    }
}

export type BillingInvoicesIssueResponse = {
    amountDueMinor: number
    amountPaidMinor: number
    createdAt: string
    currency: string
    dueAt: string | null
    dunning: {
        attemptNumber: number
        attemptedAt: string | null
        error: string | null
        id: string
        nextRetryAt: string | null
        scheduledFor: string | null
        status: 'scheduled' | 'attempted' | 'succeeded' | 'failed' | 'skipped'
    }[]
    events: {
        actor: 'manual' | 'webhook' | 'system'
        createdAt: string
        fromStatus: string | null
        id: number
        reason: string | null
        toStatus: string
    }[]
    id: string
    issuedAt: string | null
    lines: {
        amountMinor: number
        costCentreId: string | null
        currency: string
        description: string
        environment: string | null
        id: string
        kind: 'usage' | 'subscription' | 'adjustment' | 'tax'
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
            | null
        projectId: string | null
        quantity: number
        unit: string | null
        unitPriceMinor: number | null
        unitSize: number | null
    }[]
    notes: string | null
    number: string
    paidAt: string | null
    periodEnd: string
    periodStart: string
    provider: 'manual' | 'stripe'
    status: 'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'
    subtotalMinor: number
    taxBehavior: 'exclusive' | 'inclusive'
    taxMinor: number
    taxRateBps: number
    taxReverseCharge: boolean
    totalMinor: number
    updatedAt: string
    voidedAt: string | null
}

export interface BillingInvoicesListRequest {
    query?: {
        limit?: number
        offset?: number
        status?:
            'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'
    }
}

export type BillingInvoicesListResponse = {
    invoices: {
        amountDueMinor: number
        amountPaidMinor: number
        createdAt: string
        currency: string
        dueAt: string | null
        id: string
        issuedAt: string | null
        notes: string | null
        number: string
        paidAt: string | null
        periodEnd: string
        periodStart: string
        provider: 'manual' | 'stripe'
        status:
            'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'
        subtotalMinor: number
        taxBehavior: 'exclusive' | 'inclusive'
        taxMinor: number
        taxRateBps: number
        taxReverseCharge: boolean
        totalMinor: number
        updatedAt: string
        voidedAt: string | null
    }[]
    total: number
}

export interface BillingInvoicesMarkPaidRequest {
    body: {
        id: string
        note?: string
    }
}

export type BillingInvoicesMarkPaidResponse = {
    amountDueMinor: number
    amountPaidMinor: number
    createdAt: string
    currency: string
    dueAt: string | null
    dunning: {
        attemptNumber: number
        attemptedAt: string | null
        error: string | null
        id: string
        nextRetryAt: string | null
        scheduledFor: string | null
        status: 'scheduled' | 'attempted' | 'succeeded' | 'failed' | 'skipped'
    }[]
    events: {
        actor: 'manual' | 'webhook' | 'system'
        createdAt: string
        fromStatus: string | null
        id: number
        reason: string | null
        toStatus: string
    }[]
    id: string
    issuedAt: string | null
    lines: {
        amountMinor: number
        costCentreId: string | null
        currency: string
        description: string
        environment: string | null
        id: string
        kind: 'usage' | 'subscription' | 'adjustment' | 'tax'
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
            | null
        projectId: string | null
        quantity: number
        unit: string | null
        unitPriceMinor: number | null
        unitSize: number | null
    }[]
    notes: string | null
    number: string
    paidAt: string | null
    periodEnd: string
    periodStart: string
    provider: 'manual' | 'stripe'
    status: 'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'
    subtotalMinor: number
    taxBehavior: 'exclusive' | 'inclusive'
    taxMinor: number
    taxRateBps: number
    taxReverseCharge: boolean
    totalMinor: number
    updatedAt: string
    voidedAt: string | null
}

export interface BillingInvoicesMarkUncollectibleRequest {
    body: {
        id: string
        reason: string
    }
}

export type BillingInvoicesMarkUncollectibleResponse = {
    amountDueMinor: number
    amountPaidMinor: number
    createdAt: string
    currency: string
    dueAt: string | null
    dunning: {
        attemptNumber: number
        attemptedAt: string | null
        error: string | null
        id: string
        nextRetryAt: string | null
        scheduledFor: string | null
        status: 'scheduled' | 'attempted' | 'succeeded' | 'failed' | 'skipped'
    }[]
    events: {
        actor: 'manual' | 'webhook' | 'system'
        createdAt: string
        fromStatus: string | null
        id: number
        reason: string | null
        toStatus: string
    }[]
    id: string
    issuedAt: string | null
    lines: {
        amountMinor: number
        costCentreId: string | null
        currency: string
        description: string
        environment: string | null
        id: string
        kind: 'usage' | 'subscription' | 'adjustment' | 'tax'
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
            | null
        projectId: string | null
        quantity: number
        unit: string | null
        unitPriceMinor: number | null
        unitSize: number | null
    }[]
    notes: string | null
    number: string
    paidAt: string | null
    periodEnd: string
    periodStart: string
    provider: 'manual' | 'stripe'
    status: 'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'
    subtotalMinor: number
    taxBehavior: 'exclusive' | 'inclusive'
    taxMinor: number
    taxRateBps: number
    taxReverseCharge: boolean
    totalMinor: number
    updatedAt: string
    voidedAt: string | null
}

export interface BillingInvoicesPdfRequest {
    body: {
        id: string
    }
}

export type BillingInvoicesPdfResponse = {
    byteLength: number
    contentBase64: string
    filename: string
    generatedAt: string
    invoiceId: string
    mediaType: 'application/pdf'
    number: string
    sha256: string
}

export interface BillingInvoicesPdfArtifactRequest {
    query: {
        id: string
    }
}

export type BillingInvoicesPdfArtifactResponse = {
    byteLength: number
    createdAt: string
    filename: string
    id: string
    invoiceId: string
    mediaType: 'application/pdf'
    number: string
    sha256: string
    updatedAt: string
}

export interface BillingInvoicesPreviewRequest {
    query: {
        periodEnd: string
        periodStart: string
    }
}

export type BillingInvoicesPreviewResponse = {
    complete: boolean
    currency: string
    lines: {
        amountMinor: number
        costCentreId: string | null
        currency: string
        description: string
        environment: string | null
        id: string
        kind: 'usage' | 'subscription' | 'adjustment' | 'tax'
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
            | null
        projectId: string | null
        quantity: number
        unit: string | null
        unitPriceMinor: number | null
        unitSize: number | null
    }[]
    notChecked: string[]
    periodEnd: string
    periodStart: string
    subtotalMinor: number
    taxMinor: number
    taxRateBps: number
    totalMinor: number
}

export interface BillingInvoicesReconciliationRequest {
    query: {
        id: string
    }
}

export type BillingInvoicesReconciliationResponse = {
    currency: string
    fullyReconciled: boolean
    generatedAt: string
    invoiceId: string
    lines: {
        amountMinor: number
        arithmetic: string | null
        computedAmountMinor: number | null
        description: string
        invoiceLineId: string
        kind: 'usage' | 'subscription' | 'adjustment' | 'tax'
        meteredQuantity: number | null
        priceSheetRef: string | null
        rateMinorPerUnit: number | null
        reason: string | null
        status: 'explained' | 'unexplained'
        unit: string | null
        unitSize: number | null
        window: {
            from: string
            to: string
        }
    }[]
    number: string
    periodEnd: string
    periodStart: string
}

export interface BillingInvoicesRetryRequest {
    body: {
        id: string
    }
}

export type BillingInvoicesRetryResponse = {
    amountDueMinor: number
    amountPaidMinor: number
    createdAt: string
    currency: string
    dueAt: string | null
    dunning: {
        attemptNumber: number
        attemptedAt: string | null
        error: string | null
        id: string
        nextRetryAt: string | null
        scheduledFor: string | null
        status: 'scheduled' | 'attempted' | 'succeeded' | 'failed' | 'skipped'
    }[]
    events: {
        actor: 'manual' | 'webhook' | 'system'
        createdAt: string
        fromStatus: string | null
        id: number
        reason: string | null
        toStatus: string
    }[]
    id: string
    issuedAt: string | null
    lines: {
        amountMinor: number
        costCentreId: string | null
        currency: string
        description: string
        environment: string | null
        id: string
        kind: 'usage' | 'subscription' | 'adjustment' | 'tax'
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
            | null
        projectId: string | null
        quantity: number
        unit: string | null
        unitPriceMinor: number | null
        unitSize: number | null
    }[]
    notes: string | null
    number: string
    paidAt: string | null
    periodEnd: string
    periodStart: string
    provider: 'manual' | 'stripe'
    status: 'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'
    subtotalMinor: number
    taxBehavior: 'exclusive' | 'inclusive'
    taxMinor: number
    taxRateBps: number
    taxReverseCharge: boolean
    totalMinor: number
    updatedAt: string
    voidedAt: string | null
}

export interface BillingInvoicesVoidRequest {
    body: {
        id: string
        reason: string
    }
}

export type BillingInvoicesVoidResponse = {
    amountDueMinor: number
    amountPaidMinor: number
    createdAt: string
    currency: string
    dueAt: string | null
    dunning: {
        attemptNumber: number
        attemptedAt: string | null
        error: string | null
        id: string
        nextRetryAt: string | null
        scheduledFor: string | null
        status: 'scheduled' | 'attempted' | 'succeeded' | 'failed' | 'skipped'
    }[]
    events: {
        actor: 'manual' | 'webhook' | 'system'
        createdAt: string
        fromStatus: string | null
        id: number
        reason: string | null
        toStatus: string
    }[]
    id: string
    issuedAt: string | null
    lines: {
        amountMinor: number
        costCentreId: string | null
        currency: string
        description: string
        environment: string | null
        id: string
        kind: 'usage' | 'subscription' | 'adjustment' | 'tax'
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
            | null
        projectId: string | null
        quantity: number
        unit: string | null
        unitPriceMinor: number | null
        unitSize: number | null
    }[]
    notes: string | null
    number: string
    paidAt: string | null
    periodEnd: string
    periodStart: string
    provider: 'manual' | 'stripe'
    status: 'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'
    subtotalMinor: number
    taxBehavior: 'exclusive' | 'inclusive'
    taxMinor: number
    taxRateBps: number
    taxReverseCharge: boolean
    totalMinor: number
    updatedAt: string
    voidedAt: string | null
}

export type BillingMetaGetResponse = {
    currencies: string[]
    currency: string
    plans: {
        id: string
        name: string
        prices: {
            amountMinor: number
            currency: string
            interval: 'month' | 'year'
            planId: string
        }[]
    }[]
    providers: {
        configured: boolean
        provider: 'manual' | 'stripe'
        reason: string
    }[]
}

export interface BillingPlansApplyChangeRequest {
    body: {
        seats: number
        targetPlanId: string
    }
}

export type BillingPlansApplyChangeResponse = {
    auditRef: string | null
    billingAccountId: string
    createdAt: string
    currency: string
    effectiveAt: string
    fromPlanId: string | null
    fromSeats: number
    id: string
    proratedChargeMinor: number
    provider: 'manual' | 'stripe'
    toPlanId: string
    toSeats: number
}

export interface BillingPlansChangeHistoryRequest {
    query?: {
        limit?: number
        offset?: number
    }
}

export type BillingPlansChangeHistoryResponse = {
    changes: {
        auditRef: string | null
        billingAccountId: string
        createdAt: string
        currency: string
        effectiveAt: string
        fromPlanId: string | null
        fromSeats: number
        id: string
        proratedChargeMinor: number
        provider: 'manual' | 'stripe'
        toPlanId: string
        toSeats: number
    }[]
    total: number
}

export interface BillingPlansPreviewChangeRequest {
    query: {
        seats: number
        targetPlanId: string
    }
}

export type BillingPlansPreviewChangeResponse = {
    currency: string
    currentPlan: {
        currency: string
        interval: 'month' | 'year' | null
        name: string
        planId: string
        priceAmountMinor: number | null
    } | null
    currentSeats: number
    currentUsage: {
        seats: number
        services: number
        storageBytes: number
    } | null
    effectiveAt: string
    lines: {
        amountMinor: number
        currency: string
        description: string
        kind: 'plan_price_difference' | 'seat_difference' | 'remaining_period'
    }[]
    periodEnd: string
    periodStart: string
    proratedChargeMinor: number
    refusal: {
        code: 'below_current_usage' | 'usage_not_checked'
        exceeding: {
            current: number
            kind: 'seats' | 'services' | 'storage'
            limit: number
        }[]
    } | null
    remainingFractionBps: number
    seatDelta: number
    seats: number
    targetPlan: {
        currency: string
        interval: 'month' | 'year' | null
        name: string
        planId: string
        priceAmountMinor: number | null
    }
    targetPlanId: string
    targetSeats: number
}

export interface BillingPlansSetPriceRequest {
    body: {
        amountMinor: number
        currency: string
        interval: 'month' | 'year'
        planId: string
    }
}

export type BillingPlansSetPriceResponse = {
    amountMinor: number
    currency: string
    interval: 'month' | 'year'
    planId: string
}

export interface BillingPriceSheetsActivateRequest {
    body: {
        id: string
    }
}

export type BillingPriceSheetsActivateResponse = {
    createdAt: string
    currency: string
    effectiveFrom: string
    effectiveTo: string | null
    id: string
    name: string
    rates: {
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
        priceMinor: number
        unit: string
        unitSize: number
    }[]
    status: 'draft' | 'active' | 'archived'
    updatedAt: string
    version: number
}

export interface BillingPriceSheetsArchiveRequest {
    body: {
        id: string
    }
}

export type BillingPriceSheetsArchiveResponse = {
    createdAt: string
    currency: string
    effectiveFrom: string
    effectiveTo: string | null
    id: string
    name: string
    rates: {
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
        priceMinor: number
        unit: string
        unitSize: number
    }[]
    status: 'draft' | 'active' | 'archived'
    updatedAt: string
    version: number
}

export interface BillingPriceSheetsCreateRequest {
    body: {
        currency: string
        effectiveFrom?: string
        effectiveTo?: string | null
        name: string
        rates: {
            metric:
                | 'cpu_core_seconds'
                | 'memory_byte_seconds'
                | 'egress_bytes'
                | 'storage_byte_seconds'
            priceMinor: number
            unit: string
            unitSize: number
        }[]
        version: number
    }
}

export type BillingPriceSheetsCreateResponse = {
    createdAt: string
    currency: string
    effectiveFrom: string
    effectiveTo: string | null
    id: string
    name: string
    rates: {
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
        priceMinor: number
        unit: string
        unitSize: number
    }[]
    status: 'draft' | 'active' | 'archived'
    updatedAt: string
    version: number
}

export interface BillingPriceSheetsListRequest {
    query?: {
        currency?: string
        status?: 'draft' | 'active' | 'archived'
    }
}

export type BillingPriceSheetsListResponse = {
    priceSheets: {
        createdAt: string
        currency: string
        effectiveFrom: string
        effectiveTo: string | null
        id: string
        name: string
        rates: {
            metric:
                | 'cpu_core_seconds'
                | 'memory_byte_seconds'
                | 'egress_bytes'
                | 'storage_byte_seconds'
            priceMinor: number
            unit: string
            unitSize: number
        }[]
        status: 'draft' | 'active' | 'archived'
        updatedAt: string
        version: number
    }[]
    total: number
}

export interface BillingPriceSheetsUpdateRequest {
    body: {
        effectiveFrom?: string
        effectiveTo?: string | null
        id: string
        name?: string
    }
}

export type BillingPriceSheetsUpdateResponse = {
    createdAt: string
    currency: string
    effectiveFrom: string
    effectiveTo: string | null
    id: string
    name: string
    rates: {
        metric:
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
        priceMinor: number
        unit: string
        unitSize: number
    }[]
    status: 'draft' | 'active' | 'archived'
    updatedAt: string
    version: number
}

export interface BillingShowbackExportCsvRequest {
    body: {
        groupBy?: 'project' | 'cost_centre' | 'environment'
        range?: '7d' | '30d' | '90d'
    }
}

export type BillingShowbackExportCsvResponse = {
    filename: string
    mediaType: string
    text: string
}

export interface BillingShowbackReportRequest {
    query?: {
        groupBy?: 'project' | 'cost_centre' | 'environment'
        range?: '7d' | '30d' | '90d'
    }
}

export type BillingShowbackReportResponse = {
    complete: boolean
    currency: string
    denied: string[]
    generatedAt: string
    groupBy: 'project' | 'cost_centre' | 'environment'
    lines: {
        costCentreCode: string | null
        costCentreId: string | null
        cpuCoreSeconds: number
        cpuCostMinor: number | null
        egressBytes: number
        egressCostMinor: number | null
        environment: string | null
        key: string
        label: string
        memoryByteSeconds: number
        memoryCostMinor: number | null
        notChecked: boolean
        projectId: string | null
        projectName: string | null
        reasons: string[]
        sampleCount: number
        storageByteSeconds: number | null
        storageCostMinor: number | null
        totalCostMinor: number | null
    }[]
    notChecked: string[]
    periodEnd: string
    periodStart: string
    priceSheet: {
        createdAt: string
        currency: string
        effectiveFrom: string
        effectiveTo: string | null
        id: string
        name: string
        rates: {
            metric:
                | 'cpu_core_seconds'
                | 'memory_byte_seconds'
                | 'egress_bytes'
                | 'storage_byte_seconds'
            priceMinor: number
            unit: string
            unitSize: number
        }[]
        status: 'draft' | 'active' | 'archived'
        updatedAt: string
        version: number
    } | null
    range: '7d' | '30d' | '90d'
    totals: {
        cpuCostMinor: number | null
        egressCostMinor: number | null
        memoryCostMinor: number | null
        storageCostMinor: number | null
        totalCostMinor: number | null
    }
}

export interface BillingSubscriptionsCancelRequest {
    body: {
        atPeriodEnd: boolean
    }
}

export type BillingSubscriptionsCancelResponse = {
    cancelAtPeriodEnd: boolean
    canceledAt: string | null
    createdAt: string
    currentPeriodEnd: string | null
    currentPeriodStart: string | null
    id: string
    planId: string
    planName: string
    provider: 'manual' | 'stripe'
    status:
        | 'incomplete'
        | 'trialing'
        | 'active'
        | 'past_due'
        | 'unpaid'
        | 'paused'
        | 'canceled'
    trialEndsAt: string | null
    updatedAt: string
}

export interface BillingSubscriptionsChangePlanRequest {
    body: {
        planId: string
    }
}

export type BillingSubscriptionsChangePlanResponse = {
    cancelAtPeriodEnd: boolean
    canceledAt: string | null
    createdAt: string
    currentPeriodEnd: string | null
    currentPeriodStart: string | null
    id: string
    planId: string
    planName: string
    provider: 'manual' | 'stripe'
    status:
        | 'incomplete'
        | 'trialing'
        | 'active'
        | 'past_due'
        | 'unpaid'
        | 'paused'
        | 'canceled'
    trialEndsAt: string | null
    updatedAt: string
}

export type BillingSubscriptionsGetResponse = {
    cancelAtPeriodEnd: boolean
    canceledAt: string | null
    createdAt: string
    currentPeriodEnd: string | null
    currentPeriodStart: string | null
    id: string
    planId: string
    planName: string
    provider: 'manual' | 'stripe'
    status:
        | 'incomplete'
        | 'trialing'
        | 'active'
        | 'past_due'
        | 'unpaid'
        | 'paused'
        | 'canceled'
    trialEndsAt: string | null
    updatedAt: string
} | null

export interface BillingSubscriptionsResumeRequest {
    body: Record<string, never>
}

export type BillingSubscriptionsResumeResponse = {
    cancelAtPeriodEnd: boolean
    canceledAt: string | null
    createdAt: string
    currentPeriodEnd: string | null
    currentPeriodStart: string | null
    id: string
    planId: string
    planName: string
    provider: 'manual' | 'stripe'
    status:
        | 'incomplete'
        | 'trialing'
        | 'active'
        | 'past_due'
        | 'unpaid'
        | 'paused'
        | 'canceled'
    trialEndsAt: string | null
    updatedAt: string
}

export type BoardGetResponse = {
    generatedAt: string
    needsYou: {
        approvalId: string | null
        createdAt: string
        detail: string
        id: string
        kind: 'approval' | 'admission' | 'deployment' | 'node' | 'edge' | 'mesh'
        seenAt: string | null
        severity: 'blocking' | 'action'
        title: string
        to: string
    }[]
    notChecked: ('releases' | 'needsYou')[]
    recent: {
        items: {
            createdAt: string
            environment: string
            id: string
            name: string
            status:
                | 'pending'
                | 'awaiting_approval'
                | 'queued'
                | 'building'
                | 'deploying'
                | 'success'
                | 'failed'
                | 'cancelled'
        }[]
        total: number
    }
    rollingOut: {
        createdAt: string
        environment: string
        id: string
        name: string
        status:
            | 'pending'
            | 'awaiting_approval'
            | 'queued'
            | 'building'
            | 'deploying'
            | 'success'
            | 'failed'
            | 'cancelled'
    }[]
}

export interface BriefAckRequest {
    body: Record<string, never>
}

export type BriefAckResponse = {
    seenAt: string
}

export type BriefGetResponse = {
    empty: boolean
    firstVisit: boolean
    generatedAt: string
    sections: {
        items: {
            at: string
            detail: string | null
            id: string
            kind: string
            title: string
            to: string | null
            tone: 'good' | 'bad' | 'neutral'
        }[]
        key: 'deployments' | 'services' | 'faults' | 'config' | 'members'
        ok: boolean
        reason: string | null
        title: string
        total: number
    }[]
    window: {
        from: string
        to: string
    } | null
}

export interface BuildsArtifactRequest {
    params: {
        id: string
    }
}

export type BuildsArtifactResponse = {
    attemptId: string
    createdAt: string
    deploymentId: string | null
    digest: string | null
    digestFailureReason: string | null
    digestState: 'recorded' | 'missing'
    id: string
    image: string
    projectId: string | null
    provenance: {
        builder: string | null
        documentSha256: string | null
        manualCommand: string | null
        predicateType: string | null
        reason: string | null
        status: 'attested' | 'missing' | 'skipped'
    }
    sbom: {
        documentSha256: string | null
        format: string | null
        generator: string | null
        manualCommand: string | null
        packageCount: number | null
        reason: string | null
        status: 'generated' | 'unavailable' | 'skipped'
    }
    serviceId: string | null
    signature: {
        detail: string | null
        status: 'verified' | 'failed' | 'skipped' | 'unavailable'
    }
}

export interface BuildsArtifactsRequest {
    query?: {
        cursor?: string
        deploymentId?: string
        limit?: number
        projectId?: string
        serviceId?: string
    }
}

export type BuildsArtifactsResponse = {
    artifacts: {
        attemptId: string
        createdAt: string
        deploymentId: string | null
        digest: string | null
        digestFailureReason: string | null
        digestState: 'recorded' | 'missing'
        id: string
        image: string
        projectId: string | null
        provenance: {
            builder: string | null
            documentSha256: string | null
            manualCommand: string | null
            predicateType: string | null
            reason: string | null
            status: 'attested' | 'missing' | 'skipped'
        }
        sbom: {
            documentSha256: string | null
            format: string | null
            generator: string | null
            manualCommand: string | null
            packageCount: number | null
            reason: string | null
            status: 'generated' | 'unavailable' | 'skipped'
        }
        serviceId: string | null
        signature: {
            detail: string | null
            status: 'verified' | 'failed' | 'skipped' | 'unavailable'
        }
    }[]
    generatedAt: string
    hasMore: boolean
    nextCursor: string | null
}

export interface BuildsAttemptRequest {
    params: {
        id: string
    }
}

export type BuildsAttemptResponse = {
    builder: string
    builderReason: string | null
    builderRequested: string | null
    completedAt: string | null
    createdAt: string
    deploymentId: string | null
    durationMs: number | null
    executionMode: 'local' | 'remote'
    failure: {
        exitCode: number | null
        logTail: string
        reason: string
        stage:
            | 'source'
            | 'detect'
            | 'build'
            | 'push'
            | 'sbom'
            | 'provenance'
            | 'finalize'
    } | null
    id: string
    image: string | null
    imageDigest: string | null
    lastLogSeq: number | null
    projectId: string | null
    runnerName: string | null
    serviceId: string | null
    sourceRef: string | null
    startedAt: string | null
    state:
        | 'queued'
        | 'running'
        | 'succeeded'
        | 'failed'
        | 'cancelled'
        | 'unavailable'
}

export interface BuildsAttemptsRequest {
    query?: {
        cursor?: string
        deploymentId?: string
        limit?: number
        projectId?: string
        serviceId?: string
        state?:
            | 'queued'
            | 'running'
            | 'succeeded'
            | 'failed'
            | 'cancelled'
            | 'unavailable'
    }
}

export type BuildsAttemptsResponse = {
    attempts: {
        builder: string
        builderReason: string | null
        builderRequested: string | null
        completedAt: string | null
        createdAt: string
        deploymentId: string | null
        durationMs: number | null
        executionMode: 'local' | 'remote'
        failure: {
            exitCode: number | null
            logTail: string
            reason: string
            stage:
                | 'source'
                | 'detect'
                | 'build'
                | 'push'
                | 'sbom'
                | 'provenance'
                | 'finalize'
        } | null
        id: string
        image: string | null
        imageDigest: string | null
        lastLogSeq: number | null
        projectId: string | null
        runnerName: string | null
        serviceId: string | null
        sourceRef: string | null
        startedAt: string | null
        state:
            | 'queued'
            | 'running'
            | 'succeeded'
            | 'failed'
            | 'cancelled'
            | 'unavailable'
    }[]
    generatedAt: string
    hasMore: boolean
    nextCursor: string | null
}

export type BuildsCapabilitiesResponse = {
    buildServer: {
        concurrency: number | null
        enabled: boolean
        fallbackPolicy: 'fail' | 'local' | null
        label: string | null
        name: string | null
    }
    builders: {
        available: boolean
        kind: string
        reason: string | null
        tool: string | null
    }[]
    generatedAt: string
    provenance: {
        mode: 'buildx' | 'statement' | 'unavailable'
        reason: string | null
    }
    registry: {
        configured: boolean
        credentialSource: 'platform' | 'project' | 'none'
        host: string | null
    }
    sbom: {
        available: boolean
        manualCommand: string | null
        reason: string | null
        tool: string | null
    }
}

export interface BuildsDeleteRegistryTagRequest {
    query: {
        projectId: string
        repository: string
        tag: string
    }
}

export type BuildsDeleteRegistryTagResponse = {
    deleted: boolean
    reason: string | null
    repository: string
    tag: string
}

export interface BuildsLogsRequest {
    params: {
        id: string
    }
    query?: {
        afterSeq?: number
        limit?: number
    }
}

export type BuildsLogsResponse = {
    attemptId: string
    generatedAt: string
    hasMore: boolean
    lines: {
        at: string
        redactions: number
        seq: number
        stream: 'stdout' | 'stderr' | 'stage'
        text: string
    }[]
    nextSeq: number
    totalLines: number
    truncated: boolean
}

export interface BuildsLogStreamRequest {
    params: {
        id: string
    }
    query?: {
        afterSeq?: number
    }
}

export type BuildsLogStreamEvent =
    | {
          data: {
              at: string
              attemptId: string
              redactions: number
              seq: number
              stream: 'stdout' | 'stderr' | 'stage'
              text: string
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface BuildsRegistryCredentialsRequest {
    query: {
        projectId: string
    }
}

export type BuildsRegistryCredentialsResponse = {
    credentials: {
        createdAt: string
        hasPassword: boolean
        host: string
        id: string
        isActive: boolean
        lastUsedAt: string | null
        name: string
        projectId: string
        updatedAt: string
        username: string
    }[]
}

export interface BuildsRegistryGcRequest {
    body: {
        dryRun?: boolean
        keepLast?: number
        olderThanDays?: number | null
        projectId: string
    }
}

export type BuildsRegistryGcResponse = {
    candidates: {
        digest: string | null
        reason: string
        repository: string
        tag: string
    }[]
    completedAt: string
    deleted: {
        repository: string
        tag: string
    }[]
    dryRun: boolean
    reclaimedBytes: number | null
    refused: {
        reason: string
        repository: string
        tag: string
    }[]
    registryError: string | null
}

export interface BuildsRegistryImageRequest {
    query: {
        projectId: string
        reference: string
        repository: string
    }
}

export type BuildsRegistryImageResponse = {
    artifact: {
        attemptId: string
        createdAt: string
        deploymentId: string | null
        digest: string | null
        digestFailureReason: string | null
        digestState: 'recorded' | 'missing'
        id: string
        image: string
        projectId: string | null
        provenance: {
            builder: string | null
            documentSha256: string | null
            manualCommand: string | null
            predicateType: string | null
            reason: string | null
            status: 'attested' | 'missing' | 'skipped'
        }
        sbom: {
            documentSha256: string | null
            format: string | null
            generator: string | null
            manualCommand: string | null
            packageCount: number | null
            reason: string | null
            status: 'generated' | 'unavailable' | 'skipped'
        }
        serviceId: string | null
        signature: {
            detail: string | null
            status: 'verified' | 'failed' | 'skipped' | 'unavailable'
        }
    } | null
    generatedAt: string
    image: {
        deploymentId: string | null
        digest: string | null
        reference: string
        repository: string
        resolved: boolean
        serviceId: string | null
        sizeBytes: number | null
        tag: string | null
        updatedAt: string | null
    }
    manifestDigest: string | null
    mediaType: string | null
    registryError: string | null
    tags: {
        digest: string | null
        name: string
        sizeBytes: number | null
        updatedAt: string | null
    }[]
    vulnerabilities: {
        counts: {
            critical: number
            high: number
            low: number
            medium: number
            unknown: number
        }
        findings: {
            fixedIn: string | null
            id: string | null
            package: string | null
            severity: string | null
            title: string | null
            version: string | null
        }[]
        manualCommand: string | null
        reason: string | null
        scannedAt: string | null
        scanner: string | null
        status: 'scanned' | 'unavailable'
    }
}

export interface BuildsRegistryImagesRequest {
    query: {
        cursor?: string
        limit?: number
        projectId: string
        repository?: string
    }
}

export type BuildsRegistryImagesResponse = {
    generatedAt: string
    hasMore: boolean
    images: {
        deploymentId: string | null
        digest: string | null
        reference: string
        repository: string
        resolved: boolean
        serviceId: string | null
        sizeBytes: number | null
        tag: string | null
        updatedAt: string | null
    }[]
    nextCursor: string | null
    registryError: string | null
    repositories: string[]
}

export interface BuildsRemoveRegistryCredentialRequest {
    params: {
        id: string
    }
    query: {
        projectId: string
    }
}

export type BuildsRemoveRegistryCredentialResponse = {
    removed: true
}

export interface BuildsSaveRegistryCredentialRequest {
    body: {
        host: string
        id?: string
        isActive?: boolean
        name: string
        password?: string
        projectId: string
        username: string
    }
}

export type BuildsSaveRegistryCredentialResponse = {
    createdAt: string
    hasPassword: boolean
    host: string
    id: string
    isActive: boolean
    lastUsedAt: string | null
    name: string
    projectId: string
    updatedAt: string
    username: string
}

export interface BuildsVulnerabilitiesRequest {
    query: {
        digest: string
        limit?: number
        projectId: string
        repository: string
    }
}

export type BuildsVulnerabilitiesResponse = {
    counts: {
        critical: number
        high: number
        low: number
        medium: number
        unknown: number
    }
    findings: {
        fixedIn: string | null
        id: string | null
        package: string | null
        severity: string | null
        title: string | null
        version: string | null
    }[]
    manualCommand: string | null
    reason: string | null
    scannedAt: string | null
    scanner: string | null
    status: 'scanned' | 'unavailable'
}

export type BuildServersGetResponse = {
    allowInsecure: boolean
    concurrency: number
    configError: string | null
    configured: boolean
    enabled: boolean
    fallbackPolicy: 'fail' | 'local'
    hasCaCertificate: boolean
    hasClientCertificate: boolean
    hasClientKey: boolean
    label: string | null
    name: string
    updatedAt: string | null
    url: string
}

export type BuildServersStatusResponse = {
    allowInsecure: boolean
    arch: string | null
    capacity: {
        available: number
        concurrency: number
        inUse: number
    }
    checkedAt: string | null
    configured: boolean
    containers: number | null
    enabled: boolean
    fallbackPolicy: 'fail' | 'local'
    images: number | null
    label: string | null
    lastError: string | null
    name: string | null
    os: string | null
    reachable: boolean
    registryConfigured: boolean
    registryPrefix: string | null
    serverVersion: string | null
    url: string | null
}

export interface BuildServersTestRequest {
    body: Record<string, never>
}

export type BuildServersTestResponse = {
    arch: string | null
    containers: number | null
    error: string | null
    images: number | null
    os: string | null
    reachable: boolean
    serverVersion: string | null
    testedAt: string
    url: string
}

export interface BuildServersUpdateRequest {
    body: {
        allowInsecure?: boolean
        caCertificate?: string | null
        clientCertificate?: string | null
        clientKey?: string | null
        concurrency?: number
        enabled?: boolean
        fallbackPolicy?: 'fail' | 'local'
        label?: string | null
        name: string
        url: string
    }
}

export type BuildServersUpdateResponse = {
    allowInsecure: boolean
    concurrency: number
    configError: string | null
    configured: boolean
    enabled: boolean
    fallbackPolicy: 'fail' | 'local'
    hasCaCertificate: boolean
    hasClientCertificate: boolean
    hasClientKey: boolean
    label: string | null
    name: string
    updatedAt: string | null
    url: string
}

export interface CdnCreateRequest {
    body: {
        cacheRules?: {
            cacheable: boolean
            pattern: string
            ttlSeconds: number
            varyHeaders?: string[]
        }[]
        defaultTtlSeconds?: number
        enabled?: boolean
        host: string
        projectId?: string | null
        provider?: 'none' | 'http'
    }
}

export type CdnCreateResponse = {
    cacheRules: {
        cacheable: boolean
        pattern: string
        ttlSeconds: number
        varyHeaders?: string[]
    }[]
    createdAt: string
    createdBy: string | null
    defaultTtlSeconds: number
    enabled: boolean
    host: string
    hostPublished: boolean
    id: string
    organizationId: string
    projectId: string | null
    provider: 'none' | 'http'
    rowVersion: number
    updatedAt: string
    updatedBy: string | null
}

export interface CdnDeleteRequest {
    params: {
        id: string
    }
}

export type CdnDeleteResponse = {
    deleted: true
}

export interface CdnGetRequest {
    params: {
        id: string
    }
}

export type CdnGetResponse = {
    cacheRules: {
        cacheable: boolean
        pattern: string
        ttlSeconds: number
        varyHeaders?: string[]
    }[]
    createdAt: string
    createdBy: string | null
    defaultTtlSeconds: number
    enabled: boolean
    host: string
    hostPublished: boolean
    id: string
    organizationId: string
    projectId: string | null
    provider: 'none' | 'http'
    rowVersion: number
    updatedAt: string
    updatedBy: string | null
}

export interface CdnListRequest {
    query?: {
        limit?: number
        projectId?: string
    }
}

export type CdnListResponse = {
    data: {
        cacheRules: {
            cacheable: boolean
            pattern: string
            ttlSeconds: number
            varyHeaders?: string[]
        }[]
        createdAt: string
        createdBy: string | null
        defaultTtlSeconds: number
        enabled: boolean
        host: string
        hostPublished: boolean
        id: string
        organizationId: string
        projectId: string | null
        provider: 'none' | 'http'
        rowVersion: number
        updatedAt: string
        updatedBy: string | null
    }[]
    generatedAt: string
}

export interface CdnPurgeRequest {
    params: {
        id: string
    }
    body: {
        kind: 'all' | 'path' | 'tag'
        targets?: string[]
    }
}

export type CdnPurgeResponse = {
    detail: Record<string, unknown>
    outcome: 'purged' | 'refused' | 'failed'
    purge: {
        actor: string | null
        configId: string
        createdAt: string
        detail: Record<string, unknown>
        id: string
        kind: 'all' | 'path' | 'tag'
        outcome: 'purged' | 'refused' | 'failed'
        reasonCode:
            | 'not_configured'
            | 'provider_unreachable'
            | 'provider_rejected'
            | 'invalid_response'
            | 'invalid_target'
            | null
        targets: string[]
    }
    purgeId: string
    reasonCode:
        | 'not_configured'
        | 'provider_unreachable'
        | 'provider_rejected'
        | 'invalid_response'
        | 'invalid_target'
        | null
}

export interface CdnPurgesRequest {
    params: {
        id: string
    }
    query?: {
        limit?: number
    }
}

export type CdnPurgesResponse = {
    data: {
        actor: string | null
        configId: string
        createdAt: string
        detail: Record<string, unknown>
        id: string
        kind: 'all' | 'path' | 'tag'
        outcome: 'purged' | 'refused' | 'failed'
        reasonCode:
            | 'not_configured'
            | 'provider_unreachable'
            | 'provider_rejected'
            | 'invalid_response'
            | 'invalid_target'
            | null
        targets: string[]
    }[]
}

export type CdnStatusResponse = {
    generatedAt: string
    hosts: {
        configurationId: string | null
        host: string
        published: boolean
    }[]
    provider: 'none' | 'http'
    providerConfigured: boolean
    publishedHostsKnown: boolean
}

export interface CdnUpdateRequest {
    params: {
        id: string
    }
    body: {
        cacheRules?: {
            cacheable: boolean
            pattern: string
            ttlSeconds: number
            varyHeaders?: string[]
        }[]
        defaultTtlSeconds?: number
        enabled?: boolean
        expectedRowVersion: number
        provider?: 'none' | 'http'
    }
}

export type CdnUpdateResponse = {
    cacheRules: {
        cacheable: boolean
        pattern: string
        ttlSeconds: number
        varyHeaders?: string[]
    }[]
    createdAt: string
    createdBy: string | null
    defaultTtlSeconds: number
    enabled: boolean
    host: string
    hostPublished: boolean
    id: string
    organizationId: string
    projectId: string | null
    provider: 'none' | 'http'
    rowVersion: number
    updatedAt: string
    updatedBy: string | null
}

export interface ChatopsConnectionCreateRequest {
    body: {
        appId?: string | null
        botToken?: string
        capabilities?: string[]
        isEnabled?: boolean
        name: string
        projectId?: string | null
        provider: 'slack' | 'discord' | 'teams'
        publicKey?: string | null
        scope?: 'platform' | 'project'
        signingSecret?: string
        userMappings?: Record<
            string,
            {
                role: string
                userId: string
            }
        >
        workspaceId: string
    }
}

export type ChatopsConnectionCreateResponse = {
    appId: string | null
    botTokenConfigured: boolean
    capabilities: string[]
    createdAt: string
    id: string
    isEnabled: boolean
    lastVerifiedAt: string | null
    name: string
    organizationId: string | null
    projectId: string | null
    provider: 'slack' | 'discord' | 'teams'
    publicKeyConfigured: boolean
    scope: 'platform' | 'project'
    signingSecretConfigured: boolean
    status:
        'not_configured' | 'unauthorized' | 'connected' | 'error' | 'disabled'
    updatedAt: string
    userMappings: Record<
        string,
        {
            role: string
            userId: string
        }
    >
    workspaceId: string
}

export interface ChatopsConnectionDisableRequest {
    params: {
        id: string
    }
}

export type ChatopsConnectionDisableResponse = {
    appId: string | null
    botTokenConfigured: boolean
    capabilities: string[]
    createdAt: string
    id: string
    isEnabled: boolean
    lastVerifiedAt: string | null
    name: string
    organizationId: string | null
    projectId: string | null
    provider: 'slack' | 'discord' | 'teams'
    publicKeyConfigured: boolean
    scope: 'platform' | 'project'
    signingSecretConfigured: boolean
    status:
        'not_configured' | 'unauthorized' | 'connected' | 'error' | 'disabled'
    updatedAt: string
    userMappings: Record<
        string,
        {
            role: string
            userId: string
        }
    >
    workspaceId: string
}

export type ChatopsConnectionsListResponse = {
    items: {
        appId: string | null
        botTokenConfigured: boolean
        capabilities: string[]
        createdAt: string
        id: string
        isEnabled: boolean
        lastVerifiedAt: string | null
        name: string
        organizationId: string | null
        projectId: string | null
        provider: 'slack' | 'discord' | 'teams'
        publicKeyConfigured: boolean
        scope: 'platform' | 'project'
        signingSecretConfigured: boolean
        status:
            | 'not_configured'
            | 'unauthorized'
            | 'connected'
            | 'error'
            | 'disabled'
        updatedAt: string
        userMappings: Record<
            string,
            {
                role: string
                userId: string
            }
        >
        workspaceId: string
    }[]
}

export interface ChatopsConnectionUpdateRequest {
    params: {
        id: string
    }
    body?: {
        appId?: string | null
        botToken?: string
        capabilities?: string[]
        isEnabled?: boolean
        name?: string
        publicKey?: string | null
        signingSecret?: string
        status?:
            | 'not_configured'
            | 'unauthorized'
            | 'connected'
            | 'error'
            | 'disabled'
        userMappings?: Record<
            string,
            {
                role: string
                userId: string
            }
        >
        workspaceId?: string
    }
}

export type ChatopsConnectionUpdateResponse = {
    appId: string | null
    botTokenConfigured: boolean
    capabilities: string[]
    createdAt: string
    id: string
    isEnabled: boolean
    lastVerifiedAt: string | null
    name: string
    organizationId: string | null
    projectId: string | null
    provider: 'slack' | 'discord' | 'teams'
    publicKeyConfigured: boolean
    scope: 'platform' | 'project'
    signingSecretConfigured: boolean
    status:
        'not_configured' | 'unauthorized' | 'connected' | 'error' | 'disabled'
    updatedAt: string
    userMappings: Record<
        string,
        {
            role: string
            userId: string
        }
    >
    workspaceId: string
}

export interface ChatopsInvocationsListRequest {
    query?: {
        connectionId?: string
        limit?: number
    }
}

export type ChatopsInvocationsListResponse = {
    items: {
        channelId: string | null
        command: string
        connectionId: string
        error: string | null
        externalUserId: string | null
        id: string
        invokedAt: string
        providerEventId: string
        resultSummary: string | null
        status:
            | 'received'
            | 'authorized'
            | 'running'
            | 'succeeded'
            | 'failed'
            | 'refused'
            | 'not_configured'
            | 'unauthorized'
    }[]
}

export interface CommentsCreateRequest {
    body: {
        body: string
        mentionUserIds?: string[]
        projectId?: string | null
        resourceId: string
        resourceKind: 'project' | 'service' | 'release' | 'incident'
    }
}

export type CommentsCreateResponse = {
    author: {
        email: string
        id: string
        name: string
    } | null
    body: string
    canDelete: boolean
    canEdit: boolean
    createdAt: string
    editedAt: string | null
    id: string
    mentionUserIds: string[]
    projectId: string | null
    resourceId: string
    resourceKind: 'project' | 'service' | 'release' | 'incident'
    updatedAt: string
}

export interface CommentsHistoryRequest {
    params: {
        commentId: string
    }
}

export type CommentsHistoryResponse = {
    commentId: string
    items: {
        body: string
        commentId: string
        createdAt: string
        editedBy: string | null
        id: string
    }[]
}

export interface CommentsListRequest {
    query: {
        page?: number
        pageSize?: number
        projectId?: string | null
        resourceId: string
        resourceKind: 'project' | 'service' | 'release' | 'incident'
    }
}

export type CommentsListResponse = {
    items: {
        author: {
            email: string
            id: string
            name: string
        } | null
        body: string
        canDelete: boolean
        canEdit: boolean
        createdAt: string
        editedAt: string | null
        id: string
        mentionUserIds: string[]
        projectId: string | null
        resourceId: string
        resourceKind: 'project' | 'service' | 'release' | 'incident'
        updatedAt: string
    }[]
    page: number
    pageSize: number
    total: number
}

export interface CommentsRemoveRequest {
    params: {
        commentId: string
    }
}

export type CommentsRemoveResponse = {
    commentId: string
    deletedAt: string
}

export interface CommentsUpdateRequest {
    params: {
        commentId: string
    }
    body: {
        body: string
        mentionUserIds?: string[]
    }
}

export type CommentsUpdateResponse = {
    author: {
        email: string
        id: string
        name: string
    } | null
    body: string
    canDelete: boolean
    canEdit: boolean
    createdAt: string
    editedAt: string | null
    id: string
    mentionUserIds: string[]
    projectId: string | null
    resourceId: string
    resourceKind: 'project' | 'service' | 'release' | 'incident'
    updatedAt: string
}

export type ConfigDiffResponse = {
    entries: {
        changed: boolean
        current: unknown
        expected: unknown
        key: string
    }[]
    generatedAt: string
    notChecked: ('node' | 'network' | 'dashboard' | 'swarm' | 'default')[]
}

export type ConfigEffectiveResponse = {
    dashboard: {
        managed: boolean
        origin: string | null
    }
    database: {
        provisioning: 'local' | 'external'
        urlMasked: string | null
    }
    generatedAt: string
    network: {
        consoleVisibility: 'private' | 'public'
        edge: string | null
        privateDomain: string
        publicDomain: string | null
        publicLane:
            'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
    }
    node: {
        configuredAt: string | null
        id: string
        strategy: 'local' | 'remote'
        version: string | null
    }
    notChecked: ('node' | 'network' | 'dashboard' | 'swarm' | 'default')[]
    swarm: {
        mode: 'create' | 'join'
        policy: 'auto' | 'manager' | 'worker'
    }
}

export type ConfigExportResponse = {
    dashboard: {
        managed: boolean
        origin: string | null
    }
    database: {
        provisioning: 'local' | 'external'
        urlMasked: string | null
    }
    generatedAt: string
    network: {
        consoleVisibility: 'private' | 'public'
        edge: string | null
        privateDomain: string
        publicDomain: string | null
        publicLane:
            'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
    }
    node: {
        configuredAt: string | null
        id: string
        strategy: 'local' | 'remote'
        version: string | null
    }
    notChecked: ('node' | 'network' | 'dashboard' | 'swarm' | 'default')[]
    swarm: {
        mode: 'create' | 'join'
        policy: 'auto' | 'manager' | 'worker'
    }
}

export interface ConfigGetRequest {
    query: {
        key: string
    }
}

export type ConfigGetResponse = {
    found: boolean
    key: string
    redacted: boolean
    source: 'node' | 'network' | 'dashboard' | 'swarm' | 'default' | null
    value: unknown
}

export interface ConfigSetRequest {
    body: {
        key: string
        value: unknown
    }
}

export type ConfigSetResponse = {
    applied: boolean
    code:
        | 'applied'
        | 'unchanged'
        | 'unsupported_key'
        | 'invalid_value'
        | 'requires_configurator'
        | 'owner_unavailable'
    effective: {
        dashboard: {
            managed: boolean
            origin: string | null
        }
        database: {
            provisioning: 'local' | 'external'
            urlMasked: string | null
        }
        generatedAt: string
        network: {
            consoleVisibility: 'private' | 'public'
            edge: string | null
            privateDomain: string
            publicDomain: string | null
            publicLane:
                'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
        }
        node: {
            configuredAt: string | null
            id: string
            strategy: 'local' | 'remote'
            version: string | null
        }
        notChecked: ('node' | 'network' | 'dashboard' | 'swarm' | 'default')[]
        swarm: {
            mode: 'create' | 'join'
            policy: 'auto' | 'manager' | 'worker'
        }
    } | null
    key: string
    needsInteraction: boolean
    reason: string | null
    session: {
        id: string
        url: string | null
    } | null
}

export interface ContainersDetailRequest {
    query: {
        containerId: string
    }
}

export type ContainersDetailResponse = {
    config: {
        command: string[]
        entrypoint: string[]
        labels: Record<string, string>
        mounts: {
            mode: string | null
            readOnly: boolean
            source: string
            target: string
            type: string
        }[]
        networks: {
            aliases: string[]
            gateway: string | null
            ipv4: string | null
            ipv6: string | null
            name: string
        }[]
        privileged: boolean
        readOnlyRootFs: boolean
        restartPolicy: string
        user: string | null
        workingDir: string | null
    } | null
    container: {
        actions: (
            | 'start'
            | 'stop'
            | 'restart'
            | 'pause'
            | 'unpause'
            | 'kill'
            | 'remove'
        )[]
        cpuPercent: number | null
        createdAt: string
        environment: string | null
        health: 'healthy' | 'unhealthy' | 'starting' | 'none'
        id: string
        image: string | null
        managed: boolean
        managedProjectId: string | null
        managedServiceId: string | null
        memoryPercent: number | null
        name: string
        ports: string[]
        restartCount: number
        startedAt: string | null
        status:
            | 'created'
            | 'running'
            | 'paused'
            | 'restarting'
            | 'exited'
            | 'dead'
            | 'unknown'
    } | null
    denied: ('container' | 'config')[]
    generatedAt: string
    notChecked: ('container' | 'config')[]
}

export interface ContainersFileCreateDirectoryRequest {
    body: {
        containerId: string
        path: string
    }
}

export type ContainersFileCreateDirectoryResponse = {
    ok: boolean
}

export interface ContainersFileDeleteRequest {
    body: {
        containerId: string
        path: string
    }
}

export type ContainersFileDeleteResponse = {
    ok: boolean
}

export interface ContainersFileReadRequest {
    query: {
        containerId: string
        maxBytes?: number
        path: string
    }
}

export type ContainersFileReadResponse = {
    containerId: string
    content: string
    denied: 'files'[]
    encoding: 'utf8'
    generatedAt: string
    notChecked: 'files'[]
    path: string
}

export interface ContainersFilesRequest {
    query: {
        containerId: string
        path?: string
    }
}

export type ContainersFilesResponse = {
    containerId: string
    denied: 'files'[]
    entries: {
        owner: string
        path: string
        permissions: string
        size: string
        type: 'file' | 'dir'
        updatedAt: string
    }[]
    generatedAt: string
    notChecked: 'files'[]
    path: string
}

export interface ContainersFileWriteRequest {
    body: {
        containerId: string
        content: string
        createParents?: boolean
        path: string
    }
}

export type ContainersFileWriteResponse = {
    ok: boolean
}

export interface ContainersMetricsRequest {
    query: {
        containerId: string
    }
}

export type ContainersMetricsEvent =
    | {
          data: {
              at: string
              cpu: number
              ioReadKb: number
              ioWriteKb: number
              memory: number
              networkRxKb: number
              networkTxKb: number
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface ContainersProcessesRequest {
    query: {
        containerId: string
    }
}

export type ContainersProcessesResponse = {
    denied: 'processes'[]
    generatedAt: string
    items: {
        command: string
        cpuPercent: number
        memoryPercent: number
        pid: number
        startedAt: string
        state: 'running' | 'sleeping' | 'idle' | 'stopped' | 'zombie'
        user: string
    }[]
    notChecked: 'processes'[]
}

export interface ContainersTerminalCloseRequest {
    body: {
        sessionId: string
    }
}

export type ContainersTerminalCloseResponse = {
    ok: boolean
}

export interface ContainersTerminalInputRequest {
    body: {
        input: string
        sessionId: string
    }
}

export type ContainersTerminalInputResponse = {
    ok: boolean
}

export interface ContainersTerminalOpenRequest {
    body: {
        containerId: string
        shell?: 'bash' | 'sh' | 'zsh' | 'ash'
        user?: string
        workingDir?: string
    }
}

export type ContainersTerminalOpenResponse = {
    containerId: string
    openedAt: string
    sessionId: string
    shell: 'bash' | 'sh' | 'zsh' | 'ash'
    user: string
    workingDir: string
}

export interface ContainersTerminalStreamRequest {
    query: {
        sessionId: string
    }
}

export type ContainersTerminalStreamEvent =
    | {
          data: {
              at: string
              data: string
              sessionId: string
              type: 'output' | 'status' | 'error'
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface DatabasesBackupDestinationStatusRequest {
    params: {
        id: string
    }
}

export type DatabasesBackupDestinationStatusResponse = {
    configured: boolean
    databaseId: string
    misconfigured: boolean
    primary: {
        bucket: string | null
        configured: boolean
        endpoint: string | null
        healthy: boolean | null
        misconfigured: boolean
        prefix: string | null
        reason: string | null
    }
    reason: string | null
    secondary: {
        bucket: string | null
        configured: boolean
        endpoint: string | null
        healthy: boolean | null
        misconfigured: boolean
        prefix: string | null
        reason: string | null
    }
}

export interface DatabasesBackupDrillRequest {
    params: {
        id: string
    }
    body?: {
        executionId?: string
    }
}

export type DatabasesBackupDrillResponse = {
    drill: {
        artifactSource?: 'local' | 'primary' | 'secondary'
        durationMs: number
        finishedAt: string
        kind: 'database'
        message: string
        remoteVerified?: boolean | null
        rowCount: number | null
        scratchName: string | null
        startedAt: string
        status: 'passed' | 'failed'
        tableCount: number | null
    }
    execution: {
        checksum: string | null
        databaseId: string
        destination: 'local' | 's3'
        encryption: string
        error: string | null
        finishedAt: string | null
        id: string
        lastDrill: {
            artifactSource?: 'local' | 'primary' | 'secondary'
            durationMs: number
            finishedAt: string
            kind: 'database'
            message: string
            remoteVerified?: boolean | null
            rowCount: number | null
            scratchName: string | null
            startedAt: string
            status: 'passed' | 'failed'
            tableCount: number | null
        } | null
        prunedCount: number
        remote: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        scheduleId: string | null
        secondary: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        sizeBytes: number
        startedAt: string
        status: 'running' | 'succeeded' | 'failed'
        storageKey: string | null
    }
    message: string
}

export interface DatabasesBackupExecutionListRequest {
    query?: {
        databaseId?: string
        limit?: number
    }
}

export type DatabasesBackupExecutionListResponse = {
    data: {
        checksum: string | null
        databaseId: string
        destination: 'local' | 's3'
        encryption: string
        error: string | null
        finishedAt: string | null
        id: string
        lastDrill: {
            artifactSource?: 'local' | 'primary' | 'secondary'
            durationMs: number
            finishedAt: string
            kind: 'database'
            message: string
            remoteVerified?: boolean | null
            rowCount: number | null
            scratchName: string | null
            startedAt: string
            status: 'passed' | 'failed'
            tableCount: number | null
        } | null
        prunedCount: number
        remote: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        scheduleId: string | null
        secondary: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        sizeBytes: number
        startedAt: string
        status: 'running' | 'succeeded' | 'failed'
        storageKey: string | null
    }[]
}

export interface DatabasesBackupRunRequest {
    params: {
        id: string
    }
    body?: {
        destination?: 'local' | 's3'
        scheduleId?: string
    }
}

export type DatabasesBackupRunResponse = {
    checksum: string | null
    databaseId: string
    destination: 'local' | 's3'
    encryption: string
    error: string | null
    finishedAt: string | null
    id: string
    lastDrill: {
        artifactSource?: 'local' | 'primary' | 'secondary'
        durationMs: number
        finishedAt: string
        kind: 'database'
        message: string
        remoteVerified?: boolean | null
        rowCount: number | null
        scratchName: string | null
        startedAt: string
        status: 'passed' | 'failed'
        tableCount: number | null
    } | null
    prunedCount: number
    remote: {
        destination: string | null
        error: string | null
        etag: string | null
        objectKey: string | null
        sizeBytes: number | null
        status: 'not-configured' | 'ok' | 'unverified' | 'failed'
        uploadedAt: string | null
    }
    scheduleId: string | null
    secondary: {
        destination: string | null
        error: string | null
        etag: string | null
        objectKey: string | null
        sizeBytes: number | null
        status: 'not-configured' | 'ok' | 'unverified' | 'failed'
        uploadedAt: string | null
    }
    sizeBytes: number
    startedAt: string
    status: 'running' | 'succeeded' | 'failed'
    storageKey: string | null
}

export interface DatabasesBackupScheduleCreateRequest {
    body: {
        cron: string
        databaseId: string
        destination?: 'local' | 's3'
        enabled?: boolean
        maxStorageBytes?: number
        retentionCount?: number
        retentionDays?: number
    }
}

export type DatabasesBackupScheduleCreateResponse = {
    createdAt: string
    createdBy: string
    cron: string
    databaseId: string
    destination: 'local' | 's3'
    enabled: boolean
    id: string
    lastRunAt: string | null
    maxStorageBytes: number
    nextRunAt: string | null
    pausedAt: string | null
    pausedBy: string | null
    retentionCount: number
    retentionDays: number
    updatedAt: string
}

export interface DatabasesBackupScheduleDeleteRequest {
    params: {
        id: string
    }
}

export type DatabasesBackupScheduleDeleteResponse = {
    message?: string
    success: boolean
}

export interface DatabasesBackupScheduleEventsRequest {
    params: {
        id: string
    }
    query?: {
        limit?: number
    }
}

export type DatabasesBackupScheduleEventsResponse = {
    data: {
        actor: string | null
        changes: Record<string, unknown> | null
        createdAt: string
        cron: string
        databaseId: string
        id: string
        kind: 'created' | 'updated' | 'paused' | 'resumed' | 'deleted'
        scheduleId: string | null
        summary: string
    }[]
}

export interface DatabasesBackupScheduleListRequest {
    query?: {
        databaseId?: string
    }
}

export type DatabasesBackupScheduleListResponse = {
    data: {
        createdAt: string
        createdBy: string
        cron: string
        databaseId: string
        destination: 'local' | 's3'
        enabled: boolean
        id: string
        lastRunAt: string | null
        maxStorageBytes: number
        nextRunAt: string | null
        pausedAt: string | null
        pausedBy: string | null
        retentionCount: number
        retentionDays: number
        updatedAt: string
    }[]
}

export interface DatabasesBackupSchedulePauseRequest {
    params: {
        id: string
    }
    body?: {
        reason?: string
    }
}

export type DatabasesBackupSchedulePauseResponse = {
    createdAt: string
    createdBy: string
    cron: string
    databaseId: string
    destination: 'local' | 's3'
    enabled: boolean
    id: string
    lastRunAt: string | null
    maxStorageBytes: number
    nextRunAt: string | null
    pausedAt: string | null
    pausedBy: string | null
    retentionCount: number
    retentionDays: number
    updatedAt: string
}

export interface DatabasesBackupScheduleResumeRequest {
    params: {
        id: string
    }
}

export type DatabasesBackupScheduleResumeResponse = {
    createdAt: string
    createdBy: string
    cron: string
    databaseId: string
    destination: 'local' | 's3'
    enabled: boolean
    id: string
    lastRunAt: string | null
    maxStorageBytes: number
    nextRunAt: string | null
    pausedAt: string | null
    pausedBy: string | null
    retentionCount: number
    retentionDays: number
    updatedAt: string
}

export interface DatabasesBackupScheduleUpdateRequest {
    params: {
        id: string
    }
    body?: {
        cron?: string
        destination?: 'local' | 's3'
        enabled?: boolean
        maxStorageBytes?: number
        retentionCount?: number
        retentionDays?: number
    }
}

export type DatabasesBackupScheduleUpdateResponse = {
    createdAt: string
    createdBy: string
    cron: string
    databaseId: string
    destination: 'local' | 's3'
    enabled: boolean
    id: string
    lastRunAt: string | null
    maxStorageBytes: number
    nextRunAt: string | null
    pausedAt: string | null
    pausedBy: string | null
    retentionCount: number
    retentionDays: number
    updatedAt: string
}

export interface DatabasesBranchesCloneRequest {
    params: {
        branchId: string
    }
    body?: {
        name?: string
        ttlSeconds?: number
    }
}

export type DatabasesBranchesCloneResponse = {
    connection: {
        database: string
        engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
        host: string
        port: number
        username: string
    } | null
    createdAt: string
    createdBy: string | null
    databaseName: string
    deletedAt: string | null
    expiresAt: string | null
    id: string
    lastError: string | null
    metadata: Record<string, string | number | boolean | null> | null
    mode: 'live' | 'backup' | 'pitr'
    name: string
    pitrTargetAt: string | null
    projectId: string
    sizeBytes: number | null
    sourceBackupExecutionId: string | null
    sourceDatabaseId: string
    status:
        | 'creating'
        | 'restoring'
        | 'ready'
        | 'failed'
        | 'expiring'
        | 'expired'
        | 'deleting'
        | 'deleted'
    updatedAt: string
    usable: boolean
}

export interface DatabasesBranchesCreateRequest {
    params: {
        id: string
    }
    body: {
        backupExecutionId?: string
        cloneOfBranchId?: string
        mode: 'live' | 'backup' | 'pitr'
        name: string
        pitrTargetAt?: string
        ttlSeconds?: number
    }
}

export type DatabasesBranchesCreateResponse = {
    connection: {
        database: string
        engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
        host: string
        port: number
        username: string
    } | null
    createdAt: string
    createdBy: string | null
    databaseName: string
    deletedAt: string | null
    expiresAt: string | null
    id: string
    lastError: string | null
    metadata: Record<string, string | number | boolean | null> | null
    mode: 'live' | 'backup' | 'pitr'
    name: string
    pitrTargetAt: string | null
    projectId: string
    sizeBytes: number | null
    sourceBackupExecutionId: string | null
    sourceDatabaseId: string
    status:
        | 'creating'
        | 'restoring'
        | 'ready'
        | 'failed'
        | 'expiring'
        | 'expired'
        | 'deleting'
        | 'deleted'
    updatedAt: string
    usable: boolean
}

export interface DatabasesBranchesDeleteRequest {
    params: {
        branchId: string
    }
}

export type DatabasesBranchesDeleteResponse = {
    id: string
    message: string
    success: true
}

export interface DatabasesBranchesExpireRequest {
    params: {
        id: string
    }
}

export type DatabasesBranchesExpireResponse = {
    checked: number
    expired: number
    failed: number
    sourceDatabaseId: string | null
}

export interface DatabasesBranchesGetRequest {
    params: {
        branchId: string
    }
}

export type DatabasesBranchesGetResponse = {
    connection: {
        database: string
        engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
        host: string
        port: number
        username: string
    } | null
    createdAt: string
    createdBy: string | null
    databaseName: string
    deletedAt: string | null
    expiresAt: string | null
    id: string
    lastError: string | null
    metadata: Record<string, string | number | boolean | null> | null
    mode: 'live' | 'backup' | 'pitr'
    name: string
    pitrTargetAt: string | null
    projectId: string
    sizeBytes: number | null
    sourceBackupExecutionId: string | null
    sourceDatabaseId: string
    status:
        | 'creating'
        | 'restoring'
        | 'ready'
        | 'failed'
        | 'expiring'
        | 'expired'
        | 'deleting'
        | 'deleted'
    updatedAt: string
    usable: boolean
}

export interface DatabasesBranchesListRequest {
    query?: {
        includeDeleted?: boolean
        limit?: number
        projectId?: string
        sourceDatabaseId?: string
        status?:
            | 'creating'
            | 'restoring'
            | 'ready'
            | 'failed'
            | 'expiring'
            | 'expired'
            | 'deleting'
            | 'deleted'
    }
}

export type DatabasesBranchesListResponse = {
    data: {
        connection: {
            database: string
            engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
            host: string
            port: number
            username: string
        } | null
        createdAt: string
        createdBy: string | null
        databaseName: string
        deletedAt: string | null
        expiresAt: string | null
        id: string
        lastError: string | null
        metadata: Record<string, string | number | boolean | null> | null
        mode: 'live' | 'backup' | 'pitr'
        name: string
        pitrTargetAt: string | null
        projectId: string
        sizeBytes: number | null
        sourceBackupExecutionId: string | null
        sourceDatabaseId: string
        status:
            | 'creating'
            | 'restoring'
            | 'ready'
            | 'failed'
            | 'expiring'
            | 'expired'
            | 'deleting'
            | 'deleted'
        updatedAt: string
        usable: boolean
    }[]
}

export interface DatabasesBranchesListForSourceRequest {
    params: {
        id: string
    }
    query?: {
        limit?: number
        status?:
            | 'creating'
            | 'restoring'
            | 'ready'
            | 'failed'
            | 'expiring'
            | 'expired'
            | 'deleting'
            | 'deleted'
    }
}

export type DatabasesBranchesListForSourceResponse = {
    data: {
        connection: {
            database: string
            engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
            host: string
            port: number
            username: string
        } | null
        createdAt: string
        createdBy: string | null
        databaseName: string
        deletedAt: string | null
        expiresAt: string | null
        id: string
        lastError: string | null
        metadata: Record<string, string | number | boolean | null> | null
        mode: 'live' | 'backup' | 'pitr'
        name: string
        pitrTargetAt: string | null
        projectId: string
        sizeBytes: number | null
        sourceBackupExecutionId: string | null
        sourceDatabaseId: string
        status:
            | 'creating'
            | 'restoring'
            | 'ready'
            | 'failed'
            | 'expiring'
            | 'expired'
            | 'deleting'
            | 'deleted'
        updatedAt: string
        usable: boolean
    }[]
}

export interface DatabasesConnectionHelperRequest {
    params: {
        id: string
    }
}

export type DatabasesConnectionHelperResponse = {
    commands: {
        command: string
        id: string
        label: string
    }[]
    database: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    envSnippet: string
    host: string
    note: string
    port: number
    publicPort: number | null
    urlTemplate: string
    username: string
}

export interface DatabasesConnectionStringRequest {
    params: {
        id: string
    }
}

export type DatabasesConnectionStringResponse = {
    database: string
    host: string
    password: string
    port: number
    publicPort: number | null
    url: string
    username: string
}

export interface DatabasesCreateRequest {
    body: {
        databaseName?: string
        engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
        image?: string
        name: string
        projectId: string
        publicPortTimeoutSeconds?: number
        serviceId?: string
        username?: string
    }
}

export type DatabasesCreateResponse = {
    cpuLimitMillicores: number | null
    createdAt: string
    databaseName: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    id: string
    image: string
    memoryLimitMb: number | null
    metadata: Record<string, unknown> | null
    name: string
    port: number
    projectId: string
    publicPort: number | null
    publicPortExpiresAt: string | null
    serviceId: string
    status: 'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
    updatedAt: string
    username: string
    volumeName: string
}

export interface DatabasesDeleteRequest {
    params: {
        id: string
    }
    body: {
        confirmationToken: string
        keepVolume?: boolean
    }
}

export type DatabasesDeleteResponse = {
    message: string
    operationId: string
    success: true
    warnings: string[]
}

export interface DatabasesDeletePlanRequest {
    params: {
        id: string
    }
}

export type DatabasesDeletePlanResponse = {
    confirmationToken: string
    databaseId: string
    databaseName: string
    dependents: {
        backupSchedules: number
        branches: number
        haEnabled: boolean
        pitrEnabled: boolean
        runningBackups: number
    }
    expiresAt: string
    volumeName: string
    warnings: string[]
}

export interface DatabasesFindByIdRequest {
    params: {
        id: string
    }
}

export type DatabasesFindByIdResponse = {
    cpuLimitMillicores: number | null
    createdAt: string
    databaseName: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    id: string
    image: string
    memoryLimitMb: number | null
    metadata: Record<string, unknown> | null
    name: string
    port: number
    projectId: string
    publicPort: number | null
    publicPortExpiresAt: string | null
    serviceId: string
    status: 'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
    updatedAt: string
    username: string
    volumeName: string
}

export interface DatabasesHaDisableRequest {
    params: {
        id: string
    }
}

export type DatabasesHaDisableResponse = {
    autoFailover: boolean
    databaseId: string
    enabled: boolean
    endpoint: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    lastError: string | null
    lastEvent: {
        actor: string | null
        createdAt: string
        dataLossBytes: number | null
        databaseId: string
        epoch: number
        fromPrimaryMemberId: string | null
        id: string
        kind:
            | 'enable'
            | 'disable'
            | 'reconcile'
            | 'failover'
            | 'promotion'
            | 'fence'
            | 'lease_refused'
            | 'reclone'
        message: string
        outcome: 'succeeded' | 'refused' | 'failed'
        timeline: number | null
        toPrimaryMemberId: string | null
    } | null
    lastFailoverAt: string | null
    lease: {
        epoch: number
        expiresAt: string | null
        held: boolean
        holderMemberId: string | null
    }
    maxLagBytes: number
    maxLagSeconds: number
    message: string
    primary: {
        createdAt: string
        databaseId: string
        endpoint: string
        healthy: boolean
        id: string
        lagBytes: number
        lagSeconds: number
        lastLsn: string | null
        lastSeenAt: string | null
        leaseEpoch: number
        nodeId: string | null
        replayLsn: string | null
        role: 'primary' | 'standby'
        serviceName: string
        status:
            | 'provisioning'
            | 'cloning'
            | 'streaming'
            | 'lagging'
            | 'degraded'
            | 'stopped'
            | 'promoting'
            | 'fenced'
            | 'failed'
        updatedAt: string
        volumeName: string
    } | null
    standbyCount: number
    standbys: {
        createdAt: string
        databaseId: string
        endpoint: string
        healthy: boolean
        id: string
        lagBytes: number
        lagSeconds: number
        lastLsn: string | null
        lastSeenAt: string | null
        leaseEpoch: number
        nodeId: string | null
        replayLsn: string | null
        role: 'primary' | 'standby'
        serviceName: string
        status:
            | 'provisioning'
            | 'cloning'
            | 'streaming'
            | 'lagging'
            | 'degraded'
            | 'stopped'
            | 'promoting'
            | 'fenced'
            | 'failed'
        updatedAt: string
        volumeName: string
    }[]
    status:
        | 'disabled'
        | 'single-node'
        | 'enabling'
        | 'active'
        | 'degraded'
        | 'failed'
    topology: 'single-node' | 'replica-set'
}

export interface DatabasesHaEnableRequest {
    params: {
        id: string
    }
    body?: {
        autoFailover?: boolean
        standbyCount?: number
    }
}

export type DatabasesHaEnableResponse = {
    autoFailover: boolean
    databaseId: string
    enabled: boolean
    endpoint: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    lastError: string | null
    lastEvent: {
        actor: string | null
        createdAt: string
        dataLossBytes: number | null
        databaseId: string
        epoch: number
        fromPrimaryMemberId: string | null
        id: string
        kind:
            | 'enable'
            | 'disable'
            | 'reconcile'
            | 'failover'
            | 'promotion'
            | 'fence'
            | 'lease_refused'
            | 'reclone'
        message: string
        outcome: 'succeeded' | 'refused' | 'failed'
        timeline: number | null
        toPrimaryMemberId: string | null
    } | null
    lastFailoverAt: string | null
    lease: {
        epoch: number
        expiresAt: string | null
        held: boolean
        holderMemberId: string | null
    }
    maxLagBytes: number
    maxLagSeconds: number
    message: string
    primary: {
        createdAt: string
        databaseId: string
        endpoint: string
        healthy: boolean
        id: string
        lagBytes: number
        lagSeconds: number
        lastLsn: string | null
        lastSeenAt: string | null
        leaseEpoch: number
        nodeId: string | null
        replayLsn: string | null
        role: 'primary' | 'standby'
        serviceName: string
        status:
            | 'provisioning'
            | 'cloning'
            | 'streaming'
            | 'lagging'
            | 'degraded'
            | 'stopped'
            | 'promoting'
            | 'fenced'
            | 'failed'
        updatedAt: string
        volumeName: string
    } | null
    standbyCount: number
    standbys: {
        createdAt: string
        databaseId: string
        endpoint: string
        healthy: boolean
        id: string
        lagBytes: number
        lagSeconds: number
        lastLsn: string | null
        lastSeenAt: string | null
        leaseEpoch: number
        nodeId: string | null
        replayLsn: string | null
        role: 'primary' | 'standby'
        serviceName: string
        status:
            | 'provisioning'
            | 'cloning'
            | 'streaming'
            | 'lagging'
            | 'degraded'
            | 'stopped'
            | 'promoting'
            | 'fenced'
            | 'failed'
        updatedAt: string
        volumeName: string
    }[]
    status:
        | 'disabled'
        | 'single-node'
        | 'enabling'
        | 'active'
        | 'degraded'
        | 'failed'
    topology: 'single-node' | 'replica-set'
}

export interface DatabasesHaFailoverRequest {
    params: {
        id: string
    }
    body?: {
        confirm?: boolean
        reason?: string
        targetMemberId?: string
    }
}

export type DatabasesHaFailoverResponse = {
    auditEventId: string
    dataLossBytes: number
    databaseId: string
    fencing: 'stopped' | 'read-only' | 'none'
    leaseEpoch: number
    message: string
    performedAt: string
    previousPrimary: {
        createdAt: string
        databaseId: string
        endpoint: string
        healthy: boolean
        id: string
        lagBytes: number
        lagSeconds: number
        lastLsn: string | null
        lastSeenAt: string | null
        leaseEpoch: number
        nodeId: string | null
        replayLsn: string | null
        role: 'primary' | 'standby'
        serviceName: string
        status:
            | 'provisioning'
            | 'cloning'
            | 'streaming'
            | 'lagging'
            | 'degraded'
            | 'stopped'
            | 'promoting'
            | 'fenced'
            | 'failed'
        updatedAt: string
        volumeName: string
    } | null
    promoted: {
        createdAt: string
        databaseId: string
        endpoint: string
        healthy: boolean
        id: string
        lagBytes: number
        lagSeconds: number
        lastLsn: string | null
        lastSeenAt: string | null
        leaseEpoch: number
        nodeId: string | null
        replayLsn: string | null
        role: 'primary' | 'standby'
        serviceName: string
        status:
            | 'provisioning'
            | 'cloning'
            | 'streaming'
            | 'lagging'
            | 'degraded'
            | 'stopped'
            | 'promoting'
            | 'fenced'
            | 'failed'
        updatedAt: string
        volumeName: string
    }
    timeline: number | null
    verifiedWrites: boolean
}

export interface DatabasesHaStatusRequest {
    params: {
        id: string
    }
}

export type DatabasesHaStatusResponse = {
    autoFailover: boolean
    databaseId: string
    enabled: boolean
    endpoint: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    lastError: string | null
    lastEvent: {
        actor: string | null
        createdAt: string
        dataLossBytes: number | null
        databaseId: string
        epoch: number
        fromPrimaryMemberId: string | null
        id: string
        kind:
            | 'enable'
            | 'disable'
            | 'reconcile'
            | 'failover'
            | 'promotion'
            | 'fence'
            | 'lease_refused'
            | 'reclone'
        message: string
        outcome: 'succeeded' | 'refused' | 'failed'
        timeline: number | null
        toPrimaryMemberId: string | null
    } | null
    lastFailoverAt: string | null
    lease: {
        epoch: number
        expiresAt: string | null
        held: boolean
        holderMemberId: string | null
    }
    maxLagBytes: number
    maxLagSeconds: number
    message: string
    primary: {
        createdAt: string
        databaseId: string
        endpoint: string
        healthy: boolean
        id: string
        lagBytes: number
        lagSeconds: number
        lastLsn: string | null
        lastSeenAt: string | null
        leaseEpoch: number
        nodeId: string | null
        replayLsn: string | null
        role: 'primary' | 'standby'
        serviceName: string
        status:
            | 'provisioning'
            | 'cloning'
            | 'streaming'
            | 'lagging'
            | 'degraded'
            | 'stopped'
            | 'promoting'
            | 'fenced'
            | 'failed'
        updatedAt: string
        volumeName: string
    } | null
    standbyCount: number
    standbys: {
        createdAt: string
        databaseId: string
        endpoint: string
        healthy: boolean
        id: string
        lagBytes: number
        lagSeconds: number
        lastLsn: string | null
        lastSeenAt: string | null
        leaseEpoch: number
        nodeId: string | null
        replayLsn: string | null
        role: 'primary' | 'standby'
        serviceName: string
        status:
            | 'provisioning'
            | 'cloning'
            | 'streaming'
            | 'lagging'
            | 'degraded'
            | 'stopped'
            | 'promoting'
            | 'fenced'
            | 'failed'
        updatedAt: string
        volumeName: string
    }[]
    status:
        | 'disabled'
        | 'single-node'
        | 'enabling'
        | 'active'
        | 'degraded'
        | 'failed'
    topology: 'single-node' | 'replica-set'
}

export interface DatabasesHealthRequest {
    params: {
        id: string
    }
}

export type DatabasesHealthResponse = {
    checkedAt: string
    connections: {
        active: number
        max: number
        source: 'engine'
    } | null
    databaseId: string
    probe: {
        detail: string
        latencyMs: number
        ok: boolean
    } | null
    recordedStatus:
        'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
    replicas: {
        desired: number
        running: number
    }
    status: 'ready' | 'starting' | 'unreachable' | 'stopped' | 'failed'
}

export interface DatabasesImportDumpRequest {
    params: {
        id: string
    }
    body: {
        confirm?: boolean
        content: string
        filename: string
        idempotencyKey?: string
        replace?: boolean
    }
}

export type DatabasesImportDumpResponse = {
    databaseId: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    error: string | null
    filename: string
    finishedAt: string | null
    id: string
    idempotencyKey: string | null
    mode: 'append' | 'replace'
    sizeBytes: number
    startedAt: string
    status: 'running' | 'succeeded' | 'failed'
}

export interface DatabasesImportExecutionGetRequest {
    params: {
        executionId: string
        id: string
    }
}

export type DatabasesImportExecutionGetResponse = {
    databaseId: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    error: string | null
    filename: string
    finishedAt: string | null
    id: string
    idempotencyKey: string | null
    mode: 'append' | 'replace'
    sizeBytes: number
    startedAt: string
    status: 'running' | 'succeeded' | 'failed'
}

export interface DatabasesImportExecutionListRequest {
    params: {
        id: string
    }
    query?: {
        limit?: number
    }
}

export type DatabasesImportExecutionListResponse = {
    data: {
        databaseId: string
        engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
        error: string | null
        filename: string
        finishedAt: string | null
        id: string
        idempotencyKey: string | null
        mode: 'append' | 'replace'
        sizeBytes: number
        startedAt: string
        status: 'running' | 'succeeded' | 'failed'
    }[]
}

export interface DatabasesImportExecutionStreamRequest {
    params: {
        executionId: string
        id: string
    }
}

export type DatabasesImportExecutionStreamEvent =
    | {
          data: {
              databaseId: string
              engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
              error: string | null
              filename: string
              finishedAt: string | null
              id: string
              idempotencyKey: string | null
              mode: 'append' | 'replace'
              sizeBytes: number
              startedAt: string
              status: 'running' | 'succeeded' | 'failed'
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface DatabasesListRequest {
    query?: {
        query?: {
            filter?: Schema03
            limit?: number
            offset?: number
            sortBy?: 'createdAt' | 'updatedAt' | 'name' | 'engine'
            sortDirection?: 'asc' | 'desc'
        }
    }
}

export type DatabasesListResponse = {
    data: {
        cpuLimitMillicores: number | null
        createdAt: string
        databaseName: string
        engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
        id: string
        image: string
        memoryLimitMb: number | null
        metadata: Record<string, unknown> | null
        name: string
        port: number
        projectId: string
        publicPort: number | null
        publicPortExpiresAt: string | null
        serviceId: string
        status: 'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
        updatedAt: string
        username: string
        volumeName: string
    }[]
    meta: {
        hasMore: boolean
        limit: number
        offset: number
        total: number
    }
}

export interface DatabasesOperationRequest {
    params: {
        id: string
        operationId: string
    }
}

export type DatabasesOperationResponse = {
    actor: string | null
    attempt: number
    createdAt: string
    databaseId: string | null
    databaseName: string
    error: string | null
    errorCode:
        | 'provider_unavailable'
        | 'engine_unsupported'
        | 'engine_upgrade_requires_restore'
        | 'dependent_branches'
        | 'confirmation_required'
        | 'confirmation_invalid'
        | 'confirmation_expired'
        | 'resize_out_of_bounds'
        | 'backup_missing'
        | 'backup_not_restorable'
        | 'backup_failed'
        | 'restore_unsupported'
        | 'database_not_ready'
        | 'credential_rotation_failed'
        | 'operation_in_progress'
        | null
    finishedAt: string | null
    id: string
    kind:
        | 'create'
        | 'resize'
        | 'upgrade_engine'
        | 'backup'
        | 'restore'
        | 'rotate_credentials'
        | 'delete'
    params: Record<string, unknown> | null
    result: Record<string, unknown> | null
    startedAt: string | null
    status: 'pending' | 'running' | 'succeeded' | 'failed' | 'refused'
}

export interface DatabasesOperationsRequest {
    params: {
        id: string
    }
    query?: {
        limit?: number
    }
}

export type DatabasesOperationsResponse = {
    data: {
        actor: string | null
        attempt: number
        createdAt: string
        databaseId: string | null
        databaseName: string
        error: string | null
        errorCode:
            | 'provider_unavailable'
            | 'engine_unsupported'
            | 'engine_upgrade_requires_restore'
            | 'dependent_branches'
            | 'confirmation_required'
            | 'confirmation_invalid'
            | 'confirmation_expired'
            | 'resize_out_of_bounds'
            | 'backup_missing'
            | 'backup_not_restorable'
            | 'backup_failed'
            | 'restore_unsupported'
            | 'database_not_ready'
            | 'credential_rotation_failed'
            | 'operation_in_progress'
            | null
        finishedAt: string | null
        id: string
        kind:
            | 'create'
            | 'resize'
            | 'upgrade_engine'
            | 'backup'
            | 'restore'
            | 'rotate_credentials'
            | 'delete'
        params: Record<string, unknown> | null
        result: Record<string, unknown> | null
        startedAt: string | null
        status: 'pending' | 'running' | 'succeeded' | 'failed' | 'refused'
    }[]
}

export interface DatabasesPitrBaseBackupRequest {
    params: {
        id: string
    }
}

export type DatabasesPitrBaseBackupResponse = {
    archiveVolume: string
    checksum: string | null
    databaseId: string
    error: string | null
    firstWalSegment: string | null
    id: string
    lastWalSegment: string | null
    postgresVersion: string | null
    prunedAt: string | null
    sizeBytes: number
    startLsn: string | null
    startedAt: string
    status: 'running' | 'completed' | 'failed' | 'pruned'
    stopLsn: string | null
    stoppedAt: string | null
    storageKey: string
    systemIdentifier: string | null
    timeline: number | null
}

export interface DatabasesPitrDisableRequest {
    params: {
        id: string
    }
}

export type DatabasesPitrDisableResponse = {
    archive: {
        command: string
        path: '/wal-archive'
        volume: string
    } | null
    baseBackups: {
        archiveVolume: string
        checksum: string | null
        databaseId: string
        error: string | null
        firstWalSegment: string | null
        id: string
        lastWalSegment: string | null
        postgresVersion: string | null
        prunedAt: string | null
        sizeBytes: number
        startLsn: string | null
        startedAt: string
        status: 'running' | 'completed' | 'failed' | 'pruned'
        stopLsn: string | null
        stoppedAt: string | null
        storageKey: string
        systemIdentifier: string | null
        timeline: number | null
    }[]
    config: {
        archiveDestination: string
        archiveVolume: string
        baseIntervalSeconds: number
        baseRetentionDays: number
        createdAt: string
        databaseId: string
        enabled: boolean
        lastArchiveAt: string | null
        lastArchiveFailure: string | null
        lastBaseBackupAt: string | null
        lastRestoreAt: string | null
        nextBaseBackupAt: string | null
        oldestRecoverableAt: string | null
        recoverableFrom: string | null
        recoverableTo: string | null
        status: 'disabled' | 'active' | 'degraded' | 'failed'
        updatedAt: string
        walRetentionDays: number
    } | null
    databaseId: string
    enabled: boolean
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    lastArchiveFailure: string | null
    recoverableFrom: string | null
    recoverableTo: string | null
    wal: {
        archived: number
        firstSegment: string | null
        lastArchivedAt: string | null
        lastSegment: string | null
        missing: number
        pruned: number
        totalBytes: number
    }
}

export interface DatabasesPitrEnableRequest {
    params: {
        id: string
    }
    body?: {
        archiveDestination?: string
        baseIntervalSeconds?: number
        baseRetentionDays?: number
        walRetentionDays?: number
    }
}

export type DatabasesPitrEnableResponse = {
    archive: {
        command: string
        path: '/wal-archive'
        volume: string
    } | null
    baseBackups: {
        archiveVolume: string
        checksum: string | null
        databaseId: string
        error: string | null
        firstWalSegment: string | null
        id: string
        lastWalSegment: string | null
        postgresVersion: string | null
        prunedAt: string | null
        sizeBytes: number
        startLsn: string | null
        startedAt: string
        status: 'running' | 'completed' | 'failed' | 'pruned'
        stopLsn: string | null
        stoppedAt: string | null
        storageKey: string
        systemIdentifier: string | null
        timeline: number | null
    }[]
    config: {
        archiveDestination: string
        archiveVolume: string
        baseIntervalSeconds: number
        baseRetentionDays: number
        createdAt: string
        databaseId: string
        enabled: boolean
        lastArchiveAt: string | null
        lastArchiveFailure: string | null
        lastBaseBackupAt: string | null
        lastRestoreAt: string | null
        nextBaseBackupAt: string | null
        oldestRecoverableAt: string | null
        recoverableFrom: string | null
        recoverableTo: string | null
        status: 'disabled' | 'active' | 'degraded' | 'failed'
        updatedAt: string
        walRetentionDays: number
    } | null
    databaseId: string
    enabled: boolean
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    lastArchiveFailure: string | null
    recoverableFrom: string | null
    recoverableTo: string | null
    wal: {
        archived: number
        firstSegment: string | null
        lastArchivedAt: string | null
        lastSegment: string | null
        missing: number
        pruned: number
        totalBytes: number
    }
}

export interface DatabasesPitrRestoreRequest {
    params: {
        id: string
    }
    body: {
        confirm?: boolean
        targetTime: string
    }
}

export type DatabasesPitrRestoreResponse = {
    databaseId: string
    message: string
    plan: {
        archiveLagSeconds: number
        baseBackupId: string
        baseStartLsn: string | null
        baseStopLsn: string
        baseTimeline: number
        databaseId: string
        firstWalSegment: string
        lastWalSegment: string
        newTimeline: number
        recoveryTargetTime: string
        restoreCommand: string
        targetTime: string
        walBytes: number
        walSegmentCount: number
    }
    previousVolume: string
    recoveredVolume: string
    restoredAt: string
    systemIdentifier: string | null
    targetTime: string
    timeline: number
    verifiedAt: string
}

export interface DatabasesPitrRestorePlanRequest {
    params: {
        id: string
    }
    body: {
        targetTime: string
    }
}

export type DatabasesPitrRestorePlanResponse = {
    archiveLagSeconds: number
    baseBackupId: string
    baseStartLsn: string | null
    baseStopLsn: string
    baseTimeline: number
    databaseId: string
    firstWalSegment: string
    lastWalSegment: string
    newTimeline: number
    recoveryTargetTime: string
    restoreCommand: string
    targetTime: string
    walBytes: number
    walSegmentCount: number
}

export interface DatabasesPitrStatusRequest {
    params: {
        id: string
    }
}

export type DatabasesPitrStatusResponse = {
    archive: {
        command: string
        path: '/wal-archive'
        volume: string
    } | null
    baseBackups: {
        archiveVolume: string
        checksum: string | null
        databaseId: string
        error: string | null
        firstWalSegment: string | null
        id: string
        lastWalSegment: string | null
        postgresVersion: string | null
        prunedAt: string | null
        sizeBytes: number
        startLsn: string | null
        startedAt: string
        status: 'running' | 'completed' | 'failed' | 'pruned'
        stopLsn: string | null
        stoppedAt: string | null
        storageKey: string
        systemIdentifier: string | null
        timeline: number | null
    }[]
    config: {
        archiveDestination: string
        archiveVolume: string
        baseIntervalSeconds: number
        baseRetentionDays: number
        createdAt: string
        databaseId: string
        enabled: boolean
        lastArchiveAt: string | null
        lastArchiveFailure: string | null
        lastBaseBackupAt: string | null
        lastRestoreAt: string | null
        nextBaseBackupAt: string | null
        oldestRecoverableAt: string | null
        recoverableFrom: string | null
        recoverableTo: string | null
        status: 'disabled' | 'active' | 'degraded' | 'failed'
        updatedAt: string
        walRetentionDays: number
    } | null
    databaseId: string
    enabled: boolean
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    lastArchiveFailure: string | null
    recoverableFrom: string | null
    recoverableTo: string | null
    wal: {
        archived: number
        firstSegment: string | null
        lastArchivedAt: string | null
        lastSegment: string | null
        missing: number
        pruned: number
        totalBytes: number
    }
}

export interface DatabasesPitrWalRequest {
    params: {
        id: string
    }
}

export type DatabasesPitrWalResponse = {
    databaseId: string
    recoverableFrom: string | null
    recoverableTo: string | null
    segments: {
        archivedAt: string | null
        databaseId: string
        endLsn: string
        prunedAt: string | null
        segment: string
        sizeBytes: number
        startLsn: string
        status: 'archived' | 'missing' | 'pruned'
        timeline: number
    }[]
    summary: {
        archived: number
        firstSegment: string | null
        lastArchivedAt: string | null
        lastSegment: string | null
        missing: number
        pruned: number
        totalBytes: number
    }
}

export interface DatabasesResizeRequest {
    params: {
        id: string
    }
    body: {
        cpuMillicores: number
        memoryMb: number
    }
}

export type DatabasesResizeResponse = {
    actor: string | null
    attempt: number
    createdAt: string
    databaseId: string | null
    databaseName: string
    error: string | null
    errorCode:
        | 'provider_unavailable'
        | 'engine_unsupported'
        | 'engine_upgrade_requires_restore'
        | 'dependent_branches'
        | 'confirmation_required'
        | 'confirmation_invalid'
        | 'confirmation_expired'
        | 'resize_out_of_bounds'
        | 'backup_missing'
        | 'backup_not_restorable'
        | 'backup_failed'
        | 'restore_unsupported'
        | 'database_not_ready'
        | 'credential_rotation_failed'
        | 'operation_in_progress'
        | null
    finishedAt: string | null
    id: string
    kind:
        | 'create'
        | 'resize'
        | 'upgrade_engine'
        | 'backup'
        | 'restore'
        | 'rotate_credentials'
        | 'delete'
    params: Record<string, unknown> | null
    result: Record<string, unknown> | null
    startedAt: string | null
    status: 'pending' | 'running' | 'succeeded' | 'failed' | 'refused'
}

export interface DatabasesRestartRequest {
    params: {
        id: string
    }
}

export type DatabasesRestartResponse = {
    cpuLimitMillicores: number | null
    createdAt: string
    databaseName: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    id: string
    image: string
    memoryLimitMb: number | null
    metadata: Record<string, unknown> | null
    name: string
    port: number
    projectId: string
    publicPort: number | null
    publicPortExpiresAt: string | null
    serviceId: string
    status: 'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
    updatedAt: string
    username: string
    volumeName: string
}

export interface DatabasesRestoreRequest {
    params: {
        id: string
    }
    body: {
        confirm: true
        executionId: string
    }
}

export type DatabasesRestoreResponse = {
    actor: string | null
    attempt: number
    createdAt: string
    databaseId: string | null
    databaseName: string
    error: string | null
    errorCode:
        | 'provider_unavailable'
        | 'engine_unsupported'
        | 'engine_upgrade_requires_restore'
        | 'dependent_branches'
        | 'confirmation_required'
        | 'confirmation_invalid'
        | 'confirmation_expired'
        | 'resize_out_of_bounds'
        | 'backup_missing'
        | 'backup_not_restorable'
        | 'backup_failed'
        | 'restore_unsupported'
        | 'database_not_ready'
        | 'credential_rotation_failed'
        | 'operation_in_progress'
        | null
    finishedAt: string | null
    id: string
    kind:
        | 'create'
        | 'resize'
        | 'upgrade_engine'
        | 'backup'
        | 'restore'
        | 'rotate_credentials'
        | 'delete'
    params: Record<string, unknown> | null
    result: Record<string, unknown> | null
    startedAt: string | null
    status: 'pending' | 'running' | 'succeeded' | 'failed' | 'refused'
}

export interface DatabasesRotateCredentialsRequest {
    params: {
        id: string
    }
}

export type DatabasesRotateCredentialsResponse = {
    actor: string | null
    attempt: number
    createdAt: string
    databaseId: string | null
    databaseName: string
    error: string | null
    errorCode:
        | 'provider_unavailable'
        | 'engine_unsupported'
        | 'engine_upgrade_requires_restore'
        | 'dependent_branches'
        | 'confirmation_required'
        | 'confirmation_invalid'
        | 'confirmation_expired'
        | 'resize_out_of_bounds'
        | 'backup_missing'
        | 'backup_not_restorable'
        | 'backup_failed'
        | 'restore_unsupported'
        | 'database_not_ready'
        | 'credential_rotation_failed'
        | 'operation_in_progress'
        | null
    finishedAt: string | null
    id: string
    kind:
        | 'create'
        | 'resize'
        | 'upgrade_engine'
        | 'backup'
        | 'restore'
        | 'rotate_credentials'
        | 'delete'
    params: Record<string, unknown> | null
    result: Record<string, unknown> | null
    startedAt: string | null
    status: 'pending' | 'running' | 'succeeded' | 'failed' | 'refused'
}

export interface DatabasesStartRequest {
    params: {
        id: string
    }
}

export type DatabasesStartResponse = {
    cpuLimitMillicores: number | null
    createdAt: string
    databaseName: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    id: string
    image: string
    memoryLimitMb: number | null
    metadata: Record<string, unknown> | null
    name: string
    port: number
    projectId: string
    publicPort: number | null
    publicPortExpiresAt: string | null
    serviceId: string
    status: 'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
    updatedAt: string
    username: string
    volumeName: string
}

export interface DatabasesStopRequest {
    params: {
        id: string
    }
}

export type DatabasesStopResponse = {
    cpuLimitMillicores: number | null
    createdAt: string
    databaseName: string
    engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    id: string
    image: string
    memoryLimitMb: number | null
    metadata: Record<string, unknown> | null
    name: string
    port: number
    projectId: string
    publicPort: number | null
    publicPortExpiresAt: string | null
    serviceId: string
    status: 'provisioning' | 'running' | 'stopped' | 'failed' | 'removing'
    updatedAt: string
    username: string
    volumeName: string
}

export interface DatabasesUpgradeEngineRequest {
    params: {
        id: string
    }
    body: {
        image: string
    }
}

export type DatabasesUpgradeEngineResponse = {
    actor: string | null
    attempt: number
    createdAt: string
    databaseId: string | null
    databaseName: string
    error: string | null
    errorCode:
        | 'provider_unavailable'
        | 'engine_unsupported'
        | 'engine_upgrade_requires_restore'
        | 'dependent_branches'
        | 'confirmation_required'
        | 'confirmation_invalid'
        | 'confirmation_expired'
        | 'resize_out_of_bounds'
        | 'backup_missing'
        | 'backup_not_restorable'
        | 'backup_failed'
        | 'restore_unsupported'
        | 'database_not_ready'
        | 'credential_rotation_failed'
        | 'operation_in_progress'
        | null
    finishedAt: string | null
    id: string
    kind:
        | 'create'
        | 'resize'
        | 'upgrade_engine'
        | 'backup'
        | 'restore'
        | 'rotate_credentials'
        | 'delete'
    params: Record<string, unknown> | null
    result: Record<string, unknown> | null
    startedAt: string | null
    status: 'pending' | 'running' | 'succeeded' | 'failed' | 'refused'
}

export interface DeclarativeApplyRequest {
    params: {
        projectId: string
    }
    body: {
        branch?: string
        document: unknown
        environment?: string
        environmentVariables?: Record<string, string>
        expectedPlanHash: string
        pullRequestNumber?: number
    }
}

export type DeclarativeApplyResponse = {
    applied: {
        action: 'create' | 'update'
        entity:
            | 'project'
            | 'environment'
            | 'group'
            | 'service'
            | 'dependency'
            | 'release'
            | 'lock'
        name: string
    }[]
    appliedAt: string
    diagnostics: {
        code: string
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    issues: {
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    manifestHash: string
    planHash: string
    projectId: string
    skipped: {
        name: string
        reason: string
    }[]
}

export interface DeclarativeDriftRequest {
    params: {
        projectId: string
    }
}

export type DeclarativeDriftResponse = {
    appliedAt: string | null
    changes: {
        action: 'create' | 'update' | 'unchanged' | 'remove' | 'manual'
        entity: string
        fields: string[]
        name: string
    }[]
    diagnostics: {
        code: string
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    drifted: boolean
    managed: boolean
    manifestHash: string | null
    projectId: string
    secretDrift: {
        changed: boolean
        hash: string | null
        name: string
        ref: string
    }[]
}

export interface DeclarativeEnvironmentsCloneRequest {
    params: {
        environmentId: string
        projectId: string
    }
    body: {
        copy?: {
            resources?: boolean
            services?: boolean
            variables?: boolean
        }
        dryRun?: boolean
        target:
            | {
                  kind?: 'stable' | 'preview' | 'ephemeral'
                  mode: 'new'
                  name: string
              }
            | {
                  environmentId: string
                  mode: 'existing'
              }
    }
}

export type DeclarativeEnvironmentsCloneResponse = {
    changes: {
        action: 'create' | 'update' | 'no-op'
        entity: 'environment' | 'service-link' | 'variable' | 'resource'
        fields: string[]
        name: string
    }[]
    diagnostics: {
        code: string
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    dryRun: boolean
    sourceEnvironmentId: string
    targetEnvironmentId: string | null
    targetName: string
}

export interface DeclarativeEnvironmentsListRequest {
    query?: {
        projectId?: string
    }
}

export type DeclarativeEnvironmentsListResponse = {
    generatedAt: string
    items: {
        active: boolean
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        projectId: string
        projectName: string
        requireApproval: boolean
        slug: string
        status: 'healthy' | 'updating' | 'error' | 'pending' | 'inactive'
    }[]
    notChecked: string[]
    projects: {
        id: string
        name: string
    }[]
}

export interface DeclarativeEnvironmentsPauseRequest {
    params: {
        environmentId: string
        projectId: string
    }
    body: {
        confirm: true
        paused: boolean
    }
}

export type DeclarativeEnvironmentsPauseResponse = {
    environmentId: string
    name: string
    paused: boolean
}

export interface DeclarativeEnvironmentsPromoteRequest {
    params: {
        environmentId: string
        projectId: string
    }
    body: {
        deploymentId: string
        note?: string
    }
}

export type DeclarativeEnvironmentsPromoteResponse = {
    deploymentId: string
    message: string
    status:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
}

export interface DeclarativeHistoryRequest {
    params: {
        projectId: string
    }
    query?: {
        limit?: number
        offset?: number
        operation?: 'plan' | 'apply'
    }
}

export type DeclarativeHistoryResponse = {
    items: {
        actorId: string | null
        actorName: string | null
        changes: {
            action: 'create' | 'update' | 'unchanged' | 'remove' | 'manual'
            entity:
                | 'project'
                | 'environment'
                | 'group'
                | 'service'
                | 'dependency'
                | 'release'
                | 'config'
                | 'lock'
                | 'domain'
            fields: {
                field: string
                from: unknown
                to: unknown
            }[]
            name: string
        }[]
        createdAt: string
        diagnostics: {
            code: string
            message: string
            path: string
            severity: 'error' | 'warning' | 'info'
        }[]
        expectedPlanHash: string | null
        id: string
        manifestHash: string
        operation: 'plan' | 'apply'
        planHash: string
        projectId: string
        secretReferences: {
            hash: string | null
            name: string
            present: boolean
            ref: string
        }[]
        status: 'planned' | 'running' | 'applied' | 'refused' | 'failed'
        summary: {
            create: number
            errors: number
            manual: number
            remove: number
            unchanged: number
            update: number
        }
    }[]
    total: number
}

export interface DeclarativeMatrixCopyRequest {
    params: {
        projectId: string
    }
    body: {
        dryRun?: boolean
        fromEnvironmentId: string
        keys?: string[]
        toEnvironmentId: string
    }
}

export type DeclarativeMatrixCopyResponse = {
    changes: {
        action: 'create' | 'update' | 'no-op' | 'delete-candidate'
        fields: string[]
        key: string
    }[]
    copied: number
    diagnostics: {
        code: string
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    environmentId: string
    hash: string
    view: {
        diagnostics: {
            code: string
            message: string
            path: string
            severity: 'error' | 'warning' | 'info'
        }[]
        environments: {
            id: string
            kind: 'stable' | 'preview' | 'ephemeral'
            name: string
            paused: boolean
        }[]
        hash: string
        projectId: string
        rows: {
            cells: {
                allowedValues: string[]
                environmentId: string
                hasValue: boolean
                hash: string | null
                masked: boolean
                present: boolean
                problems: string[]
                required: boolean
                scope: 'runtime' | 'build' | 'both'
                secretRef: string | null
                value: string | null
                valueType: 'string' | 'number' | 'boolean' | 'url'
            }[]
            key: string
        }[]
    }
}

export interface DeclarativeMatrixPreviewRequest {
    params: {
        projectId: string
    }
    body: {
        environmentId: string
        rows: {
            allowedValues?: string[]
            description?: string | null
            isSecret?: boolean
            key: string
            required?: boolean
            scope?: 'runtime' | 'build' | 'both'
            secretRef?: string | null
            value?: string | null
            valueType?: 'string' | 'number' | 'boolean' | 'url'
        }[]
    }
}

export type DeclarativeMatrixPreviewResponse = {
    changes: {
        action: 'create' | 'update' | 'no-op' | 'delete-candidate'
        fields: string[]
        key: string
    }[]
    diagnostics: {
        code: string
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    environmentId: string
    hash: string
    view: {
        diagnostics: {
            code: string
            message: string
            path: string
            severity: 'error' | 'warning' | 'info'
        }[]
        environments: {
            id: string
            kind: 'stable' | 'preview' | 'ephemeral'
            name: string
            paused: boolean
        }[]
        hash: string
        projectId: string
        rows: {
            cells: {
                allowedValues: string[]
                environmentId: string
                hasValue: boolean
                hash: string | null
                masked: boolean
                present: boolean
                problems: string[]
                required: boolean
                scope: 'runtime' | 'build' | 'both'
                secretRef: string | null
                value: string | null
                valueType: 'string' | 'number' | 'boolean' | 'url'
            }[]
            key: string
        }[]
    }
}

export interface DeclarativeMatrixReadRequest {
    params: {
        projectId: string
    }
}

export type DeclarativeMatrixReadResponse = {
    diagnostics: {
        code: string
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    environments: {
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        paused: boolean
    }[]
    hash: string
    projectId: string
    rows: {
        cells: {
            allowedValues: string[]
            environmentId: string
            hasValue: boolean
            hash: string | null
            masked: boolean
            present: boolean
            problems: string[]
            required: boolean
            scope: 'runtime' | 'build' | 'both'
            secretRef: string | null
            value: string | null
            valueType: 'string' | 'number' | 'boolean' | 'url'
        }[]
        key: string
    }[]
}

export interface DeclarativeMatrixSaveRequest {
    params: {
        projectId: string
    }
    body: {
        environmentId: string
        expectedHash: string
        rows: {
            allowedValues?: string[]
            description?: string | null
            isSecret?: boolean
            key: string
            required?: boolean
            scope?: 'runtime' | 'build' | 'both'
            secretRef?: string | null
            value?: string | null
            valueType?: 'string' | 'number' | 'boolean' | 'url'
        }[]
    }
}

export type DeclarativeMatrixSaveResponse = {
    changes: {
        action: 'create' | 'update' | 'no-op' | 'delete-candidate'
        fields: string[]
        key: string
    }[]
    diagnostics: {
        code: string
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    environmentId: string
    hash: string
    view: {
        diagnostics: {
            code: string
            message: string
            path: string
            severity: 'error' | 'warning' | 'info'
        }[]
        environments: {
            id: string
            kind: 'stable' | 'preview' | 'ephemeral'
            name: string
            paused: boolean
        }[]
        hash: string
        projectId: string
        rows: {
            cells: {
                allowedValues: string[]
                environmentId: string
                hasValue: boolean
                hash: string | null
                masked: boolean
                present: boolean
                problems: string[]
                required: boolean
                scope: 'runtime' | 'build' | 'both'
                secretRef: string | null
                value: string | null
                valueType: 'string' | 'number' | 'boolean' | 'url'
            }[]
            key: string
        }[]
    }
}

export interface DeclarativePlanRequest {
    params: {
        projectId: string
    }
    body?: {
        branch?: string
        document: unknown
        environment?: string
        environmentVariables?: Record<string, string>
        pullRequestNumber?: number
    }
}

export type DeclarativePlanResponse = {
    changes: {
        action: 'create' | 'update' | 'unchanged' | 'remove' | 'manual'
        entity:
            | 'project'
            | 'environment'
            | 'group'
            | 'service'
            | 'dependency'
            | 'release'
            | 'config'
            | 'lock'
            | 'domain'
        fields: {
            field: string
            from: unknown
            to: unknown
        }[]
        name: string
    }[]
    diagnostics: {
        code: string
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    dynamicEnvironment: {
        key: string
        service: string
        template: string
    }[]
    issues: {
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    manifestHash: string
    noop: boolean
    planHash: string
    plannedAt: string
    preview: {
        roots: {
            nodes: {
                depth: number
                path: string
                reason?: string
                resolution:
                    | 'root'
                    | 'linked-preview'
                    | 'fixed'
                    | 'mock'
                    | 'derive'
                    | 'shared'
                    | 'staging'
                    | 'isolated'
                    | 'ephemeral'
                    | 'external'
                service: string
                targetEnvironment?: string
            }[]
            service: string
        }[]
        strategy: 'per-pr' | 'per-branch' | 'disabled'
        ttlHours: number
    } | null
    projectId: string
    resolvedConfig: {
        project: Record<string, string | number | boolean | null>
        services: Record<
            string,
            Record<string, string | number | boolean | null>
        >
    }
    secretReferences: {
        hash: string | null
        name: string
        present: boolean
        ref: string
        usedBy: string[]
    }[]
    summary: {
        create: number
        errors: number
        manual: number
        remove: number
        unchanged: number
        update: number
    }
}

export interface DeclarativeSecretsCreateRequest {
    params: {
        projectId: string
    }
    body: {
        description?: string
        environmentId: string
        name: string
        variableId: string
    }
}

export type DeclarativeSecretsCreateResponse = {
    createdAt: string
    description: string | null
    environmentId: string
    environmentName: string | null
    id: string
    key: string
    name: string
    ref: string
    variableId: string
}

export interface DeclarativeSecretsListRequest {
    params: {
        projectId: string
    }
}

export type DeclarativeSecretsListResponse = {
    items: {
        createdAt: string
        description: string | null
        environmentId: string
        environmentName: string | null
        id: string
        key: string
        name: string
        ref: string
        variableId: string
    }[]
}

export interface DeclarativeSecretsRemoveRequest {
    params: {
        name: string
        projectId: string
    }
}

export type DeclarativeSecretsRemoveResponse = {
    name: string
    removed: true
}

export interface DevSessionsCurrentRequest {
    query: {
        serviceId: string
    }
}

export type DevSessionsCurrentResponse = {
    capability: {
        allowDeployment: boolean
        allowDevSession: boolean
        allowPreview: boolean
        enabled: boolean
        enabledAt: string | null
        enabledBy: string | null
        environment: string
        kind: 'production' | 'preview' | 'development' | 'custom'
        serviceId: string
        updatedAt: string
        updatedBy: string | null
    } | null
    session: {
        createdAt: string
        environment: 'development'
        environmentSuffix: string
        expiresAt: string
        id: string
        imageTag: string
        lastHeartbeatAt: string | null
        logTail: string[]
        projectId: string | null
        serviceId: string
        startedAt: string | null
        state:
            | 'requested'
            | 'provisioning'
            | 'running'
            | 'degraded'
            | 'stopping'
            | 'stopped'
            | 'expired'
            | 'failed'
        stopReason: string | null
        stoppedAt: string | null
        subjectUserId: string
        tokenExpiresAt: string
        tokenId: string
        updatedAt: string
        workloadRef: string | null
    } | null
}

export interface DevSessionsHeartbeatRequest {
    body: {
        sessionId: string
        token: string
    }
}

export type DevSessionsHeartbeatResponse = {
    session: {
        createdAt: string
        environment: 'development'
        environmentSuffix: string
        expiresAt: string
        id: string
        imageTag: string
        lastHeartbeatAt: string | null
        logTail: string[]
        projectId: string | null
        serviceId: string
        startedAt: string | null
        state:
            | 'requested'
            | 'provisioning'
            | 'running'
            | 'degraded'
            | 'stopping'
            | 'stopped'
            | 'expired'
            | 'failed'
        stopReason: string | null
        stoppedAt: string | null
        subjectUserId: string
        tokenExpiresAt: string
        tokenId: string
        updatedAt: string
        workloadRef: string | null
    }
}

export interface DevSessionsSetCapabilityRequest {
    body: {
        allowDeployment?: boolean
        allowDevSession?: boolean
        allowPreview?: boolean
        enabled?: boolean
        environment: string
        kind?: 'production' | 'preview' | 'development' | 'custom'
        serviceId: string
    }
}

export type DevSessionsSetCapabilityResponse = {
    capability: {
        allowDeployment: boolean
        allowDevSession: boolean
        allowPreview: boolean
        enabled: boolean
        enabledAt: string | null
        enabledBy: string | null
        environment: string
        kind: 'production' | 'preview' | 'development' | 'custom'
        serviceId: string
        updatedAt: string
        updatedBy: string | null
    }
}

export interface DevSessionsStartRequest {
    body: {
        imageTag?: string
        projectId?: string | null
        serviceId: string
    }
}

export type DevSessionsStartResponse = {
    alreadyRunning: boolean
    session: {
        createdAt: string
        environment: 'development'
        environmentSuffix: string
        expiresAt: string
        id: string
        imageTag: string
        lastHeartbeatAt: string | null
        logTail: string[]
        projectId: string | null
        serviceId: string
        startedAt: string | null
        state:
            | 'requested'
            | 'provisioning'
            | 'running'
            | 'degraded'
            | 'stopping'
            | 'stopped'
            | 'expired'
            | 'failed'
        stopReason: string | null
        stoppedAt: string | null
        subjectUserId: string
        tokenExpiresAt: string
        tokenId: string
        updatedAt: string
        workloadRef: string | null
    }
    token: string | null
    tokenExpiresAt: string
}

export interface DevSessionsStopRequest {
    body: {
        serviceId: string
        sessionId?: string
    }
}

export type DevSessionsStopResponse = {
    session: {
        createdAt: string
        environment: 'development'
        environmentSuffix: string
        expiresAt: string
        id: string
        imageTag: string
        lastHeartbeatAt: string | null
        logTail: string[]
        projectId: string | null
        serviceId: string
        startedAt: string | null
        state:
            | 'requested'
            | 'provisioning'
            | 'running'
            | 'degraded'
            | 'stopping'
            | 'stopped'
            | 'expired'
            | 'failed'
        stopReason: string | null
        stoppedAt: string | null
        subjectUserId: string
        tokenExpiresAt: string
        tokenId: string
        updatedAt: string
        workloadRef: string | null
    }
}

export interface DiagnosticsCollectRequest {
    body: {
        activityLimit?: number
        deploymentLimit?: number
        errorLimit?: number
        sections?: (
            | 'versions'
            | 'inventory'
            | 'recent-errors'
            | 'health'
            | 'config'
            | 'deployments'
            | 'activity'
        )[]
    }
}

export type DiagnosticsCollectResponse = {
    bundle: {
        activity: {
            events: {
                action: string
                actorId: string | null
                id: string
                occurredAt: string
                resourceId: string | null
                resourceType: string | null
            }[]
        } | null
        config: {
            entries: {
                key: string
                redacted: boolean
                source: string
                value: string | null
            }[]
            redactedCount: number
        } | null
        createdAt: string
        createdBy: string
        createdByLabel: string | null
        deployments: {
            deployments: {
                createdAt: string
                environment: string | null
                finishedAt: string | null
                id: string
                serviceId: string | null
                status: string
            }[]
        } | null
        health: {
            artifacts: {
                digest: string | null
                name: string
                pinned: boolean
                present: boolean
                reference: string
                source: 'registry' | 'local-build'
                version: string
            }[]
            convergedAt: string | null
            engine: {
                docker: string | null
                managers: number | null
                nodes: number | null
                swarm: string | null
            } | null
            generatedAt: string
            ingress: {
                private: {
                    url: string | null
                }
                public: {
                    edge: string | null
                    url: string | null
                }
            } | null
            mode: 'production' | 'local'
            services: {
                attempt?: number
                healthy: boolean
                latencyMs?: number
                name: string
                reason?: string
                required: boolean
                url: string
            }[]
            state: 'healthy' | 'degraded' | 'unreachable'
        } | null
        inventory: {
            nodeCount: number
            nodes: {
                id: string
                name: string | null
                status: string | null
            }[]
            serviceCount: number
            services: {
                id: string
                name: string
                projectId: string | null
                status: string | null
            }[]
        } | null
        manifest: {
            createdAt: string
            createdBy: string
            files: {
                byteSize: number
                path: string
            }[]
            schemaVersion: 1
            sections: {
                byteSize: number
                entries: number
                id:
                    | 'versions'
                    | 'inventory'
                    | 'recent-errors'
                    | 'health'
                    | 'config'
                    | 'deployments'
                    | 'activity'
                reason: string | null
                status: 'collected' | 'skipped' | 'unavailable'
            }[]
            supportReference: string
            totalBytes: number
        }
        recentErrors: {
            errors: {
                containerName: string | null
                level: string
                message: string
                occurredAt: string
                serviceId: string | null
                serviceName: string | null
                stream: string | null
            }[]
            truncated: boolean
            windowMinutes: number
        } | null
        schemaVersion: 1
        sections: {
            byteSize: number
            entries: number
            id:
                | 'versions'
                | 'inventory'
                | 'recent-errors'
                | 'health'
                | 'config'
                | 'deployments'
                | 'activity'
            reason: string | null
            status: 'collected' | 'skipped' | 'unavailable'
        }[]
        supportReference: string
        upload: {
            attemptedAt: string | null
            destination: 'none' | 's3' | 'webhook'
            detail: string | null
            status: 'not_attempted' | 'uploaded' | 'not_configured' | 'failed'
        }
        versions: {
            buildVersion: string
            contractVersion: string
            generatedAt: string
            nodeVersion: string
            protocolVersion: number | null
            service: 'bff'
            startedAt: string | null
        } | null
    }
    summary: {
        createdAt: string
        createdBy: string
        createdByLabel: string | null
        error: string | null
        id: string
        schemaVersion: number
        sections: {
            byteSize: number
            entries: number
            id:
                | 'versions'
                | 'inventory'
                | 'recent-errors'
                | 'health'
                | 'config'
                | 'deployments'
                | 'activity'
            reason: string | null
            status: 'collected' | 'skipped' | 'unavailable'
        }[]
        sha256: string | null
        sizeBytes: number | null
        status: 'ready' | 'failed'
        supportReference: string
        upload: {
            attemptedAt: string | null
            destination: 'none' | 's3' | 'webhook'
            detail: string | null
            status: 'not_attempted' | 'uploaded' | 'not_configured' | 'failed'
        }
    }
}

export interface DiagnosticsDownloadRequest {
    params: {
        id: string
    }
}

export type DiagnosticsDownloadResponse = {
    bundleId: string
    content: string
    contentType: 'application/gzip'
    filename: string
    sha256: string | null
    sizeBytes: number
    supportReference: string
}

export interface DiagnosticsGetRequest {
    params: {
        id: string
    }
}

export type DiagnosticsGetResponse = {
    bundle: {
        activity: {
            events: {
                action: string
                actorId: string | null
                id: string
                occurredAt: string
                resourceId: string | null
                resourceType: string | null
            }[]
        } | null
        config: {
            entries: {
                key: string
                redacted: boolean
                source: string
                value: string | null
            }[]
            redactedCount: number
        } | null
        createdAt: string
        createdBy: string
        createdByLabel: string | null
        deployments: {
            deployments: {
                createdAt: string
                environment: string | null
                finishedAt: string | null
                id: string
                serviceId: string | null
                status: string
            }[]
        } | null
        health: {
            artifacts: {
                digest: string | null
                name: string
                pinned: boolean
                present: boolean
                reference: string
                source: 'registry' | 'local-build'
                version: string
            }[]
            convergedAt: string | null
            engine: {
                docker: string | null
                managers: number | null
                nodes: number | null
                swarm: string | null
            } | null
            generatedAt: string
            ingress: {
                private: {
                    url: string | null
                }
                public: {
                    edge: string | null
                    url: string | null
                }
            } | null
            mode: 'production' | 'local'
            services: {
                attempt?: number
                healthy: boolean
                latencyMs?: number
                name: string
                reason?: string
                required: boolean
                url: string
            }[]
            state: 'healthy' | 'degraded' | 'unreachable'
        } | null
        inventory: {
            nodeCount: number
            nodes: {
                id: string
                name: string | null
                status: string | null
            }[]
            serviceCount: number
            services: {
                id: string
                name: string
                projectId: string | null
                status: string | null
            }[]
        } | null
        manifest: {
            createdAt: string
            createdBy: string
            files: {
                byteSize: number
                path: string
            }[]
            schemaVersion: 1
            sections: {
                byteSize: number
                entries: number
                id:
                    | 'versions'
                    | 'inventory'
                    | 'recent-errors'
                    | 'health'
                    | 'config'
                    | 'deployments'
                    | 'activity'
                reason: string | null
                status: 'collected' | 'skipped' | 'unavailable'
            }[]
            supportReference: string
            totalBytes: number
        }
        recentErrors: {
            errors: {
                containerName: string | null
                level: string
                message: string
                occurredAt: string
                serviceId: string | null
                serviceName: string | null
                stream: string | null
            }[]
            truncated: boolean
            windowMinutes: number
        } | null
        schemaVersion: 1
        sections: {
            byteSize: number
            entries: number
            id:
                | 'versions'
                | 'inventory'
                | 'recent-errors'
                | 'health'
                | 'config'
                | 'deployments'
                | 'activity'
            reason: string | null
            status: 'collected' | 'skipped' | 'unavailable'
        }[]
        supportReference: string
        upload: {
            attemptedAt: string | null
            destination: 'none' | 's3' | 'webhook'
            detail: string | null
            status: 'not_attempted' | 'uploaded' | 'not_configured' | 'failed'
        }
        versions: {
            buildVersion: string
            contractVersion: string
            generatedAt: string
            nodeVersion: string
            protocolVersion: number | null
            service: 'bff'
            startedAt: string | null
        } | null
    }
    summary: {
        createdAt: string
        createdBy: string
        createdByLabel: string | null
        error: string | null
        id: string
        schemaVersion: number
        sections: {
            byteSize: number
            entries: number
            id:
                | 'versions'
                | 'inventory'
                | 'recent-errors'
                | 'health'
                | 'config'
                | 'deployments'
                | 'activity'
            reason: string | null
            status: 'collected' | 'skipped' | 'unavailable'
        }[]
        sha256: string | null
        sizeBytes: number | null
        status: 'ready' | 'failed'
        supportReference: string
        upload: {
            attemptedAt: string | null
            destination: 'none' | 's3' | 'webhook'
            detail: string | null
            status: 'not_attempted' | 'uploaded' | 'not_configured' | 'failed'
        }
    }
}

export interface DiagnosticsListRequest {
    query?: {
        limit?: number
    }
}

export type DiagnosticsListResponse = {
    bundles: {
        createdAt: string
        createdBy: string
        createdByLabel: string | null
        error: string | null
        id: string
        schemaVersion: number
        sections: {
            byteSize: number
            entries: number
            id:
                | 'versions'
                | 'inventory'
                | 'recent-errors'
                | 'health'
                | 'config'
                | 'deployments'
                | 'activity'
            reason: string | null
            status: 'collected' | 'skipped' | 'unavailable'
        }[]
        sha256: string | null
        sizeBytes: number | null
        status: 'ready' | 'failed'
        supportReference: string
        upload: {
            attemptedAt: string | null
            destination: 'none' | 's3' | 'webhook'
            detail: string | null
            status: 'not_attempted' | 'uploaded' | 'not_configured' | 'failed'
        }
    }[]
    generatedAt: string
}

export interface DiagnosticsUploadRequest {
    params: {
        id: string
    }
    body: {
        destination: 's3' | 'webhook'
    }
}

export type DiagnosticsUploadResponse = {
    attemptedAt: string
    bundle: {
        createdAt: string
        createdBy: string
        createdByLabel: string | null
        error: string | null
        id: string
        schemaVersion: number
        sections: {
            byteSize: number
            entries: number
            id:
                | 'versions'
                | 'inventory'
                | 'recent-errors'
                | 'health'
                | 'config'
                | 'deployments'
                | 'activity'
            reason: string | null
            status: 'collected' | 'skipped' | 'unavailable'
        }[]
        sha256: string | null
        sizeBytes: number | null
        status: 'ready' | 'failed'
        supportReference: string
        upload: {
            attemptedAt: string | null
            destination: 'none' | 's3' | 'webhook'
            detail: string | null
            status: 'not_attempted' | 'uploaded' | 'not_configured' | 'failed'
        }
    }
    destination: 's3' | 'webhook'
    detail: string | null
    status: 'uploaded' | 'not_configured' | 'failed'
}

export type DockerCleanupPolicyResponse = {
    danglingImagesOnly: boolean
    diskThresholdPercent: number | null
    dryRun: boolean
    enabled: boolean
    exclusions: string[]
    intervalSeconds: number
    minAgeHours: number
    minFreeBytes: number | null
    scopes: {
        builderCache: boolean
        danglingVolumes: boolean
        images: boolean
        stoppedContainers: boolean
        unusedNetworks: boolean
    }
}

export interface DockerCleanupRunRequest {
    body: {
        dryRun?: boolean
        nodeId: string
    }
}

export type DockerCleanupRunResponse = {
    accepted: boolean
    reason: string | null
    run: {
        counts: {
            builderCache: {
                planned: number
                removed: number
            }
            containers: {
                planned: number
                removed: number
            }
            images: {
                planned: number
                removed: number
            }
            networks: {
                planned: number
                removed: number
            }
            volumes: {
                planned: number
                removed: number
            }
        }
        diskAfter: {
            freeBytes: number
            totalBytes: number
            usedBytes: number
            usedPercent: number
        } | null
        diskBefore: {
            freeBytes: number
            totalBytes: number
            usedBytes: number
            usedPercent: number
        } | null
        dryRun: boolean
        error: string | null
        finishedAt: string | null
        id: string
        reason: string | null
        reclaimedBytes: number
        startedAt: string
        status: 'running' | 'completed' | 'skipped' | 'error'
        trigger: 'scheduled' | 'manual'
    } | null
}

export interface DockerCleanupRunDetailRequest {
    params: {
        id: string
    }
}

export type DockerCleanupRunDetailResponse = {
    counts: {
        builderCache: {
            planned: number
            removed: number
        }
        containers: {
            planned: number
            removed: number
        }
        images: {
            planned: number
            removed: number
        }
        networks: {
            planned: number
            removed: number
        }
        volumes: {
            planned: number
            removed: number
        }
    }
    diskAfter: {
        freeBytes: number
        totalBytes: number
        usedBytes: number
        usedPercent: number
    } | null
    diskBefore: {
        freeBytes: number
        totalBytes: number
        usedBytes: number
        usedPercent: number
    } | null
    dryRun: boolean
    error: string | null
    finishedAt: string | null
    id: string
    reason: string | null
    reclaimedBytes: number
    startedAt: string
    status: 'running' | 'completed' | 'skipped' | 'error'
    trigger: 'scheduled' | 'manual'
} | null

export interface DockerCleanupRunsRequest {
    query?: {
        limit?: number
    }
}

export type DockerCleanupRunsResponse = {
    items: {
        counts: {
            builderCache: {
                planned: number
                removed: number
            }
            containers: {
                planned: number
                removed: number
            }
            images: {
                planned: number
                removed: number
            }
            networks: {
                planned: number
                removed: number
            }
            volumes: {
                planned: number
                removed: number
            }
        }
        diskAfter: {
            freeBytes: number
            totalBytes: number
            usedBytes: number
            usedPercent: number
        } | null
        diskBefore: {
            freeBytes: number
            totalBytes: number
            usedBytes: number
            usedPercent: number
        } | null
        dryRun: boolean
        error: string | null
        finishedAt: string | null
        id: string
        reason: string | null
        reclaimedBytes: number
        startedAt: string
        status: 'running' | 'completed' | 'skipped' | 'error'
        trigger: 'scheduled' | 'manual'
    }[]
    nextCursor: string | null
}

export type DockerCleanupStatusResponse = {
    lastRun: {
        counts: {
            builderCache: {
                planned: number
                removed: number
            }
            containers: {
                planned: number
                removed: number
            }
            images: {
                planned: number
                removed: number
            }
            networks: {
                planned: number
                removed: number
            }
            volumes: {
                planned: number
                removed: number
            }
        }
        diskAfter: {
            freeBytes: number
            totalBytes: number
            usedBytes: number
            usedPercent: number
        } | null
        diskBefore: {
            freeBytes: number
            totalBytes: number
            usedBytes: number
            usedPercent: number
        } | null
        dryRun: boolean
        error: string | null
        finishedAt: string | null
        id: string
        reason: string | null
        reclaimedBytes: number
        startedAt: string
        status: 'running' | 'completed' | 'skipped' | 'error'
        trigger: 'scheduled' | 'manual'
    } | null
    policy: {
        danglingImagesOnly: boolean
        diskThresholdPercent: number | null
        dryRun: boolean
        enabled: boolean
        exclusions: string[]
        intervalSeconds: number
        minAgeHours: number
        minFreeBytes: number | null
        scopes: {
            builderCache: boolean
            danglingVolumes: boolean
            images: boolean
            stoppedContainers: boolean
            unusedNetworks: boolean
        }
    }
    running: boolean
}

export interface DockerCleanupUpdatePolicyRequest {
    body: {
        danglingImagesOnly?: boolean
        diskThresholdPercent?: number | null
        dryRun?: boolean
        enabled?: boolean
        exclusions?: string[]
        intervalSeconds?: number
        minAgeHours?: number
        minFreeBytes?: number | null
        nodeId: string
        scopes?: {
            builderCache?: boolean
            danglingVolumes?: boolean
            images?: boolean
            stoppedContainers?: boolean
            unusedNetworks?: boolean
        }
    }
}

export type DockerCleanupUpdatePolicyResponse = {
    danglingImagesOnly: boolean
    diskThresholdPercent: number | null
    dryRun: boolean
    enabled: boolean
    exclusions: string[]
    intervalSeconds: number
    minAgeHours: number
    minFreeBytes: number | null
    scopes: {
        builderCache: boolean
        danglingVolumes: boolean
        images: boolean
        stoppedContainers: boolean
        unusedNetworks: boolean
    }
}

export interface EdgeCreateRequest {
    body: {
        domain: string
        envRefs?: {
            key: string
            secretRef?: string | null
        }[]
        name: string
        projectId: string
        route: string
        runtime: 'javascript' | 'wasm' | 'container'
        serviceId?: string | null
        slug: string
        source: string
        sourceKind?: 'inline' | 'artifact_ref'
    }
}

export type EdgeCreateResponse = {
    createdAt: string
    createdBy: string | null
    deployedAt: string | null
    deployedVersion: number | null
    domain: string
    envRefs: {
        key: string
        secretRef: string | null
    }[]
    id: string
    name: string
    organizationId: string
    projectId: string
    route: string
    rowVersion: number
    runtime: 'javascript' | 'wasm' | 'container'
    serviceId: string | null
    slug: string
    source: string
    sourceKind: 'inline' | 'artifact_ref'
    updatedAt: string
    updatedBy: string | null
    version: number
}

export interface EdgeDeleteRequest {
    params: {
        id: string
    }
}

export type EdgeDeleteResponse = {
    deleted: true
}

export interface EdgeDeployRequest {
    params: {
        id: string
    }
}

export type EdgeDeployResponse = {
    action: 'deploy' | 'rollback'
    deployedVersion: number | null
    deploymentId: string
    detail: Record<string, unknown>
    outcome: 'deployed' | 'refused' | 'failed'
    reasonCode:
        | 'not_configured'
        | 'provider_unreachable'
        | 'provider_rejected'
        | 'invalid_response'
        | 'invalid_target'
        | null
    version: number
}

export interface EdgeDeploymentsRequest {
    params: {
        id: string
    }
    query?: {
        limit?: number
    }
}

export type EdgeDeploymentsResponse = {
    data: {
        action: 'deploy' | 'rollback'
        actor: string | null
        createdAt: string
        detail: Record<string, unknown>
        functionId: string
        id: string
        outcome: 'deployed' | 'refused' | 'failed'
        reasonCode:
            | 'not_configured'
            | 'provider_unreachable'
            | 'provider_rejected'
            | 'invalid_response'
            | 'invalid_target'
            | null
        version: number
    }[]
}

export interface EdgeGetRequest {
    params: {
        id: string
    }
}

export type EdgeGetResponse = {
    createdAt: string
    createdBy: string | null
    deployedAt: string | null
    deployedVersion: number | null
    domain: string
    envRefs: {
        key: string
        secretRef: string | null
    }[]
    id: string
    name: string
    organizationId: string
    projectId: string
    route: string
    rowVersion: number
    runtime: 'javascript' | 'wasm' | 'container'
    serviceId: string | null
    slug: string
    source: string
    sourceKind: 'inline' | 'artifact_ref'
    updatedAt: string
    updatedBy: string | null
    version: number
}

export interface EdgeListRequest {
    query?: {
        limit?: number
        projectId?: string
        serviceId?: string
    }
}

export type EdgeListResponse = {
    data: {
        createdAt: string
        createdBy: string | null
        deployedAt: string | null
        deployedVersion: number | null
        domain: string
        envRefs: {
            key: string
            secretRef: string | null
        }[]
        id: string
        name: string
        organizationId: string
        projectId: string
        route: string
        rowVersion: number
        runtime: 'javascript' | 'wasm' | 'container'
        serviceId: string | null
        slug: string
        source: string
        sourceKind: 'inline' | 'artifact_ref'
        updatedAt: string
        updatedBy: string | null
        version: number
    }[]
    generatedAt: string
}

export interface EdgeRollbackRequest {
    params: {
        id: string
    }
    body: {
        version: number
    }
}

export type EdgeRollbackResponse = {
    action: 'deploy' | 'rollback'
    deployedVersion: number | null
    deploymentId: string
    detail: Record<string, unknown>
    outcome: 'deployed' | 'refused' | 'failed'
    reasonCode:
        | 'not_configured'
        | 'provider_unreachable'
        | 'provider_rejected'
        | 'invalid_response'
        | 'invalid_target'
        | null
    version: number
}

export interface EdgeUpdateRequest {
    params: {
        id: string
    }
    body: {
        domain?: string
        envRefs?: {
            key: string
            secretRef?: string | null
        }[]
        expectedRowVersion: number
        name?: string
        route?: string
        runtime?: 'javascript' | 'wasm' | 'container'
        source?: string
        sourceKind?: 'inline' | 'artifact_ref'
    }
}

export type EdgeUpdateResponse = {
    createdAt: string
    createdBy: string | null
    deployedAt: string | null
    deployedVersion: number | null
    domain: string
    envRefs: {
        key: string
        secretRef: string | null
    }[]
    id: string
    name: string
    organizationId: string
    projectId: string
    route: string
    rowVersion: number
    runtime: 'javascript' | 'wasm' | 'container'
    serviceId: string | null
    slug: string
    source: string
    sourceKind: 'inline' | 'artifact_ref'
    updatedAt: string
    updatedBy: string | null
    version: number
}

export interface EdgeVersionsRequest {
    params: {
        id: string
    }
}

export type EdgeVersionsResponse = {
    data: {
        createdAt: string
        createdBy: string | null
        domain: string
        envRefs: {
            key: string
            secretRef: string | null
        }[]
        functionId: string
        id: string
        route: string
        runtime: 'javascript' | 'wasm' | 'container'
        source: string
        sourceKind: 'inline' | 'artifact_ref'
        version: number
    }[]
}

export type EmailStatusResponse = {
    channelId: string | null
    configured: boolean
    enabled: boolean
    from: string | null
    lastDelivery: {
        at: string
        error: string | null
        status: 'delivered' | 'failed' | 'suppressed'
        statusCode: number | null
    } | null
    misconfigured: boolean
    reason: string | null
    recipients: string[]
    transport: {
        from: string | null
        host: string | null
        port: number | null
        replyTo: string | null
        secure: boolean
        starttls: boolean
    } | null
}

export interface EmailTestRequest {
    body: {
        to?: string
    }
}

export type EmailTestResponse = {
    delivered: boolean
    message: string
    statusCode: number | null
}

export interface EmailUpdateRequest {
    body: {
        enabled: boolean
        recipients: string[]
    }
}

export type EmailUpdateResponse = {
    channelId: string | null
    configured: boolean
    enabled: boolean
    from: string | null
    lastDelivery: {
        at: string
        error: string | null
        status: 'delivered' | 'failed' | 'suppressed'
        statusCode: number | null
    } | null
    misconfigured: boolean
    reason: string | null
    recipients: string[]
    transport: {
        from: string | null
        host: string | null
        port: number | null
        replyTo: string | null
        secure: boolean
        starttls: boolean
    } | null
}

export interface EnvironmentsCloneCloneManifestRequest {
    params: {
        environmentId: string
        projectId: string
    }
    body: {
        include?: {
            config?: boolean
            secretReferences?: boolean
            services?: boolean
            variables?: boolean
        }
        kind?: 'stable' | 'preview' | 'ephemeral'
        name: string
    }
}

export type EnvironmentsCloneCloneManifestResponse = {
    copied: {
        config: boolean
        secretReferences: number
        services: number
        variables: number
    }
    environment: {
        createdAt: string
        createdBy: string
        deploymentConfig: {
            autoDeployEnabled?: boolean
            deployTimeoutMinutes?: number
            deploymentStrategy?:
                'rolling' | 'blue-green' | 'canary' | 'recreate'
            maxInstances?: number
        } | null
        description: string | null
        domainConfig: {
            baseDomain?: string
            customDomain?: string
            sslEnabled?: boolean
            subdomain?: string
        } | null
        id: string
        isActive: boolean
        kind: 'stable' | 'preview' | 'ephemeral'
        metadata: Record<string, unknown> | null
        name: string
        projectId: string
        requireApproval: boolean
        rules: {
            autoDeployEnabled: boolean
            deploymentStrategy: 'rolling' | 'canary' | 'blue-green' | 'manual'
            healthGate: 'strict' | 'warn' | 'ignore'
            profiles: string[]
            replicas: {
                max: number
                min: number
            }
            startupMode: 'before' | 'parallel' | 'after'
            trafficPolicy: {
                allowCrossRegionFailover: boolean
                maxErrorRatePercent: number
                maxLatencyMs: number
            }
        }
        slug: string
        status: 'healthy' | 'updating' | 'error' | 'pending' | 'inactive'
        trigger: {
            destroyOnMerge: boolean
            schedule?: string
            source:
                'manual' | 'webhook' | 'pull-request' | 'branch' | 'schedule'
            sourceBranch?: string
            sourcePR?: number
            ttlHours?: number
            webhookSecretRef?: string
        } | null
        type?: 'production' | 'staging' | 'preview' | 'development' | null
        updatedAt: string
    }
    skipped: {
        kind: 'variable' | 'secretReference' | 'service'
        name: string
        reason: string
    }[]
    warnings: string[]
}

export interface EnvironmentsDiffDiffRequest {
    params: {
        projectId: string
    }
    query: {
        leftId: string
        rightId: string
    }
}

export type EnvironmentsDiffDiffResponse = {
    generatedAt: string
    groups: {
        count: number
        items: {
            left: string | null
            name: string
            note: string | null
            right: string | null
        }[]
        kind: 'config' | 'variables' | 'secrets' | 'services' | 'links'
    }[]
    left: {
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        paused: boolean
        status: string
    }
    right: {
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        paused: boolean
        status: string
    }
    unavailable: {
        reason: string
        section: string
    }[]
}

export interface EnvironmentsMatrixClearOverrideRequest {
    params: {
        projectId: string
    }
    body: {
        environmentId: string
        key: string
        kind?: 'variable' | 'replicas'
    }
}

export type EnvironmentsMatrixClearOverrideResponse = {
    defaults: {
        replicas: {
            max: number
            min: number
        }
        variables: Record<string, string>
    }
    environments: {
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        paused: boolean
    }[]
    generatedAt: string
    projectId: string
    rows: {
        cells: {
            effectiveDisplay: string
            environmentId: string
            inherited: boolean
            stored: boolean
            value: string | null
        }[]
        defaultDisplay: string
        key: string
        kind: 'variable' | 'replicas'
    }[]
}

export interface EnvironmentsMatrixGetRequest {
    params: {
        projectId: string
    }
}

export type EnvironmentsMatrixGetResponse = {
    defaults: {
        replicas: {
            max: number
            min: number
        }
        variables: Record<string, string>
    }
    environments: {
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        paused: boolean
    }[]
    generatedAt: string
    projectId: string
    rows: {
        cells: {
            effectiveDisplay: string
            environmentId: string
            inherited: boolean
            stored: boolean
            value: string | null
        }[]
        defaultDisplay: string
        key: string
        kind: 'variable' | 'replicas'
    }[]
}

export interface EnvironmentsMatrixSetDefaultRequest {
    params: {
        projectId: string
    }
    body: {
        key: string
        kind: 'variable' | 'replicas'
        value:
            | string
            | {
                  max: number
                  min: number
              }
    }
}

export type EnvironmentsMatrixSetDefaultResponse = {
    defaults: {
        replicas: {
            max: number
            min: number
        }
        variables: Record<string, string>
    }
    environments: {
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        paused: boolean
    }[]
    generatedAt: string
    projectId: string
    rows: {
        cells: {
            effectiveDisplay: string
            environmentId: string
            inherited: boolean
            stored: boolean
            value: string | null
        }[]
        defaultDisplay: string
        key: string
        kind: 'variable' | 'replicas'
    }[]
}

export interface EnvironmentsMatrixSetOverrideRequest {
    params: {
        projectId: string
    }
    body: {
        environmentId: string
        key: string
        kind?: 'variable' | 'replicas'
        value:
            | string
            | {
                  max: number
                  min: number
              }
    }
}

export type EnvironmentsMatrixSetOverrideResponse = {
    defaults: {
        replicas: {
            max: number
            min: number
        }
        variables: Record<string, string>
    }
    environments: {
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        paused: boolean
    }[]
    generatedAt: string
    projectId: string
    rows: {
        cells: {
            effectiveDisplay: string
            environmentId: string
            inherited: boolean
            stored: boolean
            value: string | null
        }[]
        defaultDisplay: string
        key: string
        kind: 'variable' | 'replicas'
    }[]
}

export interface EnvironmentsPauseGetStateRequest {
    params: {
        environmentId: string
        projectId: string
    }
}

export type EnvironmentsPauseGetStateResponse = {
    environmentId: string
    isActive: boolean
    name: string
    pausedAt: string | null
    pausedBy: string | null
    pausedStatus: string | null
    status: 'healthy' | 'updating' | 'error' | 'pending' | 'inactive'
}

export interface EnvironmentsPausePauseRequest {
    params: {
        environmentId: string
        projectId: string
    }
}

export type EnvironmentsPausePauseResponse = {
    environmentId: string
    isActive: boolean
    name: string
    pausedAt: string | null
    pausedBy: string | null
    pausedStatus: string | null
    status: 'healthy' | 'updating' | 'error' | 'pending' | 'inactive'
}

export interface EnvironmentsPauseResumeRequest {
    params: {
        environmentId: string
        projectId: string
    }
}

export type EnvironmentsPauseResumeResponse = {
    environmentId: string
    isActive: boolean
    name: string
    pausedAt: string | null
    pausedBy: string | null
    pausedStatus: string | null
    status: 'healthy' | 'updating' | 'error' | 'pending' | 'inactive'
}

export interface FlagsCreateRequest {
    body: {
        description?: string
        enabled?: boolean
        environmentId?: string | null
        key: string
        kind: 'boolean' | 'string' | 'number' | 'json'
        name: string
        note?: string
        priority?: number
        projectId?: string | null
        rolloutPercentage?: number
        scopeKind?: 'platform' | 'project' | 'environment' | 'service'
        serviceId?: string | null
        value: boolean | string | number | unknown[] | Record<string, unknown>
    }
}

export type FlagsCreateResponse = {
    createdAt: string
    createdBy: string | null
    description: string
    enabled: boolean
    environmentId: string | null
    id: string
    key: string
    kind: 'boolean' | 'string' | 'number' | 'json'
    name: string
    priority: number
    projectId: string | null
    rolloutPercentage: number
    rowVersion: number
    scopeKind: 'platform' | 'project' | 'environment' | 'service'
    scopeRef: string
    serviceId: string | null
    updatedAt: string
    updatedBy: string | null
    value: boolean | string | number | unknown[] | Record<string, unknown>
}

export interface FlagsDeleteRequest {
    params: {
        id: string
    }
    query: {
        note?: string
        rowVersion: number
    }
}

export type FlagsDeleteResponse = {
    deleted: true
}

export interface FlagsEvaluateRequest {
    body: {
        context: {
            environmentId?: string
            projectId?: string
            serviceId?: string
            subjectId?: string
        }
        fallback:
            boolean | string | number | unknown[] | Record<string, unknown>
        key: string
    }
}

export type FlagsEvaluateResponse = {
    flagId: string | null
    key: string
    kind: 'boolean' | 'string' | 'number' | 'json'
    reason:
        | 'matched'
        | 'rollout_excluded'
        | 'unknown'
        | 'disabled'
        | 'kind_mismatch'
    scopeKind: 'platform' | 'project' | 'environment' | 'service' | null
    source: 'flag' | 'fallback'
    value: boolean | string | number | unknown[] | Record<string, unknown>
}

export interface FlagsEventsRequest {
    params: {
        id: string
    }
}

export type FlagsEventsResponse = {
    events: {
        action:
            | 'created'
            | 'updated'
            | 'deleted'
            | 'enabled'
            | 'disabled'
            | 'value_changed'
            | 'rollout_changed'
            | 'scope_changed'
        actorId: string | null
        after: {
            description: string
            enabled: boolean
            environmentId: string | null
            key: string
            kind: 'boolean' | 'string' | 'number' | 'json'
            name: string
            priority: number
            projectId: string | null
            rolloutPercentage: number
            rowVersion: number
            scopeKind: 'platform' | 'project' | 'environment' | 'service'
            scopeRef: string
            serviceId: string | null
            updatedAt: string
            value:
                boolean | string | number | unknown[] | Record<string, unknown>
        } | null
        before: {
            description: string
            enabled: boolean
            environmentId: string | null
            key: string
            kind: 'boolean' | 'string' | 'number' | 'json'
            name: string
            priority: number
            projectId: string | null
            rolloutPercentage: number
            rowVersion: number
            scopeKind: 'platform' | 'project' | 'environment' | 'service'
            scopeRef: string
            serviceId: string | null
            updatedAt: string
            value:
                boolean | string | number | unknown[] | Record<string, unknown>
        } | null
        createdAt: string
        flagId: string
        id: string
        note: string
    }[]
    generatedAt: string
}

export interface FlagsGetRequest {
    params: {
        id: string
    }
}

export type FlagsGetResponse = {
    createdAt: string
    createdBy: string | null
    description: string
    enabled: boolean
    environmentId: string | null
    id: string
    key: string
    kind: 'boolean' | 'string' | 'number' | 'json'
    name: string
    priority: number
    projectId: string | null
    rolloutPercentage: number
    rowVersion: number
    scopeKind: 'platform' | 'project' | 'environment' | 'service'
    scopeRef: string
    serviceId: string | null
    updatedAt: string
    updatedBy: string | null
    value: boolean | string | number | unknown[] | Record<string, unknown>
}

export interface FlagsListRequest {
    query?: {
        environmentId?: string
        projectId?: string
        scopeKind?: 'platform' | 'project' | 'environment' | 'service'
        serviceId?: string
    }
}

export type FlagsListResponse = {
    generatedAt: string
    items: {
        createdAt: string
        createdBy: string | null
        description: string
        enabled: boolean
        environmentId: string | null
        id: string
        key: string
        kind: 'boolean' | 'string' | 'number' | 'json'
        name: string
        priority: number
        projectId: string | null
        rolloutPercentage: number
        rowVersion: number
        scopeKind: 'platform' | 'project' | 'environment' | 'service'
        scopeRef: string
        serviceId: string | null
        updatedAt: string
        updatedBy: string | null
        value: boolean | string | number | unknown[] | Record<string, unknown>
    }[]
}

export interface FlagsUpdateRequest {
    params: {
        id: string
    }
    body: {
        description?: string
        enabled?: boolean
        environmentId?: string | null
        kind?: 'boolean' | 'string' | 'number' | 'json'
        name?: string
        note?: string
        priority?: number
        projectId?: string | null
        rolloutPercentage?: number
        rowVersion: number
        scopeKind?: 'platform' | 'project' | 'environment' | 'service'
        serviceId?: string | null
        value?: boolean | string | number | unknown[] | Record<string, unknown>
    }
}

export type FlagsUpdateResponse = {
    createdAt: string
    createdBy: string | null
    description: string
    enabled: boolean
    environmentId: string | null
    id: string
    key: string
    kind: 'boolean' | 'string' | 'number' | 'json'
    name: string
    priority: number
    projectId: string | null
    rolloutPercentage: number
    rowVersion: number
    scopeKind: 'platform' | 'project' | 'environment' | 'service'
    scopeRef: string
    serviceId: string | null
    updatedAt: string
    updatedBy: string | null
    value: boolean | string | number | unknown[] | Record<string, unknown>
}

export interface FleetActivityRequest {
    query?: {
        limit?: number
        offset?: number
        source?: string
        status?: 'queued' | 'running' | 'completed' | 'error' | 'info'
    }
}

export type FleetActivityResponse = {
    generatedAt: string
    items: {
        action: string
        category: 'image-scanning' | 'runtime-event'
        id: string
        message: string | null
        occurredAt: string
        progress: number | null
        severity: 'info' | 'warning' | 'error'
        source: string
        status: 'queued' | 'running' | 'completed' | 'error' | 'info'
        subject: string | null
    }[]
    notChecked: 'activity'[]
    total: number | null
}

export interface FleetActivityStreamRequest {
    query?: {
        source?: string
        status?: 'queued' | 'running' | 'completed' | 'error' | 'info'
    }
}

export type FleetActivityStreamEvent =
    | {
          data: {
              action: string
              category: 'image-scanning' | 'runtime-event'
              id: string
              message: string | null
              occurredAt: string
              progress: number | null
              severity: 'info' | 'warning' | 'error'
              source: string
              status: 'queued' | 'running' | 'completed' | 'error' | 'info'
              subject: string | null
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface FleetAdmissionsRequest {
    query?: {
        status?: 'pending' | 'approved' | 'rejected' | 'cancelled'
    }
}

export type FleetAdmissionsResponse = {
    generatedAt: string
    items: {
        cpuMillicores: number
        createdAt: string
        decisionNodeId: string | null
        id: string
        memoryMb: number
        requestedNodeId: string | null
        requestedNodeName: string | null
        requesterNote: string | null
        reviewedAt: string | null
        reviewerNote: string | null
        services: number
        status: 'pending' | 'approved' | 'rejected' | 'cancelled'
    }[]
    nodeOptions: {
        id: string
        name: string
    }[]
    notChecked: ('admissions' | 'nodes')[]
}

export interface FleetApplyNodeLifecycleRequest {
    body: {
        action: 'drain' | 'pause' | 'activate'
        confirmToken: string
        nodeId: string
    }
}

export type FleetApplyNodeLifecycleResponse = {
    action: 'drain' | 'pause' | 'activate'
    actorUserId: string
    appliedAt: string
    nodeId: string
    previousState: 'active' | 'paused' | 'draining'
    state: 'active' | 'paused' | 'draining'
    swarmNodeId: string | null
}

export interface FleetChangeNodeRequest {
    body: {
        action: 'drain' | 'pause' | 'activate' | 'promote' | 'demote' | 'remove'
        nodeId: string
    }
}

export type FleetChangeNodeResponse = {
    action: 'drain' | 'pause' | 'activate' | 'promote' | 'demote' | 'remove'
    failedSteps: string[]
    nodeId: string
}

export interface FleetContainerActionRequest {
    body: {
        action:
            | 'start'
            | 'stop'
            | 'restart'
            | 'pause'
            | 'unpause'
            | 'kill'
            | 'remove'
        containerId: string
    }
}

export type FleetContainerActionResponse = {
    ok: boolean
}

export interface FleetContainerLogsRequest {
    query: {
        containerId: string
        tail?: number
    }
}

export type FleetContainerLogsResponse = {
    generatedAt: string
    lines: {
        at: string
        id: string
        level: 'info' | 'warn' | 'error'
        stream: 'stdout' | 'stderr'
        text: string
    }[]
    notChecked: 'logs'[]
}

export interface FleetContainersRequest {
    query?: {
        direction?: 'asc' | 'desc'
        limit?: number
        offset?: number
        q?: string
        sort?: 'name' | 'status' | 'createdAt' | 'updatedAt'
        status?:
            | 'created'
            | 'running'
            | 'paused'
            | 'restarting'
            | 'exited'
            | 'dead'
            | 'unknown'
    }
}

export type FleetContainersResponse = {
    generatedAt: string
    items: {
        actions: (
            | 'start'
            | 'stop'
            | 'restart'
            | 'pause'
            | 'unpause'
            | 'kill'
            | 'remove'
        )[]
        cpuPercent: number | null
        createdAt: string
        environment: string | null
        health: 'healthy' | 'unhealthy' | 'starting' | 'none'
        id: string
        image: string | null
        managed: boolean
        managedProjectId: string | null
        managedServiceId: string | null
        memoryPercent: number | null
        name: string
        ports: string[]
        restartCount: number
        startedAt: string | null
        status:
            | 'created'
            | 'running'
            | 'paused'
            | 'restarting'
            | 'exited'
            | 'dead'
            | 'unknown'
    }[]
    notChecked: 'containers'[]
    total: number | null
}

export interface FleetDeleteAllocationRequest {
    body: {
        serverNodeId: string
    }
}

export type FleetDeleteAllocationResponse = {
    ok: boolean
}

export type FleetEventRetentionResponse = {
    defaults: {
        retentionDays: number
    }
    retentionDays: number
    updatedAt: string | null
    updatedBy: string | null
}

export interface FleetForceUpdateSwarmServiceRequest {
    body: {
        serviceId: string
    }
}

export type FleetForceUpdateSwarmServiceResponse = {
    forceUpdate: number
    serviceId: string
}

export interface FleetImagesRequest {
    query?: {
        limit?: number
        offset?: number
        q?: string
    }
}

export type FleetImagesResponse = {
    generatedAt: string
    items: {
        createdAt: string
        digest: string | null
        id: string
        lastSeenAt: string
        name: string
        sizeBytes: number | null
        tag: string | null
    }[]
    notChecked: 'images'[]
    total: number | null
}

export interface FleetImageScanRequest {
    query: {
        forceScan?: boolean
        imageId: string
        maxCacheAgeMs?: number
        refreshIntervalMs?: number
    }
}

export type FleetImageScanEvent =
    | {
          data: {
              at: string
              denied: 'scan'[]
              findings: {
                  fixedIn: string | null
                  id: string
                  installed: string
                  packageName: string
                  severity: 'critical' | 'high' | 'medium' | 'low'
                  title: string
              }[]
              imageId: string
              logLine: string | null
              message: string
              notChecked: 'scan'[]
              progress: number | null
              scanner: 'trivy' | 'grype' | 'dive' | null
              scannerResult: {
                  durationMs: number | null
                  error: string | null
                  executedAt: string
                  findings: number
                  scanner: 'trivy' | 'grype' | 'dive'
                  status: 'completed' | 'failed' | 'unavailable' | 'skipped'
              } | null
              stage:
                  | 'queued'
                  | 'pulling-scanner'
                  | 'scanning'
                  | 'parsing'
                  | 'merging'
                  | 'completed'
                  | 'error'
              summary: {
                  cached: boolean
                  layerEfficiency: {
                      notes: string[]
                      score: number | null
                      wastedBytes: number | null
                      wastedPercent: number | null
                  } | null
                  scannedAt: string
                  scanners: {
                      durationMs: number | null
                      error: string | null
                      executedAt: string
                      findings: number
                      scanner: 'trivy' | 'grype' | 'dive'
                      status: 'completed' | 'failed' | 'unavailable' | 'skipped'
                  }[]
                  totalFindings: number
              } | null
              type: 'status' | 'log' | 'result' | 'complete' | 'error'
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface FleetImageScanHistoryRequest {
    query: {
        cursor?: string
        imageId: string
        limit?: number
    }
}

export type FleetImageScanHistoryResponse = {
    generatedAt: string
    items: {
        findings: {
            fixedIn: string | null
            id: string
            installed: string
            packageName: string
            severity: 'critical' | 'high' | 'medium' | 'low'
            title: string
        }[]
        id: string
        imageId: string
        scanHash: string
        scannedAt: string
        status: 'completed' | 'error'
        summary: {
            cached: boolean
            layerEfficiency: {
                notes: string[]
                score: number | null
                wastedBytes: number | null
                wastedPercent: number | null
            } | null
            scannedAt: string
            scanners: {
                durationMs: number | null
                error: string | null
                executedAt: string
                findings: number
                scanner: 'trivy' | 'grype' | 'dive'
                status: 'completed' | 'failed' | 'unavailable' | 'skipped'
            }[]
            totalFindings: number
        } | null
    }[]
    nextCursor: string | null
    notChecked: 'scan'[]
}

export type FleetImageScanPolicyResponse = {
    historyMaxEntriesPerImage: number
    historyRetentionDays: number
    rescanEnabled: boolean
    rescanMaxAgeHours: number
    updatedAt: string | null
    updatedBy: string | null
}

export type FleetImageScanRollupResponse = {
    affectedImages: {
        critical: number
        high: number
        low: number
        medium: number
        total: number
    }
    findings: {
        critical: number
        high: number
        low: number
        medium: number
        total: number
        unknown: number
    }
    generatedAt: string
    lastScanAt: string | null
    policy: {
        historyMaxEntriesPerImage: number
        historyRetentionDays: number
        rescanEnabled: boolean
        rescanMaxAgeHours: number
        updatedAt: string | null
        updatedBy: string | null
    }
    totals: {
        images: number
        scanned: number
        stale: number
        unavailable: number
        unscanned: number
    }
}

export interface FleetIssueGuestRequest {
    body: {
        nodeId?: string
        scope?: string[]
        ttlMinutes?: number
    }
}

export type FleetIssueGuestResponse = {
    expiresAt: string
    token: string
}

export interface FleetIssueJoinTokenRequest {
    body: {
        nodeId?: string
        ttlMinutes?: number
    }
}

export type FleetIssueJoinTokenResponse = {
    expiresAt: string
    token: string
}

export interface FleetMembershipRequest {
    query?: {
        nodeIds?: string[]
    }
}

export type FleetMembershipResponse = {
    generatedAt: string
    guestEvents: {
        action: 'issue' | 'redeem' | 'expire' | 'revoke'
        actor: string
        at: string
        subject: string
    }[]
    guests: {
        expiresAt: string | null
        issuedAt: string
        issuer: string
        kind: 'node' | 'operator'
        nodeId: string
        scope: string[]
    }[]
    joinTokens: {
        expiresAt: string
        id: string
        status: 'active' | 'expired' | 'revoked'
    }[]
    members: {
        address: string | null
        isSelf: boolean
        local: boolean
        name: string
        nodeId: string
        replicas: number
        version: string | null
    }[]
    membersError: string | null
    notChecked: ('members' | 'overlay' | 'guests' | 'joinTokens')[]
    overlay: {
        address: string
        admitted: boolean
        attempts: number
        salt: number
    } | null
    scope: {
        mode: 'all' | 'selected' | 'local'
        nodeIds: string[]
        observedAt: string
        partial: boolean
        selfNodeId: string | null
    }
}

export interface FleetNodeRequest {
    query: {
        nodeId: string
    }
}

export type FleetNodeResponse = {
    allocation: {
        cpuMillicores: number
        isEnabled: boolean
        maxServices: number | null
        memoryMb: number
        mode: 'dedicated_full' | 'dedicated_slice' | 'shared_slice'
        updatedAt: string
    } | null
    capacity:
        | {
              afterLargest: {
                  cpuMillicores: number
                  fits: boolean
                  memoryMb: number
              } | null
              ceiling: {
                  cpuMillicores: number
                  memoryMb: number
              }
              isStatic: true
              largest: {
                  constraints: string[]
                  cpuMillicores: number
                  matchedBy: {
                      constraint: string
                      label: string
                      value: string
                  }[]
                  memoryMb: number
                  serviceName: string
              } | null
              largestUnknownReason: string | null
              nodeId: string
              note: string
              remaining: {
                  cpuMillicores: number
                  memoryMb: number
              }
              reserved: {
                  cpuMillicores: number
                  memoryMb: number
                  services: number
              }
              status: 'ok'
              swarmNodeId: string | null
          }
        | {
              code: 'node-unknown' | 'ceiling-unknown'
              reason: string
              status: 'refused'
          }
        | null
    cluster: {
        majority: number
        managers: number
        masterNodeId: string | null
        reachableManagers: number
        sentence: string
        state: 'writable' | 'at-risk' | 'read-only'
        tolerated: number
    } | null
    generatedAt: string
    hardware: {
        architecture: {
            source: 'local-engine' | 'swarm-node' | null
            unknownReason: string | null
            value: string | null
        }
        cpuCount: {
            source: 'local-engine' | 'swarm-node' | null
            unknownReason: string | null
            value: number | null
        }
        cpuModel: {
            source: 'local-engine' | 'swarm-node' | null
            unknownReason: string | null
            value: string | null
        }
        diskTotalBytes: {
            source: 'local-engine' | 'swarm-node' | null
            unknownReason: string | null
            value: number | null
        }
        engineVersion: {
            source: 'local-engine' | 'swarm-node' | null
            unknownReason: string | null
            value: string | null
        }
        kernel: {
            source: 'local-engine' | 'swarm-node' | null
            unknownReason: string | null
            value: string | null
        }
        memoryBytes: {
            source: 'local-engine' | 'swarm-node' | null
            unknownReason: string | null
            value: number | null
        }
        nodeId: string
        os: {
            source: 'local-engine' | 'swarm-node' | null
            unknownReason: string | null
            value: string | null
        }
        probedAt: string | null
        swarmNodeId: string | null
    } | null
    metrics: {
        at: string
        cpuUsage: number | null
        memoryUsage: number | null
    }[]
    metricsWindowMinutes: number
    movingTasks: number | null
    node: {
        actions: {
            action:
                'drain' | 'pause' | 'activate' | 'promote' | 'demote' | 'remove'
            allowed: boolean
            reason: string | null
        }[]
        agentVersion: string | null
        ceilingCpuMillicores: number | null
        ceilingMemoryMb: number | null
        committedCpuMillicores: number | null
        committedMemoryMb: number | null
        committedServices: number | null
        cpuUsage: number | null
        engineState: 'active' | 'down' | null
        hostname: string | null
        id: string
        isIngress: boolean
        isMaster: boolean
        labels: Record<string, string>
        lastSeenAt: string | null
        memoryUsage: number | null
        name: string
        platformRole: 'both' | 'control' | 'worker' | null
        presence: 'this-node' | 'online' | 'stale' | 'offline'
        revoked: boolean
        role: 'manager' | 'worker' | 'none' | null
        runningContainers: number | null
        scheduling: 'schedulable' | 'paused' | 'drained' | null
        serverUrl: string | null
        swarmNodeId: string | null
    } | null
    notChecked: (
        | 'nodes'
        | 'engine'
        | 'mesh'
        | 'tasks'
        | 'allocation'
        | 'metrics'
        | 'hardware'
        | 'capacity'
    )[]
    tasks: {
        desiredState: string
        error: string | null
        id: string
        image: string
        serviceName: string
        slot: number | null
        state: string
        updatedAt: string | null
    }[]
}

export type FleetNodeEvacuationResponse = {
    config: {
        cooldownMs: number
        dryRun: boolean
        enabled: boolean
        gracePeriodMs: number
        maxServicesPerSweep: number
        sweepIntervalMs: number
        verificationTimeoutMs: number
    }
    lastSweep: {
        actions: {
            action: 'force-update' | 'none'
            detail: string | null
            finishedAt: string | null
            forceUpdate: number | null
            nodeId: string
            reason: string | null
            replacementTarget: number
            runningElsewhere: number
            serviceId: string
            serviceName: string
            startedAt: string
            status:
                'evacuated' | 'planned' | 'pending' | 'failed' | 'not-evacuated'
            tasksOnNode: number
        }[]
        dryRun: boolean
        finishedAt: string | null
        nodes: {
            availability: 'active' | 'pause' | 'drain'
            eligible: boolean
            firstUnhealthyAt: string | null
            health: 'healthy' | 'unhealthy' | 'draining' | 'paused'
            hostname: string
            nodeId: string
            reason: string | null
            state: string
            unhealthyForMs: number | null
        }[]
        skippedReason: string | null
        startedAt: string
        summary: {
            evacuated: number
            failed: number
            notEvacuated: number
            pending: number
            planned: number
        }
        sweepId: string
        trigger: 'automatic' | 'manual'
    } | null
}

export type FleetOverviewResponse = {
    cluster: {
        majority: number
        managers: number
        masterNodeId: string | null
        reachableManagers: number
        sentence: string
        state: 'writable' | 'at-risk' | 'read-only'
        tolerated: number
    } | null
    generatedAt: string
    nodes: {
        actions: {
            action:
                'drain' | 'pause' | 'activate' | 'promote' | 'demote' | 'remove'
            allowed: boolean
            reason: string | null
        }[]
        agentVersion: string | null
        ceilingCpuMillicores: number | null
        ceilingMemoryMb: number | null
        committedCpuMillicores: number | null
        committedMemoryMb: number | null
        committedServices: number | null
        cpuUsage: number | null
        engineState: 'active' | 'down' | null
        hostname: string | null
        id: string
        isIngress: boolean
        isMaster: boolean
        labels: Record<string, string>
        lastSeenAt: string | null
        memoryUsage: number | null
        name: string
        platformRole: 'both' | 'control' | 'worker' | null
        presence: 'this-node' | 'online' | 'stale' | 'offline'
        revoked: boolean
        role: 'manager' | 'worker' | 'none' | null
        runningContainers: number | null
        scheduling: 'schedulable' | 'paused' | 'drained' | null
        serverUrl: string | null
        swarmNodeId: string | null
    }[]
    notChecked: ('nodes' | 'engine' | 'mesh' | 'admissions')[]
    pendingAdmissions: number | null
}

export interface FleetPlanRegionFailoverRequest {
    body: {
        allowCrossRegionFailover?: boolean
        availableRegions?: string[]
        environmentId?: string | null
        fromRegion: string
        healthyRegions?: string[]
        projectId?: string | null
        regions: string[]
        replicas?: number
    }
}

export type FleetPlanRegionFailoverResponse = {
    allowed: boolean
    decision: {
        code: string | null
        createdAt: string
        decidedAt: string
        environmentId: string | null
        fromRegion: string
        id: string
        policy: Record<string, unknown>
        projectId: string | null
        reason: string | null
        status: 'planned' | 'refused' | 'executed' | 'failed'
        toRegion: string | null
    }
    executed: false
    placement: {
        constraints: string[]
        preferences: {
            spreadDescriptor: string
        }[]
        refusal?: string
        warnings: string[]
    }
    runbook: string
}

export type FleetPlatformServicesResponse = {
    generatedAt: string
    mode: 'compose' | 'swarm' | null
    notChecked: ('orchestrator' | 'engine' | 'swarm')[]
    services: {
        address: string
        dependsOn: {
            kind: 'http' | 'database' | 'cache' | 'mesh' | 'socket' | 'route'
            label: string
            service: string
        }[]
        description: string
        desiredReplicas: number | null
        engineName: string
        name: string
        port: number
        processes: {
            health: 'healthy' | 'unhealthy' | 'starting' | 'none'
            id: string
            image: string | null
            name: string
            ports: {
                container: number
                protocol: 'tcp' | 'udp'
                published: number | null
            }[]
            restartCount: number | null
            startedAt: string | null
            state: string
        }[]
        role:
            'control-plane' | 'edge' | 'data' | 'interface' | 'mesh' | 'tooling'
        runningReplicas: number | null
    }[]
}

export interface FleetPreviewNodeLifecycleRequest {
    body: {
        action: 'drain' | 'pause' | 'activate'
        nodeId: string
    }
}

export type FleetPreviewNodeLifecycleResponse = {
    action: 'drain' | 'pause' | 'activate'
    affectedServices:
        | {
              replicasOnNode: number
              serviceId: string
              serviceName: string
              totalRunningTasks: number | null
          }[]
        | null
    affectedServicesUnavailableReason: string | null
    allowed: boolean
    confirmToken: string | null
    confirmTokenExpiresAt: string | null
    currentState: 'active' | 'paused' | 'draining'
    currentStateSource: 'engine' | 'ledger' | 'default'
    evaluatedAt: string
    fleetNodeCount: number | null
    nodeId: string
    refusalReason: string | null
    replacementCapacity:
        | {
              cpuHeadroomMillicores: number | null
              memoryHeadroomMb: number | null
              nodeId: string
              reason: string | null
              swarmNodeId: string | null
          }[]
        | null
    strandedServices: {
        replicasOnNode: number
        serviceId: string
        serviceName: string
        totalRunningTasks: number | null
    }[]
    summary: string
    swarmNodeId: string | null
    willEvict: boolean
}

export interface FleetPruneImagesRequest {
    body: {
        all?: boolean
        nodeId: string
    }
}

export type FleetPruneImagesResponse = {
    deleted: number
    nodeId: string
    reclaimedBytes: number
}

export interface FleetPullImageRequest {
    body: {
        nodeId: string
        reference: string
    }
}

export type FleetPullImageResponse = {
    id: string | null
    nodeId: string
    reference: string
    securityScan?: {
        reason: string
        status: 'skipped'
    }
}

export interface FleetRegionFailoverDecisionsRequest {
    query?: {
        environmentId?: string
        limit?: number
    }
}

export type FleetRegionFailoverDecisionsResponse = {
    code: string | null
    createdAt: string
    decidedAt: string
    environmentId: string | null
    fromRegion: string
    id: string
    policy: Record<string, unknown>
    projectId: string | null
    reason: string | null
    status: 'planned' | 'refused' | 'executed' | 'failed'
    toRegion: string | null
}[]

export interface FleetRemoveSwarmServiceRequest {
    body: {
        serviceId: string
    }
}

export type FleetRemoveSwarmServiceResponse = {
    removed: boolean
    serviceId: string
}

export interface FleetRemoveVolumeRequest {
    body: {
        createdAt: string
        name: string
        nodeId: string
    }
}

export type FleetRemoveVolumeResponse = {
    name: string
    nodeId: string
    removed: true
}

export interface FleetResolveAdmissionRequest {
    body: {
        decision: 'approved' | 'rejected'
        nodeId?: string | null
        requestId: string
        reviewerNote?: string | null
    }
}

export type FleetResolveAdmissionResponse = {
    ok: boolean
}

export interface FleetRetryOverlayRequest {
    body?: Record<string, never>
}

export type FleetRetryOverlayResponse = {
    ok: boolean
}

export interface FleetRevokeGuestRequest {
    body: {
        nodeId: string
    }
}

export type FleetRevokeGuestResponse = {
    ok: boolean
}

export interface FleetRevokeJoinTokenRequest {
    body: {
        id: string
    }
}

export type FleetRevokeJoinTokenResponse = {
    ok: boolean
}

export interface FleetRollbackSwarmServiceRequest {
    body: {
        serviceId: string
    }
}

export type FleetRollbackSwarmServiceResponse = {
    rolledBack: boolean
    serviceId: string
}

export interface FleetSaveAllocationRequest {
    body: {
        cpuMillicores: number
        isEnabled: boolean
        maxServices: number | null
        memoryMb: number
        mode: 'dedicated_full' | 'dedicated_slice' | 'shared_slice'
        serverNodeId: string
    }
}

export type FleetSaveAllocationResponse = {
    ok: boolean
}

export interface FleetScaleSwarmServiceRequest {
    body: {
        replicas: number
        serviceId: string
    }
}

export type FleetScaleSwarmServiceResponse = {
    replicas: number
    serviceId: string
}

export interface FleetServiceProvenanceRequest {
    query?: {
        action?: string
        limit?: number
        nodeId?: string
        offset?: number
        q?: string
        serviceId?: string
    }
}

export type FleetServiceProvenanceResponse = {
    generatedAt: string
    items: {
        action: string
        actorId: string | null
        actorName: string | null
        detail: Record<string, unknown> | null
        id: string
        nodeId: string | null
        nodeName: string | null
        nodeStatus: 'active' | 'down' | 'unknown' | null
        occurredAt: string
        reason: string | null
        serviceId: string
        serviceName: string | null
        source: string
    }[]
    limit: number
    offset: number
    total: number
}

export interface FleetSetCapacityRequest {
    body: {
        maxCpuMillicores: number | null
        maxMemoryMb: number | null
        serverNodeId: string
    }
}

export type FleetSetCapacityResponse = {
    ok: boolean
}

export interface FleetSwarmEventsRequest {
    query?: {
        limit?: number
        nodeId?: string
        offset?: number
        q?: string
        sources?: (
            | 'container'
            | 'image'
            | 'network'
            | 'volume'
            | 'daemon'
            | 'service'
            | 'node'
            | 'task'
            | 'secret'
            | 'config'
            | 'builder'
            | 'unknown'
        )[]
    }
}

export type FleetSwarmEventsResponse = {
    generatedAt: string
    items: {
        action: string
        actorId: string | null
        actorName: string | null
        at: string
        attributes: Record<string, string>
        id: string
        message: string | null
        nodeId: string | null
        nodeName: string | null
        nodeStatus: 'active' | 'down' | 'unknown' | null
        severity: 'info' | 'warning' | 'error'
        source:
            | 'container'
            | 'image'
            | 'network'
            | 'volume'
            | 'daemon'
            | 'service'
            | 'node'
            | 'task'
            | 'secret'
            | 'config'
            | 'builder'
            | 'unknown'
        status: string
    }[]
    notChecked: 'events'[]
    total: number | null
}

export interface FleetSwarmNetworksRequest {
    query?: {
        limit?: number
        offset?: number
    }
}

export type FleetSwarmNetworksResponse = {
    generatedAt: string
    items: {
        attachable: boolean
        attachmentCount: number
        attachments: {
            containerId: string | null
            id: string
            name: string
        }[]
        builtin: boolean
        createdAt: string
        driver: string
        gateway: string | null
        id: string
        internal: boolean
        name: string
        scope: string
        subnet: string | null
    }[]
    notChecked: ('networks' | 'containers')[]
    total: number | null
}

export interface FleetSwarmServiceRequest {
    query: {
        serviceName: string
    }
}

export type FleetSwarmServiceResponse = {
    generatedAt: string
    logs: {
        at: string
        id: string
        level: 'info' | 'warn' | 'error'
        stream: 'stdout' | 'stderr'
        text: string
    }[]
    notChecked: ('services' | 'tasks' | 'logs' | 'nodes')[]
    service: {
        createdAt: string
        desiredTasks: number
        failedTasks: number | null
        id: string
        image: string
        mode: 'global' | 'replicated'
        name: string
        networks: string[]
        nodes: string[]
        runningTasks: number
        updateMessage: string | null
        updateStartedAt: string | null
        updateState:
            'updating' | 'rolling_back' | 'completed' | 'paused' | 'none'
        updatedAt: string
    } | null
    tasks: {
        desiredState: string
        error: string | null
        id: string
        image: string
        nodeId: string | null
        nodeName: string | null
        slot: number | null
        state: string
        updatedAt: string | null
    }[]
}

export type FleetSwarmServicesResponse = {
    generatedAt: string
    items: {
        createdAt: string
        desiredTasks: number
        failedTasks: number | null
        id: string
        image: string
        mode: 'global' | 'replicated'
        name: string
        networks: string[]
        nodes: string[]
        runningTasks: number
        updateMessage: string | null
        updateStartedAt: string | null
        updateState:
            'updating' | 'rolling_back' | 'completed' | 'paused' | 'none'
        updatedAt: string
    }[]
    notChecked: ('services' | 'tasks' | 'nodes')[]
}

export interface FleetTasksRequest {
    query?: {
        eventKind?: 'observed' | 'state-change'
        limit?: number
        nodeId?: string
        offset?: number
        q?: string
        serviceId?: string
        since?: string
        state?: string
        taskId?: string
    }
}

export type FleetTasksResponse = {
    generatedAt: string
    items: {
        containerId: string | null
        desiredState: string | null
        error: string | null
        eventKind: 'observed' | 'state-change'
        id: string
        image: string | null
        nodeId: string | null
        nodeName: string | null
        nodeStatus: 'active' | 'down' | 'unknown' | null
        observedAt: string
        occurredAt: string
        previousState: string | null
        serviceId: string | null
        serviceName: string | null
        slot: number | null
        state: string
        taskId: string
    }[]
    limit: number
    offset: number
    total: number
}

export interface FleetTriggerNodeEvacuationRequest {
    body: {
        dryRun?: boolean
        gracePeriodMs?: number
        maxServicesPerSweep?: number
        nodeId?: string
    }
}

export type FleetTriggerNodeEvacuationResponse = {
    actions: {
        action: 'force-update' | 'none'
        detail: string | null
        finishedAt: string | null
        forceUpdate: number | null
        nodeId: string
        reason: string | null
        replacementTarget: number
        runningElsewhere: number
        serviceId: string
        serviceName: string
        startedAt: string
        status: 'evacuated' | 'planned' | 'pending' | 'failed' | 'not-evacuated'
        tasksOnNode: number
    }[]
    dryRun: boolean
    finishedAt: string | null
    nodes: {
        availability: 'active' | 'pause' | 'drain'
        eligible: boolean
        firstUnhealthyAt: string | null
        health: 'healthy' | 'unhealthy' | 'draining' | 'paused'
        hostname: string
        nodeId: string
        reason: string | null
        state: string
        unhealthyForMs: number | null
    }[]
    skippedReason: string | null
    startedAt: string
    summary: {
        evacuated: number
        failed: number
        notEvacuated: number
        pending: number
        planned: number
    }
    sweepId: string
    trigger: 'automatic' | 'manual'
}

export interface FleetUpdateEventRetentionRequest {
    body: {
        retentionDays: number
    }
}

export type FleetUpdateEventRetentionResponse = {
    defaults: {
        retentionDays: number
    }
    retentionDays: number
    updatedAt: string | null
    updatedBy: string | null
}

export interface FleetUpdateImageScanPolicyRequest {
    body: {
        historyMaxEntriesPerImage: number
        historyRetentionDays: number
        rescanEnabled: boolean
        rescanMaxAgeHours: number
    }
}

export type FleetUpdateImageScanPolicyResponse = {
    historyMaxEntriesPerImage: number
    historyRetentionDays: number
    rescanEnabled: boolean
    rescanMaxAgeHours: number
    updatedAt: string | null
    updatedBy: string | null
}

export interface FleetUpdateNodeRequest {
    body: {
        ingress?: boolean
        labels?: Record<string, string | null>
        nodeId: string
        platformRole?: 'both' | 'control' | 'worker'
    }
}

export type FleetUpdateNodeResponse = {
    ok: boolean
}

export interface FleetVolumesRequest {
    query?: {
        limit?: number
        offset?: number
        q?: string
    }
}

export type FleetVolumesResponse = {
    generatedAt: string
    items: {
        createdAt: string
        driver: string
        id: string
        mountpoint: string | null
        name: string
        nodeId: string | null
        removable: boolean
        removeBlockedReason: string | null
        sizeBytes: number | null
        usedBy: number
    }[]
    notChecked: 'volumes'[]
    total: number | null
}

export interface GroupAccessCreateRequest {
    body: {
        groupId: string
        role: 'viewer' | 'developer' | 'maintainer' | 'owner'
        subjectId: string
        subjectType: 'user' | 'role'
    }
}

export type GroupAccessCreateResponse = {
    createdAt: string
    createdBy: string
    groupId: string
    id: string
    role: 'viewer' | 'developer' | 'maintainer' | 'owner'
    subjectId: string
    subjectType: 'user' | 'role'
    updatedAt: string
}

export interface GroupAccessEffectiveRequest {
    params: {
        groupId: string
    }
    query?: {
        userId?: string
    }
}

export type GroupAccessEffectiveResponse = {
    effectiveRole: 'viewer' | 'developer' | 'maintainer' | 'owner' | null
    entries: {
        grantId: string
        inherited: boolean
        role: 'viewer' | 'developer' | 'maintainer' | 'owner'
        sourceGroupId: string
        sourcePath: string
        subjectId: string
        subjectType: 'user' | 'role'
    }[]
    groupId: string
    permissions: string[]
    userId: string | null
}

export interface GroupAccessListRequest {
    params: {
        groupId: string
    }
}

export type GroupAccessListResponse = {
    grants: {
        createdAt: string
        createdBy: string
        groupId: string
        id: string
        role: 'viewer' | 'developer' | 'maintainer' | 'owner'
        subjectId: string
        subjectType: 'user' | 'role'
        updatedAt: string
    }[]
}

export interface GroupAccessRemoveRequest {
    params: {
        grantId: string
    }
}

export type GroupAccessRemoveResponse = {
    ok: true
}

export interface GroupAccessUpdateRequest {
    params: {
        grantId: string
    }
    body?: {
        role?: 'viewer' | 'developer' | 'maintainer' | 'owner'
    }
}

export type GroupAccessUpdateResponse = {
    ok: true
}

export interface GroupsCreateRequest {
    body: {
        description?: string
        name: string
        parentId: string | null
    }
}

export type GroupsCreateResponse = {
    depth: number
    description: string | null
    groups: number
    id: string
    name: string
    parentId: string | null
    path: string
    projectId: string | null
    reserved: boolean
    services: number
    slug: string
}

export interface GroupsDeclareEnvironmentRequest {
    body: {
        enforced?: boolean
        groupId: string
        kind: 'production' | 'staging' | 'development' | 'custom'
        name: string
        order?: number
    }
}

export type GroupsDeclareEnvironmentResponse = {
    enforced: boolean
    groupId: string
    id: string
    kind: 'production' | 'staging' | 'development' | 'custom'
    name: string
    order: number
}

export interface GroupsDependenciesAddRequest {
    params: {
        groupId: string
    }
    body?: {
        dependsOnGroupId?: string | null
        dependsOnServiceId?: string | null
        isRequired?: boolean
    }
}

export type GroupsDependenciesAddResponse = {
    dependsOnGroupId: string | null
    dependsOnServiceId: string | null
    groupId: string
    id: string
    isRequired: boolean
    targetName: string | null
}

export interface GroupsDependenciesEffectiveRequest {
    params: {
        serviceId: string
    }
}

export type GroupsDependenciesEffectiveResponse = {
    edges: {
        declaredBy: 'service' | 'group'
        dependsOnName: string | null
        dependsOnServiceId: string
        isRequired: boolean
        serviceId: string
        sourceGroupId?: string
    }[]
    optionalServiceIds: string[]
    requiredServiceIds: string[]
    serviceId: string
}

export interface GroupsDependenciesListRequest {
    params: {
        groupId: string
    }
}

export type GroupsDependenciesListResponse = {
    dependsOnGroupId: string | null
    dependsOnServiceId: string | null
    groupId: string
    id: string
    isRequired: boolean
    targetName: string | null
}[]

export interface GroupsDependenciesRemoveRequest {
    params: {
        groupId: string
        id: string
    }
}

export type GroupsDependenciesRemoveResponse = {
    removed: boolean
}

export interface GroupsDomainsRequest {
    params: {
        groupId: string
    }
}

export type GroupsDomainsResponse = {
    domains: {
        allowedSubdomains: string[]
        domain: string
        id: string
        lastCheckedAt: string | null
        primary: boolean
        verification: 'pending' | 'verified' | 'failed'
        verificationMethod: 'txt_record' | 'cname_record'
        verificationToken: string
        verifiedAt: string | null
    }[]
}

export interface GroupsMoveServiceRequest {
    body: {
        groupId: string
        serviceId: string
    }
}

export type GroupsMoveServiceResponse = {
    ok: true
}

export interface GroupsRemoveRequest {
    params: {
        groupId: string
    }
}

export type GroupsRemoveResponse = {
    ok: true
}

export interface GroupsRemoveEnvironmentRequest {
    params: {
        environmentId: string
    }
}

export type GroupsRemoveEnvironmentResponse = {
    ok: true
}

export interface GroupsResetSettingRequest {
    params: {
        settingId: string
    }
}

export type GroupsResetSettingResponse = {
    ok: true
}

export interface GroupsSaveRequest {
    body: {
        allows?: {
            allow:
                | {
                      kind: 'values'
                      values: string[]
                  }
                | {
                      kind: 'range'
                      max?: number
                      min?: number
                  }
            envKind: string | null
            groupId: string
            id: string
            key: string
        }[]
        bindings: {
            alias: string
            consumerEnvId: string | null
            consumerId: string
            envVar: string | null
            id: string
            providerEnvId: string | null
            providerPortId: string
        }[]
        blueprints: {
            builder: string | null
            groupId: string
            owner: string | null
            primitive: string | null
            runnerKind: string | null
            stack: string | null
            tier: string | null
        }[]
        environments: {
            enforced: boolean
            groupId: string
            id: string
            kind: 'production' | 'staging' | 'development' | 'custom'
            name: string
            order: number
        }[]
        groups: {
            description: string | null
            id: string
            name: string
            parentId: string | null
            projectId: string | null
            reserved: boolean
            slug: string
        }[]
        policies: {
            effect: 'allow' | 'deny'
            fromServiceId: string | null
            groupId: string
            id: string
            port: number | null
            toServiceId: string | null
        }[]
        ports: {
            confirmed: boolean
            exposure:
                | {
                      kind: 'process'
                  }
                | {
                      kind: 'service'
                  }
                | {
                      kind: 'group'
                  }
                | {
                      groupId: string
                      kind: 'ancestor'
                  }
                | {
                      kind: 'public'
                  }
            id: string
            name: string
            number: number
            protocol: 'http' | 'https' | 'grpc' | 'tcp' | 'udp'
            serviceId: string
        }[]
        serviceEnvironments: {
            environmentIds: string[]
            serviceId: string
        }[]
        services: {
            groupId: string
            id: string
        }[]
        settings: {
            enforced: boolean
            envKind: string | null
            groupId: string
            id: string
            key: string
            value: string | number | boolean | string[] | Record<string, string>
        }[]
    }
}

export type GroupsSaveResponse = {
    allows: {
        allow:
            | {
                  kind: 'values'
                  values: string[]
              }
            | {
                  kind: 'range'
                  max?: number
                  min?: number
              }
        envKind: string | null
        groupId: string
        id: string
        key: string
    }[]
    bindings: {
        alias: string
        consumerEnvId: string | null
        consumerId: string
        envVar: string | null
        id: string
        providerEnvId: string | null
        providerPortId: string
    }[]
    blueprints: {
        builder: string | null
        groupId: string
        owner: string | null
        primitive: string | null
        runnerKind: string | null
        stack: string | null
        tier: string | null
    }[]
    environments: {
        enforced: boolean
        groupId: string
        id: string
        kind: 'production' | 'staging' | 'development' | 'custom'
        name: string
        order: number
    }[]
    groups: {
        depth: number
        description: string | null
        groups: number
        id: string
        name: string
        parentId: string | null
        path: string
        projectId: string | null
        reserved: boolean
        services: number
        slug: string
    }[]
    policies: {
        effect: 'allow' | 'deny'
        fromServiceId: string | null
        groupId: string
        id: string
        port: number | null
        toServiceId: string | null
    }[]
    ports: {
        confirmed: boolean
        exposure:
            | {
                  kind: 'process'
              }
            | {
                  kind: 'service'
              }
            | {
                  kind: 'group'
              }
            | {
                  groupId: string
                  kind: 'ancestor'
              }
            | {
                  kind: 'public'
              }
        id: string
        name: string
        number: number
        protocol: 'http' | 'https' | 'grpc' | 'tcp' | 'udp'
        serviceId: string
    }[]
    serviceEnvironments: {
        environmentIds: string[]
        serviceId: string
    }[]
    services: {
        groupId: string | null
        id: string
        name: string
        port: number | null
        projectId: string | null
        providerId: string
        slug: string
        type: string
    }[]
    settings: {
        enforced: boolean
        envKind: string | null
        groupId: string
        id: string
        key: string
        value: string | number | boolean | string[] | Record<string, string>
    }[]
}

export type GroupsSchemaResponse = {
    pages?: {
        appliesTo?: ('group' | 'service')[]
        description: string
        id: string
        keys: string[]
        label: string
    }[]
    specs: {
        appliesTo?: ('group' | 'service')[]
        control:
            | {
                  offLabel?: string
                  onLabel?: string
                  type: 'toggle'
              }
            | {
                  source:
                      | {
                            kind: 'static'
                            options: {
                                hint?: string
                                label: string
                                value: string
                            }[]
                        }
                      | {
                            kind: 'provider'
                            provider:
                                | 'dns'
                                | 'registry'
                                | 'git'
                                | 'secrets'
                                | 'notification'
                                | 'certificate'
                        }
                      | {
                            kind: 'environment-kinds'
                        }
                      | {
                            kind: 'environments'
                        }
                      | {
                            kind: 'preview-baselines'
                        }
                      | {
                            kind: 'regions'
                        }
                      | {
                            kind: 'owners'
                        }
                      | {
                            kind: 'roles'
                        }
                  type: 'select'
              }
            | {
                  max?: number
                  source:
                      | {
                            kind: 'static'
                            options: {
                                hint?: string
                                label: string
                                value: string
                            }[]
                        }
                      | {
                            kind: 'provider'
                            provider:
                                | 'dns'
                                | 'registry'
                                | 'git'
                                | 'secrets'
                                | 'notification'
                                | 'certificate'
                        }
                      | {
                            kind: 'environment-kinds'
                        }
                      | {
                            kind: 'environments'
                        }
                      | {
                            kind: 'preview-baselines'
                        }
                      | {
                            kind: 'regions'
                        }
                      | {
                            kind: 'owners'
                        }
                      | {
                            kind: 'roles'
                        }
                  type: 'multiselect'
              }
            | {
                  max?: number
                  min?: number
                  step?: number
                  type: 'number'
                  unit?: string
              }
            | {
                  max?: number
                  min?: number
                  type: 'duration'
                  units: ('m' | 'h' | 'd')[]
              }
            | {
                  format:
                      | 'domain'
                      | 'hostname'
                      | 'url-pattern'
                      | 'cidr'
                      | 'email'
                      | 'slug'
                      | 'env-name'
                      | 'label'
                      | 'text'
                  maxLength?: number
                  placeholder?: string
                  type: 'text'
              }
            | {
                  keyFormat:
                      | 'domain'
                      | 'hostname'
                      | 'url-pattern'
                      | 'cidr'
                      | 'email'
                      | 'slug'
                      | 'env-name'
                      | 'label'
                      | 'text'
                      | 'env-var'
                  max?: number
                  type: 'map'
                  valueKind: 'text' | 'secret-ref'
              }
        default?: string | number | boolean | string[] | Record<string, string>
        hideWhen?: Schema0
        hint: string
        key: string
        label: string
        mode: 'override' | 'merge' | 'default'
        narrowable?: boolean
        optionRules?: {
            availableWhen: Schema0
            reason: string
            value: string
        }[]
        requires?: Schema0
        requiresReason?: string
        section:
            | 'environments'
            | 'domains'
            | 'providers'
            | 'source'
            | 'runner'
            | 'network'
            | 'routing'
            | 'variables'
            | 'placement'
            | 'releases'
            | 'previews'
            | 'access'
            | 'operations'
            | 'ownership'
            | 'statusPage'
        sensitive?: boolean
    }[]
    version: number
}

export interface GroupsSetBlueprintRequest {
    body: {
        builder: string | null
        groupId: string
        owner: string | null
        primitive: string | null
        runnerKind: string | null
        stack: string | null
        tier: string | null
    }
}

export type GroupsSetBlueprintResponse = {
    builder: string | null
    groupId: string
    owner: string | null
    primitive: string | null
    runnerKind: string | null
    stack: string | null
    tier: string | null
}

export interface GroupsSetSettingRequest {
    body: {
        enforced?: boolean
        envKind?: 'production' | 'staging' | 'development' | 'custom' | null
        groupId: string
        key: string
        value: string | number | boolean | string[] | Record<string, string>
    }
}

export type GroupsSetSettingResponse = {
    enforced: boolean
    envKind: string | null
    groupId: string
    id: string
    key: string
    value: string | number | boolean | string[] | Record<string, string>
}

export interface GroupsSettingsExplainRequest {
    params: {
        groupId: string
    }
    query: {
        key: string
    }
}

export type GroupsSettingsExplainResponse = {
    key: string
    sourceGroupId: string | null
    steps: {
        action: 'set' | 'enforced' | 'skip-locked' | 'unset'
        groupId: string
        name: string
        value?: Schema0Output
    }[]
    value: Schema0Output | null
}

export interface GroupsSettingsPatchRequest {
    params: {
        groupId: string
    }
    body?: {
        enforced?: boolean
        envKind?: string | null
        expectedEtag?: string
        set?: Record<string, Schema0Output>
        unset?: string[]
    }
}

export type GroupsSettingsPatchResponse = {
    etag: string
    groupId: string
    levels: {
        depth: number
        groupId: string
        name: string
        rows: {
            enforced: boolean
            envKind: string | null
            groupId: string
            id: string
            key: string
            value: Schema0Output
        }[]
    }[]
    values: {
        enforced: boolean
        enforcedByGroupId: string | null
        key: string
        sourceGroupId: string
        sourceGroupName: string
        value: Schema0Output
    }[]
}

export interface GroupsSettingsReadRequest {
    params: {
        groupId: string
    }
    query?: {
        envKind?: string
    }
}

export type GroupsSettingsReadResponse = {
    etag: string
    groupId: string
    levels: {
        depth: number
        groupId: string
        name: string
        rows: {
            enforced: boolean
            envKind: string | null
            groupId: string
            id: string
            key: string
            value: Schema0Output
        }[]
    }[]
    values: {
        enforced: boolean
        enforcedByGroupId: string | null
        key: string
        sourceGroupId: string
        sourceGroupName: string
        value: Schema0Output
    }[]
}

export interface GroupsSyncRequest {
    body: Record<string, never>
}

export type GroupsSyncResponse = {
    allows: {
        allow:
            | {
                  kind: 'values'
                  values: string[]
              }
            | {
                  kind: 'range'
                  max?: number
                  min?: number
              }
        envKind: string | null
        groupId: string
        id: string
        key: string
    }[]
    bindings: {
        alias: string
        consumerEnvId: string | null
        consumerId: string
        envVar: string | null
        id: string
        providerEnvId: string | null
        providerPortId: string
    }[]
    blueprints: {
        builder: string | null
        groupId: string
        owner: string | null
        primitive: string | null
        runnerKind: string | null
        stack: string | null
        tier: string | null
    }[]
    environments: {
        enforced: boolean
        groupId: string
        id: string
        kind: 'production' | 'staging' | 'development' | 'custom'
        name: string
        order: number
    }[]
    groups: {
        depth: number
        description: string | null
        groups: number
        id: string
        name: string
        parentId: string | null
        path: string
        projectId: string | null
        reserved: boolean
        services: number
        slug: string
    }[]
    policies: {
        effect: 'allow' | 'deny'
        fromServiceId: string | null
        groupId: string
        id: string
        port: number | null
        toServiceId: string | null
    }[]
    ports: {
        confirmed: boolean
        exposure:
            | {
                  kind: 'process'
              }
            | {
                  kind: 'service'
              }
            | {
                  kind: 'group'
              }
            | {
                  groupId: string
                  kind: 'ancestor'
              }
            | {
                  kind: 'public'
              }
        id: string
        name: string
        number: number
        protocol: 'http' | 'https' | 'grpc' | 'tcp' | 'udp'
        serviceId: string
    }[]
    serviceEnvironments: {
        environmentIds: string[]
        serviceId: string
    }[]
    services: {
        groupId: string | null
        id: string
        name: string
        port: number | null
        projectId: string | null
        providerId: string
        slug: string
        type: string
    }[]
    settings: {
        enforced: boolean
        envKind: string | null
        groupId: string
        id: string
        key: string
        value: string | number | boolean | string[] | Record<string, string>
    }[]
}

export interface GroupsTreeRequest {
    body: Record<string, never>
}

export type GroupsTreeResponse = {
    allows: {
        allow:
            | {
                  kind: 'values'
                  values: string[]
              }
            | {
                  kind: 'range'
                  max?: number
                  min?: number
              }
        envKind: string | null
        groupId: string
        id: string
        key: string
    }[]
    bindings: {
        alias: string
        consumerEnvId: string | null
        consumerId: string
        envVar: string | null
        id: string
        providerEnvId: string | null
        providerPortId: string
    }[]
    blueprints: {
        builder: string | null
        groupId: string
        owner: string | null
        primitive: string | null
        runnerKind: string | null
        stack: string | null
        tier: string | null
    }[]
    environments: {
        enforced: boolean
        groupId: string
        id: string
        kind: 'production' | 'staging' | 'development' | 'custom'
        name: string
        order: number
    }[]
    groups: {
        depth: number
        description: string | null
        groups: number
        id: string
        name: string
        parentId: string | null
        path: string
        projectId: string | null
        reserved: boolean
        services: number
        slug: string
    }[]
    policies: {
        effect: 'allow' | 'deny'
        fromServiceId: string | null
        groupId: string
        id: string
        port: number | null
        toServiceId: string | null
    }[]
    ports: {
        confirmed: boolean
        exposure:
            | {
                  kind: 'process'
              }
            | {
                  kind: 'service'
              }
            | {
                  kind: 'group'
              }
            | {
                  groupId: string
                  kind: 'ancestor'
              }
            | {
                  kind: 'public'
              }
        id: string
        name: string
        number: number
        protocol: 'http' | 'https' | 'grpc' | 'tcp' | 'udp'
        serviceId: string
    }[]
    serviceEnvironments: {
        environmentIds: string[]
        serviceId: string
    }[]
    services: {
        groupId: string | null
        id: string
        name: string
        port: number | null
        projectId: string | null
        providerId: string
        slug: string
        type: string
    }[]
    settings: {
        enforced: boolean
        envKind: string | null
        groupId: string
        id: string
        key: string
        value: string | number | boolean | string[] | Record<string, string>
    }[]
}

export interface GroupsUpdateRequest {
    params: {
        groupId: string
    }
    body?: {
        description?: string | null
        name?: string
        parentId?: string | null
    }
}

export type GroupsUpdateResponse = {
    ok: true
}

export interface GroupsUpdateEnvironmentRequest {
    params: {
        environmentId: string
    }
    body: {
        enforced?: boolean
        groupId?: string
        kind: 'production' | 'staging' | 'development' | 'custom'
        name: string
        order?: number
    }
}

export type GroupsUpdateEnvironmentResponse = {
    ok: true
}

export type HealthStatusResponse = {
    checkedAt: string
    commit: string | null
    status: 'healthy' | 'degraded' | 'unreachable'
    version: string
}

export type I18nGetPreferenceResponse = {
    defaultLocale: 'en' | 'de'
    locale: 'en' | 'de' | null
    supportedLocales: ('en' | 'de')[]
    updatedAt: string | null
}

export interface I18nSetPreferenceRequest {
    body: {
        locale: 'en' | 'de'
    }
}

export type I18nSetPreferenceResponse = {
    locale: 'en' | 'de'
    updatedAt: string
}

export interface IdentitySsoProvidersCreateRequest {
    body: {
        authorizationUrl?: string | null
        clientId: string
        clientSecret?: string
        defaultRole?: string | null
        discoveryUrl?: string | null
        emailDomains?: string[]
        enabled?: boolean
        groupClaim?: string
        jitProvisioning?: boolean
        kind?: 'oidc' | 'oauth2'
        name: string
        providerId: string
        roleMappings?: {
            role: string
            value: string
        }[]
        scopes?: string[]
        tokenUrl?: string | null
        userInfoUrl?: string | null
    }
}

export type IdentitySsoProvidersCreateResponse = {
    authorizationUrl: string | null
    clientId: string
    createdAt: string
    defaultRole: string | null
    discoveryUrl: string | null
    emailDomains: string[]
    enabled: boolean
    groupClaim: string
    hasClientSecret: boolean
    id: string
    jitProvisioning: boolean
    kind: 'oidc' | 'oauth2'
    name: string
    providerId: string
    roleMappings: {
        role: string
        value: string
    }[]
    scopes: string[]
    tokenUrl: string | null
    updatedAt: string
    userInfoUrl: string | null
}

export type IdentitySsoProvidersListResponse = {
    items: {
        authorizationUrl: string | null
        clientId: string
        createdAt: string
        defaultRole: string | null
        discoveryUrl: string | null
        emailDomains: string[]
        enabled: boolean
        groupClaim: string
        hasClientSecret: boolean
        id: string
        jitProvisioning: boolean
        kind: 'oidc' | 'oauth2'
        name: string
        providerId: string
        roleMappings: {
            role: string
            value: string
        }[]
        scopes: string[]
        tokenUrl: string | null
        updatedAt: string
        userInfoUrl: string | null
    }[]
    restartRequired: boolean
}

export interface IdentitySsoProvidersProbeRequest {
    body: {
        discoveryUrl: string
    }
}

export type IdentitySsoProvidersProbeResponse = {
    authorizationEndpoint: string
    issuer: string
    supportsIdToken: boolean
    tokenEndpoint: string
    userInfoEndpoint: string | null
}

export interface IdentitySsoProvidersRemoveRequest {
    params: {
        id: string
    }
}

export type IdentitySsoProvidersRemoveResponse = {
    deleted: true
}

export interface IdentitySsoProvidersUpdateRequest {
    params: {
        id: string
    }
    body?: {
        authorizationUrl?: string | null
        clientId?: string
        clientSecret?: string
        defaultRole?: string | null
        discoveryUrl?: string | null
        emailDomains?: string[]
        enabled?: boolean
        groupClaim?: string
        jitProvisioning?: boolean
        kind?: 'oidc' | 'oauth2'
        name?: string
        roleMappings?: {
            role: string
            value: string
        }[]
        scopes?: string[]
        tokenUrl?: string | null
        userInfoUrl?: string | null
    }
}

export type IdentitySsoProvidersUpdateResponse = {
    authorizationUrl: string | null
    clientId: string
    createdAt: string
    defaultRole: string | null
    discoveryUrl: string | null
    emailDomains: string[]
    enabled: boolean
    groupClaim: string
    hasClientSecret: boolean
    id: string
    jitProvisioning: boolean
    kind: 'oidc' | 'oauth2'
    name: string
    providerId: string
    roleMappings: {
        role: string
        value: string
    }[]
    scopes: string[]
    tokenUrl: string | null
    updatedAt: string
    userInfoUrl: string | null
}

export type IdentitySsoPublicProvidersResponse = {
    items: {
        emailDomains: string[]
        name: string
        providerId: string
    }[]
}

export interface IdentitySsoScimTokensCreateRequest {
    body: {
        name: string
    }
}

export type IdentitySsoScimTokensCreateResponse = {
    item: {
        active: boolean
        createdAt: string
        id: string
        lastUsedAt: string | null
        name: string
        revokedAt: string | null
    }
    token: string
}

export type IdentitySsoScimTokensListResponse = {
    items: {
        active: boolean
        createdAt: string
        id: string
        lastUsedAt: string | null
        name: string
        revokedAt: string | null
    }[]
}

export interface IdentitySsoScimTokensRevokeRequest {
    params: {
        id: string
    }
}

export type IdentitySsoScimTokensRevokeResponse = {
    revoked: true
}

export type IdentitySsoSecurityPolicyGetResponse = {
    enabled: boolean
    factor: 'totp' | 'passkey' | 'either'
    projects: string[]
    roles: string[]
    updatedAt: string | null
    updatedBy: string | null
}

export interface IdentitySsoSecurityPolicyUpdateRequest {
    body: {
        enabled: boolean
        factor: 'totp' | 'passkey' | 'either'
        projects?: string[]
        roles?: string[]
    }
}

export type IdentitySsoSecurityPolicyUpdateResponse = {
    enabled: boolean
    factor: 'totp' | 'passkey' | 'either'
    projects: string[]
    roles: string[]
    updatedAt: string | null
    updatedBy: string | null
}

export interface InboxApprovalDecideRequest {
    params: {
        id: string
    }
    body: {
        decision: 'approve' | 'deny'
        reason?: string
    }
}

export type InboxApprovalDecideResponse = {
    approvals: number
    id: string
    requiredApprovals: number
    status: 'pending' | 'approved' | 'denied' | 'expired' | 'consumed'
}

export type InboxApprovalListResponse = {
    generatedAt: string
    items: {
        actionHash: string
        approvals: number
        createdAt: string
        expiresAt: string
        id: string
        isOwn: boolean
        permission: string
        reason: string
        requesterName: string | null
        requiredApprovals: number
        scope: Record<string, unknown>
    }[]
    notChecked: 'approvals'[]
}

export interface InboxAttentionAssignRequest {
    body: {
        fingerprint: string
        userId: string | null
    }
}

export type InboxAttentionAssignResponse = {
    fingerprint: string
    ownerName: string | null
    ownerUserId: string | null
}

export interface InboxAttentionListRequest {
    query?: {
        kind?:
            | 'approval'
            | 'admission'
            | 'deployment'
            | 'node'
            | 'edge'
            | 'mesh'
            | 'incident'
            | 'access_review'
            | 'delivery_failure'
            | 'service'
            | 'watch'
        limit?: number
        offset?: number
        owner?: 'all' | 'mine' | 'unassigned'
        severity?: 'blocking' | 'action'
        source?:
            | 'approvals'
            | 'admissions'
            | 'services'
            | 'deployments'
            | 'nodes'
            | 'ingress'
            | 'incidents'
            | 'access_reviews'
            | 'deliveries'
            | 'events'
            | 'attention'
        state?: 'open' | 'snoozed' | 'dismissed'
    }
}

export type InboxAttentionListResponse = {
    generatedAt: string
    items: {
        approvalId: string | null
        createdAt: string
        detail: string
        fingerprint: string
        firstSeenAt: string
        href: string
        id: string
        kind:
            | 'approval'
            | 'admission'
            | 'deployment'
            | 'node'
            | 'edge'
            | 'mesh'
            | 'incident'
            | 'access_review'
            | 'delivery_failure'
            | 'service'
            | 'watch'
        lastSeenAt: string
        owner: {
            capability: string
        }
        ownerName: string | null
        ownerUserId: string | null
        quietable: boolean
        resolvedAt: string | null
        seenAt: string | null
        severity: 'blocking' | 'action'
        snoozeReason: string | null
        snoozedByName: string | null
        snoozedByUserId: string | null
        snoozedUntil: string | null
        source:
            | 'approvals'
            | 'admissions'
            | 'services'
            | 'deployments'
            | 'nodes'
            | 'ingress'
            | 'incidents'
            | 'access_reviews'
            | 'deliveries'
            | 'events'
            | 'attention'
        title: string
        to: string
    }[]
    meta: {
        hasMore: boolean
        limit: number
        offset: number
        total: number
    }
    notChecked: (
        | 'approvals'
        | 'admissions'
        | 'services'
        | 'deployments'
        | 'nodes'
        | 'ingress'
        | 'incidents'
        | 'access_reviews'
        | 'deliveries'
        | 'attention'
    )[]
}

export interface InboxAttentionSnoozeRequest {
    body: {
        fingerprint: string
        reason: string
        until: string
    }
}

export type InboxAttentionSnoozeResponse = {
    ok: true
    until: string
}

export type InboxBellResponse = {
    action: number
    blocking: number
    byKind: Record<string, number>
    generatedAt: string
    notChecked: (
        | 'approvals'
        | 'admissions'
        | 'services'
        | 'deployments'
        | 'nodes'
        | 'ingress'
        | 'incidents'
        | 'access_reviews'
        | 'deliveries'
        | 'attention'
    )[]
    unseen: number
}

export interface InboxDismissRequest {
    body: {
        fingerprint: string
    }
}

export type InboxDismissResponse = {
    ok: boolean
}

export interface InboxIncidentAckRequest {
    params: {
        incidentId: string
    }
}

export type InboxIncidentAckResponse = {
    acknowledgedAt: string
    acknowledgedBy: string
}

export interface InboxIncidentCloseRequest {
    params: {
        incidentId: string
    }
    body?: {
        reason?: string
    }
}

export type InboxIncidentCloseResponse = {
    closedAt: string
    state: 'resolved'
}

export interface InboxIncidentGetRequest {
    params: {
        incidentId: string
    }
}

export type InboxIncidentGetResponse = {
    deliveries: {
        channelId: string
        channelName: string | null
        createdAt: string
        error: string | null
        id: string
        status: 'delivered' | 'failed' | 'suppressed'
        statusCode: number | null
    }[]
    generatedAt: string
    incident: {
        acknowledgedAt: string | null
        channelCount: number
        closedAt: string | null
        id: string
        key: string
        noteCount: number | null
        notifyCount: number
        openedAt: string
        ownerId: string | null
        resourceId: string | null
        resourceType: 'service' | 'deployment' | 'node' | 'other'
        serviceId: string | null
        severity: 'blocking' | 'action'
        state: 'open' | 'resolved'
        title: string
    }
    notChecked: (
        | 'resource'
        | 'deployments'
        | 'audit'
        | 'rollbacks'
        | 'deliveries'
        | 'replicas'
        | 'postmortem'
    )[]
    postmortem: {
        actionCount: number
        approvedAt: string | null
        openActionCount: number
        publishedAt: string | null
        status: 'draft' | 'in_review' | 'approved' | 'published'
        title: string
        updatedAt: string
    } | null
    timeline: {
        at: string
        detail: string | null
        kind: 'alert' | 'deploy' | 'rollback' | 'note' | 'recovery' | 'close'
        runId?: string
        title: string
        to: string | null
        tone: 'blocking' | 'action' | 'recovered' | 'muted'
    }[]
    verification: {
        checkedAt: string
        reason: string
        replicas: {
            running: number
            total: number
        } | null
        url: {
            error: string | null
            ok: boolean
            refused: boolean
            statusCode: number | null
            url: string | null
        } | null
        verified: boolean
    } | null
}

export interface InboxIncidentListRequest {
    query?: {
        limit?: number
        offset?: number
        serviceId?: string
        severity?: 'blocking' | 'action'
        since?: string
        sortBy?: 'openedAt' | 'severity' | 'state'
        sortDirection?: 'asc' | 'desc'
        state?: 'open' | 'resolved'
    }
}

export type InboxIncidentListResponse = {
    generatedAt: string
    items: {
        acknowledgedAt: string | null
        channelCount: number
        closedAt: string | null
        id: string
        key: string
        noteCount: number | null
        notifyCount: number
        openedAt: string
        ownerId: string | null
        resourceId: string | null
        resourceType: 'service' | 'deployment' | 'node' | 'other'
        serviceId: string | null
        severity: 'blocking' | 'action'
        state: 'open' | 'resolved'
        title: string
    }[]
    meta: {
        hasMore: boolean
        limit: number
        offset: number
        total: number
    }
    notChecked: ('deployments' | 'audit')[]
    truncated?: boolean
}

export interface InboxIncidentNoteRequest {
    params: {
        incidentId: string
    }
    body: {
        body: string
    }
}

export type InboxIncidentNoteResponse = {
    actorId: string
    at: string
    id: number
}

export interface InboxIncidentPostmortemActionCreateRequest {
    params: {
        incidentId: string
    }
    body: {
        description?: string
        dueAt?: string | null
        ownerLabel?: string | null
        ownerUserId?: string | null
        position?: number
        priority?: 'low' | 'medium' | 'high' | 'urgent'
        title: string
    }
}

export type InboxIncidentPostmortemActionCreateResponse = {
    completedAt: string | null
    createdAt: string
    createdBy: string | null
    description: string | null
    dueAt: string | null
    id: string
    ownerLabel: string | null
    ownerUserId: string | null
    position: number
    priority: 'low' | 'medium' | 'high' | 'urgent'
    status: 'open' | 'in_progress' | 'done' | 'cancelled'
    title: string
    updatedAt: string
}

export interface InboxIncidentPostmortemActionDeleteRequest {
    params: {
        actionId: string
        incidentId: string
    }
}

export type InboxIncidentPostmortemActionDeleteResponse = {
    deleted: boolean
}

export interface InboxIncidentPostmortemActionUpdateRequest {
    params: {
        actionId: string
        incidentId: string
    }
    body?: {
        description?: string
        dueAt?: string | null
        ownerLabel?: string | null
        ownerUserId?: string | null
        position?: number
        priority?: 'low' | 'medium' | 'high' | 'urgent'
        status?: 'open' | 'in_progress' | 'done' | 'cancelled'
        title?: string
    }
}

export type InboxIncidentPostmortemActionUpdateResponse = {
    completedAt: string | null
    createdAt: string
    createdBy: string | null
    description: string | null
    dueAt: string | null
    id: string
    ownerLabel: string | null
    ownerUserId: string | null
    position: number
    priority: 'low' | 'medium' | 'high' | 'urgent'
    status: 'open' | 'in_progress' | 'done' | 'cancelled'
    title: string
    updatedAt: string
}

export interface InboxIncidentPostmortemApproveRequest {
    params: {
        incidentId: string
    }
}

export type InboxIncidentPostmortemApproveResponse = {
    actions: {
        completedAt: string | null
        createdAt: string
        createdBy: string | null
        description: string | null
        dueAt: string | null
        id: string
        ownerLabel: string | null
        ownerUserId: string | null
        position: number
        priority: 'low' | 'medium' | 'high' | 'urgent'
        status: 'open' | 'in_progress' | 'done' | 'cancelled'
        title: string
        updatedAt: string
    }[]
    approvedAt: string | null
    approvedBy: string | null
    contributingFactors: string[]
    createdAt: string
    createdBy: string | null
    detection: string
    id: string
    impact: string
    incidentId: string
    lessons: string[]
    publishedAt: string | null
    resourceKey: string
    rootCause: string
    rowVersion: number
    status: 'draft' | 'in_review' | 'approved' | 'published'
    summary: string
    timeline: {
        at: string
        label: string
    }[]
    title: string
    updatedAt: string
    updatedBy: string | null
}

export interface InboxIncidentPostmortemCreateRequest {
    params: {
        incidentId: string
    }
    body?: {
        contributingFactors?: string[]
        detection?: string
        impact?: string
        lessons?: string[]
        rootCause?: string
        summary?: string
        timeline?: {
            at: string
            label: string
        }[]
        title?: string
    }
}

export type InboxIncidentPostmortemCreateResponse = {
    actions: {
        completedAt: string | null
        createdAt: string
        createdBy: string | null
        description: string | null
        dueAt: string | null
        id: string
        ownerLabel: string | null
        ownerUserId: string | null
        position: number
        priority: 'low' | 'medium' | 'high' | 'urgent'
        status: 'open' | 'in_progress' | 'done' | 'cancelled'
        title: string
        updatedAt: string
    }[]
    approvedAt: string | null
    approvedBy: string | null
    contributingFactors: string[]
    createdAt: string
    createdBy: string | null
    detection: string
    id: string
    impact: string
    incidentId: string
    lessons: string[]
    publishedAt: string | null
    resourceKey: string
    rootCause: string
    rowVersion: number
    status: 'draft' | 'in_review' | 'approved' | 'published'
    summary: string
    timeline: {
        at: string
        label: string
    }[]
    title: string
    updatedAt: string
    updatedBy: string | null
}

export interface InboxIncidentPostmortemGetRequest {
    params: {
        incidentId: string
    }
}

export type InboxIncidentPostmortemGetResponse = {
    actions: {
        completedAt: string | null
        createdAt: string
        createdBy: string | null
        description: string | null
        dueAt: string | null
        id: string
        ownerLabel: string | null
        ownerUserId: string | null
        position: number
        priority: 'low' | 'medium' | 'high' | 'urgent'
        status: 'open' | 'in_progress' | 'done' | 'cancelled'
        title: string
        updatedAt: string
    }[]
    approvedAt: string | null
    approvedBy: string | null
    contributingFactors: string[]
    createdAt: string
    createdBy: string | null
    detection: string
    id: string
    impact: string
    incidentId: string
    lessons: string[]
    publishedAt: string | null
    resourceKey: string
    rootCause: string
    rowVersion: number
    status: 'draft' | 'in_review' | 'approved' | 'published'
    summary: string
    timeline: {
        at: string
        label: string
    }[]
    title: string
    updatedAt: string
    updatedBy: string | null
} | null

export interface InboxIncidentPostmortemPublishRequest {
    params: {
        incidentId: string
    }
}

export type InboxIncidentPostmortemPublishResponse = {
    actions: {
        completedAt: string | null
        createdAt: string
        createdBy: string | null
        description: string | null
        dueAt: string | null
        id: string
        ownerLabel: string | null
        ownerUserId: string | null
        position: number
        priority: 'low' | 'medium' | 'high' | 'urgent'
        status: 'open' | 'in_progress' | 'done' | 'cancelled'
        title: string
        updatedAt: string
    }[]
    approvedAt: string | null
    approvedBy: string | null
    contributingFactors: string[]
    createdAt: string
    createdBy: string | null
    detection: string
    id: string
    impact: string
    incidentId: string
    lessons: string[]
    publishedAt: string | null
    resourceKey: string
    rootCause: string
    rowVersion: number
    status: 'draft' | 'in_review' | 'approved' | 'published'
    summary: string
    timeline: {
        at: string
        label: string
    }[]
    title: string
    updatedAt: string
    updatedBy: string | null
}

export interface InboxIncidentPostmortemUpdateRequest {
    params: {
        incidentId: string
    }
    body?: {
        contributingFactors?: string[]
        detection?: string
        expectedRowVersion?: number
        impact?: string
        lessons?: string[]
        rootCause?: string
        status?: 'draft' | 'in_review'
        summary?: string
        timeline?: {
            at: string
            label: string
        }[]
        title?: string
    }
}

export type InboxIncidentPostmortemUpdateResponse = {
    actions: {
        completedAt: string | null
        createdAt: string
        createdBy: string | null
        description: string | null
        dueAt: string | null
        id: string
        ownerLabel: string | null
        ownerUserId: string | null
        position: number
        priority: 'low' | 'medium' | 'high' | 'urgent'
        status: 'open' | 'in_progress' | 'done' | 'cancelled'
        title: string
        updatedAt: string
    }[]
    approvedAt: string | null
    approvedBy: string | null
    contributingFactors: string[]
    createdAt: string
    createdBy: string | null
    detection: string
    id: string
    impact: string
    incidentId: string
    lessons: string[]
    publishedAt: string | null
    resourceKey: string
    rootCause: string
    rowVersion: number
    status: 'draft' | 'in_review' | 'approved' | 'published'
    summary: string
    timeline: {
        at: string
        label: string
    }[]
    title: string
    updatedAt: string
    updatedBy: string | null
}

export interface InboxIncidentVerifyRequest {
    params: {
        incidentId: string
    }
}

export type InboxIncidentVerifyResponse = {
    checkedAt: string
    reason: string
    replicas: {
        running: number
        total: number
    } | null
    url: {
        error: string | null
        ok: boolean
        refused: boolean
        statusCode: number | null
        url: string | null
    } | null
    verified: boolean
}

export interface InboxListRequest {
    query?: {
        state?: 'open' | 'snoozed' | 'dismissed'
    }
}

export type InboxListResponse = {
    generatedAt: string
    items: {
        approvalId: string | null
        createdAt: string
        detail: string
        fingerprint: string
        href: string
        id: string
        kind:
            | 'approval'
            | 'admission'
            | 'deployment'
            | 'node'
            | 'edge'
            | 'mesh'
            | 'incident'
            | 'access_review'
            | 'delivery_failure'
            | 'service'
            | 'watch'
        owner: {
            capability: string
        }
        quietable: boolean
        seenAt: string | null
        severity: 'blocking' | 'action'
        snoozedUntil: string | null
        title: string
        to: string
    }[]
    notChecked: (
        | 'approvals'
        | 'admissions'
        | 'services'
        | 'deployments'
        | 'nodes'
        | 'ingress'
        | 'incidents'
        | 'access_reviews'
        | 'deliveries'
        | 'attention'
    )[]
    notCheckedDetails?: {
        latencyMs?: number
        reason: string
        source:
            | 'approvals'
            | 'admissions'
            | 'services'
            | 'deployments'
            | 'nodes'
            | 'ingress'
            | 'incidents'
            | 'access_reviews'
            | 'deliveries'
            | 'attention'
        timedOut?: boolean
    }[]
}

export interface InboxMarkSeenRequest {
    body: Record<string, never>
}

export type InboxMarkSeenResponse = {
    seenAt: string
}

export interface InboxRestoreRequest {
    body: {
        fingerprint: string
    }
}

export type InboxRestoreResponse = {
    ok: boolean
}

export interface InboxSnoozeRequest {
    body: {
        fingerprint: string
        until: string
    }
}

export type InboxSnoozeResponse = {
    ok: boolean
}

export interface IngressChainsCreateRequest {
    body: {
        description?: string | null
        enabled?: boolean
        entries?: {
            definitionId: string
            enabled?: boolean
            overrides?: Record<string, unknown>
        }[]
        groupId?: string | null
        name: string
        scopeKind?: 'global' | 'group' | 'service'
        serviceId?: string | null
    }
}

export type IngressChainsCreateResponse = {
    createdAt: string
    description: string | null
    enabled: boolean
    entries: {
        definitionId: string
        enabled: boolean
        id: string
        overrides: Record<string, unknown>
        position: number
    }[]
    groupId: string | null
    id: string
    name: string
    owner: 'operator' | 'generated'
    rowVersion: number
    scopeKind: 'global' | 'group' | 'service'
    serviceId: string | null
    updatedAt: string
}

export interface IngressChainsGetRequest {
    params: {
        id: string
    }
}

export type IngressChainsGetResponse = {
    createdAt: string
    description: string | null
    enabled: boolean
    entries: {
        definitionId: string
        enabled: boolean
        id: string
        overrides: Record<string, unknown>
        position: number
    }[]
    groupId: string | null
    id: string
    name: string
    owner: 'operator' | 'generated'
    rowVersion: number
    scopeKind: 'global' | 'group' | 'service'
    serviceId: string | null
    updatedAt: string
}

export type IngressChainsListResponse = {
    items: {
        createdAt: string
        description: string | null
        enabled: boolean
        entries: {
            definitionId: string
            enabled: boolean
            id: string
            overrides: Record<string, unknown>
            position: number
        }[]
        groupId: string | null
        id: string
        name: string
        owner: 'operator' | 'generated'
        rowVersion: number
        scopeKind: 'global' | 'group' | 'service'
        serviceId: string | null
        updatedAt: string
    }[]
}

export interface IngressChainsPreviewRequest {
    params: {
        id: string
    }
    body: {
        envKind: string
        groupId?: string | null
        serviceId?: string | null
    }
}

export type IngressChainsPreviewResponse = {
    issues: {
        code: 'unknown-kind' | 'disabled' | 'invalid'
        definitionId: string
        message: string
        name: string
    }[]
    items: {
        definitionId: string
        enabled: boolean
        issues: {
            message: string
            path: string
        }[]
        kind: string
        name: string
        position: number
        rendered: Record<string, unknown> | null
    }[]
}

export interface IngressChainsRemoveRequest {
    params: {
        id: string
    }
}

export type IngressChainsRemoveResponse = {
    success: boolean
}

export interface IngressChainsUpdateRequest {
    params: {
        id: string
    }
    body: {
        description?: string | null
        enabled?: boolean
        entries?: {
            definitionId: string
            enabled?: boolean
            overrides?: Record<string, unknown>
        }[]
        name?: string
        rowVersion: number
    }
}

export type IngressChainsUpdateResponse = {
    createdAt: string
    description: string | null
    enabled: boolean
    entries: {
        definitionId: string
        enabled: boolean
        id: string
        overrides: Record<string, unknown>
        position: number
    }[]
    groupId: string | null
    id: string
    name: string
    owner: 'operator' | 'generated'
    rowVersion: number
    scopeKind: 'global' | 'group' | 'service'
    serviceId: string | null
    updatedAt: string
}

export interface IngressCompiledRequest {
    query: {
        envKind: string
    }
}

export type IngressCompiledResponse = {
    content: Record<string, unknown>
    envKind: string
    hash: string
    snapshotId: string
}

export interface IngressCreateRequest {
    body: {
        config?: Record<string, unknown>
        description?: string | null
        enabled?: boolean
        groupId?: string | null
        kind: string
        name: string
        scopeKind?: 'global' | 'group' | 'service'
        serviceId?: string | null
    }
}

export type IngressCreateResponse = {
    config: Record<string, unknown>
    createdAt: string
    description: string | null
    enabled: boolean
    groupId: string | null
    id: string
    kind: string
    kindVersion: number
    name: string
    owner: 'operator' | 'generated'
    rowVersion: number
    scopeKind: 'global' | 'group' | 'service'
    serviceId: string | null
    updatedAt: string
}

export interface IngressDeleteValueRequest {
    params: {
        id: string
        valueId: string
    }
}

export type IngressDeleteValueResponse = {
    success: boolean
}

export interface IngressGetRequest {
    params: {
        id: string
    }
}

export type IngressGetResponse = {
    config: Record<string, unknown>
    createdAt: string
    description: string | null
    enabled: boolean
    groupId: string | null
    id: string
    kind: string
    kindVersion: number
    name: string
    owner: 'operator' | 'generated'
    rowVersion: number
    scopeKind: 'global' | 'group' | 'service'
    serviceId: string | null
    updatedAt: string
}

export type IngressKindsResponse = {
    kinds: {
        configSchema: Record<string, unknown>
        id: string
        label: string
        phase: 'request' | 'response' | 'auth' | 'routing'
        requirements?: {
            tls?: boolean
            traefikMin?: string
        }
        secret: boolean
        traefikKey: string
    }[]
}

export type IngressListResponse = {
    items: {
        config: Record<string, unknown>
        createdAt: string
        description: string | null
        enabled: boolean
        groupId: string | null
        id: string
        kind: string
        kindVersion: number
        name: string
        owner: 'operator' | 'generated'
        rowVersion: number
        scopeKind: 'global' | 'group' | 'service'
        serviceId: string | null
        updatedAt: string
    }[]
}

export interface IngressPreviewRequest {
    body: {
        definitionIds?: string[]
        envKind: string
        groupId?: string | null
        serviceId?: string | null
    }
}

export type IngressPreviewResponse = {
    issues: {
        code: 'unknown-kind' | 'disabled' | 'invalid'
        definitionId: string
        message: string
        name: string
    }[]
    items: {
        config: Record<string, unknown>
        definitionId: string
        enabled: boolean
        enforced: string[]
        issues: {
            message: string
            path: string
        }[]
        kind: string
        name: string
        rendered: Record<string, unknown> | null
        sources: Record<string, string>
        suppressed: {
            by: string
            key: string
            valueId: string
        }[]
    }[]
}

export interface IngressPublishRequest {
    body: {
        envKind: string
        lane?: string
        reason: string
    }
}

export type IngressPublishResponse = {
    createdAt: string
    envKind: string
    hash: string
    noop: boolean
    snapshotId: string
}

export interface IngressRemoveRequest {
    params: {
        id: string
    }
}

export type IngressRemoveResponse = {
    success: boolean
}

export interface IngressRollbackRequest {
    body: {
        reason: string
        snapshotId: string
    }
}

export type IngressRollbackResponse = {
    createdAt: string
    envKind: string
    hash: string
    noop: boolean
    snapshotId: string
}

export interface IngressRoutesCreateRequest {
    body: {
        chains?: string[]
        enabled?: boolean
        externalUrl?: string | null
        matcher: {
            headers?: Record<string, string>
            hosts: string[]
            methods?: (
                'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
            )[]
            pathPrefix?: string | null
        }
        name: string
        port?: number | null
        priority?: number | null
        protocol?: 'http' | 'https' | 'udp'
        serviceId: string
        split?: {
            backends: {
                port: number
                serviceId: string
                weight: number
            }[]
        } | null
        tls?: 'inherit' | 'acme' | 'edge' | 'none'
        visibility?: 'private' | 'public'
    }
}

export type IngressRoutesCreateResponse = {
    chains: string[]
    createdAt: string
    enabled: boolean
    externalUrl: string | null
    id: string
    matcher: {
        headers: Record<string, string>
        hosts: string[]
        methods: (
            'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
        )[]
        pathPrefix: string | null
    }
    name: string
    owner: 'operator' | 'generated'
    port: number | null
    priority: number | null
    protocol: 'http' | 'https' | 'udp'
    rowVersion: number
    serviceId: string
    serviceName: string
    source: 'platform' | 'mapping' | 'deploy' | 'preview'
    sourceRef: string | null
    split: {
        backends: {
            port: number
            serviceId: string
            weight: number
        }[]
    } | null
    tls: 'inherit' | 'acme' | 'edge' | 'none'
    updatedAt: string
    visibility: 'private' | 'public'
}

export interface IngressRoutesGetRequest {
    params: {
        id: string
    }
}

export type IngressRoutesGetResponse = {
    chains: string[]
    createdAt: string
    enabled: boolean
    externalUrl: string | null
    id: string
    matcher: {
        headers: Record<string, string>
        hosts: string[]
        methods: (
            'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
        )[]
        pathPrefix: string | null
    }
    name: string
    owner: 'operator' | 'generated'
    port: number | null
    priority: number | null
    protocol: 'http' | 'https' | 'udp'
    rowVersion: number
    serviceId: string
    serviceName: string
    source: 'platform' | 'mapping' | 'deploy' | 'preview'
    sourceRef: string | null
    split: {
        backends: {
            port: number
            serviceId: string
            weight: number
        }[]
    } | null
    tls: 'inherit' | 'acme' | 'edge' | 'none'
    updatedAt: string
    visibility: 'private' | 'public'
}

export type IngressRoutesListResponse = {
    items: {
        chains: string[]
        createdAt: string
        enabled: boolean
        externalUrl: string | null
        id: string
        matcher: {
            headers: Record<string, string>
            hosts: string[]
            methods: (
                'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
            )[]
            pathPrefix: string | null
        }
        name: string
        owner: 'operator' | 'generated'
        port: number | null
        priority: number | null
        protocol: 'http' | 'https' | 'udp'
        rowVersion: number
        serviceId: string
        serviceName: string
        source: 'platform' | 'mapping' | 'deploy' | 'preview'
        sourceRef: string | null
        split: {
            backends: {
                port: number
                serviceId: string
                weight: number
            }[]
        } | null
        tls: 'inherit' | 'acme' | 'edge' | 'none'
        updatedAt: string
        visibility: 'private' | 'public'
    }[]
}

export interface IngressRoutesRemoveRequest {
    params: {
        id: string
    }
}

export type IngressRoutesRemoveResponse = {
    success: boolean
}

export interface IngressRoutesUpdateRequest {
    params: {
        id: string
    }
    body: {
        chains?: string[]
        enabled?: boolean
        externalUrl?: string | null
        matcher?: {
            headers?: Record<string, string>
            hosts: string[]
            methods?: (
                'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
            )[]
            pathPrefix?: string | null
        }
        name?: string
        port?: number | null
        priority?: number | null
        protocol?: 'http' | 'https'
        rowVersion: number
        split?: {
            backends: {
                port: number
                serviceId: string
                weight: number
            }[]
        } | null
        tls?: 'inherit' | 'acme' | 'edge' | 'none'
        visibility?: 'private' | 'public'
    }
}

export type IngressRoutesUpdateResponse = {
    chains: string[]
    createdAt: string
    enabled: boolean
    externalUrl: string | null
    id: string
    matcher: {
        headers: Record<string, string>
        hosts: string[]
        methods: (
            'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
        )[]
        pathPrefix: string | null
    }
    name: string
    owner: 'operator' | 'generated'
    port: number | null
    priority: number | null
    protocol: 'http' | 'https' | 'udp'
    rowVersion: number
    serviceId: string
    serviceName: string
    source: 'platform' | 'mapping' | 'deploy' | 'preview'
    sourceRef: string | null
    split: {
        backends: {
            port: number
            serviceId: string
            weight: number
        }[]
    } | null
    tls: 'inherit' | 'acme' | 'edge' | 'none'
    updatedAt: string
    visibility: 'private' | 'public'
}

export interface IngressSnapshotsRequest {
    query?: {
        envKind?: string
        limit?: number
    }
}

export type IngressSnapshotsResponse = {
    items: {
        active: boolean
        actor: string | null
        createdAt: string
        envKind: string
        hash: string
        id: string
        reason: string
        restoredFrom: string | null
        source: 'publish' | 'rollback' | 'backfill'
    }[]
}

export interface IngressUpdateRequest {
    params: {
        id: string
    }
    body: {
        config?: Record<string, unknown>
        description?: string | null
        enabled?: boolean
        name?: string
        rowVersion: number
    }
}

export type IngressUpdateResponse = {
    config: Record<string, unknown>
    createdAt: string
    description: string | null
    enabled: boolean
    groupId: string | null
    id: string
    kind: string
    kindVersion: number
    name: string
    owner: 'operator' | 'generated'
    rowVersion: number
    scopeKind: 'global' | 'group' | 'service'
    serviceId: string | null
    updatedAt: string
}

export interface IngressUpsertValueRequest {
    params: {
        id: string
    }
    body: {
        config: Record<string, unknown>
        enforced?: boolean
        envKind?: string | null
        groupId?: string | null
        scopeKind?: 'global' | 'group' | 'service'
        serviceId?: string | null
    }
}

export type IngressUpsertValueResponse = {
    config: Record<string, unknown>
    createdAt: string
    definitionId: string
    enforced: boolean
    envKind: string | null
    groupId: string | null
    id: string
    scopeKind: 'global' | 'group' | 'service'
    serviceId: string | null
    updatedAt: string
}

export interface IngressValuesRequest {
    params: {
        id: string
    }
}

export type IngressValuesResponse = {
    items: {
        config: Record<string, unknown>
        createdAt: string
        definitionId: string
        enforced: boolean
        envKind: string | null
        groupId: string | null
        id: string
        scopeKind: 'global' | 'group' | 'service'
        serviceId: string | null
        updatedAt: string
    }[]
}

export interface IntegrationsBitbucketAccountCreateRequest {
    body: {
        accessToken: string
        authType?: 'app_password' | 'access_token'
        isActive?: boolean
        name: string
        username?: string
        webhookSecret?: string
        workspace: string
    }
}

export type IntegrationsBitbucketAccountCreateResponse = {
    authType: 'app_password' | 'access_token'
    createdAt: string
    id: string
    isActive: boolean
    lastDelivery: {
        deliveryId: string
        event: string
        receivedAt: string
    } | null
    lastPreviewUrl: string | null
    name: string
    status: 'ready' | 'webhook_missing' | 'disabled'
    updatedAt: string
    username: string | null
    webhookConfigured: boolean
    webhookUrl: string | null
    workspace: string
}

export interface IntegrationsBitbucketAccountDeleteRequest {
    params: {
        id: string
    }
}

export type IntegrationsBitbucketAccountDeleteResponse = {
    id: string
}

export interface IntegrationsBitbucketAccountUpdateRequest {
    params: {
        id: string
    }
    body?: {
        accessToken?: string
        authType?: 'app_password' | 'access_token'
        isActive?: boolean
        name?: string
        username?: string | null
        webhookSecret?: string | null
        workspace?: string
    }
}

export type IntegrationsBitbucketAccountUpdateResponse = {
    authType: 'app_password' | 'access_token'
    createdAt: string
    id: string
    isActive: boolean
    lastDelivery: {
        deliveryId: string
        event: string
        receivedAt: string
    } | null
    lastPreviewUrl: string | null
    name: string
    status: 'ready' | 'webhook_missing' | 'disabled'
    updatedAt: string
    username: string | null
    webhookConfigured: boolean
    webhookUrl: string | null
    workspace: string
}

export interface IntegrationsBitbucketBranchesRequest {
    params: {
        repo: string
        workspace: string
    }
    query?: {
        accountId?: string
        limit?: number
        page?: number
    }
}

export type IntegrationsBitbucketBranchesResponse = {
    accountId: string
    branches: {
        isDefault: boolean
        name: string
        sha: string
    }[]
    limit: number
    nextPage: number | null
    page: number
    repo: string
    truncated: boolean
    workspace: string
}

export interface IntegrationsBitbucketReposRequest {
    query?: {
        accountId?: string
        limit?: number
        page?: number
        workspace?: string
    }
}

export type IntegrationsBitbucketReposResponse = {
    accountId: string
    limit: number
    nextPage: number | null
    page: number
    repos: {
        cloneUrl: string
        defaultBranch: string
        description: string | null
        fullName: string
        htmlUrl: string
        language: string | null
        name: string
        private: boolean
        slug: string
        updatedAt: string
        uuid: string
        workspace: string
    }[]
    truncated: boolean
    workspace: string
}

export interface IntegrationsBitbucketTagsRequest {
    params: {
        repo: string
        workspace: string
    }
    query?: {
        accountId?: string
        limit?: number
        page?: number
    }
}

export type IntegrationsBitbucketTagsResponse = {
    accountId: string
    limit: number
    nextPage: number | null
    page: number
    repo: string
    tags: {
        name: string
        sha: string
    }[]
    truncated: boolean
    workspace: string
}

export interface IntegrationsBitbucketWorkspacesRequest {
    query?: {
        accountId?: string
        limit?: number
        page?: number
    }
}

export type IntegrationsBitbucketWorkspacesResponse = {
    accountId: string
    limit: number
    nextPage: number | null
    page: number
    truncated: boolean
    workspaces: {
        name: string
        slug: string
        uuid: string
    }[]
}

export interface IntegrationsChannelCreateRequest {
    body: {
        config?: {
            channel?: string
            from?: string
            priority?: number
            recipients?: string[]
            tag?: string
            tags?: string[]
            topic?: string
            userIds?: string[]
            username?: string
        }
        enabled?: boolean
        eventRules?: Record<
            string,
            {
                enabled: boolean
                minSeverity: 'critical' | 'warning' | 'info' | 'resolved' | null
            }
        >
        events: string[]
        kind:
            | 'slack'
            | 'discord'
            | 'webhook'
            | 'push'
            | 'email'
            | 'ntfy'
            | 'gotify'
            | 'pushover'
            | 'mattermost'
            | 'teams'
            | 'lark'
            | 'resend'
            | 'apprise'
        name: string
        recipients?: string[]
        secrets?: {
            apiKey?: string
            larkSecret?: string
            token?: string
            urls?: string[]
            userKey?: string
        }
        severityThreshold?: 'critical' | 'warning' | 'info' | 'resolved' | null
        signingSecret?: string
        url?: string
        userIds?: string[]
    }
}

export type IntegrationsChannelCreateResponse = {
    enabled: boolean
    id: string
    kind:
        | 'slack'
        | 'discord'
        | 'webhook'
        | 'push'
        | 'email'
        | 'ntfy'
        | 'gotify'
        | 'pushover'
        | 'mattermost'
        | 'teams'
        | 'lark'
        | 'resend'
        | 'apprise'
    name: string
}

export interface IntegrationsChannelDeleteRequest {
    params: {
        id: string
    }
}

export type IntegrationsChannelDeleteResponse = {
    id: string
}

export type IntegrationsChannelsResponse = {
    attempts: 'complete' | 'partial' | 'unavailable'
    channels: {
        allEvents: boolean
        changedSinceAttempt: boolean
        config: {
            channel?: string
            from?: string
            priority?: number
            recipients?: string[]
            tag?: string
            tags?: string[]
            topic?: string
            userIds?: string[]
            username?: string
        }
        configured: boolean
        createdAt: string
        enabled: boolean
        eventRules: {
            enabled: boolean
            minSeverity: 'critical' | 'warning' | 'info' | 'resolved' | null
            type: string
        }[]
        id: string
        kind:
            | 'slack'
            | 'discord'
            | 'webhook'
            | 'push'
            | 'email'
            | 'ntfy'
            | 'gotify'
            | 'pushover'
            | 'mattermost'
            | 'teams'
            | 'lark'
            | 'resend'
            | 'apprise'
        lastAttempt: {
            at: string
            attempts: number
            error: string | null
            kind: 'alert' | 'test' | 'suppressed'
            status: 'delivered' | 'failed' | 'suppressed'
            statusCode: number | null
        } | null
        maskedTarget: string | null
        name: string
        notConfiguredReason: string | null
        receives: string[]
        severityThreshold: 'critical' | 'warning' | 'info' | 'resolved' | null
        unknownEventTypes: string[]
        updatedAt: string
    }[]
    events: {
        description: string
        label: string
        switchable: boolean
        type: string
    }[]
    generatedAt: string
    notChecked: ('channels' | 'attempts')[]
}

export interface IntegrationsChannelTestRequest {
    params: {
        id: string
    }
}

export type IntegrationsChannelTestResponse = {
    at: string
    delivered: boolean
    error: string | null
    statusCode: number | null
}

export interface IntegrationsChannelUpdateRequest {
    params: {
        id: string
    }
    body?: {
        config?: {
            channel?: string
            from?: string
            priority?: number
            recipients?: string[]
            tag?: string
            tags?: string[]
            topic?: string
            userIds?: string[]
            username?: string
        }
        enabled?: boolean
        eventRules?: Record<
            string,
            {
                enabled: boolean
                minSeverity: 'critical' | 'warning' | 'info' | 'resolved' | null
            }
        >
        events?: string[]
        kind?:
            | 'slack'
            | 'discord'
            | 'webhook'
            | 'push'
            | 'email'
            | 'ntfy'
            | 'gotify'
            | 'pushover'
            | 'mattermost'
            | 'teams'
            | 'lark'
            | 'resend'
            | 'apprise'
        name?: string
        recipients?: string[]
        secrets?: {
            apiKey?: string
            larkSecret?: string
            token?: string
            urls?: string[]
            userKey?: string
        }
        severityThreshold?: 'critical' | 'warning' | 'info' | 'resolved' | null
        signingSecret?: string
        url?: string
        userIds?: string[]
    }
}

export type IntegrationsChannelUpdateResponse = {
    enabled: boolean
    id: string
    kind:
        | 'slack'
        | 'discord'
        | 'webhook'
        | 'push'
        | 'email'
        | 'ntfy'
        | 'gotify'
        | 'pushover'
        | 'mattermost'
        | 'teams'
        | 'lark'
        | 'resend'
        | 'apprise'
    name: string
}

export interface IntegrationsDeliveriesRequest {
    query?: {
        channelId?: string
        cursor?: string
    }
}

export type IntegrationsDeliveriesResponse = {
    deliveries: {
        attempts: number
        channelId: string
        channelName: string | null
        createdAt: string
        error: string | null
        eventLabel: string | null
        eventType: string | null
        id: string
        kind: 'alert' | 'test' | 'suppressed'
        status: 'delivered' | 'failed' | 'suppressed'
        statusCode: number | null
    }[]
    generatedAt: string
    nextCursor: string | null
}

export interface IntegrationsGiteaAccountCreateRequest {
    body: {
        accessToken: string
        name: string
        url: string
        webhookSecret?: string
    }
}

export type IntegrationsGiteaAccountCreateResponse = {
    createdAt: string
    id: string
    isActive: boolean
    lastDelivery: {
        deliveryId: string
        event: string
        receivedAt: string
    } | null
    lastPreviewUrl: string | null
    name: string
    updatedAt: string
    url: string
    username: string | null
    webhookConfigured: boolean
    webhookUrl: string | null
}

export interface IntegrationsGiteaAccountDeleteRequest {
    params: {
        id: string
    }
}

export type IntegrationsGiteaAccountDeleteResponse = {
    id: string
}

export interface IntegrationsGiteaAccountUpdateRequest {
    params: {
        id: string
    }
    body?: {
        accessToken?: string
        isActive?: boolean
        name?: string
        url?: string
        webhookSecret?: string | null
    }
}

export type IntegrationsGiteaAccountUpdateResponse = {
    createdAt: string
    id: string
    isActive: boolean
    lastDelivery: {
        deliveryId: string
        event: string
        receivedAt: string
    } | null
    lastPreviewUrl: string | null
    name: string
    updatedAt: string
    url: string
    username: string | null
    webhookConfigured: boolean
    webhookUrl: string | null
}

export interface IntegrationsGithubAppCheckRequest {
    params: {
        id: string
    }
}

export type IntegrationsGithubAppCheckResponse = {
    checked: boolean
    checkedAt: string
    id: string
    installUrl: string | null
    installed: boolean | null
    message: string | null
    reason: string | null
    repoCount: number | null
    repos: {
        defaultBranch: string
        fullName: string
        isPrivate: boolean
    }[]
}

export interface IntegrationsGithubAppCreateRequest {
    body: {
        appId: string
        clientId: string
        clientSecret: string
        name: string
        privateKey: string
        webhookSecret: string
    }
}

export type IntegrationsGithubAppCreateResponse = {
    appId: string | null
    createdAt: string
    id: string
    isActive: boolean
    kind: 'app' | 'token'
    name: string
    updatedAt: string
}

export interface IntegrationsGithubAppDeleteRequest {
    params: {
        id: string
    }
}

export type IntegrationsGithubAppDeleteResponse = {
    id: string
}

export interface IntegrationsGithubAppUpdateRequest {
    params: {
        id: string
    }
    body?: {
        clientId?: string
        clientSecret?: string
        name?: string
        privateKey?: string
        webhookSecret?: string
    }
}

export type IntegrationsGithubAppUpdateResponse = {
    appId: string | null
    createdAt: string
    id: string
    isActive: boolean
    kind: 'app' | 'token'
    name: string
    updatedAt: string
}

export interface IntegrationsGithubBranchesRequest {
    params: {
        id: string
        owner: string
        repo: string
    }
}

export type IntegrationsGithubBranchesResponse = {
    branches: {
        name: string
        protected: boolean
        sha: string
    }[]
    id: string
    owner: string
    repo: string
}

export interface IntegrationsGithubDetectRequest {
    params: {
        id: string
        owner: string
        repo: string
    }
    query?: {
        composeFile?: string
        ref?: string
    }
}

export type IntegrationsGithubDetectResponse = {
    defaultBuilder: string | null
    detected: {
        builderId: string
        confidence: number
        config?: {
            buildCommand?: string
            buildContext?: string
            composeCandidates?: {
                kind: string
                path: string
                serviceCount?: number
            }[]
            composeFile?: string
            composeServices?: {
                build?: {
                    args?: Record<string, string>
                    context?: string
                    dockerfile?: string
                }
                command?: string
                dependsOn?: string[]
                entrypoint?: string
                environment?: Record<string, string>
                healthCheck?: {
                    interval?: number
                    retries?: number
                    startPeriod?: number
                    test?: string[]
                    timeout?: number
                }
                image: string
                labels?: Record<string, string>
                name: string
                networks?: string[]
                ports?: number[]
                replicas?: number
                resources?: {
                    cpus?: number
                    memory?: string
                }
                restart?: string
                secrets?: string[]
                volumes?: string[]
            }[]
            dockerfilePath?: string
            framework?: string
            indexFile?: string
            installCommand?: string
            language?: string
            nodeVersion?: string
            outputDir?: string
            packageManager?: string
            ports?: number[]
            rootPath?: string
            startCommand?: string
        } & Record<string, unknown>
        description: string
        name: string
    }[]
    id: string
    owner: string
    ref: string | null
    repo: string
}

export interface IntegrationsGithubInstallFinishRequest {
    body: {
        appName: string
        installationId: string
        state: string
    }
}

export type IntegrationsGithubInstallFinishResponse = {
    appName: string
    installationId: string
}

export interface IntegrationsGithubManifestFinishRequest {
    body: {
        code: string
        state: string
    }
}

export type IntegrationsGithubManifestFinishResponse = {
    app: {
        appId: string | null
        createdAt: string
        id: string
        isActive: boolean
        kind: 'app' | 'token'
        name: string
        updatedAt: string
    }
    htmlUrl: string | null
    installUrl: string | null
}

export interface IntegrationsGithubManifestStartRequest {
    body: {
        redirectUrl: string
    }
}

export type IntegrationsGithubManifestStartResponse = {
    appName: string
    manifest: string
    publicUrl: string | null
    target: string
}

export interface IntegrationsGithubReposRequest {
    params: {
        id: string
    }
}

export type IntegrationsGithubReposResponse = {
    id: string
    message: string | null
    repos: {
        defaultBranch: string
        description: string | null
        fullName: string
        htmlUrl: string
        id: number
        language: string | null
        name: string
        owner: string
        private: boolean
        updatedAt: string
    }[]
    truncated: boolean
}

export interface IntegrationsGithubTokenCreateRequest {
    body: {
        name: string
        token: string
    }
}

export type IntegrationsGithubTokenCreateResponse = {
    appId: string | null
    createdAt: string
    id: string
    isActive: boolean
    kind: 'app' | 'token'
    name: string
    updatedAt: string
}

export interface IntegrationsGitlabAccountCreateRequest {
    body: {
        accessToken: string
        name: string
        url: string
        webhookSecret?: string
    }
}

export type IntegrationsGitlabAccountCreateResponse = {
    createdAt: string
    id: string
    isActive: boolean
    lastDelivery: {
        deliveryId: string
        event: string
        receivedAt: string
    } | null
    lastPreviewUrl: string | null
    name: string
    updatedAt: string
    url: string
    webhookConfigured: boolean
    webhookUrl: string | null
}

export interface IntegrationsGitlabAccountDeleteRequest {
    params: {
        id: string
    }
}

export type IntegrationsGitlabAccountDeleteResponse = {
    id: string
}

export interface IntegrationsGitlabAccountUpdateRequest {
    params: {
        id: string
    }
    body?: {
        accessToken?: string
        name?: string
        url?: string
        webhookSecret?: string | null
    }
}

export type IntegrationsGitlabAccountUpdateResponse = {
    createdAt: string
    id: string
    isActive: boolean
    lastDelivery: {
        deliveryId: string
        event: string
        receivedAt: string
    } | null
    lastPreviewUrl: string | null
    name: string
    updatedAt: string
    url: string
    webhookConfigured: boolean
    webhookUrl: string | null
}

export interface IntegrationsGitProvidersGetRequest {
    params: {
        id: string
    }
}

export type IntegrationsGitProvidersGetResponse = {
    denied: ('github' | 'gitlab' | 'gitea')[]
    generatedAt: string
    giteaAccount: {
        createdAt: string
        id: string
        isActive: boolean
        lastDelivery: {
            deliveryId: string
            event: string
            receivedAt: string
        } | null
        lastPreviewUrl: string | null
        name: string
        updatedAt: string
        url: string
        username: string | null
        webhookConfigured: boolean
        webhookUrl: string | null
    } | null
    githubApp: {
        appId: string | null
        createdAt: string
        id: string
        isActive: boolean
        kind: 'app' | 'token'
        name: string
        updatedAt: string
    } | null
    gitlabAccount: {
        createdAt: string
        id: string
        isActive: boolean
        lastDelivery: {
            deliveryId: string
            event: string
            receivedAt: string
        } | null
        lastPreviewUrl: string | null
        name: string
        updatedAt: string
        url: string
        webhookConfigured: boolean
        webhookUrl: string | null
    } | null
    notChecked: ('github' | 'gitlab' | 'gitea')[]
}

export type IntegrationsGitProvidersListResponse = {
    bitbucketAccounts?: {
        authType: 'app_password' | 'access_token'
        createdAt: string
        id: string
        isActive: boolean
        lastDelivery: {
            deliveryId: string
            event: string
            receivedAt: string
        } | null
        lastPreviewUrl: string | null
        name: string
        status: 'ready' | 'webhook_missing' | 'disabled'
        updatedAt: string
        username: string | null
        webhookConfigured: boolean
        webhookUrl: string | null
        workspace: string
    }[]
    denied: ('github' | 'gitlab' | 'gitea' | 'bitbucket')[]
    generatedAt: string
    giteaAccounts: {
        createdAt: string
        id: string
        isActive: boolean
        lastDelivery: {
            deliveryId: string
            event: string
            receivedAt: string
        } | null
        lastPreviewUrl: string | null
        name: string
        updatedAt: string
        url: string
        username: string | null
        webhookConfigured: boolean
        webhookUrl: string | null
    }[]
    githubApps: {
        appId: string | null
        createdAt: string
        id: string
        isActive: boolean
        kind: 'app' | 'token'
        name: string
        updatedAt: string
    }[]
    gitlabAccounts: {
        createdAt: string
        id: string
        isActive: boolean
        lastDelivery: {
            deliveryId: string
            event: string
            receivedAt: string
        } | null
        lastPreviewUrl: string | null
        name: string
        updatedAt: string
        url: string
        webhookConfigured: boolean
        webhookUrl: string | null
    }[]
    notChecked: ('github' | 'gitlab' | 'gitea' | 'bitbucket')[]
}

export type IntegrationsPushResponse = {
    configured: boolean | null
    devices: {
        createdAt: string
        endpoint: string
        id: string
        isActive: boolean
        lastUsedAt: string | null
        name: string | null
        userAgent: string | null
    }[]
    generatedAt: string
    notChecked: ('key' | 'devices')[]
    publicKey: string | null
}

export interface IntegrationsPushSubscribeRequest {
    body: {
        auth: string
        deviceName?: string
        endpoint: string
        p256dh: string
        userAgent?: string
    }
}

export type IntegrationsPushSubscribeResponse = {
    deviceName: string | null
    id: string
}

export interface IntegrationsPushTestRequest {
    body: Record<string, never>
}

export type IntegrationsPushTestResponse = {
    configured: boolean
    failed: number
    reason: string | null
    sent: number
    total: number
}

export interface IntegrationsPushUnsubscribeRequest {
    body: {
        endpoint: string
    }
}

export type IntegrationsPushUnsubscribeResponse = {
    removed: boolean
}

export type IntegrationsWebhooksResponse = {
    generatedAt: string
    githubApps: {
        id: string
        isActive: boolean
        name: string
    }[]
    inbound: {
        checkedAt: string
        error: string | null
        latencyMs: number | null
        localUrl: string
        publicUrl: string | null
        reachable: boolean
        url: string | null
    } | null
    notChecked: ('inbound' | 'outbound' | 'githubApps')[]
    outbound: {
        channelId: string
        enabled: boolean
        maskedTarget: string | null
        name: string
    }[]
}

export interface KubernetesCreateRequest {
    body: {
        apiUrl: string
        authMode?: 'token' | 'service-account'
        caCert?: string
        defaultCluster?: boolean
        gatewayName?: string
        gatewayNamespace?: string
        ingressClass?: string
        name: string
        namespace?: string
        routeBaseUrl?: string
        storageClass?: string
        token?: string
    }
}

export type KubernetesCreateResponse = {
    apiUrl: string
    authMode: 'token' | 'service-account'
    createdAt: string
    defaultCluster: boolean
    gatewayName: string | null
    gatewayNamespace: string | null
    hasCaCert: boolean
    hasToken: boolean
    id: string
    ingressClass: string | null
    lastCheckedAt: string | null
    lastError: string | null
    name: string
    namespace: string
    routeBaseUrl: string | null
    status: 'pending' | 'ready' | 'unreachable' | 'disabled'
    storageClass: string | null
    updatedAt: string
}

export type KubernetesListResponse = {
    apiUrl: string
    authMode: 'token' | 'service-account'
    createdAt: string
    defaultCluster: boolean
    gatewayName: string | null
    gatewayNamespace: string | null
    hasCaCert: boolean
    hasToken: boolean
    id: string
    ingressClass: string | null
    lastCheckedAt: string | null
    lastError: string | null
    name: string
    namespace: string
    routeBaseUrl: string | null
    status: 'pending' | 'ready' | 'unreachable' | 'disabled'
    storageClass: string | null
    updatedAt: string
}[]

export interface KubernetesProbeRequest {
    params: {
        clusterId: string
    }
}

export type KubernetesProbeResponse = {
    apiUrl: string
    authMode: 'token' | 'service-account'
    createdAt: string
    defaultCluster: boolean
    gatewayName: string | null
    gatewayNamespace: string | null
    hasCaCert: boolean
    hasToken: boolean
    id: string
    ingressClass: string | null
    lastCheckedAt: string | null
    lastError: string | null
    name: string
    namespace: string
    routeBaseUrl: string | null
    status: 'pending' | 'ready' | 'unreachable' | 'disabled'
    storageClass: string | null
    updatedAt: string
}

export interface KubernetesRemoveRequest {
    params: {
        clusterId: string
    }
}

export type KubernetesRemoveResponse = {
    success: boolean
}

export interface KubernetesUpdateRequest {
    params: {
        clusterId: string
    }
    body?: {
        apiUrl?: string
        authMode?: 'token' | 'service-account'
        caCert?: string
        defaultCluster?: boolean
        gatewayName?: string
        gatewayNamespace?: string
        ingressClass?: string
        name?: string
        namespace?: string
        routeBaseUrl?: string
        storageClass?: string
        token?: string
    }
}

export type KubernetesUpdateResponse = {
    apiUrl: string
    authMode: 'token' | 'service-account'
    createdAt: string
    defaultCluster: boolean
    gatewayName: string | null
    gatewayNamespace: string | null
    hasCaCert: boolean
    hasToken: boolean
    id: string
    ingressClass: string | null
    lastCheckedAt: string | null
    lastError: string | null
    name: string
    namespace: string
    routeBaseUrl: string | null
    status: 'pending' | 'ready' | 'unreachable' | 'disabled'
    storageClass: string | null
    updatedAt: string
}

export interface LogDrainsCreateRequest {
    body: {
        batchSize?: number
        enabled?: boolean
        filters?: {
            environment?: string | null
            minLevel?: 'debug' | 'info' | 'warn' | 'error'
            projectId?: string | null
            serviceId?: string | null
            textPattern?: string | null
        }
        flushIntervalMs?: number
        headers?: Record<string, string>
        kind: 'webhook' | 'loki' | 'otlp'
        name: string
        token?: string | null
        url: string
    }
}

export type LogDrainsCreateResponse = {
    batchSize: number
    createdAt: string
    enabled: boolean
    filters: {
        environment: string | null
        minLevel: 'debug' | 'info' | 'warn' | 'error'
        projectId: string | null
        serviceId: string | null
        textPattern: string | null
    }
    flushIntervalMs: number
    headerNames: string[]
    id: string
    kind: 'webhook' | 'loki' | 'otlp'
    lastDelivery: {
        attempts: number
        batchSize: number
        createdAt: string
        deliveredAt: string | null
        drainId: string
        error: string | null
        firstAttemptAt: string
        id: string
        lastAttemptAt: string
        status: 'retrying' | 'delivered' | 'failed' | 'dead-letter'
        statusCode: number | null
    } | null
    name: string
    tokenConfigured: boolean
    updatedAt: string
    url: string
}

export interface LogDrainsDeleteRequest {
    params: {
        id: string
    }
}

export type LogDrainsDeleteResponse = {
    deleted: true
}

export interface LogDrainsDeliveriesRequest {
    query?: {
        cursor?: string
        drainId?: string
        limit?: number
        status?: 'retrying' | 'delivered' | 'failed' | 'dead-letter'
    }
}

export type LogDrainsDeliveriesResponse = {
    deliveries: {
        attempts: number
        batchSize: number
        createdAt: string
        deliveredAt: string | null
        drainId: string
        error: string | null
        firstAttemptAt: string
        id: string
        lastAttemptAt: string
        status: 'retrying' | 'delivered' | 'failed' | 'dead-letter'
        statusCode: number | null
    }[]
    generatedAt: string
    nextCursor: string | null
}

export interface LogDrainsFlushRequest {
    body?: Record<string, never>
}

export type LogDrainsFlushResponse = {
    at: string
    batches: number
    queue: {
        capacity: number
        depth: number
        dropped: number
    }
}

export type LogDrainsListResponse = {
    drains: {
        batchSize: number
        createdAt: string
        enabled: boolean
        filters: {
            environment: string | null
            minLevel: 'debug' | 'info' | 'warn' | 'error'
            projectId: string | null
            serviceId: string | null
            textPattern: string | null
        }
        flushIntervalMs: number
        headerNames: string[]
        id: string
        kind: 'webhook' | 'loki' | 'otlp'
        lastDelivery: {
            attempts: number
            batchSize: number
            createdAt: string
            deliveredAt: string | null
            drainId: string
            error: string | null
            firstAttemptAt: string
            id: string
            lastAttemptAt: string
            status: 'retrying' | 'delivered' | 'failed' | 'dead-letter'
            statusCode: number | null
        } | null
        name: string
        tokenConfigured: boolean
        updatedAt: string
        url: string
    }[]
    generatedAt: string
    queue: {
        capacity: number
        depth: number
        dropped: number
    }
}

export type LogDrainsStatusResponse = {
    drains: {
        enabled: boolean
        id: string
        lastDelivery: {
            attempts: number
            batchSize: number
            createdAt: string
            deliveredAt: string | null
            drainId: string
            error: string | null
            firstAttemptAt: string
            id: string
            lastAttemptAt: string
            status: 'retrying' | 'delivered' | 'failed' | 'dead-letter'
            statusCode: number | null
        } | null
        name: string
    }[]
    generatedAt: string
    queue: {
        capacity: number
        depth: number
        dropped: number
    }
}

export interface LogDrainsTestRequest {
    params: {
        id: string
    }
}

export type LogDrainsTestResponse = {
    at: string
    delivered: boolean
    error: string | null
    statusCode: number | null
}

export interface LogDrainsUpdateRequest {
    params: {
        id: string
    }
    body?: {
        batchSize?: number
        enabled?: boolean
        filters?: {
            environment?: string | null
            minLevel?: 'debug' | 'info' | 'warn' | 'error'
            projectId?: string | null
            serviceId?: string | null
            textPattern?: string | null
        } | null
        flushIntervalMs?: number
        headers?: Record<string, string> | null
        kind?: 'webhook' | 'loki' | 'otlp'
        name?: string
        token?: string | null
        url?: string
    }
}

export type LogDrainsUpdateResponse = {
    batchSize: number
    createdAt: string
    enabled: boolean
    filters: {
        environment: string | null
        minLevel: 'debug' | 'info' | 'warn' | 'error'
        projectId: string | null
        serviceId: string | null
        textPattern: string | null
    }
    flushIntervalMs: number
    headerNames: string[]
    id: string
    kind: 'webhook' | 'loki' | 'otlp'
    lastDelivery: {
        attempts: number
        batchSize: number
        createdAt: string
        deliveredAt: string | null
        drainId: string
        error: string | null
        firstAttemptAt: string
        id: string
        lastAttemptAt: string
        status: 'retrying' | 'delivered' | 'failed' | 'dead-letter'
        statusCode: number | null
    } | null
    name: string
    tokenConfigured: boolean
    updatedAt: string
    url: string
}

export interface LogsExploreRequest {
    query?: {
        before?: string
        deploymentId?: string
        environment?: string
        levels?: ('info' | 'warn' | 'error')[]
        limit?: number
        projectId?: string
        search?: string
        serviceIds?: string[]
        since?: string
        streams?: ('stdout' | 'stderr')[]
        until?: string
    }
}

export type LogsExploreResponse = {
    denied: string[]
    deployments: {
        createdAt: string
        environment: string
        id: string
        serviceId: string
        status: string
    }[]
    generatedAt: string
    lines: {
        containerId: string
        containerName: string
        deploymentId: string | null
        environment: string | null
        id: string
        level: 'info' | 'warn' | 'error'
        message: string
        occurredAt: string
        projectId: string | null
        serviceId: string | null
        serviceName: string | null
        stream: 'stdout' | 'stderr'
    }[]
    nextCursor: string | null
    notChecked: string[]
    retentionFrom: string
    services: {
        id: string
        name: string
        projectId: string
    }[]
    truncated: boolean
}

export interface MaintenanceCreateRequest {
    body: {
        endsAt: string
        name: string
        projectId?: string | null
        reason: string
        scope: 'platform' | 'project' | 'service'
        serviceId?: string | null
        startsAt: string
    }
}

export type MaintenanceCreateResponse = {
    createdBy: string | null
    endsAt: string | null
    id: string
    name: string
    projectId: string | null
    reason: string | null
    scope: 'platform' | 'project' | 'service' | 'node'
    serviceId: string | null
    startsAt: string | null
    suppressNotifications: boolean
    suppressedCount: number
    until: string | null
}

export interface MaintenanceOverviewRequest {
    query?: {
        projectId?: string
        serviceId?: string
    }
}

export type MaintenanceOverviewResponse = {
    generatedAt: string
    suppressed: {
        count: number
        lastAt: string | null
    }
    suppressionPolicy: {
        never: string[]
        suppressible: string[]
    }
    windows: {
        createdBy: string | null
        endsAt: string | null
        id: string
        name: string
        projectId: string | null
        reason: string | null
        scope: 'platform' | 'project' | 'service' | 'node'
        serviceId: string | null
        startsAt: string | null
        suppressNotifications: boolean
        suppressedCount: number
        until: string | null
    }[]
}

export interface MeshDescribeRequest {
    body: {
        token: string
    }
}

export type MeshDescribeResponse = {
    address: string | null
    admission: {
        expiresAt: number
        issuer: string
        kind: 'node' | 'operator'
        scope: string[]
    } | null
}

export type MeshLocalResponse = {
    mesh: {
        address: string | null
        available: boolean
        health: 'healthy' | 'degraded' | 'unavailable' | null
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
        listenPort: number | null
    } | null
    meshError: string | null
    node: {
        address: string
        isSelf: boolean
        local: boolean
        nodeId: string
        version?: string
    }
    overlay: {
        address: string
        admitted: boolean
        attempts: number
        salt: number
    } | null
}

export interface MeshLookupRequest {
    body: {
        key?: string
        service: string
    }
}

export type MeshLookupResponse = {
    found: boolean
    reason: 'key-holder' | 'local-node' | 'affinity' | 'least-loaded' | null
    replica: {
        keys: string[]
        load: number
        nodeId: string
        replicaId: string
        service: string
    } | null
}

export interface MeshPeersRequest {
    query?: {
        nodeIds?: string[]
    }
}

export type MeshPeersResponse = {
    available: boolean
    error: string | null
    generatedAt: string
    health: 'healthy' | 'degraded' | 'unavailable' | null
    notChecked: 'links'[]
    peers: {
        address: string | null
        isSelf: boolean
        lastSeenAt: string | null
        latestHandshakeAt: string | null
        link: 'self' | 'direct' | 'trying' | 'relay' | 'passive' | null
        load: number | null
        local: boolean
        nodeId: string
        replicas: number
        stale: boolean
        state: 'online' | 'stale' | 'offline' | 'unknown'
        version: string | null
    }[]
    scope: {
        mode: 'all' | 'selected' | 'local'
        nodeIds: string[]
        observedAt: string
        partial: boolean
        selfNodeId: string | null
    } | null
}

export interface MeshTopologyStreamRequest {
    query?: {
        nodeIds?: string[]
    }
}

export type MeshTopologyStreamEvent =
    | {
          data: {
              available: boolean
              error: string | null
              generatedAt: string
              nodes: {
                  address: string | null
                  isSelf: boolean
                  load: number | null
                  local: boolean
                  nodeId: string
                  replicas: number
                  version: string | null
              }[]
              replicas: {
                  keys: string[]
                  load: number
                  nodeId: string
                  replicaId: string
                  service: string
              }[]
              scope?: {
                  mode: 'all' | 'selected' | 'local'
                  nodeIds: string[]
                  observedAt: string
                  partial: boolean
                  selfNodeId: string | null
              }
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface MeteringGetRequest {
    query?: {
        range?: '7d' | '30d' | '90d'
    }
}

export type MeteringGetResponse = {
    denied: ('runtime' | 'projects' | 'releases')[]
    figures: {
        cpuHours: number | null
        egressBytes: number | null
        memoryGibHours: number | null
        reclaimedBytes: number | null
        runningReplicas: number | null
        storageBytes: number | null
    }
    generatedAt: string
    groups: {
        cpuHours: number | null
        egressBytes: number | null
        environment: string
        memoryGibHours: number | null
        projectId: string
        projectName: string | null
        releases: number | null
        rollbacks: number | null
        runningReplicas: number | null
        serviceId: string
        serviceName: string | null
        storageBytes: number | null
    }[]
    notChecked: ('runtime' | 'projects' | 'releases')[]
    quotas: {
        cpuHours: number | null
        currentServices: number
        entitlements: {
            concurrency: number
            deploysPerMonth: number
            projects: number
            seats: number
            services: number
            storageBytes: number
        }
        maxCpuLimit: string | null
        maxMemoryLimit: string | null
        maxReplicasPerService: number | null
        maxServicesPerProject: number
        maxStorageBytes: number | null
        memoryGibHours: number | null
        planId: 'free' | 'starter' | 'team' | 'enterprise'
        planName: string
        projectId: string
        projectName: string
        releases: number | null
        storageBytes: number | null
        usage: {
            deploymentsThisMonth: number
            liveDeployments: number
            projects: number
            seats: number
            services: number
            storageBytes: number | null
        }
    }[]
    range: '7d' | '30d' | '90d'
    resolution: 'hour' | 'day'
    series: {
        cpu: {
            times: string[]
            values: number[]
        } | null
        egress: {
            times: string[]
            values: number[]
        } | null
        memory: {
            times: string[]
            values: number[]
        } | null
    }
}

export interface MeteringQuotaUpdateRequest {
    body: {
        maxCpuLimit?: string | null
        maxMemoryLimit?: string | null
        maxReplicasPerService?: number | null
        maxServicesPerProject?: number
        maxStorageBytes?: number | null
        planId?: 'free' | 'starter' | 'team' | 'enterprise'
        projectId: string
    }
}

export type MeteringQuotaUpdateResponse = {
    maxCpuLimit: string | null
    maxMemoryLimit: string | null
    maxReplicasPerService: number | null
    maxServicesPerProject: number
    maxStorageBytes: number | null
    planId: 'free' | 'starter' | 'team' | 'enterprise'
    projectId: string
}

export type MetricsCatalogResponse = {
    generatedAt: string
    metrics: {
        kind: 'gauge' | 'counter'
        name: string
        newestAt: string | null
        oldestAt: string | null
        seriesCount: number
    }[]
    services: {
        id: string
        name: string
    }[]
}

export interface MetricsDashboardCreateRequest {
    body: {
        description?: string | null
        isDefault?: boolean
        name: string
        panels?: {
            aggregation: 'avg' | 'min' | 'max' | 'sum'
            kind: 'line' | 'stat' | 'table'
            metric: string
            options: Record<string, unknown>
            position: number
            serviceId: string | null
            stepSeconds: number | null
            title: string
        }[]
        stepSeconds?: number
        timeRangeSeconds?: number
    }
}

export type MetricsDashboardCreateResponse = {
    createdAt: string
    createdBy: string | null
    description: string | null
    id: string
    isDefault: boolean
    name: string
    panels: {
        aggregation: 'avg' | 'min' | 'max' | 'sum'
        id: string
        kind: 'line' | 'stat' | 'table'
        metric: string
        options: Record<string, unknown>
        position: number
        serviceId: string | null
        stepSeconds: number | null
        title: string
    }[]
    stepSeconds: number
    timeRangeSeconds: number
    updatedAt: string
}

export interface MetricsDashboardDeleteRequest {
    params: {
        id: string
    }
}

export type MetricsDashboardDeleteResponse = {
    deleted: true
}

export type MetricsDashboardsResponse = {
    createdAt: string
    createdBy: string | null
    description: string | null
    id: string
    isDefault: boolean
    name: string
    panels: {
        aggregation: 'avg' | 'min' | 'max' | 'sum'
        id: string
        kind: 'line' | 'stat' | 'table'
        metric: string
        options: Record<string, unknown>
        position: number
        serviceId: string | null
        stepSeconds: number | null
        title: string
    }[]
    stepSeconds: number
    timeRangeSeconds: number
    updatedAt: string
}[]

export interface MetricsDashboardUpdateRequest {
    params: {
        id: string
    }
    body?: {
        description?: string | null
        isDefault?: boolean
        name?: string
        panels?: {
            aggregation: 'avg' | 'min' | 'max' | 'sum'
            kind: 'line' | 'stat' | 'table'
            metric: string
            options: Record<string, unknown>
            position: number
            serviceId: string | null
            stepSeconds: number | null
            title: string
        }[]
        stepSeconds?: number
        timeRangeSeconds?: number
    }
}

export type MetricsDashboardUpdateResponse = {
    createdAt: string
    createdBy: string | null
    description: string | null
    id: string
    isDefault: boolean
    name: string
    panels: {
        aggregation: 'avg' | 'min' | 'max' | 'sum'
        id: string
        kind: 'line' | 'stat' | 'table'
        metric: string
        options: Record<string, unknown>
        position: number
        serviceId: string | null
        stepSeconds: number | null
        title: string
    }[]
    stepSeconds: number
    timeRangeSeconds: number
    updatedAt: string
}

export interface MetricsSeriesRequest {
    query: {
        from: string
        metric: string
        serviceId?: string | null
        stepSeconds?: number | null
        to: string
    }
}

export type MetricsSeriesResponse = {
    aggregation: 'avg' | 'min' | 'max' | 'sum'
    coverage: 'complete' | 'partial' | 'none'
    expectedBuckets: number
    from: string
    metric: string
    points: {
        at: string
        avg: number
        max: number
        min: number
        samples: number
        sum: number
    }[]
    retentionFrom: string | null
    returnedBuckets: number
    serviceId: string | null
    source: 'raw' | 'rollup' | 'none'
    stepSeconds: number
    to: string
}

export type MetricsStoreStatusResponse = {
    configurationError: string | null
    generatedAt: string
    lastError: string | null
    lastFinishedAt: string | null
    lastStartedAt: string | null
    lastSuccessAt: string | null
    newestSampleAt: string | null
    oldestSampleAt: string | null
    rawRetentionHours: number
    rawRetentionSource: 'policy' | 'environment' | 'default'
    rollupBucketSeconds: number
    rollupRetentionDays: number
    rollupRetentionSource: 'policy' | 'environment' | 'default'
    running: boolean
    sampledContainers: number
    writtenSamples: number
}

export interface MetricsTraceGetRequest {
    params: {
        traceId: string
    }
}

export type MetricsTraceGetResponse = {
    durationMs: number | null
    services: string[]
    spans: {
        attributes: Record<string, string>
        durationMs: number
        kind:
            | 'internal'
            | 'server'
            | 'client'
            | 'producer'
            | 'consumer'
            | 'unknown'
        name: string
        parentSpanId: string | null
        serviceName: string
        spanId: string
        startedAt: string
        status: 'ok' | 'error' | 'unset'
        traceId: string
    }[]
    startedAt: string | null
    status: {
        checkedAt: string
        configured: boolean
        error: string | null
        reachable: boolean
        store: 'tempo'
    }
    traceId: string
}

export interface MetricsTraceSearchRequest {
    query?: {
        from?: string | null
        limit?: number
        minDurationMs?: number | null
        operation?: string | null
        service?: string | null
        to?: string | null
    }
}

export type MetricsTraceSearchResponse = {
    status: {
        checkedAt: string
        configured: boolean
        error: string | null
        reachable: boolean
        store: 'tempo'
    }
    traces: {
        durationMs: number
        errorCount: number
        matchedOn: string | null
        rootName: string
        rootServiceName: string
        spanCount: number
        startedAt: string
        traceId: string
    }[]
    truncated: boolean
}

export type MetricsTraceStatusResponse = {
    checkedAt: string
    configured: boolean
    error: string | null
    reachable: boolean
    store: 'tempo'
}

export interface NetworkAssignCertificateRequest {
    body: {
        certificateId: string
        hostname: string
        projectDomainId?: string | null
    }
}

export type NetworkAssignCertificateResponse = {
    applied: {
        certificateCount: number
        detail: string | null
        written: boolean
    }
    assignment: {
        assignedAt: string
        assignedBy: string | null
        certificateId: string
        hostname: string
        id: string
        projectDomainId: string | null
        version: number
    }
}

export type NetworkCertificateAssignmentsResponse = {
    assignments: {
        assignedAt: string
        assignedBy: string | null
        certificateId: string
        hostname: string
        id: string
        projectDomainId: string | null
        version: number
    }[]
}

export interface NetworkCertificateAttemptsRequest {
    query?: {
        host?: string
        limit?: number
    }
}

export type NetworkCertificateAttemptsResponse = {
    attempts: {
        ca: string
        certificateId: string | null
        challenge: 'http-01' | 'dns-01'
        checklist: {
            checkedAt: string
            checks: {
                dependency: string | null
                detail: string
                key:
                    | 'accountEmail'
                    | 'ca'
                    | 'dnsProvider'
                    | 'challenge'
                    | 'traefik'
                status: 'ok' | 'failed' | 'notChecked'
            }[]
            host: string
            ready: boolean
            wildcard: boolean
        } | null
        detail: string | null
        domains: string[]
        failureCode: string | null
        finishedAt: string | null
        host: string
        id: string
        startedAt: string
        status: 'running' | 'succeeded' | 'failed' | 'refused'
        trigger: 'manual' | 'auto'
    }[]
}

export type NetworkCertificatesResponse = {
    certificates: {
        host: string
        id: string
        issuer: string | null
        lastCheckedAt: string
        lastError: string | null
        notAfter: string | null
        notBefore: string | null
        projectDomainId: string
        status: 'valid' | 'expiring' | 'expired' | 'missing'
        subject: string | null
    }[]
    denied: 'certificates'[]
    detail: string | null
    generatedAt: string
    notChecked: 'certificates'[]
}

export interface NetworkCheckCertificateReachabilityRequest {
    body: {
        dnsProviderId?: string | null
        domain: string
    }
}

export type NetworkCheckCertificateReachabilityResponse = {
    checkedAt: string
    checks: {
        dependency: string | null
        detail: string
        key: 'accountEmail' | 'ca' | 'dnsProvider' | 'challenge' | 'traefik'
        status: 'ok' | 'failed' | 'notChecked'
    }[]
    host: string
    ready: boolean
    wildcard: boolean
}

export interface NetworkCheckHostnameRequest {
    body: {
        domain: string
        expectedIp?: string
    }
}

export type NetworkCheckHostnameResponse = {
    checkedAt: string
    detail: string | null
    dnsMatch: boolean | null
    domain: string
    expectedIp: string | null
    httpReachable: boolean | null
    httpStatusCode: number | null
    outcome: 'checked' | 'notChecked'
    resolvedIps: string[]
}

export interface NetworkCheckLaneRequest {
    body: {
        lane: 'local' | 'private' | 'public'
    }
}

export type NetworkCheckLaneResponse = {
    checkedAt: string
    detail: string | null
    lane: 'local' | 'private' | 'public'
    latencyMs: number | null
    outcome: 'reachable' | 'unreachable' | 'notChecked'
    resolvedIp: string | null
    statusCode: number | null
    url: string | null
}

export interface NetworkCreateDnsProviderRequest {
    body: {
        accountEmail?: string
        apiToken: string
        name: string
        providerType: string
    }
}

export type NetworkCreateDnsProviderResponse = {
    accountId: string | null
    checkedAt: string | null
    dnsManagement: boolean
    error: string | null
    id: string
    isActive: boolean
    name: string
    providerType: string
    status: 'connected' | 'degraded' | 'error' | 'inactive' | 'unknown'
    tokenState: 'accepted' | 'rejected' | 'notChecked'
    tunnelManagement: boolean
    zoneBrowsable: boolean
}

export interface NetworkCreateDnsRecordRequest {
    body: {
        content: string
        name: string
        providerId: string
        proxied?: boolean
        ttl?: number
        type: 'A' | 'AAAA' | 'CNAME' | 'TXT'
        zoneId: string
    }
}

export type NetworkCreateDnsRecordResponse = {
    content: string
    editable: boolean
    id: string
    name: string
    proxied: boolean | null
    ttl: number
    type: string
}

export interface NetworkCreateSwarmDataRequest {
    body: {
        data: string
        kind: 'secret' | 'config'
        labels?: Record<string, string>
        name: string
    }
}

export type NetworkCreateSwarmDataResponse = {
    createdAt: string
    id: string
    kind: 'secret' | 'config'
    labels: Record<string, string>
    name: string
    updatedAt: string
}

export interface NetworkCreateTunnelRequest {
    body: {
        hostname?: string
        name: string
        providerId: string
    }
}

export type NetworkCreateTunnelResponse = {
    dnsRecord: string | null
    hostname: string | null
    tunnel: {
        connections: number
        createdAt: string | null
        id: string
        name: string | null
        status: 'inactive' | 'degraded' | 'healthy' | 'down' | 'unknown'
        usedByStack: boolean
    }
}

export type NetworkDnsProvidersResponse = {
    notChecked: 'dnsProviders'[]
    providers: {
        accountId: string | null
        checkedAt: string | null
        dnsManagement: boolean
        error: string | null
        id: string
        isActive: boolean
        name: string
        providerType: string
        status: 'connected' | 'degraded' | 'error' | 'inactive' | 'unknown'
        tokenState: 'accepted' | 'rejected' | 'notChecked'
        tunnelManagement: boolean
        zoneBrowsable: boolean
    }[]
}

export interface NetworkDnsRecordCheckRequest {
    query: {
        providerId: string
        recordContent?: string
        recordName: string
        recordType?: 'A' | 'AAAA' | 'CNAME' | 'TXT'
        zoneId: string
    }
}

export type NetworkDnsRecordCheckResponse = {
    detail: string | null
    exists: boolean | null
    matchesContent: boolean | null
    notChecked: 'record'[]
    records: {
        content: string
        editable: boolean
        id: string
        name: string
        proxied: boolean | null
        ttl: number
        type: string
    }[]
}

export interface NetworkDnsRecordsRequest {
    query: {
        name?: string
        page?: number
        pageSize?: number
        providerId: string
        type?: 'A' | 'AAAA' | 'CNAME' | 'TXT'
        zoneId: string
    }
}

export type NetworkDnsRecordsResponse = {
    detail: string | null
    notChecked: 'records'[]
    page: number
    pageSize: number
    records: {
        content: string
        editable: boolean
        id: string
        name: string
        proxied: boolean | null
        ttl: number
        type: string
    }[]
    total: number
}

export interface NetworkDnsZonesRequest {
    query: {
        providerId: string
    }
}

export type NetworkDnsZonesResponse = {
    detail: string | null
    notChecked: 'zones'[]
    total: number
    zones: {
        id: string
        name: string
        nameServers: string[]
        status: string
    }[]
}

export interface NetworkInspectDomainRequest {
    query: {
        domain: string
        providerId: string
    }
}

export type NetworkInspectDomainResponse = {
    delegation: string[]
    detail: string
    domain: string
    managedByDeployer: boolean
    nameservers: string[]
    parent: {
        id: string
        name: string
        status: string
    } | null
    status: 'zone' | 'parent-zone' | 'missing'
    zone: {
        id: string
        name: string
        status: string
    } | null
}

export interface NetworkIssueCertificateRequest {
    body: {
        dnsProviderId?: string | null
        domain: string
        wildcard?: boolean
    }
}

export type NetworkIssueCertificateResponse = {
    attempt: {
        ca: string
        certificateId: string | null
        challenge: 'http-01' | 'dns-01'
        checklist: {
            checkedAt: string
            checks: {
                dependency: string | null
                detail: string
                key:
                    | 'accountEmail'
                    | 'ca'
                    | 'dnsProvider'
                    | 'challenge'
                    | 'traefik'
                status: 'ok' | 'failed' | 'notChecked'
            }[]
            host: string
            ready: boolean
            wildcard: boolean
        } | null
        detail: string | null
        domains: string[]
        failureCode: string | null
        finishedAt: string | null
        host: string
        id: string
        startedAt: string
        status: 'running' | 'succeeded' | 'failed' | 'refused'
        trigger: 'manual' | 'auto'
    }
    certificate: {
        createdAt: string
        domains: string[]
        fingerprintSha256: string
        host: string
        id: string
        issuer: string | null
        notAfter: string
        notBefore: string
        revokedAt: string | null
        revokedReason: string | null
        serialNumber: string
        source: 'uploaded' | 'acme'
        status: 'active' | 'superseded' | 'revoked'
        subject: string | null
        supersedesId: string | null
        version: number
    } | null
}

export type NetworkManagedCertificatesResponse = {
    certificates: {
        createdAt: string
        domains: string[]
        fingerprintSha256: string
        host: string
        id: string
        issuer: string | null
        notAfter: string
        notBefore: string
        revokedAt: string | null
        revokedReason: string | null
        serialNumber: string
        source: 'uploaded' | 'acme'
        status: 'active' | 'superseded' | 'revoked'
        subject: string | null
        supersedesId: string | null
        version: number
    }[]
}

export interface NetworkMountSwarmDataRequest {
    body: {
        gid?: string
        kind: 'secret' | 'config'
        mode?: number
        name: string
        serviceName: string
        target?: string
        uid?: string
    }
}

export type NetworkMountSwarmDataResponse = {
    mounted: string[]
    serviceName: string
}

export type NetworkOverviewResponse = {
    doors: {
        bindAddress: string
        conflict: boolean
        container: string
        detail: string | null
        lane: 'local' | 'private' | 'lan'
        port: number
        state: 'running' | 'absent' | 'failed'
    }[]
    edgeProviders: {
        description: string
        id: string
        kind: 'tunnel' | 'inbound'
        label: string
        opensInboundPorts: boolean
        options: {
            defaultValue: boolean
            description: string | null
            key: string
            label: string
            placeholder: string | null
            providerType: string | null
            required: boolean
            type: 'boolean' | 'text' | 'dns-account'
        }[]
        servesHttps: boolean
        summary: string
        usesProviderAccount: boolean
    }[]
    entryPoints: {
        joinable: boolean
        points: {
            available: boolean
            detail: string
            hostHeader: string | null
            kind: 'lan' | 'public'
            recommended: boolean
            sources: number
            target: string | null
            via: string
        }[]
    } | null
    exposure: {
        rows: {
            answer: 'yes' | 'no' | 'paused' | 'notChecked'
            id: 'offMachine' | 'internet' | 'providerAccount'
            label: string
            word: string
        }[]
        summary: string
    } | null
    generatedAt: string
    laneRecords: {
        contents: string[]
        detail: string | null
        lane: 'public' | 'private'
        name: string
        status: 'synced' | 'manual' | 'error'
        type: 'A' | 'CNAME'
    }[]
    lanes: {
        consoleUrl: string | null
        doorFault: string | null
        doors: {
            bindAddress: string
            conflict: boolean
            container: string
            detail: string | null
            lane: 'local' | 'private' | 'lan'
            port: number
            state: 'running' | 'absent' | 'failed'
        }[]
        edge: {
            detail: string | null
            facts: {
                label: string
                value: string
            }[]
            health: 'healthy' | 'degraded' | 'down' | 'unknown'
            providerId: string
            providerLabel: string
            provisioned: boolean
        } | null
        hostname: string | null
        key: 'local' | 'private' | 'public'
        label: string
        state: 'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
    }[]
    lastFailure: {
        at: string
        message: string
        operation: string
    } | null
    mesh: {
        available: boolean
        cidr: string | null
        directPeers: number
        health: 'healthy' | 'degraded' | 'unavailable' | 'notChecked'
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
        listenPort: number | null
        peers: number
    } | null
    notChecked: 'ingress'[]
    settings: {
        consoleVisibility: 'private' | 'public'
        entryPort: number
        exposeOnLan: boolean
        privateDomain: string
        privateEnabled: boolean
        publicDomain: string | null
        publicProvider: string | null
        surfaces: {
            api: {
                host: string | null
                path: string | null
            }
            console: {
                enabled: boolean
                host: string | null
                path: string | null
            }
        }
    } | null
    teardown: {
        dnsNames: string[]
        domain: string
        providerLabel: string
        resources: string[]
    } | null
}

export interface NetworkPausePublicLaneRequest {
    body?: Record<string, never>
}

export type NetworkPausePublicLaneResponse = {
    doors: {
        bindAddress: string
        conflict: boolean
        container: string
        detail: string | null
        lane: 'local' | 'private' | 'lan'
        port: number
        state: 'running' | 'absent' | 'failed'
    }[]
    edgeProviders: {
        description: string
        id: string
        kind: 'tunnel' | 'inbound'
        label: string
        opensInboundPorts: boolean
        options: {
            defaultValue: boolean
            description: string | null
            key: string
            label: string
            placeholder: string | null
            providerType: string | null
            required: boolean
            type: 'boolean' | 'text' | 'dns-account'
        }[]
        servesHttps: boolean
        summary: string
        usesProviderAccount: boolean
    }[]
    entryPoints: {
        joinable: boolean
        points: {
            available: boolean
            detail: string
            hostHeader: string | null
            kind: 'lan' | 'public'
            recommended: boolean
            sources: number
            target: string | null
            via: string
        }[]
    } | null
    exposure: {
        rows: {
            answer: 'yes' | 'no' | 'paused' | 'notChecked'
            id: 'offMachine' | 'internet' | 'providerAccount'
            label: string
            word: string
        }[]
        summary: string
    } | null
    generatedAt: string
    laneRecords: {
        contents: string[]
        detail: string | null
        lane: 'public' | 'private'
        name: string
        status: 'synced' | 'manual' | 'error'
        type: 'A' | 'CNAME'
    }[]
    lanes: {
        consoleUrl: string | null
        doorFault: string | null
        doors: {
            bindAddress: string
            conflict: boolean
            container: string
            detail: string | null
            lane: 'local' | 'private' | 'lan'
            port: number
            state: 'running' | 'absent' | 'failed'
        }[]
        edge: {
            detail: string | null
            facts: {
                label: string
                value: string
            }[]
            health: 'healthy' | 'degraded' | 'down' | 'unknown'
            providerId: string
            providerLabel: string
            provisioned: boolean
        } | null
        hostname: string | null
        key: 'local' | 'private' | 'public'
        label: string
        state: 'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
    }[]
    lastFailure: {
        at: string
        message: string
        operation: string
    } | null
    mesh: {
        available: boolean
        cidr: string | null
        directPeers: number
        health: 'healthy' | 'degraded' | 'unavailable' | 'notChecked'
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
        listenPort: number | null
        peers: number
    } | null
    notChecked: 'ingress'[]
    settings: {
        consoleVisibility: 'private' | 'public'
        entryPort: number
        exposeOnLan: boolean
        privateDomain: string
        privateEnabled: boolean
        publicDomain: string | null
        publicProvider: string | null
        surfaces: {
            api: {
                host: string | null
                path: string | null
            }
            console: {
                enabled: boolean
                host: string | null
                path: string | null
            }
        }
    } | null
    teardown: {
        dnsNames: string[]
        domain: string
        providerLabel: string
        resources: string[]
    } | null
}

export interface NetworkPrepareDomainRequest {
    body: {
        domain: string
        providerId: string
    }
}

export type NetworkPrepareDomainResponse = {
    delegation: string[]
    detail: string
    domain: string
    managedByDeployer: boolean
    nameservers: string[]
    parent: {
        id: string
        name: string
        status: string
    } | null
    status: 'zone' | 'parent-zone' | 'missing'
    zone: {
        id: string
        name: string
        status: string
    } | null
}

export interface NetworkProbeReachabilityRequest {
    body?: Record<string, never>
}

export type NetworkProbeReachabilityResponse = {
    accessPoint: {
        address: string | null
        configured: boolean
        error: string | null
        kind: 'ip' | 'hostname' | 'tunnel' | null
        lastCheckedAt: string | null
        latencyMs: number | null
        providerId: string | null
        publicUrl: string | null
        reachable: boolean | null
        statusCode: number | null
        tunnelEnabled: boolean
    } | null
    config: {
        addressKind: 'ip' | 'hostname' | null
        nodeId: string
        publicAddress: string | null
        updatedAt: string
    } | null
    detail: string | null
    generatedAt: string
    mesh: {
        address: string | null
        available: boolean
        cidr: string | null
        clusterId: string | null
        health: 'healthy' | 'degraded' | 'unavailable' | null
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
    } | null
    notChecked: ('config' | 'accessPoint' | 'ingress')[]
    peers: {
        address: string
        endpoints: {
            address: string
            kind: string
        }[]
        kind: 'node' | 'operator'
        lastSeenAt: string | null
        link: {
            endpoint: string | null
            latestHandshakeAt: string | null
            path: 'self' | 'direct' | 'trying' | 'relay' | 'passive'
        }
        memberId: string
        name: string
        self: boolean
        stale: boolean | null
        state: 'active' | 'left'
    }[]
}

export type NetworkPublicIpResponse = {
    ip: string | null
    notChecked: 'publicIp'[]
}

export type NetworkReachabilityResponse = {
    accessPoint: {
        address: string | null
        configured: boolean
        error: string | null
        kind: 'ip' | 'hostname' | 'tunnel' | null
        lastCheckedAt: string | null
        latencyMs: number | null
        providerId: string | null
        publicUrl: string | null
        reachable: boolean | null
        statusCode: number | null
        tunnelEnabled: boolean
    } | null
    config: {
        addressKind: 'ip' | 'hostname' | null
        nodeId: string
        publicAddress: string | null
        updatedAt: string
    } | null
    detail: string | null
    generatedAt: string
    mesh: {
        address: string | null
        available: boolean
        cidr: string | null
        clusterId: string | null
        health: 'healthy' | 'degraded' | 'unavailable' | null
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
    } | null
    notChecked: ('config' | 'accessPoint' | 'ingress')[]
    peers: {
        address: string
        endpoints: {
            address: string
            kind: string
        }[]
        kind: 'node' | 'operator'
        lastSeenAt: string | null
        link: {
            endpoint: string | null
            latestHandshakeAt: string | null
            path: 'self' | 'direct' | 'trying' | 'relay' | 'passive'
        }
        memberId: string
        name: string
        self: boolean
        stale: boolean | null
        state: 'active' | 'left'
    }[]
}

export interface NetworkRefreshCertificatesRequest {
    body?: Record<string, never>
}

export type NetworkRefreshCertificatesResponse = {
    certificates: {
        host: string
        id: string
        issuer: string | null
        lastCheckedAt: string
        lastError: string | null
        notAfter: string | null
        notBefore: string | null
        projectDomainId: string
        status: 'valid' | 'expiring' | 'expired' | 'missing'
        subject: string | null
    }[]
    denied: 'certificates'[]
    detail: string | null
    generatedAt: string
    notChecked: 'certificates'[]
}

export interface NetworkRemoveDnsProviderRequest {
    body: {
        id: string
    }
}

export type NetworkRemoveDnsProviderResponse = {
    ok: boolean
}

export interface NetworkRemoveDnsRecordRequest {
    body: {
        id: string
        providerId: string
        zoneId: string
    }
}

export type NetworkRemoveDnsRecordResponse = {
    ok: boolean
}

export interface NetworkRemoveSwarmDataRequest {
    body: {
        kind: 'secret' | 'config'
        name: string
    }
}

export type NetworkRemoveSwarmDataResponse = {
    ok: true
}

export interface NetworkRemoveTunnelRequest {
    body: {
        id: string
        providerId: string
    }
}

export type NetworkRemoveTunnelResponse = {
    ok: boolean
}

export interface NetworkReplaceDnsTokenRequest {
    body: {
        apiToken: string
        id: string
    }
}

export type NetworkReplaceDnsTokenResponse = {
    accountId: string | null
    checkedAt: string | null
    dnsManagement: boolean
    error: string | null
    id: string
    isActive: boolean
    name: string
    providerType: string
    status: 'connected' | 'degraded' | 'error' | 'inactive' | 'unknown'
    tokenState: 'accepted' | 'rejected' | 'notChecked'
    tunnelManagement: boolean
    zoneBrowsable: boolean
}

export interface NetworkResumePublicLaneRequest {
    body?: Record<string, never>
}

export type NetworkResumePublicLaneResponse = {
    doors: {
        bindAddress: string
        conflict: boolean
        container: string
        detail: string | null
        lane: 'local' | 'private' | 'lan'
        port: number
        state: 'running' | 'absent' | 'failed'
    }[]
    edgeProviders: {
        description: string
        id: string
        kind: 'tunnel' | 'inbound'
        label: string
        opensInboundPorts: boolean
        options: {
            defaultValue: boolean
            description: string | null
            key: string
            label: string
            placeholder: string | null
            providerType: string | null
            required: boolean
            type: 'boolean' | 'text' | 'dns-account'
        }[]
        servesHttps: boolean
        summary: string
        usesProviderAccount: boolean
    }[]
    entryPoints: {
        joinable: boolean
        points: {
            available: boolean
            detail: string
            hostHeader: string | null
            kind: 'lan' | 'public'
            recommended: boolean
            sources: number
            target: string | null
            via: string
        }[]
    } | null
    exposure: {
        rows: {
            answer: 'yes' | 'no' | 'paused' | 'notChecked'
            id: 'offMachine' | 'internet' | 'providerAccount'
            label: string
            word: string
        }[]
        summary: string
    } | null
    generatedAt: string
    laneRecords: {
        contents: string[]
        detail: string | null
        lane: 'public' | 'private'
        name: string
        status: 'synced' | 'manual' | 'error'
        type: 'A' | 'CNAME'
    }[]
    lanes: {
        consoleUrl: string | null
        doorFault: string | null
        doors: {
            bindAddress: string
            conflict: boolean
            container: string
            detail: string | null
            lane: 'local' | 'private' | 'lan'
            port: number
            state: 'running' | 'absent' | 'failed'
        }[]
        edge: {
            detail: string | null
            facts: {
                label: string
                value: string
            }[]
            health: 'healthy' | 'degraded' | 'down' | 'unknown'
            providerId: string
            providerLabel: string
            provisioned: boolean
        } | null
        hostname: string | null
        key: 'local' | 'private' | 'public'
        label: string
        state: 'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
    }[]
    lastFailure: {
        at: string
        message: string
        operation: string
    } | null
    mesh: {
        available: boolean
        cidr: string | null
        directPeers: number
        health: 'healthy' | 'degraded' | 'unavailable' | 'notChecked'
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
        listenPort: number | null
        peers: number
    } | null
    notChecked: 'ingress'[]
    settings: {
        consoleVisibility: 'private' | 'public'
        entryPort: number
        exposeOnLan: boolean
        privateDomain: string
        privateEnabled: boolean
        publicDomain: string | null
        publicProvider: string | null
        surfaces: {
            api: {
                host: string | null
                path: string | null
            }
            console: {
                enabled: boolean
                host: string | null
                path: string | null
            }
        }
    } | null
    teardown: {
        dnsNames: string[]
        domain: string
        providerLabel: string
        resources: string[]
    } | null
}

export interface NetworkRevokeCertificateRequest {
    body: {
        certificateId: string
        reason: string
    }
}

export type NetworkRevokeCertificateResponse = {
    applied: {
        certificateCount: number
        detail: string | null
        written: boolean
    }
    certificate: {
        createdAt: string
        domains: string[]
        fingerprintSha256: string
        host: string
        id: string
        issuer: string | null
        notAfter: string
        notBefore: string
        revokedAt: string | null
        revokedReason: string | null
        serialNumber: string
        source: 'uploaded' | 'acme'
        status: 'active' | 'superseded' | 'revoked'
        subject: string | null
        supersedesId: string | null
        version: number
    }
    removedAssignments: number
}

export interface NetworkRotateSwarmDataRequest {
    body: {
        data: string
        kind: 'secret' | 'config'
        name: string
    }
}

export type NetworkRotateSwarmDataResponse = {
    name: string
    removedOld: boolean
    updatedServices: string[]
}

export interface NetworkServePublicLaneRequest {
    body: {
        acknowledgedInboundPorts: boolean
        domain: string
        options: Record<string, string | number | boolean | null>
        provider: string
        surfaces?: {
            api?: {
                host?: string | null
                path?: string | null
            }
            console?: {
                enabled?: boolean
                host?: string | null
                path?: string | null
            }
        }
    }
}

export type NetworkServePublicLaneResponse = {
    doors: {
        bindAddress: string
        conflict: boolean
        container: string
        detail: string | null
        lane: 'local' | 'private' | 'lan'
        port: number
        state: 'running' | 'absent' | 'failed'
    }[]
    edgeProviders: {
        description: string
        id: string
        kind: 'tunnel' | 'inbound'
        label: string
        opensInboundPorts: boolean
        options: {
            defaultValue: boolean
            description: string | null
            key: string
            label: string
            placeholder: string | null
            providerType: string | null
            required: boolean
            type: 'boolean' | 'text' | 'dns-account'
        }[]
        servesHttps: boolean
        summary: string
        usesProviderAccount: boolean
    }[]
    entryPoints: {
        joinable: boolean
        points: {
            available: boolean
            detail: string
            hostHeader: string | null
            kind: 'lan' | 'public'
            recommended: boolean
            sources: number
            target: string | null
            via: string
        }[]
    } | null
    exposure: {
        rows: {
            answer: 'yes' | 'no' | 'paused' | 'notChecked'
            id: 'offMachine' | 'internet' | 'providerAccount'
            label: string
            word: string
        }[]
        summary: string
    } | null
    generatedAt: string
    laneRecords: {
        contents: string[]
        detail: string | null
        lane: 'public' | 'private'
        name: string
        status: 'synced' | 'manual' | 'error'
        type: 'A' | 'CNAME'
    }[]
    lanes: {
        consoleUrl: string | null
        doorFault: string | null
        doors: {
            bindAddress: string
            conflict: boolean
            container: string
            detail: string | null
            lane: 'local' | 'private' | 'lan'
            port: number
            state: 'running' | 'absent' | 'failed'
        }[]
        edge: {
            detail: string | null
            facts: {
                label: string
                value: string
            }[]
            health: 'healthy' | 'degraded' | 'down' | 'unknown'
            providerId: string
            providerLabel: string
            provisioned: boolean
        } | null
        hostname: string | null
        key: 'local' | 'private' | 'public'
        label: string
        state: 'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
    }[]
    lastFailure: {
        at: string
        message: string
        operation: string
    } | null
    mesh: {
        available: boolean
        cidr: string | null
        directPeers: number
        health: 'healthy' | 'degraded' | 'unavailable' | 'notChecked'
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
        listenPort: number | null
        peers: number
    } | null
    notChecked: 'ingress'[]
    settings: {
        consoleVisibility: 'private' | 'public'
        entryPort: number
        exposeOnLan: boolean
        privateDomain: string
        privateEnabled: boolean
        publicDomain: string | null
        publicProvider: string | null
        surfaces: {
            api: {
                host: string | null
                path: string | null
            }
            console: {
                enabled: boolean
                host: string | null
                path: string | null
            }
        }
    } | null
    teardown: {
        dnsNames: string[]
        domain: string
        providerLabel: string
        resources: string[]
    } | null
}

export interface NetworkSetConsoleVisibilityRequest {
    body: {
        visibility: 'private' | 'public'
    }
}

export type NetworkSetConsoleVisibilityResponse = {
    doors: {
        bindAddress: string
        conflict: boolean
        container: string
        detail: string | null
        lane: 'local' | 'private' | 'lan'
        port: number
        state: 'running' | 'absent' | 'failed'
    }[]
    edgeProviders: {
        description: string
        id: string
        kind: 'tunnel' | 'inbound'
        label: string
        opensInboundPorts: boolean
        options: {
            defaultValue: boolean
            description: string | null
            key: string
            label: string
            placeholder: string | null
            providerType: string | null
            required: boolean
            type: 'boolean' | 'text' | 'dns-account'
        }[]
        servesHttps: boolean
        summary: string
        usesProviderAccount: boolean
    }[]
    entryPoints: {
        joinable: boolean
        points: {
            available: boolean
            detail: string
            hostHeader: string | null
            kind: 'lan' | 'public'
            recommended: boolean
            sources: number
            target: string | null
            via: string
        }[]
    } | null
    exposure: {
        rows: {
            answer: 'yes' | 'no' | 'paused' | 'notChecked'
            id: 'offMachine' | 'internet' | 'providerAccount'
            label: string
            word: string
        }[]
        summary: string
    } | null
    generatedAt: string
    laneRecords: {
        contents: string[]
        detail: string | null
        lane: 'public' | 'private'
        name: string
        status: 'synced' | 'manual' | 'error'
        type: 'A' | 'CNAME'
    }[]
    lanes: {
        consoleUrl: string | null
        doorFault: string | null
        doors: {
            bindAddress: string
            conflict: boolean
            container: string
            detail: string | null
            lane: 'local' | 'private' | 'lan'
            port: number
            state: 'running' | 'absent' | 'failed'
        }[]
        edge: {
            detail: string | null
            facts: {
                label: string
                value: string
            }[]
            health: 'healthy' | 'degraded' | 'down' | 'unknown'
            providerId: string
            providerLabel: string
            provisioned: boolean
        } | null
        hostname: string | null
        key: 'local' | 'private' | 'public'
        label: string
        state: 'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
    }[]
    lastFailure: {
        at: string
        message: string
        operation: string
    } | null
    mesh: {
        available: boolean
        cidr: string | null
        directPeers: number
        health: 'healthy' | 'degraded' | 'unavailable' | 'notChecked'
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
        listenPort: number | null
        peers: number
    } | null
    notChecked: 'ingress'[]
    settings: {
        consoleVisibility: 'private' | 'public'
        entryPort: number
        exposeOnLan: boolean
        privateDomain: string
        privateEnabled: boolean
        publicDomain: string | null
        publicProvider: string | null
        surfaces: {
            api: {
                host: string | null
                path: string | null
            }
            console: {
                enabled: boolean
                host: string | null
                path: string | null
            }
        }
    } | null
    teardown: {
        dnsNames: string[]
        domain: string
        providerLabel: string
        resources: string[]
    } | null
}

export interface NetworkSetPrivateLaneRequest {
    body: {
        enabled: boolean
        exposeOnLan?: boolean
    }
}

export type NetworkSetPrivateLaneResponse = {
    doors: {
        bindAddress: string
        conflict: boolean
        container: string
        detail: string | null
        lane: 'local' | 'private' | 'lan'
        port: number
        state: 'running' | 'absent' | 'failed'
    }[]
    edgeProviders: {
        description: string
        id: string
        kind: 'tunnel' | 'inbound'
        label: string
        opensInboundPorts: boolean
        options: {
            defaultValue: boolean
            description: string | null
            key: string
            label: string
            placeholder: string | null
            providerType: string | null
            required: boolean
            type: 'boolean' | 'text' | 'dns-account'
        }[]
        servesHttps: boolean
        summary: string
        usesProviderAccount: boolean
    }[]
    entryPoints: {
        joinable: boolean
        points: {
            available: boolean
            detail: string
            hostHeader: string | null
            kind: 'lan' | 'public'
            recommended: boolean
            sources: number
            target: string | null
            via: string
        }[]
    } | null
    exposure: {
        rows: {
            answer: 'yes' | 'no' | 'paused' | 'notChecked'
            id: 'offMachine' | 'internet' | 'providerAccount'
            label: string
            word: string
        }[]
        summary: string
    } | null
    generatedAt: string
    laneRecords: {
        contents: string[]
        detail: string | null
        lane: 'public' | 'private'
        name: string
        status: 'synced' | 'manual' | 'error'
        type: 'A' | 'CNAME'
    }[]
    lanes: {
        consoleUrl: string | null
        doorFault: string | null
        doors: {
            bindAddress: string
            conflict: boolean
            container: string
            detail: string | null
            lane: 'local' | 'private' | 'lan'
            port: number
            state: 'running' | 'absent' | 'failed'
        }[]
        edge: {
            detail: string | null
            facts: {
                label: string
                value: string
            }[]
            health: 'healthy' | 'degraded' | 'down' | 'unknown'
            providerId: string
            providerLabel: string
            provisioned: boolean
        } | null
        hostname: string | null
        key: 'local' | 'private' | 'public'
        label: string
        state: 'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
    }[]
    lastFailure: {
        at: string
        message: string
        operation: string
    } | null
    mesh: {
        available: boolean
        cidr: string | null
        directPeers: number
        health: 'healthy' | 'degraded' | 'unavailable' | 'notChecked'
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
        listenPort: number | null
        peers: number
    } | null
    notChecked: 'ingress'[]
    settings: {
        consoleVisibility: 'private' | 'public'
        entryPort: number
        exposeOnLan: boolean
        privateDomain: string
        privateEnabled: boolean
        publicDomain: string | null
        publicProvider: string | null
        surfaces: {
            api: {
                host: string | null
                path: string | null
            }
            console: {
                enabled: boolean
                host: string | null
                path: string | null
            }
        }
    } | null
    teardown: {
        dnsNames: string[]
        domain: string
        providerLabel: string
        resources: string[]
    } | null
}

export interface NetworkSetReachabilityConfigRequest {
    body: {
        publicAddress: string | null
    }
}

export type NetworkSetReachabilityConfigResponse = {
    accessPoint: {
        address: string | null
        configured: boolean
        error: string | null
        kind: 'ip' | 'hostname' | 'tunnel' | null
        lastCheckedAt: string | null
        latencyMs: number | null
        providerId: string | null
        publicUrl: string | null
        reachable: boolean | null
        statusCode: number | null
        tunnelEnabled: boolean
    } | null
    config: {
        addressKind: 'ip' | 'hostname' | null
        nodeId: string
        publicAddress: string | null
        updatedAt: string
    } | null
    detail: string | null
    generatedAt: string
    mesh: {
        address: string | null
        available: boolean
        cidr: string | null
        clusterId: string | null
        health: 'healthy' | 'degraded' | 'unavailable' | null
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
    } | null
    notChecked: ('config' | 'accessPoint' | 'ingress')[]
    peers: {
        address: string
        endpoints: {
            address: string
            kind: string
        }[]
        kind: 'node' | 'operator'
        lastSeenAt: string | null
        link: {
            endpoint: string | null
            latestHandshakeAt: string | null
            path: 'self' | 'direct' | 'trying' | 'relay' | 'passive'
        }
        memberId: string
        name: string
        self: boolean
        stale: boolean | null
        state: 'active' | 'left'
    }[]
}

export type NetworkSwarmDataResponse = {
    configs: {
        createdAt: string
        id: string
        kind: 'secret' | 'config'
        labels: Record<string, string>
        name: string
        updatedAt: string
    }[]
    detail: string | null
    generatedAt: string
    notChecked: ('secrets' | 'configs')[]
    secrets: {
        createdAt: string
        id: string
        kind: 'secret' | 'config'
        labels: Record<string, string>
        name: string
        updatedAt: string
    }[]
}

export interface NetworkTeardownPublicLaneRequest {
    body?: Record<string, never>
}

export type NetworkTeardownPublicLaneResponse = {
    doors: {
        bindAddress: string
        conflict: boolean
        container: string
        detail: string | null
        lane: 'local' | 'private' | 'lan'
        port: number
        state: 'running' | 'absent' | 'failed'
    }[]
    edgeProviders: {
        description: string
        id: string
        kind: 'tunnel' | 'inbound'
        label: string
        opensInboundPorts: boolean
        options: {
            defaultValue: boolean
            description: string | null
            key: string
            label: string
            placeholder: string | null
            providerType: string | null
            required: boolean
            type: 'boolean' | 'text' | 'dns-account'
        }[]
        servesHttps: boolean
        summary: string
        usesProviderAccount: boolean
    }[]
    entryPoints: {
        joinable: boolean
        points: {
            available: boolean
            detail: string
            hostHeader: string | null
            kind: 'lan' | 'public'
            recommended: boolean
            sources: number
            target: string | null
            via: string
        }[]
    } | null
    exposure: {
        rows: {
            answer: 'yes' | 'no' | 'paused' | 'notChecked'
            id: 'offMachine' | 'internet' | 'providerAccount'
            label: string
            word: string
        }[]
        summary: string
    } | null
    generatedAt: string
    laneRecords: {
        contents: string[]
        detail: string | null
        lane: 'public' | 'private'
        name: string
        status: 'synced' | 'manual' | 'error'
        type: 'A' | 'CNAME'
    }[]
    lanes: {
        consoleUrl: string | null
        doorFault: string | null
        doors: {
            bindAddress: string
            conflict: boolean
            container: string
            detail: string | null
            lane: 'local' | 'private' | 'lan'
            port: number
            state: 'running' | 'absent' | 'failed'
        }[]
        edge: {
            detail: string | null
            facts: {
                label: string
                value: string
            }[]
            health: 'healthy' | 'degraded' | 'down' | 'unknown'
            providerId: string
            providerLabel: string
            provisioned: boolean
        } | null
        hostname: string | null
        key: 'local' | 'private' | 'public'
        label: string
        state: 'serving' | 'off' | 'paused' | 'notConfigured' | 'unverified'
    }[]
    lastFailure: {
        at: string
        message: string
        operation: string
    } | null
    mesh: {
        available: boolean
        cidr: string | null
        directPeers: number
        health: 'healthy' | 'degraded' | 'unavailable' | 'notChecked'
        interfaceUp: boolean
        lastError: string | null
        lastGossipAt: string | null
        listenPort: number | null
        peers: number
    } | null
    notChecked: 'ingress'[]
    settings: {
        consoleVisibility: 'private' | 'public'
        entryPort: number
        exposeOnLan: boolean
        privateDomain: string
        privateEnabled: boolean
        publicDomain: string | null
        publicProvider: string | null
        surfaces: {
            api: {
                host: string | null
                path: string | null
            }
            console: {
                enabled: boolean
                host: string | null
                path: string | null
            }
        }
    } | null
    teardown: {
        dnsNames: string[]
        domain: string
        providerLabel: string
        resources: string[]
    } | null
}

export type NetworkTlsSettingsResponse = {
    acme: {
        autoRenewEnabled: boolean
        ca: 'letsencrypt' | 'zerossl' | 'custom'
        caDirectoryUrl: string
        challenge: 'http-01' | 'dns-01'
        dnsProviderId: string | null
        email: string
        renewBeforeDays: number
    }
    acmeAccountUrl: string | null
    policy: {
        cipherSuites: string[]
        hsts: {
            enabled: boolean
            includeSubdomains: boolean
            maxAgeSeconds: number
            preload: boolean
        }
        httpsRedirect: boolean
        minVersion: '1.2' | '1.3'
    }
    rowVersion: number
    updatedAt: string
    updatedBy: string | null
}

export type NetworkTunnelsResponse = {
    accounts: {
        providerId: string
        providerName: string
        readError: string | null
        tunnels: {
            connections: number
            createdAt: string | null
            id: string
            name: string | null
            status: 'inactive' | 'degraded' | 'healthy' | 'down' | 'unknown'
            usedByStack: boolean
        }[]
    }[]
    excluded: {
        providerId: string
        providerName: string
        reason: string
    }[]
    generatedAt: string
    notChecked: ('dnsProviders' | 'ingress')[]
}

export interface NetworkUnmountSwarmDataRequest {
    body: {
        kind: 'secret' | 'config'
        name: string
        serviceName: string
    }
}

export type NetworkUnmountSwarmDataResponse = {
    mounted: string[]
    serviceName: string
}

export interface NetworkUpdateDnsProviderRequest {
    body: {
        dnsManagement?: boolean
        id: string
        isActive?: boolean
        name?: string
        tunnelManagement?: boolean
    }
}

export type NetworkUpdateDnsProviderResponse = {
    accountId: string | null
    checkedAt: string | null
    dnsManagement: boolean
    error: string | null
    id: string
    isActive: boolean
    name: string
    providerType: string
    status: 'connected' | 'degraded' | 'error' | 'inactive' | 'unknown'
    tokenState: 'accepted' | 'rejected' | 'notChecked'
    tunnelManagement: boolean
    zoneBrowsable: boolean
}

export interface NetworkUpdateDnsRecordRequest {
    body: {
        content: string
        id: string
        name: string
        providerId: string
        proxied?: boolean
        ttl?: number
        type: 'A' | 'AAAA' | 'CNAME' | 'TXT'
        zoneId: string
    }
}

export type NetworkUpdateDnsRecordResponse = {
    content: string
    editable: boolean
    id: string
    name: string
    proxied: boolean | null
    ttl: number
    type: string
}

export interface NetworkUpdateTlsSettingsRequest {
    body: {
        acme: {
            autoRenewEnabled: boolean
            ca: 'letsencrypt' | 'zerossl' | 'custom'
            caDirectoryUrl: string
            challenge: 'http-01' | 'dns-01'
            dnsProviderId: string | null
            email: string
            renewBeforeDays: number
        }
        policy: {
            cipherSuites: string[]
            hsts: {
                enabled: boolean
                includeSubdomains: boolean
                maxAgeSeconds: number
                preload: boolean
            }
            httpsRedirect: boolean
            minVersion: '1.2' | '1.3'
        }
        rowVersion: number
    }
}

export type NetworkUpdateTlsSettingsResponse = {
    applied: {
        certificateCount: number
        detail: string | null
        written: boolean
    }
    settings: {
        acme: {
            autoRenewEnabled: boolean
            ca: 'letsencrypt' | 'zerossl' | 'custom'
            caDirectoryUrl: string
            challenge: 'http-01' | 'dns-01'
            dnsProviderId: string | null
            email: string
            renewBeforeDays: number
        }
        acmeAccountUrl: string | null
        policy: {
            cipherSuites: string[]
            hsts: {
                enabled: boolean
                includeSubdomains: boolean
                maxAgeSeconds: number
                preload: boolean
            }
            httpsRedirect: boolean
            minVersion: '1.2' | '1.3'
        }
        rowVersion: number
        updatedAt: string
        updatedBy: string | null
    }
}

export interface NetworkUploadCertificateRequest {
    body: {
        assignHostname?: string | null
        certificateChainPem: string
        host: string
        privateKeyPem: string
        projectDomainId?: string | null
    }
}

export type NetworkUploadCertificateResponse = {
    applied: {
        certificateCount: number
        detail: string | null
        written: boolean
    }
    assignment: {
        assignedAt: string
        assignedBy: string | null
        certificateId: string
        hostname: string
        id: string
        projectDomainId: string | null
        version: number
    } | null
    certificate: {
        createdAt: string
        domains: string[]
        fingerprintSha256: string
        host: string
        id: string
        issuer: string | null
        notAfter: string
        notBefore: string
        revokedAt: string | null
        revokedReason: string | null
        serialNumber: string
        source: 'uploaded' | 'acme'
        status: 'active' | 'superseded' | 'revoked'
        subject: string | null
        supersedesId: string | null
        version: number
    }
}

export interface NetworkVerifyDnsProviderRequest {
    body: {
        id: string
    }
}

export type NetworkVerifyDnsProviderResponse = {
    accountId: string | null
    checkedAt: string | null
    dnsManagement: boolean
    error: string | null
    id: string
    isActive: boolean
    name: string
    providerType: string
    status: 'connected' | 'degraded' | 'error' | 'inactive' | 'unknown'
    tokenState: 'accepted' | 'rejected' | 'notChecked'
    tunnelManagement: boolean
    zoneBrowsable: boolean
}

export interface NotificationsAcknowledgeRequest {
    params: {
        id: string
    }
}

export type NotificationsAcknowledgeResponse = {
    acknowledgedAt: string | null
    acknowledgedBy: string | null
    dueAt: string
    escalationPolicyId: string | null
    escalationPolicyName: string | null
    eventId: string
    id: string
    overdue: boolean
    overdueByMinutes: number | null
    resourceKey: string
    routeId: string
    routeName: string | null
    state: 'pending' | 'acknowledged' | 'cancelled'
}

export type NotificationsAcksResponse = {
    acks: {
        acknowledgedAt: string | null
        acknowledgedBy: string | null
        dueAt: string
        escalationPolicyId: string | null
        escalationPolicyName: string | null
        eventId: string
        id: string
        overdue: boolean
        overdueByMinutes: number | null
        resourceKey: string
        routeId: string
        routeName: string | null
        state: 'pending' | 'acknowledged' | 'cancelled'
    }[]
    generatedAt: string
    overdueCount: number
    pendingCount: number
}

export interface NotificationsDigestFlushRequest {
    body: {
        routeId?: string | null
    }
}

export type NotificationsDigestFlushResponse = {
    failedCount: number
    flushedCount: number
    generatedAt: string
    notConfiguredCount: number
    results: {
        channels: {
            attempts: number
            channelId: string
            outcome: 'delivered' | 'failed' | 'not_configured'
            reason: string | null
            statusCode: number | null
        }[]
        deliveryEventId: string
        digestId: string
        eventId: string
        routeId: string
        status:
            'pending' | 'flushed' | 'failed' | 'not_configured' | 'suppressed'
    }[]
    suppressedCount: number
}

export type NotificationsDigestsResponse = {
    digests: {
        attempts: number
        body: string
        channelIds: string[]
        channels: {
            channelId: string
            configured: boolean
            kind: string
            missing: string[]
            reason: string | null
            status: 'ready' | 'not_configured'
        }[]
        claimExpiresAt: string | null
        claimOwner: string | null
        deliveredAt: string | null
        deliveryEventId: string
        due: boolean
        dueAt: string
        eventId: string
        eventType: string
        id: string
        lastError: string | null
        link: string | null
        occurredAt: string
        projectId: string | null
        resourceKey: string
        routeId: string
        routeName: string | null
        severity: 'critical' | 'warning' | 'info' | 'resolved'
        status:
            'pending' | 'flushed' | 'failed' | 'not_configured' | 'suppressed'
        title: string
    }[]
    dueCount: number
    flusher: {
        counts: {
            claimed: number
            failed: number
            flushed: number
            notConfigured: number
            suppressed: number
        }
        dueCount: number
        generatedAt: string
        intervalSeconds: number
        lastError: string | null
        lastFinishedAt: string | null
        lastStartedAt: string | null
        lastSuccessAt: string | null
        leaseExpiresAt: string | null
        leaseOwner: string | null
        pendingCount: number
        running: boolean
    }
    generatedAt: string
    pendingCount: number
    recentDigests: {
        attempts: number
        body: string
        channelIds: string[]
        channels: {
            channelId: string
            configured: boolean
            kind: string
            missing: string[]
            reason: string | null
            status: 'ready' | 'not_configured'
        }[]
        claimExpiresAt: string | null
        claimOwner: string | null
        deliveredAt: string | null
        deliveryEventId: string
        due: boolean
        dueAt: string
        eventId: string
        eventType: string
        id: string
        lastError: string | null
        link: string | null
        occurredAt: string
        projectId: string | null
        resourceKey: string
        routeId: string
        routeName: string | null
        severity: 'critical' | 'warning' | 'info' | 'resolved'
        status:
            'pending' | 'flushed' | 'failed' | 'not_configured' | 'suppressed'
        title: string
    }[]
}

export type NotificationsPreferencesResponse = {
    email: string | null
    events: {
        producer: 'live' | 'planned'
        severity: 'critical' | 'warning' | 'info' | 'resolved'
        switchable: boolean
        type: string
    }[]
    generatedAt: string
    preference: {
        digest: {
            cadence: 'immediate' | 'hourly' | 'daily'
            hour: number
        }
        emailEnabled: boolean
        enabled: boolean
        eventTypes: string[]
        minSeverity: 'critical' | 'warning' | 'info' | null
        quietHours: {
            allowCritical: boolean
            enabled: boolean
            end: string
            start: string
            timezone: string
        }
        updatedAt: string | null
    }
    smtpConfigured: boolean
}

export interface NotificationsRouteCreateRequest {
    body: {
        acknowledgeWithinMinutes?: number
        channelIds: string[]
        cooldownSeconds?: number
        description?: string | null
        digestWindowMinutes?: number
        enabled?: boolean
        environmentId?: string | null
        escalationPolicyId?: string | null
        eventTypes: string[]
        name: string
        projectId?: string | null
        scope: 'platform' | 'project' | 'service' | 'environment'
        serviceId?: string | null
        severities: ('critical' | 'warning' | 'info' | 'resolved')[]
    }
}

export type NotificationsRouteCreateResponse = {
    acknowledgeWithinMinutes: number
    channelIds: string[]
    channels: {
        channelId: string
        configured: boolean
        kind: string
        missing: string[]
        reason: string | null
        status: 'ready' | 'not_configured'
    }[]
    cooldownSeconds: number
    createdAt: string
    createdBy: string | null
    description: string | null
    digestWindowMinutes: number
    enabled: boolean
    environmentId: string | null
    escalation: {
        enabled: boolean
        name: string
        policyId: string
        repeatAfterMinutes: number
        repeatCount: number
        steps: {
            afterMinutes: number
            channelIds: string[]
            position: number
            userIds: string[]
        }[]
    } | null
    escalationPolicyId: string | null
    eventTypes: string[]
    id: string
    name: string
    notes: string[]
    projectId: string | null
    scope: 'platform' | 'project' | 'service' | 'environment'
    serviceId: string | null
    severities: ('critical' | 'warning' | 'info' | 'resolved')[]
    updatedAt: string
}

export interface NotificationsRouteDeleteRequest {
    params: {
        id: string
    }
}

export type NotificationsRouteDeleteResponse = {
    deleted: true
}

export type NotificationsRoutesResponse = {
    escalationPolicies: {
        enabled: boolean
        id: string
        isDefault: boolean
        name: string
    }[]
    events: {
        producer: 'live' | 'planned'
        severity: string
        type: string
    }[]
    generatedAt: string
    routes: {
        acknowledgeWithinMinutes: number
        channelIds: string[]
        channels: {
            channelId: string
            configured: boolean
            kind: string
            missing: string[]
            reason: string | null
            status: 'ready' | 'not_configured'
        }[]
        cooldownSeconds: number
        createdAt: string
        createdBy: string | null
        description: string | null
        digestWindowMinutes: number
        enabled: boolean
        environmentId: string | null
        escalation: {
            enabled: boolean
            name: string
            policyId: string
            repeatAfterMinutes: number
            repeatCount: number
            steps: {
                afterMinutes: number
                channelIds: string[]
                position: number
                userIds: string[]
            }[]
        } | null
        escalationPolicyId: string | null
        eventTypes: string[]
        id: string
        name: string
        notes: string[]
        projectId: string | null
        scope: 'platform' | 'project' | 'service' | 'environment'
        serviceId: string | null
        severities: ('critical' | 'warning' | 'info' | 'resolved')[]
        updatedAt: string
    }[]
}

export interface NotificationsRouteUpdateRequest {
    params: {
        id: string
    }
    body?: {
        acknowledgeWithinMinutes?: number
        channelIds?: string[]
        cooldownSeconds?: number
        description?: string | null
        digestWindowMinutes?: number
        enabled?: boolean
        environmentId?: string | null
        escalationPolicyId?: string | null
        eventTypes?: string[]
        name?: string
        projectId?: string | null
        scope?: 'platform' | 'project' | 'service' | 'environment'
        serviceId?: string | null
        severities?: ('critical' | 'warning' | 'info' | 'resolved')[]
    }
}

export type NotificationsRouteUpdateResponse = {
    acknowledgeWithinMinutes: number
    channelIds: string[]
    channels: {
        channelId: string
        configured: boolean
        kind: string
        missing: string[]
        reason: string | null
        status: 'ready' | 'not_configured'
    }[]
    cooldownSeconds: number
    createdAt: string
    createdBy: string | null
    description: string | null
    digestWindowMinutes: number
    enabled: boolean
    environmentId: string | null
    escalation: {
        enabled: boolean
        name: string
        policyId: string
        repeatAfterMinutes: number
        repeatCount: number
        steps: {
            afterMinutes: number
            channelIds: string[]
            position: number
            userIds: string[]
        }[]
    } | null
    escalationPolicyId: string | null
    eventTypes: string[]
    id: string
    name: string
    notes: string[]
    projectId: string | null
    scope: 'platform' | 'project' | 'service' | 'environment'
    serviceId: string | null
    severities: ('critical' | 'warning' | 'info' | 'resolved')[]
    updatedAt: string
}

export interface NotificationsUpdatePreferencesRequest {
    body: {
        digest?: {
            cadence: 'immediate' | 'hourly' | 'daily'
            hour: number
        }
        emailEnabled?: boolean
        enabled?: boolean
        eventTypes?: string[]
        minSeverity?: 'critical' | 'warning' | 'info' | null
        quietHours?: {
            allowCritical: boolean
            enabled: boolean
            end: string
            start: string
            timezone: string
        }
    }
}

export type NotificationsUpdatePreferencesResponse = {
    digest: {
        cadence: 'immediate' | 'hourly' | 'daily'
        hour: number
    }
    emailEnabled: boolean
    enabled: boolean
    eventTypes: string[]
    minSeverity: 'critical' | 'warning' | 'info' | null
    quietHours: {
        allowCritical: boolean
        enabled: boolean
        end: string
        start: string
        timezone: string
    }
    updatedAt: string | null
}

export interface OnboardingDismissGuideRequest {
    body: Record<string, never>
}

export type OnboardingDismissGuideResponse = {
    checklist: {
        description: string
        evidence: {
            href: string | null
            kind: string
            label: string
            ref: string
        } | null
        href: string
        id:
            | 'project_exists'
            | 'service_deployed'
            | 'domain_or_ingress_reachable'
            | 'first_release_succeeded'
            | 'alert_rule_exists'
            | 'backup_schedule_on'
            | 'member_invited'
        reason: string | null
        status: 'satisfied' | 'pending' | 'unknown'
        title: string
        verifiable: boolean
    }[]
    eligibleForGuide: boolean
    guideCompleted: boolean
    guided: {
        completedAt: string | null
        environmentId: string | null
        lastError: string | null
        projectId: string | null
        sampleTemplateRef: string | null
        serviceId: string | null
        status: 'not_started' | 'in_progress' | 'completed' | 'dismissed'
        steps: {
            description: string
            detail: string | null
            id:
                | 'create_project'
                | 'create_service_from_sample'
                | 'create_environment'
            status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
            title: string
        }[]
    }
    healthSweep: {
        finishedAt: string | null
        id: string | null
        items: {
            evidence: string | null
            fix: {
                command: string | null
                href: string | null
                label: string
            }
            id:
                | 'api_reachable_ready'
                | 'database_reachable_migrated'
                | 'ingress_dashboard'
                | 'first_admin_sign_in'
                | 'background_workers_alive'
            status: 'pass' | 'fail' | 'unknown'
            title: string
        }[]
        overall: 'pass' | 'fail' | 'unknown'
        startedAt: string | null
    } | null
}

export interface OnboardingRunGuidedStepRequest {
    body: {
        stepId:
            | 'create_project'
            | 'create_service_from_sample'
            | 'create_environment'
    }
}

export type OnboardingRunGuidedStepResponse = {
    checklist: {
        description: string
        evidence: {
            href: string | null
            kind: string
            label: string
            ref: string
        } | null
        href: string
        id:
            | 'project_exists'
            | 'service_deployed'
            | 'domain_or_ingress_reachable'
            | 'first_release_succeeded'
            | 'alert_rule_exists'
            | 'backup_schedule_on'
            | 'member_invited'
        reason: string | null
        status: 'satisfied' | 'pending' | 'unknown'
        title: string
        verifiable: boolean
    }[]
    eligibleForGuide: boolean
    guideCompleted: boolean
    guided: {
        completedAt: string | null
        environmentId: string | null
        lastError: string | null
        projectId: string | null
        sampleTemplateRef: string | null
        serviceId: string | null
        status: 'not_started' | 'in_progress' | 'completed' | 'dismissed'
        steps: {
            description: string
            detail: string | null
            id:
                | 'create_project'
                | 'create_service_from_sample'
                | 'create_environment'
            status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
            title: string
        }[]
    }
    healthSweep: {
        finishedAt: string | null
        id: string | null
        items: {
            evidence: string | null
            fix: {
                command: string | null
                href: string | null
                label: string
            }
            id:
                | 'api_reachable_ready'
                | 'database_reachable_migrated'
                | 'ingress_dashboard'
                | 'first_admin_sign_in'
                | 'background_workers_alive'
            status: 'pass' | 'fail' | 'unknown'
            title: string
        }[]
        overall: 'pass' | 'fail' | 'unknown'
        startedAt: string | null
    } | null
}

export interface OnboardingRunHealthSweepRequest {
    body: Record<string, never>
}

export type OnboardingRunHealthSweepResponse = {
    finishedAt: string | null
    id: string | null
    items: {
        evidence: string | null
        fix: {
            command: string | null
            href: string | null
            label: string
        }
        id:
            | 'api_reachable_ready'
            | 'database_reachable_migrated'
            | 'ingress_dashboard'
            | 'first_admin_sign_in'
            | 'background_workers_alive'
        status: 'pass' | 'fail' | 'unknown'
        title: string
    }[]
    overall: 'pass' | 'fail' | 'unknown'
    startedAt: string | null
}

export type OnboardingStateResponse = {
    checklist: {
        description: string
        evidence: {
            href: string | null
            kind: string
            label: string
            ref: string
        } | null
        href: string
        id:
            | 'project_exists'
            | 'service_deployed'
            | 'domain_or_ingress_reachable'
            | 'first_release_succeeded'
            | 'alert_rule_exists'
            | 'backup_schedule_on'
            | 'member_invited'
        reason: string | null
        status: 'satisfied' | 'pending' | 'unknown'
        title: string
        verifiable: boolean
    }[]
    eligibleForGuide: boolean
    guideCompleted: boolean
    guided: {
        completedAt: string | null
        environmentId: string | null
        lastError: string | null
        projectId: string | null
        sampleTemplateRef: string | null
        serviceId: string | null
        status: 'not_started' | 'in_progress' | 'completed' | 'dismissed'
        steps: {
            description: string
            detail: string | null
            id:
                | 'create_project'
                | 'create_service_from_sample'
                | 'create_environment'
            status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
            title: string
        }[]
    }
    healthSweep: {
        finishedAt: string | null
        id: string | null
        items: {
            evidence: string | null
            fix: {
                command: string | null
                href: string | null
                label: string
            }
            id:
                | 'api_reachable_ready'
                | 'database_reachable_migrated'
                | 'ingress_dashboard'
                | 'first_admin_sign_in'
                | 'background_workers_alive'
            status: 'pass' | 'fail' | 'unknown'
            title: string
        }[]
        overall: 'pass' | 'fail' | 'unknown'
        startedAt: string | null
    } | null
}

export interface OnCallCreateOverrideRequest {
    body: {
        endsAt: string
        reason?: string
        scheduleId: string
        startsAt: string
        userId: string
    }
}

export type OnCallCreateOverrideResponse = {
    createdAt: string
    email: string | null
    endsAt: string
    id: string
    reason: string | null
    scheduleId: string
    scheduleName: string
    startsAt: string
    userId: string
    userName: string | null
}

export interface OnCallCreatePolicyRequest {
    body: {
        description?: string | null
        enabled?: boolean
        isDefault?: boolean
        name: string
        repeatAfterMinutes?: number
        repeatCount?: number
        scheduleId?: string | null
        steps?: {
            afterMinutes: number
            channelIds?: string[]
            userIds?: string[]
        }[]
    }
}

export type OnCallCreatePolicyResponse = {
    createdAt: string
    description: string | null
    enabled: boolean
    id: string
    isDefault: boolean
    name: string
    repeatAfterMinutes: number
    repeatCount: number
    scheduleId: string | null
    scheduleName: string | null
    steps: {
        afterMinutes: number
        channelIds: string[]
        channelNames: string[]
        id: string
        position: number
        userIds: string[]
        userNames: string[]
    }[]
    updatedAt: string
}

export interface OnCallCreateScheduleRequest {
    body: {
        enabled?: boolean
        handoffTime: string
        handoffWeekday?: number
        memberIds?: string[]
        name: string
        rotationAnchor: string
        timezone: string
    }
}

export type OnCallCreateScheduleResponse = {
    createdAt: string
    enabled: boolean
    handoffTime: string
    handoffWeekday: number
    id: string
    members: {
        email: string | null
        name: string | null
        position: number
        userId: string
    }[]
    name: string
    rotationAnchor: string
    timezone: string
    updatedAt: string
}

export interface OnCallDeleteOverrideRequest {
    params: {
        id: string
    }
}

export type OnCallDeleteOverrideResponse = {
    deleted: true
}

export interface OnCallDeletePolicyRequest {
    params: {
        id: string
    }
}

export type OnCallDeletePolicyResponse = {
    deleted: true
}

export interface OnCallDeleteScheduleRequest {
    params: {
        id: string
    }
}

export type OnCallDeleteScheduleResponse = {
    deleted: true
}

export type OnCallOverviewResponse = {
    channels: {
        id: string
        kind:
            | 'slack'
            | 'discord'
            | 'webhook'
            | 'push'
            | 'email'
            | 'ntfy'
            | 'gotify'
            | 'pushover'
            | 'mattermost'
            | 'teams'
            | 'lark'
            | 'resend'
            | 'apprise'
        name: string
    }[]
    current: {
        email: string | null
        overrideReason: string | null
        scheduleId: string
        scheduleName: string
        since: string | null
        source: 'rotation' | 'override' | null
        timezone: string
        until: string | null
        userId: string | null
        userName: string | null
    }[]
    directory: {
        email: string
        id: string
        name: string
    }[]
    escalations: {
        acknowledgedAt: string | null
        acknowledgedBy: string | null
        createdAt: string
        cycle: number
        cycleStartedAt: string
        eventType: string
        id: string
        lastDispatchedAt: string | null
        nextDueAt: string | null
        notificationIncidentId: string
        policyId: string | null
        policyName: string | null
        resolvedAt: string | null
        resourceKey: string
        scheduleId: string | null
        scheduleName: string | null
        status: 'active' | 'acknowledged' | 'resolved' | 'exhausted' | 'stopped'
        stopReason: string | null
        stoppedAt: string | null
    }[]
    events: {
        attemptedAt: string | null
        channelIds: string[]
        createdAt: string
        cycle: number
        error: string | null
        escalationId: string
        eventType: string
        id: string
        policyName: string | null
        resourceKey: string
        scheduledFor: string
        status: 'delivering' | 'delivered' | 'partial' | 'failed' | 'no_target'
        stepPosition: number
        userIds: string[]
    }[]
    generatedAt: string
    overrides: {
        createdAt: string
        email: string | null
        endsAt: string
        id: string
        reason: string | null
        scheduleId: string
        scheduleName: string
        startsAt: string
        userId: string
        userName: string | null
    }[]
    policies: {
        createdAt: string
        description: string | null
        enabled: boolean
        id: string
        isDefault: boolean
        name: string
        repeatAfterMinutes: number
        repeatCount: number
        scheduleId: string | null
        scheduleName: string | null
        steps: {
            afterMinutes: number
            channelIds: string[]
            channelNames: string[]
            id: string
            position: number
            userIds: string[]
            userNames: string[]
        }[]
        updatedAt: string
    }[]
    schedules: {
        createdAt: string
        enabled: boolean
        handoffTime: string
        handoffWeekday: number
        id: string
        members: {
            email: string | null
            name: string | null
            position: number
            userId: string
        }[]
        name: string
        rotationAnchor: string
        timezone: string
        updatedAt: string
    }[]
}

export interface OnCallUpdatePolicyRequest {
    params: {
        id: string
    }
    body?: {
        description?: string | null
        enabled?: boolean
        isDefault?: boolean
        name?: string
        repeatAfterMinutes?: number
        repeatCount?: number
        scheduleId?: string | null
        steps?: {
            afterMinutes: number
            channelIds?: string[]
            userIds?: string[]
        }[]
    }
}

export type OnCallUpdatePolicyResponse = {
    createdAt: string
    description: string | null
    enabled: boolean
    id: string
    isDefault: boolean
    name: string
    repeatAfterMinutes: number
    repeatCount: number
    scheduleId: string | null
    scheduleName: string | null
    steps: {
        afterMinutes: number
        channelIds: string[]
        channelNames: string[]
        id: string
        position: number
        userIds: string[]
        userNames: string[]
    }[]
    updatedAt: string
}

export interface OnCallUpdateScheduleRequest {
    params: {
        id: string
    }
    body?: {
        enabled?: boolean
        handoffTime?: string
        handoffWeekday?: number
        memberIds?: string[]
        name?: string
        rotationAnchor?: string
        timezone?: string
    }
}

export type OnCallUpdateScheduleResponse = {
    createdAt: string
    enabled: boolean
    handoffTime: string
    handoffWeekday: number
    id: string
    members: {
        email: string | null
        name: string | null
        position: number
        userId: string
    }[]
    name: string
    rotationAnchor: string
    timezone: string
    updatedAt: string
}

export type OrganizationsContextResponse = {
    activeOrganizationId: string | null
    capabilities: {
        canDelete: boolean
        canInvite: boolean
        canManage: boolean
        canTransfer: boolean
    }
    organizations: {
        id: string
        memberCount: number | null
        name: string
        role: string
        roleLabel: string
        slug: string
    }[]
}

export interface OrganizationsCreateRequest {
    body: {
        name: string
        slug?: string
    }
}

export type OrganizationsCreateResponse = {
    id: string
    memberCount: number | null
    name: string
    role: string
    roleLabel: string
    slug: string
}

export interface OrganizationsInvitationAcceptRequest {
    body: {
        token: string
    }
}

export type OrganizationsInvitationAcceptResponse = {
    accepted: true
    organizationId: string | null
}

export interface OrganizationsInvitationCreateRequest {
    params: {
        organizationId: string
    }
    body: {
        email: string
        role: 'admin' | 'member' | 'viewer'
    }
}

export type OrganizationsInvitationCreateResponse = {
    createdAt: string
    email: string
    expiresAt: string
    id: string
    invitedBy: string | null
    role: string
    roleLabel: string
    status: 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired'
}

export interface OrganizationsInvitationDeclineRequest {
    body: {
        token: string
    }
}

export type OrganizationsInvitationDeclineResponse = {
    declined: true
}

export interface OrganizationsInvitationPreviewRequest {
    params: {
        token: string
    }
}

export type OrganizationsInvitationPreviewResponse = {
    email: string
    expiresAt: string
    invitedBy: string | null
    organizationName: string
    organizationSlug: string | null
    role: string
    roleLabel: string
    state: 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired'
}

export interface OrganizationsInvitationRevokeRequest {
    params: {
        invitationId: string
        organizationId: string
    }
}

export type OrganizationsInvitationRevokeResponse = {
    revoked: true
}

export interface OrganizationsInvitationsRequest {
    params: {
        organizationId: string
    }
}

export type OrganizationsInvitationsResponse = {
    items: {
        createdAt: string
        email: string
        expiresAt: string
        id: string
        invitedBy: string | null
        role: string
        roleLabel: string
        status: 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired'
    }[]
    total: number
}

export type OrganizationsListResponse = {
    items: {
        id: string
        memberCount: number | null
        name: string
        role: string
        roleLabel: string
        slug: string
    }[]
}

export interface OrganizationsMemberRemoveRequest {
    params: {
        organizationId: string
        userId: string
    }
}

export type OrganizationsMemberRemoveResponse = {
    removed: true
}

export interface OrganizationsMembersRequest {
    params: {
        organizationId: string
    }
}

export type OrganizationsMembersResponse = {
    items: {
        email: string
        isYou: boolean
        joinedAt: string | null
        name: string
        role: string
        roleLabel: string
        userId: string
    }[]
    total: number
}

export interface OrganizationsMemberSetRoleRequest {
    params: {
        organizationId: string
        userId: string
    }
    body: {
        role: 'admin' | 'member' | 'viewer'
    }
}

export type OrganizationsMemberSetRoleResponse = {
    email: string
    isYou: boolean
    joinedAt: string | null
    name: string
    role: string
    roleLabel: string
    userId: string
}

export interface OrganizationsRemoveRequest {
    params: {
        organizationId: string
    }
}

export type OrganizationsRemoveResponse = {
    removed: true
}

export interface OrganizationsTransferOwnershipRequest {
    params: {
        organizationId: string
    }
    body: {
        userId: string
    }
}

export type OrganizationsTransferOwnershipResponse = {
    transferred: true
}

export interface OrganizationsUpdateRequest {
    params: {
        organizationId: string
    }
    body?: {
        name?: string
        slug?: string
    }
}

export type OrganizationsUpdateResponse = {
    id: string
    memberCount: number | null
    name: string
    role: string
    roleLabel: string
    slug: string
}

export type PlatformHealthResponse = {
    artifacts: {
        digest: string | null
        name: string
        pinned: boolean
        present: boolean
        reference: string
        source: 'registry' | 'local-build'
        version: string
    }[]
    convergedAt: string | null
    engine: {
        docker: string | null
        managers: number | null
        nodes: number | null
        swarm: string | null
    } | null
    generatedAt: string
    ingress: {
        private: {
            url: string | null
        }
        public: {
            edge: string | null
            url: string | null
        }
    } | null
    mode: 'production' | 'local'
    services: {
        attempt?: number
        healthy: boolean
        latencyMs?: number
        name: string
        reason?: string
        required: boolean
        url: string
    }[]
    state: 'healthy' | 'degraded' | 'unreachable'
}

export type PlatformSummaryResponse = {
    alerts: {
        code:
            | 'node-down'
            | 'deployment-failure-streak'
            | 'backup-failed'
            | 'backup-overdue'
            | 'certificate-expiring'
            | 'certificate-expired'
            | 'api-token-expiring'
            | 'api-token-expired'
            | 'scanner-gate-blocked'
            | 'slo-budget-exhausted'
            | 'slo-burn-rate'
        message: string
        severity: 'blocking' | 'action'
        since: string | null
        subject: string
    }[]
    apiTokens: {
        expired: number
        expiringSoon: number
        scope: 'caller'
        total: number
    } | null
    backups: {
        destination: {
            configured: boolean
            healthy: boolean | null
            label: string | null
            misconfigured: boolean
            reason: string | null
        }
        lastCompleted: {
            createdAt: string
            error: string | null
            id: string
            sizeBytes: number
            status: 'creating' | 'completed' | 'failed'
        } | null
        lastDrill: {
            finishedAt: string
            message: string
            status: 'passed' | 'failed'
        } | null
        latest: {
            createdAt: string
            error: string | null
            id: string
            sizeBytes: number
            status: 'creating' | 'completed' | 'failed'
        } | null
    } | null
    certificates: {
        expired: number
        expiring: number
        expiringSoon: number
        missing: number
        total: number
        valid: number
    } | null
    denied: (
        | 'deployments'
        | 'deploymentAlerts'
        | 'queue'
        | 'inventory'
        | 'nodes'
        | 'engine'
        | 'backups'
        | 'certificates'
        | 'apiTokens'
        | 'slo'
    )[]
    deployments: {
        byStatus: Record<string, number>
        total: number
    } | null
    fleet: {
        engine: {
            active: number
            down: number
            managers: number
            workers: number
        } | null
        registry: {
            active: number
            draining: number
            revoked: number
            suspect: number
        } | null
    }
    generatedAt: string
    inventory: {
        groups: number
        projects: number
        services: number
    } | null
    notChecked: (
        | 'deployments'
        | 'deploymentAlerts'
        | 'queue'
        | 'inventory'
        | 'nodes'
        | 'engine'
        | 'backups'
        | 'certificates'
        | 'apiTokens'
        | 'slo'
    )[]
    queue: {
        dead: number
        ready: number
        running: number
    } | null
    slo: {
        atRisk: number
        exhausted: number
        generatedAt: string
        objectives: {
            burnRate: {
                day: number | null
                oneHour: number | null
                sixHours: number | null
            }
            errorBudget: {
                allowed: number
                consumed: number
                exhausted: boolean
                remaining: number
                remainingRatio: number
            }
            good: number
            key: string
            kind:
                | 'availability'
                | 'latency'
                | 'deployment-success'
                | 'deployment-latency'
            observedP95Ms: number | null
            observedRatio: number | null
            projectId: string
            samples: number
            scope: 'service' | 'project'
            serviceId: string | null
            state: 'meeting' | 'at-risk' | 'exhausted' | 'unknown'
            subject: string
            target: number
            thresholdMs: number | null
            windowSeconds: number
        }[]
    } | null
}

export interface PreviewsAccessRequest {
    params: {
        id: string
    }
}

export type PreviewsAccessResponse = {
    access: {
        enforced: boolean
        mode: 'none' | 'sign-in' | 'token'
        previewId: string
        reason: string | null
        status: 'active' | 'pending' | 'refused'
        updatedAt: string
    } | null
}

export interface PreviewsActionsRequest {
    params: {
        id: string
    }
    query?: {
        limit?: number
        offset?: number
    }
}

export type PreviewsActionsResponse = {
    actions: {
        action:
            | 'trigger'
            | 'retry'
            | 'redeploy'
            | 'extend'
            | 'teardown'
            | 'approve'
            | 'reject'
        actorId: string
        createdAt: string
        detail: Record<string, unknown> | null
        id: string
        outcome: 'succeeded' | 'refused' | 'failed'
        previewId: string | null
        projectId: string | null
        reason: string | null
        serviceId: string | null
    }[]
    limit: number
    offset: number
    total: number
}

export interface PreviewsApprovalsRequest {
    query?: {
        limit?: number
        offset?: number
        previewId?: string
        projectId?: string
        serviceId?: string
        status?: 'pending' | 'approved' | 'rejected' | 'withdrawn'
    }
}

export type PreviewsApprovalsResponse = {
    approvals: {
        baseBranch: string
        connectionId: string
        connectionName: string
        createdAt: string
        decidedAt: string | null
        decidedBy: string | null
        decisionReason: string | null
        headBranch: string | null
        headSha: string
        id: string
        previewId: string
        previewName: string
        previewStatus:
            | 'queued'
            | 'provisioning'
            | 'ready'
            | 'failed'
            | 'destroying'
            | 'destroyed'
            | 'skipped'
        projectId: string
        provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        pullRequestNumber: number
        repositoryFullName: string
        requestedBy: string
        requestedDeliveryId: string | null
        serviceId: string
        serviceName: string
        status: 'pending' | 'approved' | 'rejected' | 'withdrawn'
        updatedAt: string
    }[]
    limit: number
    offset: number
    total: number
}

export interface PreviewsApproveRequest {
    params: {
        approvalId: string
    }
}

export type PreviewsApproveResponse = {
    approval: {
        baseBranch: string
        connectionId: string
        connectionName: string
        createdAt: string
        decidedAt: string | null
        decidedBy: string | null
        decisionReason: string | null
        headBranch: string | null
        headSha: string
        id: string
        previewId: string
        previewName: string
        previewStatus:
            | 'queued'
            | 'provisioning'
            | 'ready'
            | 'failed'
            | 'destroying'
            | 'destroyed'
            | 'skipped'
        projectId: string
        provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        pullRequestNumber: number
        repositoryFullName: string
        requestedBy: string
        requestedDeliveryId: string | null
        serviceId: string
        serviceName: string
        status: 'pending' | 'approved' | 'rejected' | 'withdrawn'
        updatedAt: string
    }
    preview: {
        deploymentId: string | null
        id: string
        reason: string | null
        serviceId: string
        status:
            | 'queued'
            | 'provisioning'
            | 'ready'
            | 'failed'
            | 'destroying'
            | 'destroyed'
            | 'skipped'
    }
}

export interface PreviewsConnectionsBranchesRequest {
    params: {
        id: string
        owner: string
        repository: string
    }
}

export type PreviewsConnectionsBranchesResponse = {
    branches: {
        commitSha: string | null
        isDefault: boolean
        name: string
    }[]
}

export interface PreviewsConnectionsCreateRequest {
    body: {
        accessToken?: string
        appId?: string
        authKind: 'app' | 'token' | 'app_password'
        baseUrl?: string
        clientId?: string
        clientSecret?: string
        installationId?: string
        name: string
        privateKey?: string
        provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        registerWebhook?: {
            repositoryFullName: string
        }
        username?: string
        webhookSecret?: string
    }
}

export type PreviewsConnectionsCreateResponse = {
    connection: {
        accountLogin: string | null
        appId: string | null
        authKind: 'app' | 'token' | 'app_password'
        baseUrl: string
        capabilities: {
            branchRead: boolean
            checkRuns: boolean
            repositoryRead: boolean
            statusWrite: boolean
            webhookRegistration: boolean
        }
        clientId: string | null
        createdAt: string
        id: string
        installationId: string | null
        isActive: boolean
        lastProbedAt: string | null
        name: string
        provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        status: 'connected' | 'not_configured' | 'unauthorized' | 'error'
        statusDetail: string | null
        updatedAt: string
        username: string | null
        webhookConfigured: boolean
        webhookUrl: string | null
    }
    probe: {
        accountLogin: string | null
        capabilities: {
            branchRead: boolean
            checkRuns: boolean
            repositoryRead: boolean
            statusWrite: boolean
            webhookRegistration: boolean
        }
        checkedAt: string
        detail: string | null
        id: string
        status: 'connected' | 'not_configured' | 'unauthorized' | 'error'
    }
}

export interface PreviewsConnectionsGetRequest {
    params: {
        id: string
    }
}

export type PreviewsConnectionsGetResponse = {
    accountLogin: string | null
    appId: string | null
    authKind: 'app' | 'token' | 'app_password'
    baseUrl: string
    capabilities: {
        branchRead: boolean
        checkRuns: boolean
        repositoryRead: boolean
        statusWrite: boolean
        webhookRegistration: boolean
    }
    clientId: string | null
    createdAt: string
    id: string
    installationId: string | null
    isActive: boolean
    lastProbedAt: string | null
    name: string
    provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
    status: 'connected' | 'not_configured' | 'unauthorized' | 'error'
    statusDetail: string | null
    updatedAt: string
    username: string | null
    webhookConfigured: boolean
    webhookUrl: string | null
}

export type PreviewsConnectionsListResponse = {
    connections: {
        accountLogin: string | null
        appId: string | null
        authKind: 'app' | 'token' | 'app_password'
        baseUrl: string
        capabilities: {
            branchRead: boolean
            checkRuns: boolean
            repositoryRead: boolean
            statusWrite: boolean
            webhookRegistration: boolean
        }
        clientId: string | null
        createdAt: string
        id: string
        installationId: string | null
        isActive: boolean
        lastProbedAt: string | null
        name: string
        provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        status: 'connected' | 'not_configured' | 'unauthorized' | 'error'
        statusDetail: string | null
        updatedAt: string
        username: string | null
        webhookConfigured: boolean
        webhookUrl: string | null
    }[]
}

export interface PreviewsConnectionsProbeRequest {
    params: {
        id: string
    }
}

export type PreviewsConnectionsProbeResponse = {
    accountLogin: string | null
    capabilities: {
        branchRead: boolean
        checkRuns: boolean
        repositoryRead: boolean
        statusWrite: boolean
        webhookRegistration: boolean
    }
    checkedAt: string
    detail: string | null
    id: string
    status: 'connected' | 'not_configured' | 'unauthorized' | 'error'
}

export interface PreviewsConnectionsRegisterWebhookRequest {
    params: {
        id: string
    }
    body: {
        repositoryFullName: string
    }
}

export type PreviewsConnectionsRegisterWebhookResponse = {
    reason: string | null
    registered: boolean
    url: string | null
    webhookId: string | null
}

export interface PreviewsConnectionsRemoveRequest {
    params: {
        id: string
    }
    body: {
        confirm: true
    }
}

export type PreviewsConnectionsRemoveResponse = {
    alreadyGone: boolean
    id: string
    removed: boolean
}

export interface PreviewsConnectionsRepositoriesRequest {
    params: {
        id: string
    }
    query?: {
        limit?: number
        page?: number
    }
}

export type PreviewsConnectionsRepositoriesResponse = {
    repositories: {
        defaultBranch: string
        description: string | null
        fullName: string
        id: string
        name: string
        owner: string
        private: boolean
        updatedAt: string | null
        url: string
    }[]
    truncated: boolean
}

export interface PreviewsConnectionsUpdateRequest {
    params: {
        id: string
    }
    body?: {
        accessToken?: string
        appId?: string
        authKind?: 'app' | 'token' | 'app_password'
        baseUrl?: string
        clientId?: string
        clientSecret?: string
        installationId?: string
        name?: string
        privateKey?: string
        provider?: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        registerWebhook?: {
            repositoryFullName: string
        }
        username?: string
        webhookSecret?: string
    }
}

export type PreviewsConnectionsUpdateResponse = {
    connection: {
        accountLogin: string | null
        appId: string | null
        authKind: 'app' | 'token' | 'app_password'
        baseUrl: string
        capabilities: {
            branchRead: boolean
            checkRuns: boolean
            repositoryRead: boolean
            statusWrite: boolean
            webhookRegistration: boolean
        }
        clientId: string | null
        createdAt: string
        id: string
        installationId: string | null
        isActive: boolean
        lastProbedAt: string | null
        name: string
        provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        status: 'connected' | 'not_configured' | 'unauthorized' | 'error'
        statusDetail: string | null
        updatedAt: string
        username: string | null
        webhookConfigured: boolean
        webhookUrl: string | null
    }
    probe: {
        accountLogin: string | null
        capabilities: {
            branchRead: boolean
            checkRuns: boolean
            repositoryRead: boolean
            statusWrite: boolean
            webhookRegistration: boolean
        }
        checkedAt: string
        detail: string | null
        id: string
        status: 'connected' | 'not_configured' | 'unauthorized' | 'error'
    }
}

export interface PreviewsDependencyBindingsRequest {
    query: {
        serviceId: string
    }
}

export type PreviewsDependencyBindingsResponse = {
    bindings: {
        createdAt: string
        createdBy: string
        dependencyKey: string
        dependencyServiceId: string | null
        externalUrl: string | null
        id: string
        linkConfig: Record<string, string>
        mode: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
        projectId: string
        seed: 'none' | 'schema' | 'latest-backup'
        serviceId: string
        updatedAt: string
        updatedBy: string | null
    }[]
}

export interface PreviewsExtendRequest {
    params: {
        id: string
    }
    body?: {
        hours?: number
    }
}

export type PreviewsExtendResponse = {
    extendedHours: number
    id: string
    previousTtlAt: string | null
    ttlAt: string | null
}

export interface PreviewsGetRequest {
    params: {
        id: string
    }
}

export type PreviewsGetResponse = {
    baseBranch: string
    closedAt: string | null
    connectionId: string
    connectionName: string
    createdAt: string
    deploymentId: string | null
    deploymentStatus: string | null
    environmentName: string
    headBranch: string | null
    headSha: string
    id: string
    lastDeliveryId: string | null
    previewDomain: string | null
    previewName: string
    previewUrl: string | null
    projectId: string
    provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
    pullRequestNumber: number
    repositoryFullName: string
    repositoryUrl: string
    serviceId: string
    serviceName: string
    status:
        | 'queued'
        | 'provisioning'
        | 'ready'
        | 'failed'
        | 'destroying'
        | 'destroyed'
        | 'skipped'
    statusCheck: {
        commitSha: string
        context: string
        externalCheckId: string | null
        id: string
        refusalReason: string | null
        state: 'queued' | 'in_progress' | 'success' | 'failure' | 'error'
        targetUrl: string | null
        updatedAt: string
    } | null
    statusDetail: string | null
    ttlAt: string | null
    updatedAt: string
}

export interface PreviewsListRequest {
    query?: {
        connectionId?: string
        limit?: number
        offset?: number
        projectId?: string
        provider?: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        serviceId?: string
        status?:
            | 'queued'
            | 'provisioning'
            | 'ready'
            | 'failed'
            | 'destroying'
            | 'destroyed'
            | 'skipped'
    }
}

export type PreviewsListResponse = {
    limit: number
    offset: number
    previews: {
        baseBranch: string
        closedAt: string | null
        connectionId: string
        connectionName: string
        createdAt: string
        deploymentId: string | null
        deploymentStatus: string | null
        environmentName: string
        headBranch: string | null
        headSha: string
        id: string
        lastDeliveryId: string | null
        previewDomain: string | null
        previewName: string
        previewUrl: string | null
        projectId: string
        provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        pullRequestNumber: number
        repositoryFullName: string
        repositoryUrl: string
        serviceId: string
        serviceName: string
        status:
            | 'queued'
            | 'provisioning'
            | 'ready'
            | 'failed'
            | 'destroying'
            | 'destroyed'
            | 'skipped'
        statusCheck: {
            commitSha: string
            context: string
            externalCheckId: string | null
            id: string
            refusalReason: string | null
            state: 'queued' | 'in_progress' | 'success' | 'failure' | 'error'
            targetUrl: string | null
            updatedAt: string
        } | null
        statusDetail: string | null
        ttlAt: string | null
        updatedAt: string
    }[]
    total: number
}

export interface PreviewsRedeployRequest {
    params: {
        id: string
    }
}

export type PreviewsRedeployResponse = {
    deploymentId: string | null
    id: string
    reason: string | null
    serviceId: string
    status:
        | 'queued'
        | 'provisioning'
        | 'ready'
        | 'failed'
        | 'destroying'
        | 'destroyed'
        | 'skipped'
}

export interface PreviewsRejectRequest {
    params: {
        approvalId: string
    }
    body?: {
        reason?: string
    }
}

export type PreviewsRejectResponse = {
    approval: {
        baseBranch: string
        connectionId: string
        connectionName: string
        createdAt: string
        decidedAt: string | null
        decidedBy: string | null
        decisionReason: string | null
        headBranch: string | null
        headSha: string
        id: string
        previewId: string
        previewName: string
        previewStatus:
            | 'queued'
            | 'provisioning'
            | 'ready'
            | 'failed'
            | 'destroying'
            | 'destroyed'
            | 'skipped'
        projectId: string
        provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        pullRequestNumber: number
        repositoryFullName: string
        requestedBy: string
        requestedDeliveryId: string | null
        serviceId: string
        serviceName: string
        status: 'pending' | 'approved' | 'rejected' | 'withdrawn'
        updatedAt: string
    }
    preview: {
        deploymentId: string | null
        id: string
        reason: string | null
        serviceId: string
        status:
            | 'queued'
            | 'provisioning'
            | 'ready'
            | 'failed'
            | 'destroying'
            | 'destroyed'
            | 'skipped'
    }
}

export interface PreviewsRemoveRequest {
    params: {
        id: string
    }
    body: {
        confirm: true
        reason?: string
    }
}

export type PreviewsRemoveResponse = {
    alreadyGone: boolean
    destroyed: boolean
    id: string
    resourceRemoved: boolean
    status:
        | 'queued'
        | 'provisioning'
        | 'ready'
        | 'failed'
        | 'destroying'
        | 'destroyed'
        | 'skipped'
}

export interface PreviewsRemoveDependencyBindingRequest {
    params: {
        id: string
    }
    body: {
        confirm: true
    }
}

export type PreviewsRemoveDependencyBindingResponse = {
    alreadyGone: boolean
    id: string
    removed: boolean
}

export interface PreviewsRemoveSecretBindingRequest {
    params: {
        id: string
    }
    body: {
        confirm: true
    }
}

export type PreviewsRemoveSecretBindingResponse = {
    alreadyGone: boolean
    id: string
    removed: boolean
}

export interface PreviewsRetryRequest {
    params: {
        id: string
    }
}

export type PreviewsRetryResponse = {
    deploymentId: string | null
    id: string
    reason: string | null
    serviceId: string
    status:
        | 'queued'
        | 'provisioning'
        | 'ready'
        | 'failed'
        | 'destroying'
        | 'destroyed'
        | 'skipped'
}

export interface PreviewsSecretBindingsRequest {
    query: {
        serviceId: string
    }
}

export type PreviewsSecretBindingsResponse = {
    bindings: {
        createdAt: string
        createdBy: string
        hasValue: boolean
        id: string
        key: string
        projectId: string
        required: boolean
        secretRef: string | null
        serviceId: string
        source: 'literal' | 'environment-variable' | 'platform-secret'
        updatedAt: string
        updatedBy: string | null
    }[]
}

export interface PreviewsTriggerRequest {
    body: {
        baseBranch: string
        connectionId: string
        headBranch: string
        headSha: string
        pullRequestNumber: number
        pullRequestUrl?: string
        serviceId: string
    }
}

export type PreviewsTriggerResponse = {
    deploymentId: string | null
    id: string
    reason: string | null
    serviceId: string
    status:
        | 'queued'
        | 'provisioning'
        | 'ready'
        | 'failed'
        | 'destroying'
        | 'destroyed'
        | 'skipped'
}

export interface PreviewsUpsertDependencyBindingRequest {
    body: {
        dependencyKey: string
        dependencyServiceId?: string
        externalUrl?: string
        linkConfig?: Record<string, string>
        mode: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
        seed?: 'none' | 'schema' | 'latest-backup'
        serviceId: string
    }
}

export type PreviewsUpsertDependencyBindingResponse = {
    createdAt: string
    createdBy: string
    dependencyKey: string
    dependencyServiceId: string | null
    externalUrl: string | null
    id: string
    linkConfig: Record<string, string>
    mode: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
    projectId: string
    seed: 'none' | 'schema' | 'latest-backup'
    serviceId: string
    updatedAt: string
    updatedBy: string | null
}

export interface PreviewsUpsertSecretBindingRequest {
    body: {
        key: string
        required?: boolean
        secretRef?: string
        serviceId: string
        source: 'literal' | 'environment-variable' | 'platform-secret'
        value?: string
    }
}

export type PreviewsUpsertSecretBindingResponse = {
    createdAt: string
    createdBy: string
    hasValue: boolean
    id: string
    key: string
    projectId: string
    required: boolean
    secretRef: string | null
    serviceId: string
    source: 'literal' | 'environment-variable' | 'platform-secret'
    updatedAt: string
    updatedBy: string | null
}

export interface ProjectsAddDomainRequest {
    params: {
        projectId: string
    }
    body: {
        domain: string
        isPrimary?: boolean
        verificationMethod?: 'txt_record' | 'cname_record'
    }
}

export type ProjectsAddDomainResponse = {
    domain: string
    id: string
    instructions: string
    method: 'txt_record' | 'cname_record'
    recordName: string
    recordValue: string
}

export interface ProjectsArchiveRequest {
    params: {
        projectId: string
    }
}

export type ProjectsArchiveResponse = {
    project: {
        archivedAt: string | null
        baseDomain: string | null
        createdAt: string
        description: string | null
        id: string
        name: string
        network: {
            autoProvisionRecords: boolean
            dnsProviderId: string | null
            proxiedDefault: boolean
            recordContent: string | null
            recordType: 'A' | 'AAAA' | 'CNAME' | 'TXT'
            wildcardSubdomains: boolean
            zoneId: string | null
            zoneName: string | null
        } | null
        ownerId: string
        planId: 'free' | 'starter' | 'team' | 'enterprise'
        settings: {
            allowForkPrPreviews?: boolean
            allowedDomains?: string[]
            autoCleanupDays?: number
            autoDeployEnabled?: boolean
            basicAuthPassword?: string
            basicAuthUsername?: string
            contracts?: Record<
                string,
                {
                    contractRef: string
                    description?: string
                    source:
                        | {
                              kind: 'openapi'
                              path: string
                          }
                        | {
                              kind: 'proto'
                              path: string
                          }
                        | {
                              kind: 'json-schema'
                              path: string
                          }
                    version: string
                }
            >
            defaultBranch?: string
            defaultCpuLimit?: string
            defaultEnvironmentVariables?: Record<string, string>
            defaultMemoryLimit?: string
            defaultStorageLimit?: string
            deploymentStrategy?: 'rolling' | 'blue_green' | 'canary'
            deploymentTimeout?: number
            developmentEnvironmentVariables?: Record<string, string>
            emailRecipients?: string[]
            enableBasicAuth?: boolean
            enableEmailNotifications?: boolean
            enableHttpsRedirect?: boolean
            enablePreviewEnvironments?: boolean
            enableRollback?: boolean
            enableSlackNotifications?: boolean
            healthCheckTimeout?: number
            ipWhitelist?: string[]
            maxConcurrentDeployments?: number
            maxCpuLimit?: string | null
            maxMemoryLimit?: string | null
            maxPreviewEnvironments?: number
            maxReplicasPerService?: number | null
            maxServicesPerProject?: number
            maxStorageBytes?: number | null
            notifyOnDeploymentFailure?: boolean
            notifyOnDeploymentSuccess?: boolean
            notifyOnServiceDown?: boolean
            productionEnvironmentVariables?: Record<string, string>
            requireApprovalForProduction?: boolean
            slackWebhookUrl?: string
            stagingEnvironmentVariables?: Record<string, string>
            webhookSecret?: string
        } | null
        updatedAt: string
    }
    stops: string[]
}

export interface ProjectsCreateRequest {
    body: {
        baseDomain?: string
        description?: string
        name: string
    }
}

export type ProjectsCreateResponse = {
    id: string
    name: string
}

export interface ProjectsGetRequest {
    params: {
        projectId: string
    }
}

export type ProjectsGetResponse = {
    domains: {
        allowedSubdomains: string[]
        domain: string
        id: string
        lastCheckedAt: string | null
        primary: boolean
        verification: 'pending' | 'verified' | 'failed'
        verificationMethod: 'txt_record' | 'cname_record'
        verificationToken: string
        verifiedAt: string | null
    }[]
    environments: {
        active: boolean
        description: string | null
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        requireApproval: boolean
        slug: string
        status: string
    }[]
    generatedAt: string
    notChecked: ('services' | 'releases' | 'environments' | 'domains')[]
    project: {
        archived: boolean
        baseDomain: string | null
        createdAt: string
        description: string | null
        environments: number
        id: string
        latestRelease: {
            createdAt: string
            id: string
            status:
                | 'pending'
                | 'awaiting_approval'
                | 'queued'
                | 'building'
                | 'deploying'
                | 'success'
                | 'failed'
                | 'cancelled'
        } | null
        members: number
        name: string
        ownerId: string
        services: number
        updatedAt: string
    }
    services: {
        active: boolean
        description: string | null
        id: string
        latestRelease: {
            createdAt: string
            id: string
            status:
                | 'pending'
                | 'awaiting_approval'
                | 'queued'
                | 'building'
                | 'deploying'
                | 'success'
                | 'failed'
                | 'cancelled'
        } | null
        name: string
        port: number | null
        providerId: string
        type: string
        updatedAt: string
    }[]
    viewerId: string
    viewerIsOwner: boolean
}

export interface ProjectsInvitationsAcceptRequest {
    params: {
        token: string
    }
}

export type ProjectsInvitationsAcceptResponse = {
    projectId: string
    projectName: string
    role: 'maintainer' | 'deployer' | 'member'
}

export interface ProjectsInvitationsCreateRequest {
    params: {
        projectId: string
    }
    body: {
        email: string
        role: 'maintainer' | 'deployer' | 'member'
    }
}

export type ProjectsInvitationsCreateResponse = {
    acceptPath: string
    delivery: {
        mailSent: false
        method: 'link'
        note: string
    }
    invitation: {
        acceptedAt: string | null
        createdAt: string
        email: string
        expiresAt: string
        id: string
        invitedBy: string
        permissions: {
            canDeleteDeployments?: boolean
            canDeploy?: boolean
            canManageCollaborators?: boolean
            canManageServices?: boolean
            canViewLogs?: boolean
        } | null
        projectId: string
        revokedAt: string | null
        role: 'maintainer' | 'deployer' | 'member'
        status: 'pending' | 'accepted' | 'revoked' | 'expired'
    }
    token: string
}

export interface ProjectsInvitationsListRequest {
    params: {
        projectId: string
    }
}

export type ProjectsInvitationsListResponse = {
    invitations: {
        acceptedAt: string | null
        createdAt: string
        email: string
        expiresAt: string
        id: string
        invitedBy: string
        permissions: {
            canDeleteDeployments?: boolean
            canDeploy?: boolean
            canManageCollaborators?: boolean
            canManageServices?: boolean
            canViewLogs?: boolean
        } | null
        projectId: string
        revokedAt: string | null
        role: 'maintainer' | 'deployer' | 'member'
        status: 'pending' | 'accepted' | 'revoked' | 'expired'
    }[]
}

export interface ProjectsInvitationsPreviewRequest {
    params: {
        token: string
    }
}

export type ProjectsInvitationsPreviewResponse = {
    email: string
    expiresAt: string
    projectId: string
    projectName: string
    reason: string | null
    role: 'maintainer' | 'deployer' | 'member'
    valid: boolean
}

export interface ProjectsInvitationsRevokeRequest {
    params: {
        invitationId: string
        projectId: string
    }
}

export type ProjectsInvitationsRevokeResponse = {
    message: string
    success: true
}

export interface ProjectsListRequest {
    query?: {
        archived?: boolean
        limit?: number
        offset?: number
        search?: string
        sortBy?: 'updatedAt' | 'createdAt' | 'name'
        sortDirection?: 'asc' | 'desc'
    }
}

export type ProjectsListResponse = {
    items: {
        archived: boolean
        baseDomain: string | null
        createdAt: string
        description: string | null
        environments: number
        id: string
        latestRelease: {
            createdAt: string
            id: string
            status:
                | 'pending'
                | 'awaiting_approval'
                | 'queued'
                | 'building'
                | 'deploying'
                | 'success'
                | 'failed'
                | 'cancelled'
        } | null
        members: number
        name: string
        ownerId: string
        services: number
        updatedAt: string
    }[]
    total: number
}

export interface ProjectsMembersListRequest {
    params: {
        projectId: string
    }
}

export type ProjectsMembersListResponse = {
    members: {
        acceptedAt: string | null
        createdAt: string
        id: string
        invitedAt: string
        invitedBy: string | null
        permissions: {
            canDeleteDeployments?: boolean
            canDeploy?: boolean
            canManageCollaborators?: boolean
            canManageServices?: boolean
            canViewLogs?: boolean
        } | null
        projectId: string
        role: 'owner' | 'maintainer' | 'deployer' | 'member'
        updatedAt: string
        userId: string
    }[]
}

export interface ProjectsOwnershipAcceptRequest {
    params: {
        transferId: string
    }
}

export type ProjectsOwnershipAcceptResponse = {
    ownerId: string
    previousOwnerId: string
    projectId: string
}

export interface ProjectsOwnershipCancelRequest {
    params: {
        projectId: string
    }
}

export type ProjectsOwnershipCancelResponse = {
    message: string
    success: true
}

export interface ProjectsOwnershipDeclineRequest {
    params: {
        transferId: string
    }
}

export type ProjectsOwnershipDeclineResponse = {
    message: string
    success: true
}

export interface ProjectsOwnershipGetRequest {
    params: {
        projectId: string
    }
}

export type ProjectsOwnershipGetResponse = {
    offer: {
        createdAt: string
        expiresAt: string
        fromUserId: string
        id: string
        preview: {
            archived: boolean
            billing: {
                attributionFrom: string
                attributionTo: string
                note: string
            }
            canTransfer: boolean
            from: {
                becomes: 'owner' | 'maintainer' | 'deployer' | 'member'
                capabilities: {
                    gains: string[]
                    loses: string[]
                }
                role: 'owner' | 'maintainer' | 'deployer' | 'member'
                userId: string
            }
            projectId: string
            projectName: string
            quota: {
                note: string
                planId: string
                seatsLimit: number
                seatsUsed: number
            }
            refusal: {
                code:
                    | 'NOT_OWNER'
                    | 'TARGET_NOT_MEMBER'
                    | 'TARGET_ROLE_TOO_LOW'
                    | 'PROJECT_ARCHIVED'
                    | 'TRANSFER_PENDING'
                message: string
            } | null
            to: {
                becomes: 'owner' | 'maintainer' | 'deployer' | 'member'
                capabilities: {
                    gains: string[]
                    loses: string[]
                }
                requiredRole: 'maintainer'
                role: 'owner' | 'maintainer' | 'deployer' | 'member' | null
                userId: string
            }
            warnings: string[]
        }
        projectId: string
        resolvedAt: string | null
        status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired'
        toUserId: string
    } | null
}

export interface ProjectsOwnershipOfferRequest {
    params: {
        projectId: string
    }
    body: {
        note?: string
        userId: string
    }
}

export type ProjectsOwnershipOfferResponse = {
    createdAt: string
    expiresAt: string
    fromUserId: string
    id: string
    preview: {
        archived: boolean
        billing: {
            attributionFrom: string
            attributionTo: string
            note: string
        }
        canTransfer: boolean
        from: {
            becomes: 'owner' | 'maintainer' | 'deployer' | 'member'
            capabilities: {
                gains: string[]
                loses: string[]
            }
            role: 'owner' | 'maintainer' | 'deployer' | 'member'
            userId: string
        }
        projectId: string
        projectName: string
        quota: {
            note: string
            planId: string
            seatsLimit: number
            seatsUsed: number
        }
        refusal: {
            code:
                | 'NOT_OWNER'
                | 'TARGET_NOT_MEMBER'
                | 'TARGET_ROLE_TOO_LOW'
                | 'PROJECT_ARCHIVED'
                | 'TRANSFER_PENDING'
            message: string
        } | null
        to: {
            becomes: 'owner' | 'maintainer' | 'deployer' | 'member'
            capabilities: {
                gains: string[]
                loses: string[]
            }
            requiredRole: 'maintainer'
            role: 'owner' | 'maintainer' | 'deployer' | 'member' | null
            userId: string
        }
        warnings: string[]
    }
    projectId: string
    resolvedAt: string | null
    status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired'
    toUserId: string
}

export interface ProjectsOwnershipPreviewRequest {
    params: {
        projectId: string
    }
    query: {
        userId: string
    }
}

export type ProjectsOwnershipPreviewResponse = {
    archived: boolean
    billing: {
        attributionFrom: string
        attributionTo: string
        note: string
    }
    canTransfer: boolean
    from: {
        becomes: 'owner' | 'maintainer' | 'deployer' | 'member'
        capabilities: {
            gains: string[]
            loses: string[]
        }
        role: 'owner' | 'maintainer' | 'deployer' | 'member'
        userId: string
    }
    projectId: string
    projectName: string
    quota: {
        note: string
        planId: string
        seatsLimit: number
        seatsUsed: number
    }
    refusal: {
        code:
            | 'NOT_OWNER'
            | 'TARGET_NOT_MEMBER'
            | 'TARGET_ROLE_TOO_LOW'
            | 'PROJECT_ARCHIVED'
            | 'TRANSFER_PENDING'
        message: string
    } | null
    to: {
        becomes: 'owner' | 'maintainer' | 'deployer' | 'member'
        capabilities: {
            gains: string[]
            loses: string[]
        }
        requiredRole: 'maintainer'
        role: 'owner' | 'maintainer' | 'deployer' | 'member' | null
        userId: string
    }
    warnings: string[]
}

export interface ProjectsRemoveDomainRequest {
    params: {
        domainId: string
        projectId: string
    }
}

export type ProjectsRemoveDomainResponse = {
    message: string | null
    ok: boolean
}

export interface ProjectsResourceConfigReadRequest {
    params: {
        projectId: string
    }
}

export type ProjectsResourceConfigReadResponse = {
    defaultCpuLimit: string
    defaultMemoryLimit: string
    defaultStorageLimit: string
    maxCpuLimit?: string | null
    maxMemoryLimit?: string | null
    maxReplicasPerService?: number | null
    maxServicesPerProject: number
    maxStorageBytes?: number | null
}

export interface ProjectsResourceConfigUpdateRequest {
    params: {
        projectId: string
    }
    body?: {
        defaultCpuLimit?: string
        defaultMemoryLimit?: string
        defaultStorageLimit?: string
        maxCpuLimit?: string | null
        maxMemoryLimit?: string | null
        maxReplicasPerService?: number | null
        maxServicesPerProject?: number
        maxStorageBytes?: number | null
    }
}

export type ProjectsResourceConfigUpdateResponse = {
    defaultCpuLimit: string
    defaultMemoryLimit: string
    defaultStorageLimit: string
    maxCpuLimit?: string | null
    maxMemoryLimit?: string | null
    maxReplicasPerService?: number | null
    maxServicesPerProject: number
    maxStorageBytes?: number | null
}

export interface ProjectsRestoreRequest {
    params: {
        projectId: string
    }
}

export type ProjectsRestoreResponse = {
    archivedAt: string | null
    baseDomain: string | null
    createdAt: string
    description: string | null
    id: string
    name: string
    network: {
        autoProvisionRecords: boolean
        dnsProviderId: string | null
        proxiedDefault: boolean
        recordContent: string | null
        recordType: 'A' | 'AAAA' | 'CNAME' | 'TXT'
        wildcardSubdomains: boolean
        zoneId: string | null
        zoneName: string | null
    } | null
    ownerId: string
    planId: 'free' | 'starter' | 'team' | 'enterprise'
    settings: {
        allowForkPrPreviews?: boolean
        allowedDomains?: string[]
        autoCleanupDays?: number
        autoDeployEnabled?: boolean
        basicAuthPassword?: string
        basicAuthUsername?: string
        contracts?: Record<
            string,
            {
                contractRef: string
                description?: string
                source:
                    | {
                          kind: 'openapi'
                          path: string
                      }
                    | {
                          kind: 'proto'
                          path: string
                      }
                    | {
                          kind: 'json-schema'
                          path: string
                      }
                version: string
            }
        >
        defaultBranch?: string
        defaultCpuLimit?: string
        defaultEnvironmentVariables?: Record<string, string>
        defaultMemoryLimit?: string
        defaultStorageLimit?: string
        deploymentStrategy?: 'rolling' | 'blue_green' | 'canary'
        deploymentTimeout?: number
        developmentEnvironmentVariables?: Record<string, string>
        emailRecipients?: string[]
        enableBasicAuth?: boolean
        enableEmailNotifications?: boolean
        enableHttpsRedirect?: boolean
        enablePreviewEnvironments?: boolean
        enableRollback?: boolean
        enableSlackNotifications?: boolean
        healthCheckTimeout?: number
        ipWhitelist?: string[]
        maxConcurrentDeployments?: number
        maxCpuLimit?: string | null
        maxMemoryLimit?: string | null
        maxPreviewEnvironments?: number
        maxReplicasPerService?: number | null
        maxServicesPerProject?: number
        maxStorageBytes?: number | null
        notifyOnDeploymentFailure?: boolean
        notifyOnDeploymentSuccess?: boolean
        notifyOnServiceDown?: boolean
        productionEnvironmentVariables?: Record<string, string>
        requireApprovalForProduction?: boolean
        slackWebhookUrl?: string
        stagingEnvironmentVariables?: Record<string, string>
        webhookSecret?: string
    } | null
    updatedAt: string
}

export interface ProjectsTransferCloneRequest {
    params: {
        projectId: string
    }
    body?: {
        conflictPolicy?: 'fail' | 'skip' | 'rename'
        domainSuffix?: string
        name?: string
        serviceIds?: string[]
        serviceNames?: string[]
        targetProjectId?: string
    }
}

export type ProjectsTransferCloneResponse = {
    dryRun: boolean
    errors: {
        message: string
    }[]
    projectCreated: boolean
    projectId: string | null
    projectName: string
    requiredSecrets: {
        key: string
        resource:
            'project' | 'group' | 'environment' | 'service' | 'deployment-rule'
        resourceKey: string | null
        value: 'REQUIRED_SECRET'
    }[]
    resources: {
        action:
            | 'created'
            | 'reused'
            | 'renamed'
            | 'skipped'
            | 'updated'
            | 'deleted'
            | 'would-create'
            | 'would-reuse'
            | 'would-rename'
            | 'would-skip'
            | 'conflict'
        kind:
            | 'project'
            | 'project-settings'
            | 'group'
            | 'environment'
            | 'service'
            | 'project-domain'
            | 'service-domain'
            | 'schedule'
            | 'deployment-rule'
            | 'service-environment'
            | 'dependency'
            | 'variable'
        reason: string | null
        sourceKey: string | null
        sourceName: string | null
        targetId: string | null
        targetName: string | null
    }[]
    status: 'success' | 'partial' | 'failed'
    summary: {
        created: number
        failed: number
        renamed: number
        requiredSecrets: number
        reused: number
        skipped: number
    }
}

export interface ProjectsTransferExportRequest {
    params: {
        projectId: string
    }
    query?: {
        format?: 'json' | 'yaml'
    }
}

export type ProjectsTransferExportResponse = {
    checksum: string
    content: string
    contentType: 'application/json' | 'application/yaml'
    exportedAt: string
    filename: string
    format: 'json' | 'yaml'
    schemaVersion: 'deployer.project-export/v1'
}

export interface ProjectsTransferImportRequest {
    body: {
        conflictPolicy?: 'fail' | 'skip' | 'rename'
        content: string
        domainSuffix?: string
        dryRun?: boolean
        targetProjectId?: string
        targetProjectName?: string
    }
}

export type ProjectsTransferImportResponse = {
    dryRun: boolean
    errors: {
        message: string
    }[]
    projectCreated: boolean
    projectId: string | null
    projectName: string
    requiredSecrets: {
        key: string
        resource:
            'project' | 'group' | 'environment' | 'service' | 'deployment-rule'
        resourceKey: string | null
        value: 'REQUIRED_SECRET'
    }[]
    resources: {
        action:
            | 'created'
            | 'reused'
            | 'renamed'
            | 'skipped'
            | 'updated'
            | 'deleted'
            | 'would-create'
            | 'would-reuse'
            | 'would-rename'
            | 'would-skip'
            | 'conflict'
        kind:
            | 'project'
            | 'project-settings'
            | 'group'
            | 'environment'
            | 'service'
            | 'project-domain'
            | 'service-domain'
            | 'schedule'
            | 'deployment-rule'
            | 'service-environment'
            | 'dependency'
            | 'variable'
        reason: string | null
        sourceKey: string | null
        sourceName: string | null
        targetId: string | null
        targetName: string | null
    }[]
    status: 'success' | 'partial' | 'failed'
    summary: {
        created: number
        failed: number
        renamed: number
        requiredSecrets: number
        reused: number
        skipped: number
    }
}

export interface ProjectsTransferMoveGroupRequest {
    params: {
        groupId: string
    }
    body: {
        conflictPolicy?: 'fail' | 'skip' | 'rename'
        targetGroupId?: string
        targetProjectId: string
    }
}

export type ProjectsTransferMoveGroupResponse = {
    dryRun: boolean
    errors: {
        message: string
    }[]
    projectCreated: boolean
    projectId: string | null
    projectName: string
    requiredSecrets: {
        key: string
        resource:
            'project' | 'group' | 'environment' | 'service' | 'deployment-rule'
        resourceKey: string | null
        value: 'REQUIRED_SECRET'
    }[]
    resources: {
        action:
            | 'created'
            | 'reused'
            | 'renamed'
            | 'skipped'
            | 'updated'
            | 'deleted'
            | 'would-create'
            | 'would-reuse'
            | 'would-rename'
            | 'would-skip'
            | 'conflict'
        kind:
            | 'project'
            | 'project-settings'
            | 'group'
            | 'environment'
            | 'service'
            | 'project-domain'
            | 'service-domain'
            | 'schedule'
            | 'deployment-rule'
            | 'service-environment'
            | 'dependency'
            | 'variable'
        reason: string | null
        sourceKey: string | null
        sourceName: string | null
        targetId: string | null
        targetName: string | null
    }[]
    status: 'success' | 'partial' | 'failed'
    summary: {
        created: number
        failed: number
        renamed: number
        requiredSecrets: number
        reused: number
        skipped: number
    }
}

export interface ProjectsTransferMoveServiceRequest {
    params: {
        serviceId: string
    }
    body: {
        conflictPolicy?: 'fail' | 'skip' | 'rename'
        targetGroupId?: string
        targetProjectId: string
    }
}

export type ProjectsTransferMoveServiceResponse = {
    dryRun: boolean
    errors: {
        message: string
    }[]
    projectCreated: boolean
    projectId: string | null
    projectName: string
    requiredSecrets: {
        key: string
        resource:
            'project' | 'group' | 'environment' | 'service' | 'deployment-rule'
        resourceKey: string | null
        value: 'REQUIRED_SECRET'
    }[]
    resources: {
        action:
            | 'created'
            | 'reused'
            | 'renamed'
            | 'skipped'
            | 'updated'
            | 'deleted'
            | 'would-create'
            | 'would-reuse'
            | 'would-rename'
            | 'would-skip'
            | 'conflict'
        kind:
            | 'project'
            | 'project-settings'
            | 'group'
            | 'environment'
            | 'service'
            | 'project-domain'
            | 'service-domain'
            | 'schedule'
            | 'deployment-rule'
            | 'service-environment'
            | 'dependency'
            | 'variable'
        reason: string | null
        sourceKey: string | null
        sourceName: string | null
        targetId: string | null
        targetName: string | null
    }[]
    status: 'success' | 'partial' | 'failed'
    summary: {
        created: number
        failed: number
        renamed: number
        requiredSecrets: number
        reused: number
        skipped: number
    }
}

export interface ProjectsTransferPreviewImportRequest {
    body: {
        conflictPolicy?: 'fail' | 'skip' | 'rename'
        content: string
        domainSuffix?: string
        dryRun?: boolean
        targetProjectId?: string
        targetProjectName?: string
    }
}

export type ProjectsTransferPreviewImportResponse = {
    dryRun: boolean
    errors: {
        message: string
    }[]
    projectCreated: boolean
    projectId: string | null
    projectName: string
    requiredSecrets: {
        key: string
        resource:
            'project' | 'group' | 'environment' | 'service' | 'deployment-rule'
        resourceKey: string | null
        value: 'REQUIRED_SECRET'
    }[]
    resources: {
        action:
            | 'created'
            | 'reused'
            | 'renamed'
            | 'skipped'
            | 'updated'
            | 'deleted'
            | 'would-create'
            | 'would-reuse'
            | 'would-rename'
            | 'would-skip'
            | 'conflict'
        kind:
            | 'project'
            | 'project-settings'
            | 'group'
            | 'environment'
            | 'service'
            | 'project-domain'
            | 'service-domain'
            | 'schedule'
            | 'deployment-rule'
            | 'service-environment'
            | 'dependency'
            | 'variable'
        reason: string | null
        sourceKey: string | null
        sourceName: string | null
        targetId: string | null
        targetName: string | null
    }[]
    status: 'success' | 'partial' | 'failed'
    summary: {
        created: number
        failed: number
        renamed: number
        requiredSecrets: number
        reused: number
        skipped: number
    }
}

export interface ProjectsVerifyDomainRequest {
    params: {
        domainId: string
        projectId: string
    }
}

export type ProjectsVerifyDomainResponse = {
    message: string
    verified: boolean
}

export interface ProvisioningCreateAccountRequest {
    body: {
        apiToken: string
        isActive?: boolean
        label: string
        provider: 'hetzner' | 'digitalocean'
    }
}

export type ProvisioningCreateAccountResponse = {
    createdAt: string
    id: string
    isActive: boolean
    label: string
    provider: 'hetzner' | 'digitalocean'
    updatedAt: string
}

export interface ProvisioningCreateServerRequest {
    body: {
        accountId: string
        image: string
        labels?: Record<string, string>
        name: string
        region: string
        size: string
        sshKeys?: string[]
    }
}

export type ProvisioningCreateServerResponse = {
    accountId: string
    accountLabel: string
    createdAt: string
    destroyedAt: string | null
    id: string
    image: string
    ipv4: string | null
    ipv6: string | null
    labels: Record<string, string>
    lastError: string | null
    name: string
    provider: 'hetzner' | 'digitalocean'
    providerServerId: string | null
    region: string
    size: string
    sshKeyIds: string[]
    status: 'requested' | 'creating' | 'running' | 'failed' | 'destroyed'
    updatedAt: string
}

export interface ProvisioningDeleteAccountRequest {
    body: {
        id: string
    }
}

export type ProvisioningDeleteAccountResponse = {
    success: boolean
}

export interface ProvisioningDestroyServerRequest {
    body: {
        confirm: true
        serverId: string
    }
}

export type ProvisioningDestroyServerResponse = {
    destroyed: boolean
    serverId: string
}

export interface ProvisioningOptionsRequest {
    query: {
        accountId: string
        region?: string
    }
}

export type ProvisioningOptionsResponse = {
    accountId: string
    generatedAt: string
    images: {
        architecture: string | null
        description: string | null
        id: string
        name: string
        osFamily: string | null
    }[]
    notChecked: ('regions' | 'sizes' | 'images')[]
    regions: {
        available: boolean
        city: string | null
        country: string | null
        id: string
        name: string
    }[]
    sizes: {
        cpu: number
        description: string | null
        diskGb: number
        id: string
        memoryMb: number
        monthlyPrice: number | null
        name: string
    }[]
}

export type ProvisioningOverviewResponse = {
    accounts: {
        createdAt: string
        id: string
        isActive: boolean
        label: string
        provider: 'hetzner' | 'digitalocean'
        updatedAt: string
    }[]
    generatedAt: string
    joinReadiness: {
        checkedAt: string
        gaps: {
            env: string
            key: string
            message: string
        }[]
        ready: boolean
        workerTokenAvailable: boolean
    } | null
    notChecked: ('accounts' | 'servers' | 'joinReadiness')[]
    servers: {
        accountId: string
        accountLabel: string
        createdAt: string
        destroyedAt: string | null
        id: string
        image: string
        ipv4: string | null
        ipv6: string | null
        labels: Record<string, string>
        lastError: string | null
        name: string
        provider: 'hetzner' | 'digitalocean'
        providerServerId: string | null
        region: string
        size: string
        sshKeyIds: string[]
        status: 'requested' | 'creating' | 'running' | 'failed' | 'destroyed'
        updatedAt: string
    }[]
}

export interface ProvisioningReconcileRequest {
    body: Record<string, never>
}

export type ProvisioningReconcileResponse = {
    checked: number
    failures: {
        accountId: string
        accountLabel: string
        detail: string
    }[]
    regionLabels: {
        applied: number
        conflicts: number
        failed: number
    }
    servers: {
        accountId: string
        accountLabel: string
        createdAt: string
        destroyedAt: string | null
        id: string
        image: string
        ipv4: string | null
        ipv6: string | null
        labels: Record<string, string>
        lastError: string | null
        name: string
        provider: 'hetzner' | 'digitalocean'
        providerServerId: string | null
        region: string
        size: string
        sshKeyIds: string[]
        status: 'requested' | 'creating' | 'running' | 'failed' | 'destroyed'
        updatedAt: string
    }[]
    unowned: number
    updated: number
}

export interface ProvisioningUpdateAccountRequest {
    body: {
        apiToken?: string
        id: string
        isActive?: boolean
        label?: string
    }
}

export type ProvisioningUpdateAccountResponse = {
    createdAt: string
    id: string
    isActive: boolean
    label: string
    provider: 'hetzner' | 'digitalocean'
    updatedAt: string
}

export interface ProvisioningValidateAccountRequest {
    body: {
        id: string
    }
}

export type ProvisioningValidateAccountResponse = {
    checkedAt: string
    detail: string | null
    valid: boolean
}

export interface RegistriesCheckRequest {
    params: {
        id: string
    }
}

export type RegistriesCheckResponse = {
    checkedAt: string
    detail: string | null
    reachable: boolean
    status: number | null
}

export interface RegistriesCreateRequest {
    body: {
        host: string
        isActive?: boolean
        name: string
        password: string
        username: string
    }
}

export type RegistriesCreateResponse = {
    createdAt: string
    hasPassword?: boolean
    host: string
    id: string
    isActive: boolean
    kind: 'dockerhub' | 'ghcr' | 'gitlab' | 'quay' | 'custom'
    name: string
    updatedAt: string
    username: string
}

export interface RegistriesDependantsRequest {
    params: {
        id: string
    }
}

export type RegistriesDependantsResponse = {
    host: string
    id: string
    services: {
        id: string
        image: string
        name: string
    }[]
    truncated: boolean
}

export interface RegistriesEmbeddedDisableRequest {
    body: Record<string, never>
}

export type RegistriesEmbeddedDisableResponse = {
    checkedAt: string
    configured: boolean
    daemonTrust: {
        host: string
        reason: string | null
        trusted: boolean | null
    }
    enabled: boolean
    healthy: boolean
    image: string
    phase: 'unsupported' | 'disabled' | 'enabled' | 'running' | 'degraded'
    pullUrl: string | null
    reason: string | null
    running: boolean
    service: {
        desiredTasks: number
        id: string | null
        name: string
        runningTasks: number
    } | null
    storage: {
        reason: string | null
        usedBytes: number | null
    }
    supported: boolean
    url: string | null
    username: string | null
    volumeName: string
    warnings: string[]
}

export interface RegistriesEmbeddedEnableRequest {
    body: Record<string, never>
}

export type RegistriesEmbeddedEnableResponse = {
    checkedAt: string
    configured: boolean
    daemonTrust: {
        host: string
        reason: string | null
        trusted: boolean | null
    }
    enabled: boolean
    healthy: boolean
    image: string
    phase: 'unsupported' | 'disabled' | 'enabled' | 'running' | 'degraded'
    pullUrl: string | null
    reason: string | null
    running: boolean
    service: {
        desiredTasks: number
        id: string | null
        name: string
        runningTasks: number
    } | null
    storage: {
        reason: string | null
        usedBytes: number | null
    }
    supported: boolean
    url: string | null
    username: string | null
    volumeName: string
    warnings: string[]
}

export interface RegistriesEmbeddedRotateRequest {
    body: Record<string, never>
}

export type RegistriesEmbeddedRotateResponse = {
    rotatedAt: string
    status: {
        checkedAt: string
        configured: boolean
        daemonTrust: {
            host: string
            reason: string | null
            trusted: boolean | null
        }
        enabled: boolean
        healthy: boolean
        image: string
        phase: 'unsupported' | 'disabled' | 'enabled' | 'running' | 'degraded'
        pullUrl: string | null
        reason: string | null
        running: boolean
        service: {
            desiredTasks: number
            id: string | null
            name: string
            runningTasks: number
        } | null
        storage: {
            reason: string | null
            usedBytes: number | null
        }
        supported: boolean
        url: string | null
        username: string | null
        volumeName: string
        warnings: string[]
    }
    username: string
}

export type RegistriesEmbeddedStatusResponse = {
    checkedAt: string
    configured: boolean
    daemonTrust: {
        host: string
        reason: string | null
        trusted: boolean | null
    }
    enabled: boolean
    healthy: boolean
    image: string
    phase: 'unsupported' | 'disabled' | 'enabled' | 'running' | 'degraded'
    pullUrl: string | null
    reason: string | null
    running: boolean
    service: {
        desiredTasks: number
        id: string | null
        name: string
        runningTasks: number
    } | null
    storage: {
        reason: string | null
        usedBytes: number | null
    }
    supported: boolean
    url: string | null
    username: string | null
    volumeName: string
    warnings: string[]
}

export interface RegistriesEmbeddedTestRequest {
    body: Record<string, never>
}

export type RegistriesEmbeddedTestResponse = {
    checkedAt: string
    detail: string | null
    reachable: boolean
    status: number | null
}

export type RegistriesListResponse = {
    registries: {
        createdAt: string
        hasPassword?: boolean
        host: string
        id: string
        isActive: boolean
        kind: 'dockerhub' | 'ghcr' | 'gitlab' | 'quay' | 'custom'
        name: string
        updatedAt: string
        username: string
    }[]
}

export interface RegistriesManifestRequest {
    query: {
        id: string
        reference: string
        repository: string
    }
}

export type RegistriesManifestResponse = {
    digest: string
    image: string
    mediaType: string | null
    reference: string
    registry: {
        host: string
        id: string
        kind: 'dockerhub' | 'ghcr' | 'gitlab' | 'quay' | 'custom'
    }
    repository: string
    sizeBytes: number | null
    updatedAt: string | null
}

export interface RegistriesRemoveRequest {
    params: {
        id: string
    }
}

export type RegistriesRemoveResponse = {
    removed: true
}

export interface RegistriesRepositoriesRequest {
    query: {
        cursor?: string
        id: string
        limit?: number
        q?: string
    }
}

export type RegistriesRepositoriesResponse = {
    nextCursor: string | null
    reason: string | null
    registry: {
        host: string
        id: string
        kind: 'dockerhub' | 'ghcr' | 'gitlab' | 'quay' | 'custom'
    }
    repositories: string[]
    scanned: number
    supported: boolean
    truncated: boolean
}

export interface RegistriesTagsRequest {
    query: {
        cursor?: string
        id: string
        limit?: number
        repository: string
    }
}

export type RegistriesTagsResponse = {
    nextCursor: string | null
    registry: {
        host: string
        id: string
        kind: 'dockerhub' | 'ghcr' | 'gitlab' | 'quay' | 'custom'
    }
    repository: string
    tags: {
        digest: string | null
        mediaType: string | null
        name: string
        resolved: boolean
        sizeBytes: number | null
        updatedAt: string | null
    }[]
}

export interface RegistriesUpdateRequest {
    params: {
        id: string
    }
    body?: {
        host?: string
        isActive?: boolean
        name?: string
        password?: string
        username?: string
    }
}

export type RegistriesUpdateResponse = {
    createdAt: string
    hasPassword?: boolean
    host: string
    id: string
    isActive: boolean
    kind: 'dockerhub' | 'ghcr' | 'gitlab' | 'quay' | 'custom'
    name: string
    updatedAt: string
    username: string
}

export interface ReleasesActionCentreRequest {
    params: {
        id: string
    }
}

export type ReleasesActionCentreResponse = {
    cancel: {
        available: boolean
        consequence: {
            becomesLive?: string
            neverRestores?: string[]
            reuses?: string
            stays?: string[]
            stops?: string[]
            summary: string
        } | null
        refusalReason: string | null
    }
    generatedAt: string
    releaseId: string
    retry: {
        available: boolean
        consequence: {
            becomesLive?: string
            neverRestores?: string[]
            reuses?: string
            stays?: string[]
            stops?: string[]
            summary: string
        } | null
        refusalReason: string | null
    }
    rollback: {
        available: boolean
        consequence: {
            becomesLive?: string
            neverRestores?: string[]
            reuses?: string
            stays?: string[]
            stops?: string[]
            summary: string
        } | null
        refusalReason: string | null
    }
    serviceId: string
    status:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
}

export type ReleasesApprovalsResponse = {
    generatedAt: string
    items: {
        approvals: number
        createdAt: string
        environment: string
        expiresAt: string
        id: string
        releaseId: string
        requestedByName: string | null
        requestedByYou: boolean
        requiredApprovals: number
        requiredRole: string
        serviceName: string | null
    }[]
    notChecked: ('approvals' | 'services' | 'users')[]
}

export interface ReleasesApproveRequest {
    params: {
        id: string
    }
    body?: {
        comment?: string
    }
}

export type ReleasesApproveResponse = {
    approvalStatus: 'pending' | 'approved' | 'rejected' | 'expired'
    id: string
    releaseStatus:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
}

export interface ReleasesBreakGlassRequest {
    params: {
        id: string
    }
    body: {
        reason: string
    }
}

export type ReleasesBreakGlassResponse = {
    approvalStatus: 'pending' | 'approved' | 'rejected' | 'expired'
    id: string
    releaseStatus:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
}

export interface ReleasesCanaryRequest {
    params: {
        id: string
    }
    body: {
        action: 'promote' | 'abort'
        reason?: string
    }
}

export type ReleasesCanaryResponse = {
    action: 'promote' | 'abort'
    canary: {
        canAbort: boolean
        canPromote: boolean
        newContainerName: string
        oldContainerName: string
        oldWeight: number
        startedAt: string | null
        state: 'ramping' | 'promoted' | 'aborted'
        step: number
        totalSteps: number
        until: string
        updatedAt: string | null
        weight: number
    }
    id: string
}

export interface ReleasesCancelRequest {
    params: {
        id: string
    }
    body?: {
        reason?: string
    }
}

export type ReleasesCancelResponse = {
    id: string
    message: string
}

export interface ReleasesCreateSetRequest {
    body: {
        environment: string
        environmentId?: string
        groupId?: string
        idempotencyKey?: string
        serviceIds?: string[]
    }
}

export type ReleasesCreateSetResponse = {
    createdAt: string
    environment: string
    finishedAt: string | null
    id: string
    notChecked: ('runtime' | 'services' | 'projects')[]
    progress: {
        failed: number
        pending: number
        running: number
        succeeded: number
        total: number
    }
    projectId: string
    requestedServiceIds: string[]
    status:
        'queued' | 'running' | 'succeeded' | 'failed' | 'partial' | 'cancelled'
    waves: {
        index: number
        members: {
            deploymentId: string | null
            error: string | null
            serviceId: string
            serviceName: string | null
            status:
                | 'pending'
                | 'awaiting_approval'
                | 'queued'
                | 'building'
                | 'deploying'
                | 'success'
                | 'failed'
                | 'cancelled'
        }[]
    }[]
}

export interface ReleasesDiagnoseRequest {
    params: {
        id: string
    }
}

export type ReleasesDiagnoseResponse = {
    findings: {
        cause: string
        code:
            | 'env_missing'
            | 'image_pull_failed'
            | 'build_failed'
            | 'port_mismatch'
            | 'health_check_failed'
            | 'oom_killed'
            | 'permission_denied'
            | 'disk_full'
            | 'pre_deploy_failed'
            | 'route_failed'
            | 'scanner_blocked'
            | 'auto_rollback_completed'
            | 'auto_rollback_failed'
        evidence: {
            at: string | null
            level: 'debug' | 'info' | 'warn' | 'error' | null
            phase: string | null
            source: 'error' | 'log' | 'metadata' | 'health'
            stage: string | null
            step: string | null
            text: string
        }[]
        nextActions: string[]
        severity: 'blocker' | 'warning' | 'info'
        title: string
    }[]
    generatedAt: string
    logsTruncated: boolean
    note: string | null
    releaseId: string
    scannedLines: number
    status:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
}

export interface ReleasesDryRunRequest {
    body: {
        branch?: string
        commitSha?: string
        environmentId?: string
        serviceId: string
        tag?: string
    }
}

export type ReleasesDryRunResponse = {
    diff: {
        changes: {
            key: string
            kind: 'config' | 'environment'
        }[]
        previousReleaseId: string | null
        truncated: boolean
    }
    environment: {
        id: string
        kind: string
        name: string
        type: string
    } | null
    environmentVariables: {
        key: string
        masked: boolean
        value: string
    }[]
    generatedAt: string
    image: {
        digest: string | null
        reason: string | null
        reference: string | null
        resolved: boolean
    }
    network?: {
        egress: 'platform' | 'static' | 'none'
        enforcement: 'iptables' | 'internal' | 'default'
        interface: string | null
        internal: boolean
        staticDestinations: string[]
        subnet: string | null
    }
    ports: {
        container: number
        host?: number | null
        protocol?: 'tcp' | 'udp'
    }[]
    routes: {
        basePath: string | null
        host: string
        primary: boolean
        ssl: boolean
    }[]
    runner: {
        builder: string | null
        command: string[] | null
        replicas: number | null
        resources: {
            cpu: number | null
            cpuReserve: number | null
            memory: number | null
            memoryReserve: number | null
        }
        runner: string | null
        strategy: string | null
    }
    serviceId: string
    source: {
        ref: string | null
        refKind:
            | 'branch'
            | 'commit'
            | 'tag'
            | 'pull-request'
            | 'image'
            | 'upload'
            | 'unknown'
        repositoryUrl: string | null
        sourceType: string
    }
    supplyChain?: {
        last: {
            cosign: {
                attestation: 'verified' | 'failed' | 'unavailable' | 'skipped'
                checkedAt: string | null
                detail: string | null
                signature: 'verified' | 'failed' | 'unavailable' | 'skipped'
                status: 'verified' | 'failed' | 'unavailable' | 'skipped'
            }
            policy: {
                cosign: 'required' | 'warn' | 'off'
                enabled: boolean
                identities: string[]
                issuers: string[]
                sbom: 'required' | 'optional' | 'off'
            }
            sbom: {
                digest: string | null
                format: string
                generator: string
                packageCount: number
                path: string | null
                reason: string | null
                status: 'generated' | 'failed' | 'skipped'
            }
            verifiedAt: string
        } | null
        policy: {
            cosign: 'required' | 'warn' | 'off'
            enabled: boolean
            identities: string[]
            issuers: string[]
            sbom: 'required' | 'optional' | 'off'
        }
    }
    verdicts: {
        approval: {
            allowList: string[]
            approvers: number
            problem: string | null
            required: boolean
            satisfiable: boolean
            sources: string[]
        }
        freeze: {
            decision: 'allow' | 'block' | 'queue'
            reason: string | null
            source?: 'freeze' | 'maintenance' | null
            until: string | null
            window: string | null
        }
        scan: {
            enabled: boolean
            failOnScannerError: boolean
            lastScan?: {
                scannedAt: string | null
                skipReason?: string | null
                status: 'blocked' | 'warning' | 'passed' | 'disabled'
                totalFindings: number
            } | null
            reason?: string | null
            threshold: string
            verdict: 'block' | 'report' | 'disabled'
        }
    }
    writes: false
}

export interface ReleasesGetRequest {
    params: {
        id: string
    }
}

export type ReleasesGetResponse = {
    accessUrl: string | null
    approval: {
        approvals: number
        canBreakGlass: boolean
        comment: string | null
        createdAt: string
        decidedAt: string | null
        decidedBy: string | null
        decidedByName: string | null
        expiresAt: string
        id: string
        rejected: boolean
        requestedBy: string | null
        requestedByName: string | null
        requestedByYou: boolean
        requiredApprovals: number
        requiredRole: string
        status: 'pending' | 'approved' | 'rejected' | 'expired'
        votes: {
            comment: string | null
            decidedAt: string
            decision: 'approved' | 'rejected' | 'break_glass'
            name: string | null
            userId: string
        }[]
    } | null
    autoRollback: {
        attempts: number
        containerImage: string | null
        containerName: string | null
        reason: string | null
        recordedAt: string
        status: 'completed' | 'failed' | 'skipped'
        targetDeploymentId: string | null
    } | null
    branch: string | null
    canCancel: boolean
    canRetry: boolean
    canary: {
        canAbort: boolean
        canPromote: boolean
        newContainerName: string
        oldContainerName: string
        oldWeight: number
        startedAt: string | null
        state: 'ramping' | 'promoted' | 'aborted'
        step: number
        totalSteps: number
        until: string
        updatedAt: string | null
        weight: number
    } | null
    commit: string | null
    commitMeta: {
        authorKnown: boolean
        authorName: string | null
        reason: string
        sha: string
        url: string | null
    } | null
    comparison: {
        branch: {
            changed: boolean
            from: string | null
            to: string | null
        }
        commit: {
            from: string | null
            repositoryUrl: string | null
            to: string | null
        } | null
        environment: {
            added: string[]
            changed: string[]
            removed: string[]
        }
        image: {
            changed: boolean
            from: string | null
            to: string | null
        }
        planHash: {
            changed: boolean
            from: string | null
            to: string | null
        }
        previousCreatedAt: string
        previousReleaseId: string
    } | null
    containerId: string | null
    createdAt: string
    domainUrl: string | null
    durationMs: number | null
    environment: string
    errorMessage: string | null
    etaSeconds: number | null
    fileName: string | null
    finishedAt: string | null
    generatedAt: string
    healthCheckUrl: string | null
    id: string
    image: string | null
    imageDigest: string | null
    inFlight: boolean
    name: string
    notChecked: (
        'services' | 'projects' | 'approval' | 'rollbackTargets' | 'rollbacks'
    )[]
    phases: {
        detail: string | null
        durationMs: number | null
        finishedAt: string | null
        id: 'queued' | 'build' | 'deploy' | 'outcome'
        label: string
        startedAt: string | null
        state: 'done' | 'running' | 'failed' | 'cancelled' | 'waiting'
    }[]
    progressPercent: number | null
    projectId: string | null
    projectName: string | null
    pullRequestNumber: number | null
    repositoryUrl: string | null
    rollbackTargets: {
        commit: string | null
        createdAt: string
        id: string
        name: string
    }[]
    rollbacks: {
        completedAt: string | null
        createdAt: string
        errorMessage: string | null
        fromReleaseId: string
        id: string
        reason: string | null
        status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled'
        toReleaseId: string
    }[]
    securityScan: {
        counts: {
            critical: number
            high: number
            low: number
            medium: number
            negligible: number
            unknown: number
        }
        failOnScannerError: boolean
        scannedAt: string | null
        scanners: string[]
        skipReason?: string | null
        status: 'blocked' | 'warning' | 'passed' | 'disabled'
        threshold:
            'critical' | 'high' | 'medium' | 'low' | 'negligible' | 'unknown'
        totalFindings: number
    } | null
    serviceId: string
    serviceName: string | null
    source:
        | 'github'
        | 'gitlab'
        | 'gitea'
        | 'bitbucket'
        | 'git'
        | 'upload'
        | 'custom'
    status:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
    summary: string | null
    triggeredBy: string | null
    verification: {
        checkedAt: string
        error: string | null
        ok: boolean
        statusCode: number | null
        url: string | null
    } | null
}

export interface ReleasesGetSetRequest {
    params: {
        releaseSetId: string
    }
}

export type ReleasesGetSetResponse = {
    createdAt: string
    environment: string
    finishedAt: string | null
    id: string
    notChecked: ('runtime' | 'services' | 'projects')[]
    progress: {
        failed: number
        pending: number
        running: number
        succeeded: number
        total: number
    }
    projectId: string
    requestedServiceIds: string[]
    status:
        'queued' | 'running' | 'succeeded' | 'failed' | 'partial' | 'cancelled'
    waves: {
        index: number
        members: {
            deploymentId: string | null
            error: string | null
            serviceId: string
            serviceName: string | null
            status:
                | 'pending'
                | 'awaiting_approval'
                | 'queued'
                | 'building'
                | 'deploying'
                | 'success'
                | 'failed'
                | 'cancelled'
        }[]
    }[]
}

export interface ReleasesInsightsRequest {
    query?: {
        groupBy?: 'service' | 'project' | 'environment' | 'status' | 'day'
        range?: '1d' | '3d' | '7d' | '30d' | '90d'
    }
}

export type ReleasesInsightsResponse = {
    breakdown: {
        key: string
        label: string
        releases: number
        rollbacks: number
    }[]
    events: {
        at: string
        deploymentId: string
        environment: string
        id: string
        kind: 'deploy' | 'rollback'
        label: string
        outcome: string
        serviceId: string
    }[]
    eventsTruncated: boolean
    failureReasons: {
        count: number
        reason: string
    }[]
    generatedAt: string
    granularity: 'hour' | 'day'
    grouping: 'service' | 'project' | 'environment' | 'status' | 'day'
    notChecked: ('analytics' | 'events')[]
    previous: {
        averageDurationMs: number | null
        releases: number
        rollbacks: number
        successRate: number | null
    } | null
    range: '1d' | '3d' | '7d' | '30d' | '90d'
    series: {
        at: string
        releases: number
        rollbacks: number
        successRate: number | null
    }[]
    totals: {
        averageDurationMs: number | null
        releases: number
        rollbacks: number
        successRate: number | null
    } | null
}

export interface ReleasesInsightsCsvRequest {
    query?: {
        range?: '1d' | '3d' | '7d' | '30d' | '90d'
    }
}

export type ReleasesInsightsCsvResponse = {
    content: string
    contentType: 'text/csv; charset=utf-8'
    filename: string
    rows: number
}

export interface ReleasesListRequest {
    query?: {
        environment?: string
        limit?: number
        offset?: number
        projectId?: string
        q?: string
        serviceId?: string
        sortBy?: 'createdAt' | 'status'
        sortDirection?: 'asc' | 'desc'
        status?:
            | 'pending'
            | 'awaiting_approval'
            | 'queued'
            | 'building'
            | 'deploying'
            | 'success'
            | 'failed'
            | 'cancelled'
        statuses?: (
            | 'pending'
            | 'awaiting_approval'
            | 'queued'
            | 'building'
            | 'deploying'
            | 'success'
            | 'failed'
            | 'cancelled'
        )[]
    }
}

export type ReleasesListResponse = {
    generatedAt: string
    items: {
        accessUrl: string | null
        branch: string | null
        canCancel: boolean
        canRetry: boolean
        commit: string | null
        createdAt: string
        domainUrl: string | null
        durationMs: number | null
        environment: string
        fileName: string | null
        finishedAt: string | null
        id: string
        image: string | null
        imageDigest: string | null
        inFlight: boolean
        name: string
        progressPercent: number | null
        projectId: string | null
        projectName: string | null
        pullRequestNumber: number | null
        serviceId: string
        serviceName: string | null
        source:
            | 'github'
            | 'gitlab'
            | 'gitea'
            | 'bitbucket'
            | 'git'
            | 'upload'
            | 'custom'
        status:
            | 'pending'
            | 'awaiting_approval'
            | 'queued'
            | 'building'
            | 'deploying'
            | 'success'
            | 'failed'
            | 'cancelled'
        summary: string | null
        triggeredBy: string | null
    }[]
    notChecked: ('releases' | 'services' | 'projects')[]
    service: {
        id: string
        name: string | null
    } | null
    total: number
}

export interface ReleasesListSetsRequest {
    query?: {
        environment?: string
        limit?: number
        offset?: number
        serviceId?: string
    }
}

export type ReleasesListSetsResponse = {
    items: {
        createdAt: string
        environment: string
        finishedAt: string | null
        id: string
        projectId: string
        serviceCount: number
        status:
            | 'queued'
            | 'running'
            | 'succeeded'
            | 'failed'
            | 'partial'
            | 'cancelled'
    }[]
    notChecked: ('runtime' | 'services')[]
}

export interface ReleasesLogsRequest {
    params: {
        id: string
    }
    query?: {
        level?: 'debug' | 'info' | 'warn' | 'error'
        limit?: number
        phase?: string
    }
}

export type ReleasesLogsResponse = {
    generatedAt: string
    hasOlder: boolean
    lines: {
        at: string
        id: string
        level: 'debug' | 'info' | 'warn' | 'error'
        phase: string | null
        step: string | null
        text: string
    }[]
    phases: string[]
    total: number
}

export interface ReleasesLogsDownloadRequest {
    params: {
        id: string
    }
}

export type ReleasesLogsDownloadResponse = {
    content: string
    filename: string
    truncated: boolean
}

export interface ReleasesLogStreamRequest {
    params: {
        id: string
    }
    query?: {
        afterId?: string
        level?: 'debug' | 'info' | 'warn' | 'error'
        phase?: string
    }
}

export type ReleasesLogStreamEvent =
    | {
          data: {
              at: string
              id: string
              level: 'debug' | 'info' | 'warn' | 'error'
              phase: string | null
              step: string | null
              text: string
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface ReleasesPassportRequest {
    params: {
        id: string
    }
}

export type ReleasesPassportResponse = {
    approval: {
        approvals: number
        canBreakGlass: boolean
        comment: string | null
        createdAt: string
        decidedAt: string | null
        decidedBy: string | null
        decidedByName: string | null
        expiresAt: string
        id: string
        rejected: boolean
        requestedBy: string | null
        requestedByName: string | null
        requestedByYou: boolean
        requiredApprovals: number
        requiredRole: string
        status: 'pending' | 'approved' | 'rejected' | 'expired'
        votes: {
            comment: string | null
            decidedAt: string
            decision: 'approved' | 'rejected' | 'break_glass'
            name: string | null
            userId: string
        }[]
    } | null
    attempts: {
        attempt: number
        completedAt: string | null
        error: string | null
        startedAt: string | null
        status: string
        workerId: string | null
    }[]
    comparison: {
        branch: {
            changed: boolean
            from: string | null
            to: string | null
        }
        commit: {
            from: string | null
            repositoryUrl: string | null
            to: string | null
        } | null
        environment: {
            added: string[]
            changed: string[]
            removed: string[]
        }
        image: {
            changed: boolean
            from: string | null
            to: string | null
        }
        planHash: {
            changed: boolean
            from: string | null
            to: string | null
        }
        previousCreatedAt: string
        previousReleaseId: string
    } | null
    degraded: string[]
    environment: string
    generatedAt: string
    manifest: {
        actorName: string | null
        configHash: string | null
        id: string
        imageDigest: string | null
        imageRef: string | null
        integrity: 'verified' | 'missing' | 'tampered' | 'foreign'
        integrityHash: string | null
        planHash: string | null
        runnerSummary: string | null
        scanVerdict: string | null
        sealedAt: string | null
        sourceRef: string | null
        sourceType: string | null
        systemActor: string | null
    } | null
    plan: {
        builder: string | null
        planHash: string | null
        runner: string | null
    } | null
    refusal: {
        code: 'manifest_missing' | 'manifest_tampered' | 'manifest_foreign'
        reason: string
    } | null
    releaseId: string
    replayOfReleaseId: string | null
    scan: {
        counts: {
            critical: number
            high: number
            low: number
            medium: number
            negligible: number
            unknown: number
        }
        failOnScannerError: boolean
        scannedAt: string | null
        scanners: string[]
        skipReason?: string | null
        status: 'blocked' | 'warning' | 'passed' | 'disabled'
        threshold:
            'critical' | 'high' | 'medium' | 'low' | 'negligible' | 'unknown'
        totalFindings: number
    } | null
    serviceId: string
    status:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
    timeline: {
        at: string
        detail: string | null
        kind: string
        title: string
        tone: 'info' | 'success' | 'warning' | 'error'
    }[]
}

export interface ReleasesPolicyReadRequest {
    params: {
        projectId: string
        serviceId: string
    }
}

export type ReleasesPolicyReadResponse = {
    policy: {
        approvalsRequired: number
        branch: string
        catchUp: 'skip' | 'runOnce'
        concurrency: 'allow' | 'queue' | 'cancel'
        fallback: 'deploy' | 'skip'
        mode:
            | 'manual'
            | 'push'
            | 'tag'
            | 'image'
            | 'rules'
            | 'webhook'
            | 'schedule'
        requireApproval: boolean
        rollback: {
            automatic: boolean
            enabled: boolean
            maxAttempts: number
            strategy: 'previous-image' | 'previous-release' | 'manual'
        }
        rules: {
            action: 'deploy' | 'preview' | 'skip'
            baseBranch: string
            branch: string
            bypassCache: boolean
            enabled: boolean
            environment: string
            event:
                | 'push'
                | 'tag'
                | 'release'
                | 'pull_request'
                | 'image'
                | 'webhook'
                | 'schedule'
                | 'manual'
            excludePaths: string[]
            hookId: string | null
            id: string
            includeDrafts: boolean
            labels: string[]
            name: string
            paths: string[]
            requireAllPaths: boolean
            requireApproval: boolean
            script: string
            strategy:
                'standard' | 'rolling' | 'blue-green' | 'canary' | 'custom'
            tag: string
        }[]
        schedule: string
        scripts: {
            after: string
            before: string
            onFailure: string
        }
        tag: string
        timezone: string
        webhooks: {
            enabled: boolean
            events: (
                | 'push'
                | 'tag'
                | 'release'
                | 'pull_request'
                | 'image'
                | 'webhook'
                | 'schedule'
                | 'manual'
            )[]
            id: string
            name: string
            ref: string
            secretSet: boolean
        }[]
        windows: {
            action: 'block' | 'queue'
            days: number[]
            enabled: boolean
            from: string
            id: string
            name: string
            timezone: string
            to: string
        }[]
    }
    problems: string[]
    updatedAt: string | null
    updatedBy: string | null
    version: number
}

export interface ReleasesPolicyWriteRequest {
    params: {
        projectId: string
        serviceId: string
    }
    body?: {
        approvalsRequired?: number
        branch?: string
        catchUp?: 'skip' | 'runOnce'
        concurrency?: 'allow' | 'queue' | 'cancel'
        expectedVersion?: number
        fallback?: 'deploy' | 'skip'
        mode?:
            | 'manual'
            | 'push'
            | 'tag'
            | 'image'
            | 'rules'
            | 'webhook'
            | 'schedule'
        requireApproval?: boolean
        rollback?: {
            automatic?: boolean
            enabled?: boolean
            maxAttempts?: number
            strategy?: 'previous-image' | 'previous-release' | 'manual'
        }
        rules?: {
            action: 'deploy' | 'preview' | 'skip'
            baseBranch?: string
            branch?: string
            bypassCache?: boolean
            enabled?: boolean
            environment?: string
            event:
                | 'push'
                | 'tag'
                | 'release'
                | 'pull_request'
                | 'image'
                | 'webhook'
                | 'schedule'
                | 'manual'
            excludePaths?: string[]
            hookId?: string | null
            id: string
            includeDrafts?: boolean
            labels?: string[]
            name: string
            paths?: string[]
            requireAllPaths?: boolean
            requireApproval?: boolean
            script?: string
            strategy?:
                'standard' | 'rolling' | 'blue-green' | 'canary' | 'custom'
            tag?: string
        }[]
        schedule?: string
        scripts?: {
            after?: string
            before?: string
            onFailure?: string
        }
        tag?: string
        timezone?: string
        webhooks?: {
            enabled?: boolean
            events?: (
                | 'push'
                | 'tag'
                | 'release'
                | 'pull_request'
                | 'image'
                | 'webhook'
                | 'schedule'
                | 'manual'
            )[]
            id: string
            name: string
            ref?: string
            secret?: string
        }[]
        windows?: {
            action?: 'block' | 'queue'
            days?: number[]
            enabled?: boolean
            from: string
            id: string
            name: string
            timezone: string
            to: string
        }[]
    }
}

export type ReleasesPolicyWriteResponse = {
    policy: {
        approvalsRequired: number
        branch: string
        catchUp: 'skip' | 'runOnce'
        concurrency: 'allow' | 'queue' | 'cancel'
        fallback: 'deploy' | 'skip'
        mode:
            | 'manual'
            | 'push'
            | 'tag'
            | 'image'
            | 'rules'
            | 'webhook'
            | 'schedule'
        requireApproval: boolean
        rollback: {
            automatic: boolean
            enabled: boolean
            maxAttempts: number
            strategy: 'previous-image' | 'previous-release' | 'manual'
        }
        rules: {
            action: 'deploy' | 'preview' | 'skip'
            baseBranch: string
            branch: string
            bypassCache: boolean
            enabled: boolean
            environment: string
            event:
                | 'push'
                | 'tag'
                | 'release'
                | 'pull_request'
                | 'image'
                | 'webhook'
                | 'schedule'
                | 'manual'
            excludePaths: string[]
            hookId: string | null
            id: string
            includeDrafts: boolean
            labels: string[]
            name: string
            paths: string[]
            requireAllPaths: boolean
            requireApproval: boolean
            script: string
            strategy:
                'standard' | 'rolling' | 'blue-green' | 'canary' | 'custom'
            tag: string
        }[]
        schedule: string
        scripts: {
            after: string
            before: string
            onFailure: string
        }
        tag: string
        timezone: string
        webhooks: {
            enabled: boolean
            events: (
                | 'push'
                | 'tag'
                | 'release'
                | 'pull_request'
                | 'image'
                | 'webhook'
                | 'schedule'
                | 'manual'
            )[]
            id: string
            name: string
            ref: string
            secretSet: boolean
        }[]
        windows: {
            action: 'block' | 'queue'
            days: number[]
            enabled: boolean
            from: string
            id: string
            name: string
            timezone: string
            to: string
        }[]
    }
    problems: string[]
    updatedAt: string | null
    updatedBy: string | null
    version: number
}

export interface ReleasesPreviewDestroyRequest {
    params: {
        id: string
    }
    body?: {
        reason?: string
    }
}

export type ReleasesPreviewDestroyResponse = {
    alreadyGone: boolean
    destroyed: boolean
    expiresAt: string | null
    id: string
}

export interface ReleasesPreviewExtendRequest {
    params: {
        id: string
    }
    body?: {
        hours?: number
    }
}

export type ReleasesPreviewExtendResponse = {
    alreadyGone: boolean
    destroyed: boolean
    expiresAt: string | null
    id: string
}

export interface ReleasesPreviewsRequest {
    query?: {
        projectId?: string
    }
}

export type ReleasesPreviewsResponse = {
    generatedAt: string
    items: {
        branch: string | null
        createdAt: string
        expiresAt: string | null
        host: string
        id: string
        isActive: boolean
        projectId: string
        projectName: string | null
        provisioning: 'provisioning' | 'ready' | 'failed'
        provisioningError: string | null
        pullRequestUrl: string | null
        releaseId: string
        releaseStatus: string
        serviceName: string
        webhookTriggered: boolean
    }[]
    notChecked: ('projects' | 'previews')[]
    unreadProjects: number
}

export interface ReleasesProbeRequest {
    params: {
        id: string
    }
}

export type ReleasesProbeResponse = {
    checkedAt: string
    error: string | null
    ok: boolean
    statusCode: number | null
    url: string | null
}

export interface ReleasesPromoteRequest {
    params: {
        id: string
    }
    body: {
        environmentId: string
        note?: string
    }
}

export type ReleasesPromoteResponse = {
    id: string
    message: string
}

export interface ReleasesQueueDeadLettersRequest {
    query?: {
        limit?: number
        offset?: number
        reason?:
            | 'max_attempts_exceeded'
            | 'non_retryable_error'
            | 'manual_dead_letter'
            | 'expired'
            | 'poison_payload'
        type?: 'deploy' | 'rollback' | 'retry' | 'reconcile' | 'cleanup'
    }
}

export type ReleasesQueueDeadLettersResponse = {
    denied: ('deadLetters' | 'services' | 'projects')[]
    generatedAt: string
    items: {
        attempts: number
        environment: string | null
        id: string
        lastError: string | null
        lastReplayAt: string | null
        maxAttempts: number
        movedAt: string
        movedBy: string | null
        originalJobId: string
        projectId: string | null
        projectName: string | null
        reason:
            | 'max_attempts_exceeded'
            | 'non_retryable_error'
            | 'manual_dead_letter'
            | 'expired'
            | 'poison_payload'
        releaseId: string | null
        replayCount: number
        serviceId: string | null
        serviceName: string | null
        type: 'deploy' | 'rollback' | 'retry' | 'reconcile' | 'cleanup'
    }[]
    notChecked: ('deadLetters' | 'services' | 'projects')[]
    total: number
}

export interface ReleasesQueueReplayDeadLetterRequest {
    params: {
        deadLetterJobId: string
    }
    body?: {
        reason?: string
    }
}

export type ReleasesQueueReplayDeadLetterResponse = {
    deadLetterJobId: string
    message: string
    replayCount: number
    replayJobId: string | null
    replayed: boolean
}

export interface ReleasesQueueSnapshotRequest {
    query?: {
        limit?: number
    }
}

export type ReleasesQueueSnapshotResponse = {
    counts: {
        blocked: number | null
        running: number | null
        waiting: number | null
    }
    denied: ('queue' | 'retryPolicies' | 'services' | 'projects')[]
    generatedAt: string
    jobs: {
        attempts: number
        availableAt: string
        completedAt: string | null
        createdAt: string
        environment: string | null
        id: string
        lastError: string | null
        lastHeartbeatAt: string | null
        leaseExpiresAt: string | null
        maxAttempts: number
        projectId: string | null
        projectName: string | null
        releaseId: string | null
        serviceId: string | null
        serviceName: string | null
        startedAt: string | null
        status:
            | 'queued'
            | 'claimed'
            | 'running'
            | 'succeeded'
            | 'failed'
            | 'cancelled'
        type: 'deploy' | 'rollback' | 'retry' | 'reconcile' | 'cleanup'
        workerId: string | null
    }[]
    notChecked: ('queue' | 'retryPolicies' | 'services' | 'projects')[]
    policies: {
        enabled: boolean
        id: string
        initialBackoffMs: number
        jitterRatio: number
        jobType:
            'deploy' | 'rollback' | 'retry' | 'reconcile' | 'cleanup' | null
        label: string
        maxAttempts: number
        maxBackoffMs: number
        multiplier: number
        strategy: 'fixed' | 'linear' | 'exponential' | 'exponential_jitter'
    }[]
    projects: {
        blocked: number
        name: string | null
        projectId: string | null
        running: number
        waiting: number
    }[]
    slots: {
        globalMax: number | null
        perProject: number | null
        running: number | null
        waiting: number | null
    }
}

export interface ReleasesRedeployRequest {
    params: {
        id: string
    }
    body?: {
        reason?: string
    }
}

export type ReleasesRedeployResponse = {
    id: string
    message: string
    rebuilt: string[]
    reused: string[]
}

export interface ReleasesRedeployPlanRequest {
    params: {
        id: string
    }
}

export type ReleasesRedeployPlanResponse = {
    blocked: {
        code: 'source_unavailable' | 'status_running' | 'environment_paused'
        reason: string
    } | null
    commit: {
        authorKnown: boolean
        authorName: string | null
        reason: string
        sha: string
        url: string | null
    } | null
    environment: string
    environmentId: string | null
    generatedAt: string
    rebuilt: string[]
    releaseId: string
    reused: string[]
    serviceId: string
}

export interface ReleasesRejectRequest {
    params: {
        id: string
    }
    body: {
        reason: string
    }
}

export type ReleasesRejectResponse = {
    approvalStatus: 'pending' | 'approved' | 'rejected' | 'expired'
    id: string
    releaseStatus:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
}

export interface ReleasesReplayRequest {
    params: {
        id: string
    }
    body?: {
        reason?: string
    }
}

export type ReleasesReplayResponse = {
    id: string
    message: string
}

export interface ReleasesRetryRequest {
    params: {
        id: string
    }
}

export type ReleasesRetryResponse = {
    id: string
    message: string
}

export interface ReleasesRollbackRequest {
    params: {
        id: string
    }
    body: {
        reason?: string
        targetId: string
    }
}

export type ReleasesRollbackResponse = {
    id: string
    message: string
}

export interface ReleasesRollbackFromManifestRequest {
    params: {
        id: string
    }
    body: {
        manifestId: string
        reason?: string
    }
}

export type ReleasesRollbackFromManifestResponse = {
    id: string
    message: string
}

export interface ReleasesRollbackSetRequest {
    params: {
        releaseSetId: string
    }
    body?: {
        reason?: string
    }
}

export type ReleasesRollbackSetResponse = {
    failed: {
        deploymentId: string | null
        reason: string
        serviceId: string
    }[]
    message: string
    releaseSetId: string
    rolledBack: {
        deploymentId: string
        releaseId: string
        serviceId: string
        status?:
            'queued' | 'awaiting_approval' | 'running' | 'succeeded' | 'failed'
        targetId: string
    }[]
    status: 'in_progress' | 'succeeded' | 'partial' | 'failed'
}

export interface ReleasesScaleApplyRequest {
    params: {
        serviceId: string
    }
    body: {
        replicas: number
    }
}

export type ReleasesScaleApplyResponse = {
    auditRecorded: boolean | null
    message: string
    replicas: number
    runningReplicas: number
    serviceId: string
    serviceName: string
}

export interface ReleasesScalePreviewRequest {
    params: {
        serviceId: string
    }
    body: {
        replicas: number
    }
}

export type ReleasesScalePreviewResponse = {
    allowed: boolean
    autoscalingCeiling: number | null
    autoscalingMinReplicas: number | null
    autoscalingReason: string | null
    capacity: {
        eligibleNodeCount: number | null
        fits: boolean | null
        projectedCpuNanoCpus: number | null
        projectedMemoryBytes: number | null
        reason: string
        status: 'known' | 'unknown'
        totalCpuNanoCpus: number | null
        totalMemoryBytes: number | null
    }
    currentReplicas: number | null
    currentReplicasReason: string | null
    environment: string | null
    environmentBoundsReason: string | null
    environmentMaxReplicas: number | null
    environmentMinReplicas: number | null
    quotaAllowed: boolean
    quotaLimitReplicas: number | null
    quotaReason: string | null
    refusalCode:
        | 'no_successful_deployment'
        | 'non_swarm_service'
        | 'quota_exceeded'
        | 'environment_paused'
        | 'below_environment_minimum'
        | 'above_environment_maximum'
        | 'above_autoscale_ceiling'
        | 'scale_to_zero_not_declared'
        | 'capacity_exceeded'
        | null
    refusalReason: string | null
    scaleToZeroAllowed: boolean
    scaleToZeroReason: string
    scaleToZeroSource: 'autoscaling-min-replicas-zero' | 'auto-sleep' | 'none'
    serviceId: string
    serviceName: string | null
    targetReplicas: number
}

export interface ReleasesTimelineRequest {
    params: {
        id: string
    }
}

export type ReleasesTimelineResponse = {
    commit: string | null
    completedAt: string | null
    createdAt: string
    environment: string
    environmentId: string | null
    generatedAt: string
    recordedStages: number
    releaseId: string
    serviceId: string
    stages: {
        detail: string | null
        durationMs: number | null
        endedAt: string | null
        evidence: string[]
        key:
            | 'queued'
            | 'source_pulled'
            | 'built'
            | 'scheduled'
            | 'started'
            | 'health_checked'
            | 'promoted'
        label: string
        startedAt: string | null
        state: 'recorded' | 'not_recorded' | 'skipped'
    }[]
    status:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
    unrecordedStages: number
    wallClockMs: number | null
}

export interface ReleasesTimelineCompareRequest {
    params: {
        id: string
        otherId: string
    }
}

export type ReleasesTimelineCompareResponse = {
    generatedAt: string
    left: {
        commit: string | null
        completedAt: string | null
        createdAt: string
        environment: string
        environmentId: string | null
        generatedAt: string
        recordedStages: number
        releaseId: string
        serviceId: string
        stages: {
            detail: string | null
            durationMs: number | null
            endedAt: string | null
            evidence: string[]
            key:
                | 'queued'
                | 'source_pulled'
                | 'built'
                | 'scheduled'
                | 'started'
                | 'health_checked'
                | 'promoted'
            label: string
            startedAt: string | null
            state: 'recorded' | 'not_recorded' | 'skipped'
        }[]
        status:
            | 'pending'
            | 'awaiting_approval'
            | 'queued'
            | 'building'
            | 'deploying'
            | 'success'
            | 'failed'
            | 'cancelled'
        unrecordedStages: number
        wallClockMs: number | null
    }
    right: {
        commit: string | null
        completedAt: string | null
        createdAt: string
        environment: string
        environmentId: string | null
        generatedAt: string
        recordedStages: number
        releaseId: string
        serviceId: string
        stages: {
            detail: string | null
            durationMs: number | null
            endedAt: string | null
            evidence: string[]
            key:
                | 'queued'
                | 'source_pulled'
                | 'built'
                | 'scheduled'
                | 'started'
                | 'health_checked'
                | 'promoted'
            label: string
            startedAt: string | null
            state: 'recorded' | 'not_recorded' | 'skipped'
        }[]
        status:
            | 'pending'
            | 'awaiting_approval'
            | 'queued'
            | 'building'
            | 'deploying'
            | 'success'
            | 'failed'
            | 'cancelled'
        unrecordedStages: number
        wallClockMs: number | null
    }
    serviceId: string
    stages: {
        deltaMs: number | null
        key:
            | 'queued'
            | 'source_pulled'
            | 'built'
            | 'scheduled'
            | 'started'
            | 'health_checked'
            | 'promoted'
        label: string
        leftDurationMs: number | null
        rightDurationMs: number | null
        state: 'both_recorded' | 'one_recorded' | 'not_recorded'
    }[]
    wallClockDeltaMs: number | null
}

export interface ReleasesTriggerRequest {
    body: {
        branch?: string
        commitSha?: string
        environmentId: string
        serviceId: string
        tag?: string
    }
}

export type ReleasesTriggerResponse = {
    message: string
    releaseId: string
    status:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
}

export interface RequestsDetailRequest {
    params: {
        id: string
    }
}

export type RequestsDetailResponse = {
    capture: {
        capturedAt: string
        eventId: string
        requestBody: string | null
        requestHeaders: Record<string, string> | null
        responseBody: string | null
        responseHeaders: Record<string, string> | null
        truncated: boolean
    } | null
    event: {
        bytes: number | null
        captured: boolean
        clientAddress: string | null
        durationMs: number | null
        entryPoint: string | null
        host: string
        id: string
        method: string
        occurredAt: string
        path: string
        requestId: string | null
        router: string | null
        service: string | null
        status: number
        statusClass: '1xx' | '2xx' | '3xx' | '4xx' | '5xx'
        userAgent: string | null
    }
}

export interface RequestsGetRequest {
    query?: {
        before?: string
        beforeId?: string
        host?: string
        limit?: number
        method?:
            'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
        path?: string
        range?: '15m' | '1h' | '6h' | '24h'
        router?: string
        service?: string
        status?: number
        statusClass?: '1xx' | '2xx' | '3xx' | '4xx' | '5xx'
    }
}

export type RequestsGetResponse = {
    applied: {
        host: string | null
        limit: number
        method: string | null
        path: string | null
        router: string | null
        service: string | null
        status: number | null
        statusClass: '1xx' | '2xx' | '3xx' | '4xx' | '5xx' | null
    }
    denied: 'runtime'[]
    events: {
        bytes: number | null
        captured: boolean
        clientAddress: string | null
        durationMs: number | null
        entryPoint: string | null
        host: string
        id: string
        method: string
        occurredAt: string
        path: string
        requestId: string | null
        router: string | null
        service: string | null
        status: number
        statusClass: '1xx' | '2xx' | '3xx' | '4xx' | '5xx'
        userAgent: string | null
    }[]
    generatedAt: string
    hasMore: boolean
    nextCursor: {
        before: string
        beforeId: string
    } | null
    notChecked: 'runtime'[]
    range: '15m' | '1h' | '6h' | '24h'
    source: {
        accessLogEnabled: boolean
        configured: boolean
        format: 'json' | 'common' | null
        ingress: string | null
        lastEventAt: string | null
        maxRows: number
        platformManaged: boolean
        reason: string | null
        retentionDays: number
    } | null
    status: 'live' | 'empty' | 'not-configured' | 'unavailable'
    summary: {
        bytes: number | null
        errorRate: number
        errors: number
        firstAt: string | null
        lastAt: string | null
        p50DurationMs: number | null
        p95DurationMs: number | null
        statusClasses: {
            count: number
            rate: number
            statusClass: '1xx' | '2xx' | '3xx' | '4xx' | '5xx'
        }[]
        timeline: {
            bucketStart: string
            bytes: number
            errors: number
            p95DurationMs: number | null
            requests: number
        }[]
        topHosts: {
            count: number
            value: string
        }[]
        topPaths: {
            count: number
            value: string
        }[]
        topRouters: {
            count: number
            value: string
        }[]
        total: number
    } | null
    truncated: boolean
}

export interface RequestsStreamRequest {
    query?: {
        host?: string
        method?:
            'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
        path?: string
        router?: string
        service?: string
        since?: string
        status?: number
        statusClass?: '1xx' | '2xx' | '3xx' | '4xx' | '5xx'
    }
}

export type RequestsStreamEvent =
    | {
          data: {
              bytes: number | null
              captured: boolean
              clientAddress: string | null
              durationMs: number | null
              entryPoint: string | null
              host: string
              id: string
              method: string
              occurredAt: string
              path: string
              requestId: string | null
              router: string | null
              service: string | null
              status: number
              statusClass: '1xx' | '2xx' | '3xx' | '4xx' | '5xx'
              userAgent: string | null
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface RunbooksApproveRequest {
    params: {
        id: string
        runId: string
    }
    body?: {
        comment?: string
    }
}

export type RunbooksApproveResponse = {
    actor: Record<string, unknown> | null
    approvalId: string | null
    createdAt: string
    dryRun: boolean
    error: string | null
    finishedAt: string | null
    id: string
    organizationId: string
    runbookId: string
    startedAt: string | null
    status:
        | 'pending_approval'
        | 'queued'
        | 'running'
        | 'succeeded'
        | 'partial'
        | 'failed'
        | 'cancelled'
        | 'dry_run'
    summary: Record<string, unknown>
    trigger: 'manual' | 'alert' | 'incident' | 'schedule'
}

export interface RunbooksCancelRequest {
    params: {
        id: string
        runId: string
    }
}

export type RunbooksCancelResponse = {
    actor: Record<string, unknown> | null
    approvalId: string | null
    createdAt: string
    dryRun: boolean
    error: string | null
    finishedAt: string | null
    id: string
    organizationId: string
    runbookId: string
    startedAt: string | null
    status:
        | 'pending_approval'
        | 'queued'
        | 'running'
        | 'succeeded'
        | 'partial'
        | 'failed'
        | 'cancelled'
        | 'dry_run'
    summary: Record<string, unknown>
    trigger: 'manual' | 'alert' | 'incident' | 'schedule'
}

export interface RunbooksCreateRequest {
    body: {
        actions?: {
            config?: Record<string, unknown>
            continueOnFailure?: boolean
            kind:
                | 'restart'
                | 'redeploy'
                | 'scale'
                | 'rollback'
                | 'run_command'
                | 'webhook'
            retries?: number
            timeoutSeconds?: number | null
        }[]
        approvalRequired?: boolean
        approverUserIds?: string[]
        description?: string
        dryRunDefault?: boolean
        enabled?: boolean
        name: string
        projectId?: string
        retryLimit?: number
        serviceId?: string
        timeoutSeconds?: number
        triggerConfig?: Record<string, unknown>
        triggerKind?: 'manual' | 'alert' | 'incident' | 'schedule'
    }
}

export type RunbooksCreateResponse = {
    actions: {
        config: Record<string, unknown>
        continueOnFailure: boolean
        createdAt: string
        id: string
        kind:
            | 'restart'
            | 'redeploy'
            | 'scale'
            | 'rollback'
            | 'run_command'
            | 'webhook'
        position: number
        retries: number
        timeoutSeconds: number | null
    }[]
    approvalRequired: boolean
    approverUserIds: string[]
    createdAt: string
    createdBy: string | null
    description: string
    dryRunDefault: boolean
    enabled: boolean
    id: string
    name: string
    nextRunAt: string | null
    organizationId: string
    projectId: string | null
    retryLimit: number
    rowVersion: number
    serviceId: string | null
    timeoutSeconds: number
    triggerConfig: Record<string, unknown>
    triggerKind: 'manual' | 'alert' | 'incident' | 'schedule'
    updatedAt: string
    warning: string | null
}

export interface RunbooksDeleteRequest {
    params: {
        id: string
    }
}

export type RunbooksDeleteResponse = {
    deleted: true
}

export interface RunbooksGetRequest {
    params: {
        id: string
    }
}

export type RunbooksGetResponse = {
    actions: {
        config: Record<string, unknown>
        continueOnFailure: boolean
        createdAt: string
        id: string
        kind:
            | 'restart'
            | 'redeploy'
            | 'scale'
            | 'rollback'
            | 'run_command'
            | 'webhook'
        position: number
        retries: number
        timeoutSeconds: number | null
    }[]
    approvalRequired: boolean
    approverUserIds: string[]
    createdAt: string
    createdBy: string | null
    description: string
    dryRunDefault: boolean
    enabled: boolean
    id: string
    name: string
    nextRunAt: string | null
    organizationId: string
    projectId: string | null
    retryLimit: number
    rowVersion: number
    serviceId: string | null
    timeoutSeconds: number
    triggerConfig: Record<string, unknown>
    triggerKind: 'manual' | 'alert' | 'incident' | 'schedule'
    updatedAt: string
    warning: string | null
}

export interface RunbooksGetRunRequest {
    params: {
        id: string
        runId: string
    }
}

export type RunbooksGetRunResponse = {
    actions: {
        actionId: string | null
        attempts: number
        createdAt: string
        error: string | null
        finishedAt: string | null
        id: string
        kind:
            | 'restart'
            | 'redeploy'
            | 'scale'
            | 'rollback'
            | 'run_command'
            | 'webhook'
        outcome: Record<string, unknown> | null
        position: number
        runId: string
        startedAt: string | null
        status:
            | 'pending'
            | 'running'
            | 'succeeded'
            | 'failed'
            | 'skipped'
            | 'dry_run'
            | 'unsupported'
    }[]
    approval: {
        approverUserIds: string[]
        comment: string | null
        createdAt: string
        decidedAt: string | null
        decidedBy: string | null
        expiresAt: string | null
        id: string
        requestedBy: string | null
        runId: string
        runbookId: string
        status: 'pending' | 'approved' | 'rejected' | 'expired'
    } | null
    events: {
        actor: string | null
        createdAt: string
        detail: Record<string, unknown>
        id: number
        kind: string
        runId: string | null
        runbookId: string
    }[]
    run: {
        actor: Record<string, unknown> | null
        approvalId: string | null
        createdAt: string
        dryRun: boolean
        error: string | null
        finishedAt: string | null
        id: string
        organizationId: string
        runbookId: string
        startedAt: string | null
        status:
            | 'pending_approval'
            | 'queued'
            | 'running'
            | 'succeeded'
            | 'partial'
            | 'failed'
            | 'cancelled'
            | 'dry_run'
        summary: Record<string, unknown>
        trigger: 'manual' | 'alert' | 'incident' | 'schedule'
    }
}

export interface RunbooksListRequest {
    query?: {
        limit?: number
        projectId?: string
        serviceId?: string
        triggerKind?: 'manual' | 'alert' | 'incident' | 'schedule'
    }
}

export type RunbooksListResponse = {
    data: {
        actions: {
            config: Record<string, unknown>
            continueOnFailure: boolean
            createdAt: string
            id: string
            kind:
                | 'restart'
                | 'redeploy'
                | 'scale'
                | 'rollback'
                | 'run_command'
                | 'webhook'
            position: number
            retries: number
            timeoutSeconds: number | null
        }[]
        approvalRequired: boolean
        approverUserIds: string[]
        createdAt: string
        createdBy: string | null
        description: string
        dryRunDefault: boolean
        enabled: boolean
        id: string
        name: string
        nextRunAt: string | null
        organizationId: string
        projectId: string | null
        retryLimit: number
        rowVersion: number
        serviceId: string | null
        timeoutSeconds: number
        triggerConfig: Record<string, unknown>
        triggerKind: 'manual' | 'alert' | 'incident' | 'schedule'
        updatedAt: string
        warning: string | null
    }[]
}

export interface RunbooksListActionsRequest {
    params: {
        id: string
    }
}

export type RunbooksListActionsResponse = {
    data: {
        config: Record<string, unknown>
        continueOnFailure: boolean
        createdAt: string
        id: string
        kind:
            | 'restart'
            | 'redeploy'
            | 'scale'
            | 'rollback'
            | 'run_command'
            | 'webhook'
        position: number
        retries: number
        timeoutSeconds: number | null
    }[]
}

export interface RunbooksListRunsRequest {
    params: {
        id: string
    }
    query?: {
        limit?: number
    }
}

export type RunbooksListRunsResponse = {
    data: {
        actor: Record<string, unknown> | null
        approvalId: string | null
        createdAt: string
        dryRun: boolean
        error: string | null
        finishedAt: string | null
        id: string
        organizationId: string
        runbookId: string
        startedAt: string | null
        status:
            | 'pending_approval'
            | 'queued'
            | 'running'
            | 'succeeded'
            | 'partial'
            | 'failed'
            | 'cancelled'
            | 'dry_run'
        summary: Record<string, unknown>
        trigger: 'manual' | 'alert' | 'incident' | 'schedule'
    }[]
}

export interface RunbooksRejectRequest {
    params: {
        id: string
        runId: string
    }
    body?: {
        comment?: string
    }
}

export type RunbooksRejectResponse = {
    actor: Record<string, unknown> | null
    approvalId: string | null
    createdAt: string
    dryRun: boolean
    error: string | null
    finishedAt: string | null
    id: string
    organizationId: string
    runbookId: string
    startedAt: string | null
    status:
        | 'pending_approval'
        | 'queued'
        | 'running'
        | 'succeeded'
        | 'partial'
        | 'failed'
        | 'cancelled'
        | 'dry_run'
    summary: Record<string, unknown>
    trigger: 'manual' | 'alert' | 'incident' | 'schedule'
}

export interface RunbooksReplaceActionsRequest {
    params: {
        id: string
    }
    body: {
        actions: {
            config?: Record<string, unknown>
            continueOnFailure?: boolean
            kind:
                | 'restart'
                | 'redeploy'
                | 'scale'
                | 'rollback'
                | 'run_command'
                | 'webhook'
            retries?: number
            timeoutSeconds?: number | null
        }[]
    }
}

export type RunbooksReplaceActionsResponse = {
    data: {
        config: Record<string, unknown>
        continueOnFailure: boolean
        createdAt: string
        id: string
        kind:
            | 'restart'
            | 'redeploy'
            | 'scale'
            | 'rollback'
            | 'run_command'
            | 'webhook'
        position: number
        retries: number
        timeoutSeconds: number | null
    }[]
}

export interface RunbooksTriggerRequest {
    params: {
        id: string
    }
    body?: {
        dryRun?: boolean
    }
}

export type RunbooksTriggerResponse = {
    actor: Record<string, unknown> | null
    approvalId: string | null
    createdAt: string
    dryRun: boolean
    error: string | null
    finishedAt: string | null
    id: string
    organizationId: string
    runbookId: string
    startedAt: string | null
    status:
        | 'pending_approval'
        | 'queued'
        | 'running'
        | 'succeeded'
        | 'partial'
        | 'failed'
        | 'cancelled'
        | 'dry_run'
    summary: Record<string, unknown>
    trigger: 'manual' | 'alert' | 'incident' | 'schedule'
}

export interface RunbooksUpdateRequest {
    params: {
        id: string
    }
    body: {
        actions?: {
            config?: Record<string, unknown>
            continueOnFailure?: boolean
            kind:
                | 'restart'
                | 'redeploy'
                | 'scale'
                | 'rollback'
                | 'run_command'
                | 'webhook'
            retries?: number
            timeoutSeconds?: number | null
        }[]
        approvalRequired?: boolean
        approverUserIds?: string[]
        description?: string
        dryRunDefault?: boolean
        enabled?: boolean
        expectedRowVersion: number
        name?: string
        retryLimit?: number
        timeoutSeconds?: number
        triggerConfig?: Record<string, unknown>
        triggerKind?: 'manual' | 'alert' | 'incident' | 'schedule'
    }
}

export type RunbooksUpdateResponse = {
    actions: {
        config: Record<string, unknown>
        continueOnFailure: boolean
        createdAt: string
        id: string
        kind:
            | 'restart'
            | 'redeploy'
            | 'scale'
            | 'rollback'
            | 'run_command'
            | 'webhook'
        position: number
        retries: number
        timeoutSeconds: number | null
    }[]
    approvalRequired: boolean
    approverUserIds: string[]
    createdAt: string
    createdBy: string | null
    description: string
    dryRunDefault: boolean
    enabled: boolean
    id: string
    name: string
    nextRunAt: string | null
    organizationId: string
    projectId: string | null
    retryLimit: number
    rowVersion: number
    serviceId: string | null
    timeoutSeconds: number
    triggerConfig: Record<string, unknown>
    triggerKind: 'manual' | 'alert' | 'incident' | 'schedule'
    updatedAt: string
    warning: string | null
}

export interface SavedViewsCreateRequest {
    body: {
        filters: Record<string, string | string[] | number | boolean | null>
        name: string
        projectId?: string | null
        scope: 'user' | 'project'
        screen: 'services' | 'releases' | 'incidents' | 'logs' | 'audit'
    }
}

export type SavedViewsCreateResponse = {
    createdAt: string
    filters: Record<string, string | string[] | number | boolean | null>
    id: string
    name: string
    projectId: string | null
    scope: 'user' | 'project'
    screen: string
    stale: boolean
    staleKeys: string[]
    updatedAt: string
}

export interface SavedViewsFavouriteCreateRequest {
    body: {
        kind: string
        name: string
        path: string
        resourceId: string
    }
}

export type SavedViewsFavouriteCreateResponse = {
    createdAt: string
    id: string
    kind: string
    name: string
    path: string
    resourceId: string
}

export type SavedViewsFavouriteListResponse = {
    items: {
        createdAt: string
        id: string
        kind: string
        name: string
        path: string
        resourceId: string
    }[]
}

export interface SavedViewsFavouriteRemoveRequest {
    params: {
        id: string
    }
}

export type SavedViewsFavouriteRemoveResponse = {
    deleted: true
}

export interface SavedViewsFavouriteToggleRequest {
    body: {
        kind: string
        name: string
        path: string
        resourceId: string
    }
}

export type SavedViewsFavouriteToggleResponse = {
    favourite: {
        createdAt: string
        id: string
        kind: string
        name: string
        path: string
        resourceId: string
    } | null
    favourited: boolean
}

export interface SavedViewsListRequest {
    query?: {
        projectId?: string
        screen?: 'services' | 'releases' | 'incidents' | 'logs' | 'audit'
    }
}

export type SavedViewsListResponse = {
    items: {
        createdAt: string
        filters: Record<string, string | string[] | number | boolean | null>
        id: string
        name: string
        projectId: string | null
        scope: 'user' | 'project'
        screen: string
        stale: boolean
        staleKeys: string[]
        updatedAt: string
    }[]
}

export interface SavedViewsRecentListRequest {
    query?: {
        limit?: number
    }
}

export type SavedViewsRecentListResponse = {
    items: {
        id: string
        kind: string
        lastOpenedAt: string
        name: string
        openCount: number
        path: string
        resourceId: string
    }[]
}

export interface SavedViewsRecordRecentRequest {
    body: {
        kind: string
        name: string
        path: string
        resourceId: string
    }
}

export type SavedViewsRecordRecentResponse = {
    id: string
    kind: string
    lastOpenedAt: string
    name: string
    openCount: number
    path: string
    resourceId: string
}

export interface SavedViewsRemoveRequest {
    params: {
        id: string
    }
}

export type SavedViewsRemoveResponse = {
    deleted: true
}

export interface SavedViewsRemoveRecentRequest {
    params: {
        id: string
    }
}

export type SavedViewsRemoveRecentResponse = {
    deleted: true
}

export interface SavedViewsUpdateRequest {
    params: {
        id: string
    }
    body?: {
        filters?: Record<string, string | string[] | number | boolean | null>
        name?: string
    }
}

export type SavedViewsUpdateResponse = {
    createdAt: string
    filters: Record<string, string | string[] | number | boolean | null>
    id: string
    name: string
    projectId: string | null
    scope: 'user' | 'project'
    screen: string
    stale: boolean
    staleKeys: string[]
    updatedAt: string
}

export interface SearchGetRequest {
    query?: {
        limitPerKind?: number
        q?: string
    }
}

export type SearchGetResponse = {
    counts: Record<string, number>
    items: {
        id: string
        kind:
            | 'project'
            | 'service'
            | 'release'
            | 'database'
            | 'domain'
            | 'incident'
        name: string
        path: string
        projectId: string | null
        score: number
        subtitle: string | null
    }[]
    query: string
    total: number
}

export type SecretRotationHealthResponse = {
    graceSeconds: number
    lastError: string | null
    lastSuccessAt: string | null
    lastTickAt: string | null
    leaseExpiresAt: string | null
    leaseOwner: string | null
    overduePolicies: number
    reason: string | null
    stalePolicies: number
    status: 'healthy' | 'stale' | 'never_ran'
}

export interface SecretRotationLeasesRevealRequest {
    params: {
        leaseId: string
    }
}

export type SecretRotationLeasesRevealResponse = {
    credential: string
    leaseId: string
    revealedAt: string
}

export interface SecretRotationPoliciesCreateRequest {
    body: {
        enabled?: boolean
        intervalSeconds: number
        leaseTtlSeconds?: number
        name: string
        targetKind:
            | 'environment_variable'
            | 'managed_database_user'
            | 'api_key'
            | 'provider_credential'
        targetRef: Record<string, string>
    }
}

export type SecretRotationPoliciesCreateResponse = {
    createdAt: string
    createdBy: string | null
    enabled: boolean
    id: string
    intervalSeconds: number
    lastOutcome: string | null
    lastRotatedAt: string | null
    leaseTtlSeconds: number
    name: string
    nextRotationAt: string | null
    organizationId: string
    rowVersion: number
    status: 'active' | 'paused' | 'unsupported'
    targetKind:
        | 'environment_variable'
        | 'managed_database_user'
        | 'api_key'
        | 'provider_credential'
    targetRef: Record<string, string>
    unsupportedReason: string | null
    updatedAt: string
}

export interface SecretRotationPoliciesDeleteRequest {
    params: {
        policyId: string
    }
}

export type SecretRotationPoliciesDeleteResponse = {
    deleted: true
}

export interface SecretRotationPoliciesGetRequest {
    params: {
        policyId: string
    }
}

export type SecretRotationPoliciesGetResponse = {
    createdAt: string
    createdBy: string | null
    enabled: boolean
    id: string
    intervalSeconds: number
    lastOutcome: string | null
    lastRotatedAt: string | null
    leaseTtlSeconds: number
    name: string
    nextRotationAt: string | null
    organizationId: string
    rowVersion: number
    status: 'active' | 'paused' | 'unsupported'
    targetKind:
        | 'environment_variable'
        | 'managed_database_user'
        | 'api_key'
        | 'provider_credential'
    targetRef: Record<string, string>
    unsupportedReason: string | null
    updatedAt: string
}

export interface SecretRotationPoliciesLeasesRequest {
    params: {
        policyId: string
    }
    query?: {
        limit?: number
    }
}

export type SecretRotationPoliciesLeasesResponse = {
    data: {
        createdAt: string
        expiresAt: string
        hasCredential: boolean
        id: string
        issuedAt: string
        lastError: string | null
        organizationId: string | null
        policyId: string
        revealedAt: string | null
        revokedAt: string | null
        rotatedAt: string | null
        status: 'active' | 'expired' | 'revoked' | 'rotation_failed'
        targetKind:
            | 'environment_variable'
            | 'managed_database_user'
            | 'api_key'
            | 'provider_credential'
    }[]
}

export interface SecretRotationPoliciesListRequest {
    query?: {
        limit?: number
        offset?: number
        status?: 'active' | 'paused' | 'unsupported'
        targetKind?:
            | 'environment_variable'
            | 'managed_database_user'
            | 'api_key'
            | 'provider_credential'
    }
}

export type SecretRotationPoliciesListResponse = {
    data: {
        createdAt: string
        createdBy: string | null
        enabled: boolean
        id: string
        intervalSeconds: number
        lastOutcome: string | null
        lastRotatedAt: string | null
        leaseTtlSeconds: number
        name: string
        nextRotationAt: string | null
        organizationId: string
        rowVersion: number
        status: 'active' | 'paused' | 'unsupported'
        targetKind:
            | 'environment_variable'
            | 'managed_database_user'
            | 'api_key'
            | 'provider_credential'
        targetRef: Record<string, string>
        unsupportedReason: string | null
        updatedAt: string
    }[]
    total: number
}

export interface SecretRotationPoliciesRotateNowRequest {
    params: {
        policyId: string
    }
}

export type SecretRotationPoliciesRotateNowResponse = {
    attempt: number
    createdAt: string
    detail: Record<string, unknown>
    error: string | null
    finishedAt: string | null
    id: string
    leaseId: string | null
    policyId: string
    startedAt: string
    status: 'running' | 'succeeded' | 'failed' | 'unsupported' | 'skipped'
}

export interface SecretRotationPoliciesRunsRequest {
    params: {
        policyId: string
    }
    query?: {
        limit?: number
    }
}

export type SecretRotationPoliciesRunsResponse = {
    data: {
        attempt: number
        createdAt: string
        detail: Record<string, unknown>
        error: string | null
        finishedAt: string | null
        id: string
        leaseId: string | null
        policyId: string
        startedAt: string
        status: 'running' | 'succeeded' | 'failed' | 'unsupported' | 'skipped'
    }[]
}

export interface SecretRotationPoliciesUpdateRequest {
    params: {
        policyId: string
    }
    body: {
        enabled?: boolean
        intervalSeconds?: number
        leaseTtlSeconds?: number
        name?: string
        rowVersion: number
    }
}

export type SecretRotationPoliciesUpdateResponse = {
    createdAt: string
    createdBy: string | null
    enabled: boolean
    id: string
    intervalSeconds: number
    lastOutcome: string | null
    lastRotatedAt: string | null
    leaseTtlSeconds: number
    name: string
    nextRotationAt: string | null
    organizationId: string
    rowVersion: number
    status: 'active' | 'paused' | 'unsupported'
    targetKind:
        | 'environment_variable'
        | 'managed_database_user'
        | 'api_key'
        | 'provider_credential'
    targetRef: Record<string, string>
    unsupportedReason: string | null
    updatedAt: string
}

export interface SecretsProvidersDeleteRequest {
    params: {
        provider: 'vault' | 'infisical'
    }
}

export type SecretsProvidersDeleteResponse = {
    deleted: true
    provider: 'vault' | 'infisical'
}

export interface SecretsProvidersGetRequest {
    params: {
        provider: 'vault' | 'infisical'
    }
}

export type SecretsProvidersGetResponse =
    | {
          address: string
          authMethod: 'token' | 'approle'
          configError: string | null
          configured: boolean
          enabled: boolean
          hasCaCertificate: boolean
          hasRoleSecretId: boolean
          hasToken: boolean
          insecure: boolean
          mount: string
          name: string
          namespace: string | null
          roleId: string | null
          type: 'vault'
          updatedAt: string | null
          updatedBy: string | null
      }
    | {
          authMethod: 'universal-auth' | 'service-token'
          clientId: string | null
          configError: string | null
          configured: boolean
          enabled: boolean
          environment: string
          hasCaCertificate: boolean
          hasClientSecret: boolean
          hasServiceToken: boolean
          insecure: boolean
          name: string
          projectId: string
          siteUrl: string
          type: 'infisical'
          updatedAt: string | null
          updatedBy: string | null
      }

export interface SecretsProvidersKeysRequest {
    params: {
        provider: 'vault' | 'infisical'
    }
    body?: {
        path?: string
    }
}

export type SecretsProvidersKeysResponse = {
    fetchedAt: string
    keys: string[]
    path: string
    provider: 'vault' | 'infisical'
}

export type SecretsProvidersListResponse = {
    providers: (
        | {
              address: string
              authMethod: 'token' | 'approle'
              configError: string | null
              configured: boolean
              enabled: boolean
              hasCaCertificate: boolean
              hasRoleSecretId: boolean
              hasToken: boolean
              insecure: boolean
              mount: string
              name: string
              namespace: string | null
              roleId: string | null
              type: 'vault'
              updatedAt: string | null
              updatedBy: string | null
          }
        | {
              authMethod: 'universal-auth' | 'service-token'
              clientId: string | null
              configError: string | null
              configured: boolean
              enabled: boolean
              environment: string
              hasCaCertificate: boolean
              hasClientSecret: boolean
              hasServiceToken: boolean
              insecure: boolean
              name: string
              projectId: string
              siteUrl: string
              type: 'infisical'
              updatedAt: string | null
              updatedBy: string | null
          }
    )[]
}

export interface SecretsProvidersRotateRequest {
    params: {
        provider: 'vault' | 'infisical'
    }
    body:
        | {
              roleSecretId?: string | null
              token?: string | null
              type: 'vault'
          }
        | {
              clientSecret?: string | null
              serviceToken?: string | null
              type: 'infisical'
          }
}

export type SecretsProvidersRotateResponse =
    | {
          address: string
          authMethod: 'token' | 'approle'
          configError: string | null
          configured: boolean
          enabled: boolean
          hasCaCertificate: boolean
          hasRoleSecretId: boolean
          hasToken: boolean
          insecure: boolean
          mount: string
          name: string
          namespace: string | null
          roleId: string | null
          type: 'vault'
          updatedAt: string | null
          updatedBy: string | null
      }
    | {
          authMethod: 'universal-auth' | 'service-token'
          clientId: string | null
          configError: string | null
          configured: boolean
          enabled: boolean
          environment: string
          hasCaCertificate: boolean
          hasClientSecret: boolean
          hasServiceToken: boolean
          insecure: boolean
          name: string
          projectId: string
          siteUrl: string
          type: 'infisical'
          updatedAt: string | null
          updatedBy: string | null
      }

export interface SecretsProvidersStatusRequest {
    params: {
        provider: 'vault' | 'infisical'
    }
}

export type SecretsProvidersStatusResponse = {
    checkedAt: string | null
    configured: boolean
    enabled: boolean
    latencyMs: number | null
    message: string
    ok: boolean
    provider: 'vault' | 'infisical'
    version: string | null
}

export interface SecretsProvidersTestRequest {
    params: {
        provider: 'vault' | 'infisical'
    }
}

export type SecretsProvidersTestResponse = {
    checkedAt: string | null
    configured: boolean
    enabled: boolean
    latencyMs: number | null
    message: string
    ok: boolean
    provider: 'vault' | 'infisical'
    version: string | null
}

export interface SecretsProvidersUpsertRequest {
    params: {
        provider: 'vault' | 'infisical'
    }
    body:
        | {
              address: string
              authMethod?: 'token' | 'approle'
              caCertificate?: string | null
              enabled?: boolean
              mount?: string
              name: string
              namespace?: string | null
              roleId?: string | null
              roleSecretId?: string | null
              token?: string | null
              type: 'vault'
          }
        | {
              authMethod?: 'universal-auth' | 'service-token'
              caCertificate?: string | null
              clientId?: string | null
              clientSecret?: string | null
              enabled?: boolean
              environment: string
              name: string
              projectId: string
              serviceToken?: string | null
              siteUrl: string
              type: 'infisical'
          }
}

export type SecretsProvidersUpsertResponse =
    | {
          address: string
          authMethod: 'token' | 'approle'
          configError: string | null
          configured: boolean
          enabled: boolean
          hasCaCertificate: boolean
          hasRoleSecretId: boolean
          hasToken: boolean
          insecure: boolean
          mount: string
          name: string
          namespace: string | null
          roleId: string | null
          type: 'vault'
          updatedAt: string | null
          updatedBy: string | null
      }
    | {
          authMethod: 'universal-auth' | 'service-token'
          clientId: string | null
          configError: string | null
          configured: boolean
          enabled: boolean
          environment: string
          hasCaCertificate: boolean
          hasClientSecret: boolean
          hasServiceToken: boolean
          insecure: boolean
          name: string
          projectId: string
          siteUrl: string
          type: 'infisical'
          updatedAt: string | null
          updatedBy: string | null
      }

export interface ServiceBuildCreateTriggerRequest {
    params: {
        serviceId: string
    }
    body: {
        action: 'deploy' | 'preview' | 'skip'
        branchPattern?: string | null
        bypassCache?: boolean
        customCondition?: string | null
        description?: string | null
        enabled?: boolean
        event:
            'push' | 'pull_request' | 'tag' | 'release' | 'schedule' | 'manual'
        excludePaths?: string[]
        name: string
        priority?: number
        requireAllPaths?: boolean
        tagPattern?: string | null
        watchPaths?: string[]
    }
}

export type ServiceBuildCreateTriggerResponse = {
    action: 'deploy' | 'preview' | 'skip'
    branchPattern: string | null
    bypassCache: boolean
    customCondition: string | null
    description: string | null
    enabled: boolean
    event: 'push' | 'pull_request' | 'tag' | 'release' | 'schedule' | 'manual'
    excludePaths: string[]
    id: string
    name: string
    priority: number
    requireAllPaths: boolean
    tagPattern: string | null
    watchPaths: string[]
}

export interface ServiceBuildDeleteTriggerRequest {
    params: {
        serviceId: string
        triggerId: string
    }
}

export type ServiceBuildDeleteTriggerResponse = {
    deleted: boolean
}

export interface ServiceBuildOverviewRequest {
    params: {
        serviceId: string
    }
}

export type ServiceBuildOverviewResponse = {
    build: {
        autoDeploy: boolean | null
        buildArgs: Record<string, string>
        buildCpu: number | null
        buildMemoryMiB: number | null
        dockerfilePath: string | null
        gracefulShutdownSeconds: number | null
        rootDirectory: string | null
        startCommand: string | null
        timeoutMinutes: number | null
        watchPaths: string[]
    }
    denied: 'triggers'[]
    notChecked: 'triggers'[]
    service: {
        branch: string | null
        builderConfig: Record<string, unknown> | null
        builderId: string
        id: string
        image: string | null
        name: string
        port: number | null
        projectId: string
        providerConfig: Record<string, unknown> | null
        providerId: string
        sourceUrl: string | null
        type: string
    }
    triggers: {
        action: 'deploy' | 'preview' | 'skip'
        branchPattern: string | null
        bypassCache: boolean
        customCondition: string | null
        description: string | null
        enabled: boolean
        event:
            'push' | 'pull_request' | 'tag' | 'release' | 'schedule' | 'manual'
        excludePaths: string[]
        id: string
        name: string
        priority: number
        requireAllPaths: boolean
        tagPattern: string | null
        watchPaths: string[]
    }[]
}

export interface ServiceBuildRunsRequest {
    params: {
        serviceId: string
    }
    query?: {
        cursor?: string
        limit?: number
    }
}

export type ServiceBuildRunsResponse = {
    nextCursor: string | null
    runs: {
        branch: string | null
        commit: string | null
        durationMs: number | null
        finishedAt: string | null
        id: string
        source:
            | 'github'
            | 'gitlab'
            | 'gitea'
            | 'bitbucket'
            | 'git'
            | 'upload'
            | 'custom'
            | null
        startedAt: string | null
        status: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled'
        triggeredBy: string | null
    }[]
}

export interface ServiceBuildSaveRequest {
    params: {
        serviceId: string
    }
    body?: {
        autoDeploy?: boolean
        buildArgs?: Record<string, string>
        dockerfilePath?: string
        rootDirectory?: string
        watchPaths?: string[]
    }
}

export type ServiceBuildSaveResponse = {
    message: string | null
    saved: boolean
}

export interface ServiceBuildTriggersRequest {
    params: {
        serviceId: string
    }
}

export type ServiceBuildTriggersResponse = {
    triggers: {
        action: 'deploy' | 'preview' | 'skip'
        branchPattern: string | null
        bypassCache: boolean
        customCondition: string | null
        description: string | null
        enabled: boolean
        event:
            'push' | 'pull_request' | 'tag' | 'release' | 'schedule' | 'manual'
        excludePaths: string[]
        id: string
        name: string
        priority: number
        requireAllPaths: boolean
        tagPattern: string | null
        watchPaths: string[]
    }[]
}

export interface ServiceBuildUpdateTriggerRequest {
    params: {
        serviceId: string
        triggerId: string
    }
    body?: {
        action?: 'deploy' | 'preview' | 'skip'
        branchPattern?: string | null
        bypassCache?: boolean
        customCondition?: string | null
        description?: string | null
        enabled?: boolean
        event?:
            'push' | 'pull_request' | 'tag' | 'release' | 'schedule' | 'manual'
        excludePaths?: string[]
        name?: string
        priority?: number
        requireAllPaths?: boolean
        tagPattern?: string | null
        watchPaths?: string[]
    }
}

export type ServiceBuildUpdateTriggerResponse = {
    action: 'deploy' | 'preview' | 'skip'
    branchPattern: string | null
    bypassCache: boolean
    customCondition: string | null
    description: string | null
    enabled: boolean
    event: 'push' | 'pull_request' | 'tag' | 'release' | 'schedule' | 'manual'
    excludePaths: string[]
    id: string
    name: string
    priority: number
    requireAllPaths: boolean
    tagPattern: string | null
    watchPaths: string[]
}

export interface ServiceHealthComponentsRequest {
    params: {
        serviceId: string
    }
}

export type ServiceHealthComponentsResponse = {
    association: 'service'
    containers: {
        health: 'healthy' | 'unhealthy' | 'starting' | 'none'
        id: string
        name: string
        ports: {
            containerPort: number
            hostPort: number | null
            protocol: 'tcp' | 'udp'
        }[]
        restartCount: number
        startedAt: string | null
        status:
            | 'created'
            | 'running'
            | 'paused'
            | 'restarting'
            | 'exited'
            | 'dead'
            | 'unknown'
    }[]
    denied: 'containers'[]
    desiredReplicas: number
    generatedAt: string
    notChecked: 'containers'[]
    portMappings: {
        containerPort: number
        hostPort: number | null
        name: string | null
        protocol: 'tcp' | 'udp'
    }[]
    primaryPort: number | null
    processes: {
        command: string | null
        name: string
        replicas: number
        resourceLimits: {
            cpu: string | null
            memory: string | null
        } | null
        role: 'web' | 'worker'
    }[]
    processesDeclared: boolean
    serviceId: string
}

export interface ServiceHealthHealthRequest {
    params: {
        serviceId: string
    }
}

export type ServiceHealthHealthResponse = {
    alerting: {
        emailConfigured: boolean
        enabled: boolean
        lastFailureAt: string | null
        lastRecoveryAt: string | null
        webhookConfigured: boolean
    } | null
    check: {
        command: string | null
        expectedStatus: number | null
        expectedText: string | null
        host: string | null
        intervalSeconds: number | null
        method: 'GET' | 'HEAD' | 'POST' | null
        path: string | null
        port: number | null
        retries: number | null
        scheme: 'http' | 'https' | null
        startPeriodSeconds: number | null
        timeoutSeconds: number | null
    }
    containers: {
        health: 'healthy' | 'unhealthy' | 'starting' | 'none'
        id: string
        name: string
        restartCount: number
        startedAt: string | null
        status:
            | 'created'
            | 'running'
            | 'paused'
            | 'restarting'
            | 'exited'
            | 'dead'
            | 'unknown'
    }[]
    denied: ('containers' | 'deployments' | 'history')[]
    deployments: {
        completedAt: string | null
        createdAt: string
        environment: string
        errorMessage: string | null
        healthCheckUrl: string | null
        id: string
        status:
            | 'pending'
            | 'awaiting_approval'
            | 'queued'
            | 'building'
            | 'deploying'
            | 'success'
            | 'failed'
            | 'cancelled'
    }[]
    environments:
        | {
              environment: string | null
              environmentId: string | null
              lastProbe: {
                  httpStatus: number | null
                  latencyMs: number | null
                  message: string | null
                  observedAt: string
                  status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
              } | null
              uptime: {
                  day: {
                      percentage: number | null
                      samples: number
                      state: 'known' | 'unknown'
                  }
                  month: {
                      percentage: number | null
                      samples: number
                      state: 'known' | 'unknown'
                  }
                  week: {
                      percentage: number | null
                      samples: number
                      state: 'known' | 'unknown'
                  }
              }
          }[]
        | null
    generatedAt: string
    history: {
        points: {
            at: string
            environmentId?: string | null
            httpStatus: number | null
            latencyMs: number | null
            status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
        }[]
        truncated: boolean
        windowSeconds: number
    } | null
    historyStored: boolean
    lastProbe: {
        httpStatus: number | null
        latencyMs: number | null
        message: string | null
        observedAt: string
        status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    } | null
    notChecked: ('containers' | 'deployments' | 'history')[]
    serviceId: string
    uptime: {
        day: {
            percentage: number | null
            samples: number
            state: 'known' | 'unknown'
        }
        month: {
            percentage: number | null
            samples: number
            state: 'known' | 'unknown'
        }
        week: {
            percentage: number | null
            samples: number
            state: 'known' | 'unknown'
        }
    } | null
}

export interface ServiceObservabilityLogsRequest {
    params: {
        serviceId: string
    }
    query?: {
        containers?: string[]
        deploymentId?: string
        limit?: number
        since?: string
    }
}

export type ServiceObservabilityLogsResponse = {
    containers: {
        health: 'healthy' | 'unhealthy' | 'starting' | 'none'
        id: string
        name: string
        restartCount: number
        startedAt: string | null
        status:
            | 'created'
            | 'running'
            | 'paused'
            | 'restarting'
            | 'exited'
            | 'dead'
            | 'unknown'
    }[]
    denied: string[]
    generatedAt: string
    lines: {
        at: string
        containerId: string
        containerName: string
        id: string
        level: 'info' | 'warn' | 'error'
        stream: 'stdout' | 'stderr'
        text: string
    }[]
    notChecked: string[]
    serviceName: string | null
}

export interface ServiceObservabilityLogsHistoryRequest {
    params: {
        serviceId: string
    }
    query?: {
        before?: string
        containers?: string[]
        deploymentId?: string
        environment?: string
        levels?: ('info' | 'warn' | 'error')[]
        limit?: number
        search?: string
        since?: string
        until?: string
    }
}

export type ServiceObservabilityLogsHistoryResponse = {
    denied: string[]
    generatedAt: string
    lines: {
        at: string
        containerId: string
        containerName: string
        id: string
        level: 'info' | 'warn' | 'error'
        stream: 'stdout' | 'stderr'
        text: string
    }[]
    nextCursor: string | null
    notChecked: string[]
    retentionFrom: string
    truncated: boolean
}

export interface ServiceObservabilityLogsStreamRequest {
    params: {
        serviceId: string
    }
    query?: {
        containers?: string[]
        deploymentId?: string
    }
}

export type ServiceObservabilityLogsStreamEvent =
    | {
          data: {
              at: string
              containerId: string
              containerName: string
              id: string
              level: 'info' | 'warn' | 'error'
              stream: 'stdout' | 'stderr'
              text: string
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface ServiceObservabilityMetricsRequest {
    params: {
        serviceId: string
    }
    query?: {
        containers?: string[]
        deploymentId?: string
    }
}

export type ServiceObservabilityMetricsResponse = {
    aggregate: {
        at: string
        cpu: number
        ioReadKb: number
        ioWriteKb: number
        memory: number
        networkRxKb: number
        networkTxKb: number
    } | null
    containers: {
        health: 'healthy' | 'unhealthy' | 'starting' | 'none'
        id: string
        name: string
        restartCount: number
        sample: {
            at: string
            cpu: number
            ioReadKb: number
            ioWriteKb: number
            memory: number
            networkRxKb: number
            networkTxKb: number
        } | null
        startedAt: string | null
        status:
            | 'created'
            | 'running'
            | 'paused'
            | 'restarting'
            | 'exited'
            | 'dead'
            | 'unknown'
    }[]
    denied: string[]
    generatedAt: string
    notChecked: string[]
    serviceName: string | null
    window: 'since this read'
}

export interface ServiceObservabilityMetricsStreamRequest {
    params: {
        serviceId: string
    }
    query?: {
        containers?: string[]
        deploymentId?: string
    }
}

export type ServiceObservabilityMetricsStreamEvent =
    | {
          data: {
              at: string
              containerId: string
              containerName: string
              cpu: number
              ioReadKb: number
              ioWriteKb: number
              memory: number
              networkRxKb: number
              networkTxKb: number
          }
          event: 'message'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'close'
          id?: string
          retry?: number
      }
    | {
          data?: unknown
          event: 'error'
          id?: string
          retry?: number
      }

export interface ServiceRuntimeApplyEnvironmentChangesRequest {
    params: {
        serviceId: string
    }
    body: {
        environmentId: string
    }
}

export type ServiceRuntimeApplyEnvironmentChangesResponse = {
    affectedKeys: number
    environment: string
    message: string
    releaseId: string
    status:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
}

export interface ServiceRuntimeBackupsRequest {
    params: {
        serviceId: string
    }
}

export type ServiceRuntimeBackupsResponse = {
    backups: {
        createdAt: string
        encryption: {
            algorithm: 'aes-256-gcm' | null
            kdfVersion: number | null
            keyVersion: number | null
            status: 'encrypted' | 'unencrypted'
            version: number | null
        }
        environment: string | null
        id: string
        lastDrill: {
            durationMs: number
            fileCount: number | null
            finishedAt: string
            kind: 'database' | 'volume'
            message: string
            scratchName: string | null
            startedAt: string
            status: 'passed' | 'failed'
            tableCount: number | null
        } | null
        remote: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        secondary: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        serviceId: string
        sizeBytes: number
        source: 'local' | 'remote'
        sourceDestination: 'primary' | 'secondary' | null
        status: 'creating' | 'completed' | 'failed'
        volumeName: string
    }[]
    copyCounts: {
        bothRemote: number
        local: number
        localOnly: number
        primary: number
        primaryOnly: number
        remoteOnly: number
        secondary: number
        secondaryOnly: number
        total: number
    }
    destination: {
        bucket: string | null
        configured: boolean
        endpoint: string | null
        healthy: boolean | null
        misconfigured: boolean
        prefix: string | null
        reason: string | null
    }
    encryption: {
        activeKeyVersion?: number
        algorithm: 'aes-256-gcm' | null
        configured: boolean
        keyVersions?: number[]
        misconfigured: boolean
        reason: string | null
    }
    lastPrune: {
        at: string
        completedCount: number
        error: string | null
        failed: boolean
        keep: number
        prunedBackupIds: string[]
        prunedCount: number
        skippedRemoteOnlyCount: number
        skippedRemoteOnlyIds: string[]
        volumeName: string
    } | null
    retentionKeep: number
    secondaryDestination: {
        bucket: string | null
        configured: boolean
        endpoint: string | null
        healthy: boolean | null
        misconfigured: boolean
        prefix: string | null
        reason: string | null
    }
    serviceId: string
}

export interface ServiceRuntimeCheckImageUpdateRequest {
    params: {
        serviceId: string
    }
}

export type ServiceRuntimeCheckImageUpdateResponse = {
    message: string
    serviceId: string
    status: {
        lastAction: 'updated' | 'unchanged' | 'failed' | 'unsupported' | null
        lastCheckedAt: string | null
        lastDigest: string | null
        reason: string | null
    }
}

export interface ServiceRuntimeCopyBackupRequest {
    params: {
        backupId: string
        serviceId: string
    }
}

export type ServiceRuntimeCopyBackupResponse = {
    backup: {
        createdAt: string
        encryption: {
            algorithm: 'aes-256-gcm' | null
            kdfVersion: number | null
            keyVersion: number | null
            status: 'encrypted' | 'unencrypted'
            version: number | null
        }
        environment: string | null
        id: string
        lastDrill: {
            durationMs: number
            fileCount: number | null
            finishedAt: string
            kind: 'database' | 'volume'
            message: string
            scratchName: string | null
            startedAt: string
            status: 'passed' | 'failed'
            tableCount: number | null
        } | null
        remote: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        secondary: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        serviceId: string
        sizeBytes: number
        source: 'local' | 'remote'
        sourceDestination: 'primary' | 'secondary' | null
        status: 'creating' | 'completed' | 'failed'
        volumeName: string
    }
    message: string
}

export interface ServiceRuntimeCreateBackupRequest {
    params: {
        serviceId: string
    }
    body: {
        volumeName: string
    }
}

export type ServiceRuntimeCreateBackupResponse = {
    createdAt: string
    encryption: {
        algorithm: 'aes-256-gcm' | null
        kdfVersion: number | null
        keyVersion: number | null
        status: 'encrypted' | 'unencrypted'
        version: number | null
    }
    environment: string | null
    id: string
    lastDrill: {
        durationMs: number
        fileCount: number | null
        finishedAt: string
        kind: 'database' | 'volume'
        message: string
        scratchName: string | null
        startedAt: string
        status: 'passed' | 'failed'
        tableCount: number | null
    } | null
    remote: {
        destination: string | null
        error: string | null
        etag: string | null
        objectKey: string | null
        sizeBytes: number | null
        status: 'not-configured' | 'ok' | 'unverified' | 'failed'
        uploadedAt: string | null
    }
    secondary: {
        destination: string | null
        error: string | null
        etag: string | null
        objectKey: string | null
        sizeBytes: number | null
        status: 'not-configured' | 'ok' | 'unverified' | 'failed'
        uploadedAt: string | null
    }
    serviceId: string
    sizeBytes: number
    source: 'local' | 'remote'
    sourceDestination: 'primary' | 'secondary' | null
    status: 'creating' | 'completed' | 'failed'
    volumeName: string
}

export interface ServiceRuntimeDeleteBackupRequest {
    params: {
        backupId: string
        serviceId: string
    }
}

export type ServiceRuntimeDeleteBackupResponse = {
    message: string
    success: boolean
}

export interface ServiceRuntimeDownloadBackupRequest {
    params: {
        backupId: string
        serviceId: string
    }
}

export type ServiceRuntimeDownloadBackupResponse = {
    backupId: string
    content: string
    contentType: 'application/gzip'
    filename: string
    sizeBytes: number
    source: 'local' | 'primary' | 'secondary'
}

export interface ServiceRuntimeDrillBackupRequest {
    params: {
        backupId: string
        serviceId: string
    }
}

export type ServiceRuntimeDrillBackupResponse = {
    backup: {
        createdAt: string
        encryption: {
            algorithm: 'aes-256-gcm' | null
            kdfVersion: number | null
            keyVersion: number | null
            status: 'encrypted' | 'unencrypted'
            version: number | null
        }
        environment: string | null
        id: string
        lastDrill: {
            durationMs: number
            fileCount: number | null
            finishedAt: string
            kind: 'database' | 'volume'
            message: string
            scratchName: string | null
            startedAt: string
            status: 'passed' | 'failed'
            tableCount: number | null
        } | null
        remote: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        secondary: {
            destination: string | null
            error: string | null
            etag: string | null
            objectKey: string | null
            sizeBytes: number | null
            status: 'not-configured' | 'ok' | 'unverified' | 'failed'
            uploadedAt: string | null
        }
        serviceId: string
        sizeBytes: number
        source: 'local' | 'remote'
        sourceDestination: 'primary' | 'secondary' | null
        status: 'creating' | 'completed' | 'failed'
        volumeName: string
    }
    drill: {
        durationMs: number
        fileCount: number | null
        finishedAt: string
        kind: 'database' | 'volume'
        message: string
        scratchName: string | null
        startedAt: string
        status: 'passed' | 'failed'
        tableCount: number | null
    }
    message: string
}

export interface ServiceRuntimeImageUpdateRequest {
    params: {
        serviceId: string
    }
}

export type ServiceRuntimeImageUpdateResponse = {
    checkedAt: string
    image: string | null
    reason: string | null
    registryDigest: string | null
    runningDigest: string | null
    serviceId: string
    source: 'registry' | 'pinned_reference' | 'none'
    verdict: 'current' | 'update_available' | 'unknown'
}

export interface ServiceRuntimeOverviewRequest {
    params: {
        serviceId: string
    }
}

export type ServiceRuntimeOverviewResponse = {
    autoSleep: {
        perEnvironment: Record<
            string,
            {
                applyTo: 'previews' | 'all' | null
                enabled: boolean
                idleSeconds: number | null
                schedule: {
                    days?: number[]
                    end: string
                    start: string
                    timezone: string
                } | null
            }
        >
        policy: {
            applyTo: 'previews' | 'all'
            enabled: boolean
            idleSeconds: number | null
            schedule: {
                days?: number[]
                end: string
                start: string
                timezone: string
            } | null
        }
    }
    autoscaling: {
        cooldownSeconds: number
        enabled: boolean
        maxReplicas: number
        minReplicas: number
        targetCpuPercent: number | null
        targetMemoryPercent: number | null
    }
    denied: 'service'[]
    deploymentStrategy: {
        mode: 'rolling' | 'recreate' | 'blue-green' | 'canary'
        options: {
            canaryPauseSeconds: number | null
            canaryWeight: number | null
            drainSeconds: number | null
            maxSurge: number | null
            maxUnavailable: number | null
            progressDeadlineSeconds: number | null
        }
        perEnvironment: Record<
            string,
            'rolling' | 'recreate' | 'blue-green' | 'canary'
        >
    }
    generatedAt: string
    healthCheck: {
        command: string | null
        expectedStatus: number | null
        expectedText: string | null
        host: string | null
        intervalSeconds: number | null
        method: 'GET' | 'HEAD' | 'POST' | null
        path: string | null
        port: number | null
        retries: number | null
        scheme: 'http' | 'https' | null
        startPeriodSeconds: number | null
        timeoutSeconds: number | null
    }
    imageAutoUpdate: {
        policy: {
            enabled: boolean
            intervalSeconds: number
        }
        sourceImage: string | null
        status: {
            lastAction:
                'updated' | 'unchanged' | 'failed' | 'unsupported' | null
            lastCheckedAt: string | null
            lastDigest: string | null
            reason: string | null
        }
        supported: boolean
    }
    notChecked: 'service'[]
    portMappings: {
        containerPort: number
        hostPort: number | null
        name: string | null
        protocol: 'tcp' | 'udp'
    }[]
    process: {
        gracefulShutdownSeconds: number | null
        startCommand: string | null
    }
    processes: {
        command: string | null
        environmentVariables: Record<string, string>
        healthCheck: {
            command: string
            intervalSeconds: number | null
            retries: number | null
            startPeriodSeconds: number | null
            timeoutSeconds: number | null
        } | null
        name: string
        replicas: number
        resourceLimits: {
            cpu: string | null
            memory: string | null
        } | null
        role: 'web' | 'worker'
    }[]
    replicas: number
    resources: {
        cpuLimit: number | null
        cpuReservation: number | null
        memoryLimitMiB: number | null
        memoryReservationMiB: number | null
    }
    restartPolicy: {
        condition: 'none' | 'on-failure' | 'any' | null
        delaySeconds: number | null
        maxAttempts: number | null
    }
    retention: {
        autoCleanup: boolean | null
        cleanupSchedule: string | null
        keepArtifacts: boolean | null
        maxImages: number | null
        maxSuccessfulDeployments: number | null
    } | null
    scheduling: {
        placement: {
            constraints: string[]
            strategy: 'spread' | 'none' | null
        }
        stopGraceSeconds: number | null
        updateConfig: {
            delayMs: number | null
            failureAction: 'pause' | 'continue' | 'rollback' | null
            maxFailureRatio: number | null
            monitorMs: number | null
            order: 'stop-first' | 'start-first' | null
            parallelism: number | null
        }
    }
    securityScan: {
        enabled: boolean
        failOnScannerError: boolean
        severityThreshold:
            'critical' | 'high' | 'medium' | 'low' | 'negligible' | 'unknown'
    }
    service: {
        id: string
        name: string
        port: number | null
        type: string
    }
}

export interface ServiceRuntimePlacementRequest {
    params: {
        serviceId: string
    }
}

export type ServiceRuntimePlacementResponse = {
    constraints: string[]
    constraintsServed: boolean
    denied: 'nodes'[]
    generatedAt: string
    nodes: {
        eligible: boolean | null
        id: string
        labels: Record<string, string>
        name: string
        role: 'manager' | 'worker' | 'none'
        schedulable: boolean
    }[]
    notChecked: 'nodes'[]
    serviceId: string
    strategy: 'spread' | 'none' | null
}

export interface ServiceRuntimeRestartRequest {
    params: {
        serviceId: string
    }
}

export type ServiceRuntimeRestartResponse = {
    message: string
    releaseId: string
    status:
        | 'pending'
        | 'awaiting_approval'
        | 'queued'
        | 'building'
        | 'deploying'
        | 'success'
        | 'failed'
        | 'cancelled'
}

export interface ServiceRuntimeRestoreBackupRequest {
    params: {
        backupId: string
        serviceId: string
    }
    body: {
        confirm: boolean
    }
}

export type ServiceRuntimeRestoreBackupResponse = {
    backupId: string
    environment: string | null
    message: string
    restoredAt: string
    source: 'local' | 'primary' | 'secondary'
    volumeName: string
}

export interface ServiceRuntimeSaveRequest {
    params: {
        serviceId: string
    }
    body?: {
        builderConfig?: {
            autoSleep?: {
                applyTo?: 'previews' | 'all'
                enabled: boolean
                idleSeconds?: number | null
                schedule?: {
                    days?: number[]
                    end: string
                    start: string
                    timezone: string
                } | null
            }
            autoscaling?: {
                cooldownSeconds: number
                enabled: boolean
                maxReplicas: number
                minReplicas: number
                targetCpuPercent: number | null
                targetMemoryPercent: number | null
            }
            environmentAutoSleep?: Record<
                string,
                {
                    applyTo?: 'previews' | 'all'
                    enabled: boolean
                    idleSeconds?: number | null
                    schedule?: {
                        days?: number[]
                        end: string
                        start: string
                        timezone: string
                    } | null
                }
            >
            environmentStrategies?: Record<
                string,
                'rolling' | 'recreate' | 'blue-green' | 'canary'
            >
            gracefulShutdownSeconds?: number
            imageAutoUpdate?: {
                enabled?: boolean
                intervalSeconds?: number
            }
            securityScan?: {
                enabled: boolean
                failOnScannerError: boolean
                severityThreshold:
                    | 'critical'
                    | 'high'
                    | 'medium'
                    | 'low'
                    | 'negligible'
                    | 'unknown'
            }
            startCommand?: string
            strategy?: 'rolling' | 'recreate' | 'blue-green' | 'canary'
            strategyOptions?: {
                canaryPauseSeconds?: number
                canaryWeight?: number
                drainSeconds?: number
                maxSurge?: number
                maxUnavailable?: number
                progressDeadlineSeconds?: number
            }
        }
        placement?: {
            constraints: string[]
            strategy?: 'spread' | 'none'
        }
        port?: number | null
        processes?: {
            command: string | null
            environmentVariables?: Record<string, string>
            healthCheck: {
                command: string
                intervalSeconds: number | null
                retries: number | null
                startPeriodSeconds: number | null
                timeoutSeconds: number | null
            } | null
            name: string
            replicas?: number
            resourceLimits: {
                cpu: string | null
                memory: string | null
            } | null
            role: 'web' | 'worker'
        }[]
        replicas?: number
        resources?: {
            cpuLimit?: number | null
            cpuReservation?: number | null
            memoryLimitMiB?: number | null
            memoryReservationMiB?: number | null
        }
        restartPolicy?: {
            condition?: 'none' | 'on-failure' | 'any' | null
            delaySeconds?: number | null
            maxAttempts?: number | null
        }
        stopGraceSeconds?: number
        updateConfig?: {
            delayMs?: number
            failureAction?: 'pause' | 'continue' | 'rollback'
            maxFailureRatio?: number
            monitorMs?: number
            order?: 'stop-first' | 'start-first'
            parallelism?: number
        }
    }
}

export type ServiceRuntimeSaveResponse = {
    message: string | null
    ok: boolean
}

export interface ServiceRuntimeScaleRequest {
    params: {
        serviceId: string
    }
    body: {
        replicas: number
    }
}

export type ServiceRuntimeScaleResponse = {
    message: string
    replicas: number
    runningReplicas: number
    serviceId: string
    serviceName: string
}

export interface ServiceRuntimeSleepPreviewRequest {
    params: {
        serviceId: string
    }
    body: {
        confirmProduction?: boolean
        environment: string
    }
}

export type ServiceRuntimeSleepPreviewResponse = {
    message: string | null
    ok: boolean
}

export interface ServiceRuntimeVolumesRequest {
    params: {
        serviceId: string
    }
}

export type ServiceRuntimeVolumesResponse = {
    serviceId: string
    volumes: {
        createdAt: string | null
        driver: string | null
        environment: string | null
        inUse: boolean | null
        name: string
        ownership: 'name' | 'label'
        sizeBytes: number | null
    }[]
}

export interface ServiceRuntimeWakePreviewRequest {
    params: {
        serviceId: string
    }
    body?: {
        environment?: string
    }
}

export type ServiceRuntimeWakePreviewResponse = {
    deploymentId: string
    message: string
    status: string
}

export interface ServicesAddDependencyRequest {
    params: {
        serviceId: string
    }
    body: {
        dependsOnServiceId: string
        isRequired?: boolean
        targetConfig?: {
            environment?: string | null
            lifecycle?: 'destroy' | 'keep'
            link?: Record<string, string>
            mode?: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
            seed?: 'none' | 'schema' | 'latest-backup'
        }
    }
}

export type ServicesAddDependencyResponse = {
    createdAt: string
    dependsOnServiceId: string
    id: string
    isRequired: boolean
    serviceId: string
    targetConfig: {
        environment: string | null
        lifecycle: 'destroy' | 'keep'
        link: Record<string, string>
        mode: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
        seed: 'none' | 'schema' | 'latest-backup'
    }
}

export interface ServicesApplyManifestRequest {
    params: {
        serviceId: string
    }
    body: {
        expectedPlanHash?: string
        text: string
    }
}

export type ServicesApplyManifestResponse = {
    applied: number
    appliedAt: string
    skipped: number
}

export interface ServicesApplyVariablesImportRequest {
    params: {
        environmentId: string
        serviceId: string
    }
    body: {
        keys: string[]
        text: string
    }
}

export type ServicesApplyVariablesImportResponse = {
    added: number
    skipped: number
    updated: number
}

export interface ServicesAttachDomainRequest {
    params: {
        serviceId: string
    }
    body: {
        basePath: string | null
        isPrimary?: boolean
        projectDomainId: string
        subdomain: string | null
    }
}

export type ServicesAttachDomainResponse = {
    id: string
    url: string
    warning: string | null
}

export interface ServicesCatalogRequest {
    query?: {
        limit?: number
        offset?: number
        projectId?: string
        serviceIds?: string[]
    }
}

export type ServicesCatalogResponse = {
    items: {
        active: boolean
        dependencies: {
            declared: number
            required: number
        }
        description: string | null
        groupId: string | null
        health: {
            checkedAt: string
            status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
        } | null
        healthChecked: boolean
        id: string
        name: string
        owner: string | null
        port: number | null
        projectId: string
        providerId:
            | 'github'
            | 'gitlab'
            | 'gitea'
            | 'bitbucket'
            | 'container-registry'
            | 'artifact-bundle'
            | 'manual'
        type:
            | 'application'
            | 'compose'
            | 'sub-services'
            | 'database'
            | 'static'
            | 'worker'
            | 'kubernetes'
            | 'nomad'
        updatedAt: string
    }[]
    total: number
}

export interface ServicesComposeReviewApplyRequest {
    params: {
        serviceId: string
    }
    body: {
        expectedVersion: number
        fingerprint: string
        snapshot: {
            namedVolumes: string[]
            networks: string[]
            path: string
            services: {
                build: string | null
                command: string | null
                dependsOn: string[]
                environment: string[]
                environmentHash: string
                healthcheck: string | null
                image: string | null
                labels: string[]
                name: string
                ports: number[]
                replicas: number | null
                restart: string | null
                volumes: string[]
            }[]
        }
        source: {
            appId: string
            branch: string
            owner: string
            path: string
            provider: 'github'
            repo: string
        }
    }
}

export type ServicesComposeReviewApplyResponse = {
    appId: string
    baselineSnapshot: {
        namedVolumes: string[]
        networks: string[]
        path: string
        services: {
            build: string | null
            command: string | null
            dependsOn: string[]
            environment: string[]
            environmentHash: string
            healthcheck: string | null
            image: string | null
            labels: string[]
            name: string
            ports: number[]
            replicas: number | null
            restart: string | null
            volumes: string[]
        }[]
    } | null
    branch: string
    checkedAt: string | null
    fingerprint: string | null
    owner: string
    path: string
    pending: {
        at: string
        diff: {
            added: string[]
            changed: {
                fields: {
                    after: string | null
                    before: string | null
                    field: string
                }[]
                name: string
            }[]
            hasChanges: boolean
            networksChanged: boolean
            pathChanged: boolean
            removed: string[]
            sourceChanged: boolean
            volumesChanged: boolean
        }
        fingerprint: string
        snapshot: {
            namedVolumes: string[]
            networks: string[]
            path: string
            services: {
                build: string | null
                command: string | null
                dependsOn: string[]
                environment: string[]
                environmentHash: string
                healthcheck: string | null
                image: string | null
                labels: string[]
                name: string
                ports: number[]
                replicas: number | null
                restart: string | null
                volumes: string[]
            }[]
        }
    } | null
    provider: string
    repo: string
    reviewedAt: string | null
    reviewedBy: string | null
    reviewedFingerprint: string | null
    serviceConfigHash: string | null
    serviceId: string
    status: 'reviewed' | 'pending' | 'missing'
    version: number
}

export interface ServicesComposeReviewGetRequest {
    params: {
        serviceId: string
    }
}

export type ServicesComposeReviewGetResponse = {
    appId: string
    baselineSnapshot: {
        namedVolumes: string[]
        networks: string[]
        path: string
        services: {
            build: string | null
            command: string | null
            dependsOn: string[]
            environment: string[]
            environmentHash: string
            healthcheck: string | null
            image: string | null
            labels: string[]
            name: string
            ports: number[]
            replicas: number | null
            restart: string | null
            volumes: string[]
        }[]
    } | null
    branch: string
    checkedAt: string | null
    fingerprint: string | null
    owner: string
    path: string
    pending: {
        at: string
        diff: {
            added: string[]
            changed: {
                fields: {
                    after: string | null
                    before: string | null
                    field: string
                }[]
                name: string
            }[]
            hasChanges: boolean
            networksChanged: boolean
            pathChanged: boolean
            removed: string[]
            sourceChanged: boolean
            volumesChanged: boolean
        }
        fingerprint: string
        snapshot: {
            namedVolumes: string[]
            networks: string[]
            path: string
            services: {
                build: string | null
                command: string | null
                dependsOn: string[]
                environment: string[]
                environmentHash: string
                healthcheck: string | null
                image: string | null
                labels: string[]
                name: string
                ports: number[]
                replicas: number | null
                restart: string | null
                volumes: string[]
            }[]
        }
    } | null
    provider: string
    repo: string
    reviewedAt: string | null
    reviewedBy: string | null
    reviewedFingerprint: string | null
    serviceConfigHash: string | null
    serviceId: string
    status: 'reviewed' | 'pending' | 'missing'
    version: number
}

export interface ServicesComposeReviewPlanRequest {
    params: {
        serviceId: string
    }
    body: {
        snapshot: {
            namedVolumes: string[]
            networks: string[]
            path: string
            services: {
                build: string | null
                command: string | null
                dependsOn: string[]
                environment: string[]
                environmentHash: string
                healthcheck: string | null
                image: string | null
                labels: string[]
                name: string
                ports: number[]
                replicas: number | null
                restart: string | null
                volumes: string[]
            }[]
        }
        source: {
            appId: string
            branch: string
            owner: string
            path: string
            provider: 'github'
            repo: string
        }
    }
}

export type ServicesComposeReviewPlanResponse = {
    appId: string
    baselineSnapshot: {
        namedVolumes: string[]
        networks: string[]
        path: string
        services: {
            build: string | null
            command: string | null
            dependsOn: string[]
            environment: string[]
            environmentHash: string
            healthcheck: string | null
            image: string | null
            labels: string[]
            name: string
            ports: number[]
            replicas: number | null
            restart: string | null
            volumes: string[]
        }[]
    } | null
    branch: string
    checkedAt: string | null
    fingerprint: string | null
    owner: string
    path: string
    pending: {
        at: string
        diff: {
            added: string[]
            changed: {
                fields: {
                    after: string | null
                    before: string | null
                    field: string
                }[]
                name: string
            }[]
            hasChanges: boolean
            networksChanged: boolean
            pathChanged: boolean
            removed: string[]
            sourceChanged: boolean
            volumesChanged: boolean
        }
        fingerprint: string
        snapshot: {
            namedVolumes: string[]
            networks: string[]
            path: string
            services: {
                build: string | null
                command: string | null
                dependsOn: string[]
                environment: string[]
                environmentHash: string
                healthcheck: string | null
                image: string | null
                labels: string[]
                name: string
                ports: number[]
                replicas: number | null
                restart: string | null
                volumes: string[]
            }[]
        }
    } | null
    provider: string
    repo: string
    reviewedAt: string | null
    reviewedBy: string | null
    reviewedFingerprint: string | null
    serviceConfigHash: string | null
    serviceId: string
    status: 'reviewed' | 'pending' | 'missing'
    version: number
}

export interface ServicesCreateRequest {
    body: {
        branch?: string
        buildCommand?: string
        buildImage?: string
        builder?:
            | 'auto'
            | 'dockerfile'
            | 'static'
            | 'compose'
            | 'nixpacks'
            | 'railpack'
            | 'buildpack'
        cacheControl?: {
            assets?: string
            default?: string
        }
        cleanUrls?: boolean
        composeFile?: string
        composeProfiles?: string[]
        configFiles?: {
            content: string
            name: string
            readOnly?: boolean
            target: string
        }[]
        cpuLimit?: string
        deploymentStrategy?: {
            canaryPauseSeconds?: number
            canaryWeight?: number
            drainSeconds?: number
            maxSurge?: number
            maxUnavailable?: number
            mode: 'rolling' | 'recreate' | 'blue-green' | 'canary'
            perEnvironment?: Record<
                string,
                'rolling' | 'recreate' | 'blue-green' | 'canary'
            >
            progressDeadlineSeconds?: number
        }
        description?: string
        dockerfilePath?: string
        errorPage?: string
        groupId: string
        healthCheckPath?: string
        image?: string
        indexFile?: string
        kind?: 'application' | 'worker' | 'database'
        memoryLimit?: string
        name: string
        outputDir?: string
        patches?: {
            content: string
            path: string
        }[]
        port?: number
        portMappings?: {
            containerPort: number
            hostPort?: number
            name?: string
            protocol?: 'tcp' | 'udp'
        }[]
        processes?: {
            command?: string
            environmentVariables?: Record<string, string>
            healthCheck?: {
                command: string
                intervalSeconds?: number
                retries?: number
                startPeriodSeconds?: number
                timeoutSeconds?: number
            }
            name: string
            replicas?: number
            resourceLimits?: {
                cpu?: string
                memory?: string
            }
            role: 'web' | 'worker'
        }[]
        providerAppId?: string
        repositoryUrl?: string
        restartPolicy?: 'none' | 'on-failure' | 'any'
        sidecars?: {
            args?: string[]
            command?: string[]
            cpu?: string
            env?: Record<string, string>
            envSecretKeys?: string[]
            image: string
            memory?: string
            name: string
            ports?: number[]
            readOnlyRoot?: boolean
        }[]
        source: 'git' | 'image'
        spaFallback?: boolean
        startCommand?: string
        trailingSlash?: 'always' | 'never' | 'ignore'
    }
}

export type ServicesCreateResponse = {
    id: string
    name: string
}

export interface ServicesCreateDeployHookRequest {
    params: {
        serviceId: string
    }
}

export type ServicesCreateDeployHookResponse = {
    enabled: boolean
    prefix: string | null
    rotatedAt: string | null
    token: string
}

export interface ServicesCreateVariableRequest {
    params: {
        environmentId: string
        serviceId: string
    }
    body: {
        description?: string
        isDynamic?: boolean
        isSecret?: boolean
        key: string
        template?: string | null
        value: string
    }
}

export type ServicesCreateVariableResponse = {
    message: string | null
    ok: boolean
}

export interface ServicesDeleteVariablesRequest {
    params: {
        environmentId: string
        serviceId: string
    }
    body: {
        variableIds: string[]
    }
}

export type ServicesDeleteVariablesResponse = {
    deleted: number
    keys: string[]
}

export interface ServicesDependenciesRequest {
    params: {
        serviceId: string
    }
}

export type ServicesDependenciesResponse = {
    dependencies: {
        createdAt: string
        dependsOnService: {
            id: string
            name: string
            type: string
        }
        dependsOnServiceId: string
        id: string
        isRequired: boolean
        serviceId: string
        targetConfig: {
            environment: string | null
            lifecycle: 'destroy' | 'keep'
            link: Record<string, string>
            mode: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
            seed: 'none' | 'schema' | 'latest-backup'
        }
    }[]
    subServices: Schema02[]
}

export interface ServicesDependencyGraphRequest {
    params: {
        serviceId: string
    }
}

export type ServicesDependencyGraphResponse = {
    edges: {
        dependsOnName: string
        dependsOnServiceId: string
        disposition: 'deploy' | 'reuse' | 'link-only'
        isRequired: boolean
        serviceId: string
        serviceName: string
        targetConfig: {
            environment: string | null
            lifecycle: 'destroy' | 'keep'
            link: Record<string, string>
            mode: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
            seed: 'none' | 'schema' | 'latest-backup'
        }
    }[]
    externalServiceIds: string[]
    hasCycle: boolean
    inactiveRequiredServiceIds: string[]
    optionalServiceIds: string[]
    order: string[]
    requiredServiceIds: string[]
    reusedServiceIds: string[]
    serviceId: string
    waves: string[][]
}

export interface ServicesDeployHookRequest {
    params: {
        serviceId: string
    }
}

export type ServicesDeployHookResponse = {
    enabled: boolean
    prefix: string | null
    rotatedAt: string | null
}

export interface ServicesDetachDomainRequest {
    params: {
        mappingId: string
        serviceId: string
    }
}

export type ServicesDetachDomainResponse = {
    message: string | null
    ok: boolean
}

export interface ServicesEnvironmentsRequest {
    params: {
        serviceId: string
    }
}

export type ServicesEnvironmentsResponse = {
    environments: {
        active: boolean
        description: string | null
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        requireApproval: boolean
        slug: string
        status: string
    }[]
}

export interface ServicesExplainSettingRequest {
    params: {
        serviceId: string
    }
    query: {
        environmentKind?: string
        key: string
    }
}

export type ServicesExplainSettingResponse = {
    key: string
    source: 'default' | 'project' | 'group' | 'service' | 'environment' | null
    steps: {
        action:
            | 'default'
            | 'set'
            | 'merge'
            | 'skip-hidden'
            | 'skip-locked'
            | 'skip-scope'
        layer: 'default' | 'project' | 'group' | 'service' | 'environment'
        value?: Schema0Output
        why: string
    }[]
    value?: Schema0Output
}

export interface ServicesGetRequest {
    params: {
        serviceId: string
    }
}

export type ServicesGetResponse = {
    attachableDomains: {
        domain: string
        id: string
    }[]
    domains: {
        basePath: string | null
        domain: string
        id: string
        primary: boolean
        projectDomainId: string
        sslEnabled: boolean
        subdomain: string | null
        url: string
    }[]
    generatedAt: string
    impact: {
        children: {
            id: string
            name: string
        }[]
        dependents: {
            id: string
            name: string
            required: boolean
        }[]
        volumes: {
            deletable: boolean
            mountPath: string
            name: string
        }[]
    } | null
    notChecked: ('domains' | 'projectDomains' | 'releases' | 'impact')[]
    project: {
        id: string
        name: string
    }
    releases: {
        branch: string | null
        commit: string | null
        createdAt: string
        environment: string
        id: string
        name: string
        status:
            | 'pending'
            | 'awaiting_approval'
            | 'queued'
            | 'building'
            | 'deploying'
            | 'success'
            | 'failed'
            | 'cancelled'
        url: string | null
    }[]
    releasesTotal: number
    service: {
        active: boolean
        branch: string | null
        builderConfig: Record<string, unknown> | null
        builderId: string
        configFiles?:
            | {
                  content: string
                  name: string
                  readOnly?: boolean
                  target: string
              }[]
            | null
        createdAt: string
        description: string | null
        healthCheckCommand: string | null
        healthCheckExpectedStatus: number | null
        healthCheckInterval: number | null
        healthCheckMethod: 'GET' | 'HEAD' | 'POST' | null
        healthCheckPath: string | null
        healthCheckPort: number | null
        healthCheckRetries: number | null
        healthCheckScheme: 'http' | 'https' | null
        healthCheckStartPeriod: number | null
        healthCheckTimeout: number | null
        id: string
        image: string | null
        name: string
        parentId: string | null
        patches?:
            | {
                  content: string
                  path: string
              }[]
            | null
        port: number | null
        portMappings?:
            | {
                  containerPort: number
                  hostPort?: number
                  name?: string
                  protocol: 'tcp' | 'udp'
              }[]
            | null
        processes?:
            | {
                  command?: string
                  environmentVariables?: Record<string, string>
                  healthCheck?: {
                      command: string
                      intervalSeconds?: number
                      retries?: number
                      startPeriodSeconds?: number
                      timeoutSeconds?: number
                  }
                  name: string
                  replicas: number
                  resourceLimits?: {
                      cpu?: string
                      memory?: string
                  }
                  role: 'web' | 'worker'
              }[]
            | null
        providerConfig: Record<string, unknown> | null
        providerId: string
        replicas: number
        resourceLimits: {
            cpu?: string
            memory?: string
            reservations?: {
                cpu?: string
                memory?: string
            }
            storage?: string
        } | null
        restartPolicy: {
            condition?: 'none' | 'on-failure' | 'any'
            delaySeconds?: number
            maxAttempts?: number
        } | null
        sidecars?:
            | {
                  args?: string[]
                  command?: string[]
                  cpu?: string
                  env?: Record<string, string>
                  envSecretKeys?: string[]
                  image: string
                  memory?: string
                  name: string
                  ports?: number[]
                  readOnlyRoot?: boolean
              }[]
            | null
        sourceUrl: string | null
        type: string
        updatedAt: string
    }
}

export interface ServicesHistoryDriftRequest {
    params: {
        serviceId: string
    }
    query?: {
        environmentId?: string
    }
}

export type ServicesHistoryDriftResponse = {
    denied: ('repository' | 'runtime')[]
    generatedAt: string
    notChecked: ('repository' | 'runtime')[]
    repository: {
        declared: string
        detectedAt: string
        id: string
        note: string
        running: string
        setting: string
    }[]
    runtime: {
        environment: {
            id: string
            name: string
        } | null
        items: {
            declared: string
            detectedAt: string
            id: string
            kind: 'image' | 'config' | 'environment'
            note: string
            running: string
            setting: string
        }[]
        keys: {
            key: string
            reason: string | null
            state: 'added' | 'removed' | 'changed' | 'unchanged' | 'unknown'
        }[]
        needed: boolean | null
        reason: string | null
        truncated: boolean
        unknownReason: string | null
    }
}

export interface ServicesHistoryRevisionsRequest {
    params: {
        serviceId: string
    }
    query?: {
        limit?: number
    }
}

export type ServicesHistoryRevisionsResponse = {
    revisions: {
        at: string
        author: string | null
        id: string
        operation: 'apply' | 'rollback'
        parentRevisionId: string | null
        rollbackOf: string | null
        summary: string
    }[]
}

export interface ServicesImportConfigApplyRequest {
    body: {
        expectedPlanHash: string
        previousManifestYaml?: string | null
        projectId: string
        source:
            | 'compose'
            | 'coolify'
            | 'dokploy'
            | 'heroku'
            | 'render'
            | 'vercel'
            | 'fly'
        yaml: string
    }
}

export type ServicesImportConfigApplyResponse = {
    applied: {
        action: 'create' | 'update'
        entity:
            | 'project'
            | 'environment'
            | 'group'
            | 'service'
            | 'dependency'
            | 'release'
            | 'lock'
        name: string
    }[]
    cutoverSteps: {
        action:
            | 'create'
            | 'verify'
            | 'shift-traffic'
            | 'observe'
            | 'nothing-to-cut-over'
        order: number
        reason: string
        target: string
    }[]
    planHash: string
    rollback: {
        previousManifestYaml: string | null
        steps: {
            action:
                | 'plan'
                | 'apply'
                | 'verify'
                | 'shift-traffic'
                | 'delete-service'
                | 'delete-group'
                | 'delete-project'
                | 'observe'
            order: number
            reason: string
            target: string
        }[]
    }
    summary: {
        create: number
        errors: number
        manual: number
        remove: number
        unchanged: number
        update: number
    }
}

export interface ServicesImportConfigLiveRequest {
    body: {
        appName?: string
        provider: 'heroku' | 'render' | 'vercel' | 'fly'
        token: string
    }
}

export type ServicesImportConfigLiveResponse = {
    applyPlan: {
        apiVersion: 'deployer/v1'
        cutover: {
            statement: string
            steps: {
                action:
                    | 'create'
                    | 'verify'
                    | 'shift-traffic'
                    | 'observe'
                    | 'nothing-to-cut-over'
                order: number
                reason: string
                target: string
            }[]
        }
        kind: 'ImportApplyPlan'
        planHash: string
        risk: {
            code: string
            message: string
            path: string
        }[]
        rollback: {
            irreversible: string[]
            previousManifestHash: string | null
            previousManifestYaml: string | null
            steps: {
                action:
                    | 'plan'
                    | 'apply'
                    | 'verify'
                    | 'shift-traffic'
                    | 'delete-service'
                    | 'delete-group'
                    | 'delete-project'
                    | 'observe'
                order: number
                reason: string
                target: string
            }[]
            strategy: 'reapply-previous-manifest' | 'manual-cleanup'
        }
        steps: {
            action: 'create' | 'update' | 'no-op'
            blockedBy: string[]
            order: number
            parallelGroup?: string
            phase:
                | 'project'
                | 'group'
                | 'service'
                | 'environment-variable'
                | 'dependency'
            reason: string
            target: string
        }[]
        summary: {
            blocked: number
            create: number
            noOp: number
            risk: number
            update: number
        }
    }
    needsValue: {
        key: string
        path: string
        reason: string
        secret: boolean
        service: string
    }[]
    warnings: {
        code: string
        message: string
        path: string
    }[]
    yaml: string
}

export interface ServicesImportConfigPreviewRequest {
    body: {
        groupName?: string
        projectName?: string
        repository?: string
        source:
            | 'compose'
            | 'coolify'
            | 'dokploy'
            | 'heroku'
            | 'render'
            | 'vercel'
            | 'fly'
        text: string
    }
}

export type ServicesImportConfigPreviewResponse = {
    applyPlan: {
        apiVersion: 'deployer/v1'
        cutover: {
            statement: string
            steps: {
                action:
                    | 'create'
                    | 'verify'
                    | 'shift-traffic'
                    | 'observe'
                    | 'nothing-to-cut-over'
                order: number
                reason: string
                target: string
            }[]
        }
        kind: 'ImportApplyPlan'
        planHash: string
        risk: {
            code: string
            message: string
            path: string
        }[]
        rollback: {
            irreversible: string[]
            previousManifestHash: string | null
            previousManifestYaml: string | null
            steps: {
                action:
                    | 'plan'
                    | 'apply'
                    | 'verify'
                    | 'shift-traffic'
                    | 'delete-service'
                    | 'delete-group'
                    | 'delete-project'
                    | 'observe'
                order: number
                reason: string
                target: string
            }[]
            strategy: 'reapply-previous-manifest' | 'manual-cleanup'
        }
        steps: {
            action: 'create' | 'update' | 'no-op'
            blockedBy: string[]
            order: number
            parallelGroup?: string
            phase:
                | 'project'
                | 'group'
                | 'service'
                | 'environment-variable'
                | 'dependency'
            reason: string
            target: string
        }[]
        summary: {
            blocked: number
            create: number
            noOp: number
            risk: number
            update: number
        }
    }
    needsValue: {
        key: string
        path: string
        reason: string
        secret: boolean
        service: string
    }[]
    plan: {
        blocked: number
        create: number
        noOp: number
        risk: number
        update: number
    }
    warnings: {
        code: string
        message: string
        path: string
    }[]
    yaml: string
}

export interface ServicesListRequest {
    query?: {
        query?: {
            filter?: Schema0Input
            limit?: number
            offset?: number
            sortBy?: 'createdAt' | 'name' | 'type' | 'updatedAt'
            sortDirection?: 'asc' | 'desc'
        }
    }
}

export type ServicesListResponse = {
    data: {
        active: boolean
        description: string | null
        id: string
        latestRelease: {
            createdAt: string
            id: string
            status:
                | 'pending'
                | 'awaiting_approval'
                | 'queued'
                | 'building'
                | 'deploying'
                | 'success'
                | 'failed'
                | 'cancelled'
        } | null
        name: string
        port: number | null
        providerId: string
        type: string
        updatedAt: string
    }[]
    meta: {
        hasMore: boolean
        limit: number
        offset: number
        total: number
    }
}

export interface ServicesManifestRequest {
    params: {
        serviceId: string
    }
}

export type ServicesManifestResponse = {
    manifestHash: string
    text: string
}

export interface ServicesPatchSettingsRequest {
    params: {
        serviceId: string
    }
    body?: {
        environmentKind?: string
        expectedEtag?: string
        set?: Record<string, unknown>
        unset?: string[]
    }
}

export type ServicesPatchSettingsResponse = {
    etag: string
    issues: {
        code:
            | 'unknown-key'
            | 'wrong-scope'
            | 'not-allowed'
            | 'out-of-range'
            | 'enforced'
            | 'merge-removes-enforced'
        key: string
        message: string
    }[]
    promotion?: {
        allowedRoles: ('owner' | 'maintainer' | 'deployer' | 'member')[]
        canPromote: boolean
        disabledReason?: string
        enabled: boolean
        targetKinds: ('stable' | 'preview' | 'ephemeral')[]
        viewerRole: 'owner' | 'maintainer' | 'deployer' | 'member' | null
    }
    values: {
        disabledReason?: string
        key: string
        locked: boolean
        lockedBy?: 'default' | 'project' | 'group' | 'service' | 'environment'
        secret: boolean
        set: boolean
        source:
            'default' | 'project' | 'group' | 'service' | 'environment' | null
        sourceLabel?: string
        sourceLevelId?: string
        value?: Schema0Output
        visible: boolean
    }[]
}

export interface ServicesPreviewManifestRequest {
    params: {
        serviceId: string
    }
    body: {
        text: string
    }
}

export type ServicesPreviewManifestResponse = {
    changes: {
        action: 'create' | 'update' | 'unchanged' | 'remove' | 'manual'
        entity:
            | 'project'
            | 'environment'
            | 'group'
            | 'service'
            | 'dependency'
            | 'release'
            | 'config'
            | 'lock'
            | 'domain'
        fields: {
            field: string
            from: unknown
            to: unknown
        }[]
        name: string
    }[]
    issues: {
        message: string
        path: string
        severity: 'error' | 'warning' | 'info'
    }[]
    manifestHash: string
    noop: boolean
    planHash: string
    summary: {
        create: number
        errors: number
        manual: number
        remove: number
        unchanged: number
        update: number
    }
}

export interface ServicesPreviewVariableDeleteRequest {
    params: {
        environmentId: string
        serviceId: string
    }
    body: {
        variableIds: string[]
    }
}

export type ServicesPreviewVariableDeleteResponse = {
    items: {
        blocked: boolean
        id: string
        key: string
        referrers: {
            key: string
            serviceId: string | null
            serviceName: string
        }[]
    }[]
}

export interface ServicesPreviewVariablesImportRequest {
    params: {
        environmentId: string
        serviceId: string
    }
    body: {
        text: string
    }
}

export type ServicesPreviewVariablesImportResponse = {
    duplicates: string[]
    invalid: {
        line: number
        reason: string
        text: string
    }[]
    items: {
        existingId: string | null
        existingScope: 'service' | 'environment' | null
        isSecret: boolean
        key: string
        line: number
        state: 'new' | 'changed' | 'unchanged' | 'invalid'
    }[]
    summary: {
        changed: number
        invalid: number
        new: number
        total: number
        unchanged: number
    }
}

export interface ServicesRemoveRequest {
    params: {
        serviceId: string
    }
}

export type ServicesRemoveResponse = {
    message: string | null
    ok: boolean
}

export interface ServicesRemoveDependencyRequest {
    params: {
        dependencyId: string
        serviceId: string
    }
}

export type ServicesRemoveDependencyResponse = {
    success: boolean
}

export interface ServicesRemoveVariableRequest {
    params: {
        environmentId: string
        serviceId: string
        variableId: string
    }
}

export type ServicesRemoveVariableResponse = {
    message: string | null
    ok: boolean
}

export interface ServicesRestoreRevisionRequest {
    params: {
        revisionId: string
        serviceId: string
    }
}

export type ServicesRestoreRevisionResponse = {
    appliedAt: string
    changes: {
        after: unknown
        before: unknown
        kind: 'added' | 'removed' | 'changed'
        path: string
        redacted: boolean
    }[]
    keys: {
        key: string
        kind: 'added' | 'removed' | 'changed'
    }[]
    restoredRevisionId: string
    revisionId: string
    skippedSecrets: string[]
}

export interface ServicesRestoreRevisionPreviewRequest {
    params: {
        revisionId: string
        serviceId: string
    }
}

export type ServicesRestoreRevisionPreviewResponse = {
    changes: {
        after: unknown
        before: unknown
        kind: 'added' | 'removed' | 'changed'
        path: string
        redacted: boolean
    }[]
    currentRevisionId: string | null
    keys: {
        key: string
        kind: 'added' | 'removed' | 'changed'
    }[]
    resourceId: string
    resourceType: 'project' | 'service' | 'environment'
    skippedSecrets: string[]
    targetRevisionId: string
}

export interface ServicesRevisionDiffRequest {
    params: {
        revisionId: string
        serviceId: string
    }
}

export type ServicesRevisionDiffResponse = {
    changes: {
        after: unknown
        before: unknown
        kind: 'added' | 'removed' | 'changed'
        path: string
        redacted: boolean
    }[]
    from: string | null
    to: string
}

export interface ServicesRevokeDeployHookRequest {
    params: {
        serviceId: string
    }
}

export type ServicesRevokeDeployHookResponse = {
    enabled: boolean
    prefix: string | null
    rotatedAt: string | null
}

export interface ServicesRotateVariableRequest {
    params: {
        environmentId: string
        serviceId: string
        variableId: string
    }
    body: {
        retirePrevious?: boolean
        value: string
    }
}

export type ServicesRotateVariableResponse = {
    message: string | null
    ok: boolean
}

export interface ServicesSchedulesCreateRequest {
    params: {
        serviceId: string
    }
    body: {
        command?: string
        enabled?: boolean
        expression: string
        kind: 'cron' | 'interval'
        missedRunPolicy?: 'skip' | 'run_once'
        name: string
        overlap?: 'skip' | 'allow' | 'replace'
        retries?: number
        retryBackoffSeconds?: number
        steps?: {
            command?: string | null
            env?: Record<string, string> | null
            image?: string | null
            name: string
            timeoutSeconds?: number | null
        }[]
        timeoutSeconds?: number
        timezone?: string
        ttlSeconds?: number
    }
}

export type ServicesSchedulesCreateResponse = {
    command: string | null
    createdAt: string
    enabled: boolean
    expression: string
    id: string
    kind: 'cron' | 'interval'
    missedRunPolicy: 'skip' | 'run_once'
    name: string
    nextRunAt: string | null
    overlap: 'skip' | 'allow' | 'replace'
    pausedAt: string | null
    pausedBy: string | null
    refusal: string | null
    retries: number
    retryBackoffSeconds: number
    rowVersion: number
    serviceId: string
    steps:
        | {
              command?: string | null
              env?: Record<string, string> | null
              image?: string | null
              name: string
              timeoutSeconds?: number | null
          }[]
        | null
    timeoutSeconds: number
    timezone: string
    ttlSeconds: number
    updatedAt: string
}

export interface ServicesSchedulesListRequest {
    params: {
        serviceId: string
    }
}

export type ServicesSchedulesListResponse = {
    items: {
        command: string | null
        createdAt: string
        enabled: boolean
        expression: string
        id: string
        kind: 'cron' | 'interval'
        lastRun: {
            actor: string | null
            attempt: number
            containerId: string | null
            createdAt: string
            error: string | null
            exitCode: number | null
            finishedAt: string | null
            hasLogs: boolean
            id: string
            scheduleId: string
            scheduledFor: string | null
            startedAt: string | null
            status: 'queued' | 'running' | 'success' | 'failed' | 'skipped'
            stepResults:
                | {
                      attempts: number
                      containerId: string | null
                      durationMs: number
                      error: string | null
                      exitCode: number | null
                      finishedAt: string
                      name: string
                      startedAt: string
                      status: 'success' | 'failed' | 'skipped'
                  }[]
                | null
            trigger: 'clock' | 'manual' | 'webhook'
        } | null
        missedRunPolicy: 'skip' | 'run_once'
        name: string
        nextRunAt: string | null
        overlap: 'skip' | 'allow' | 'replace'
        paused: boolean
        pausedAt: string | null
        pausedBy: string | null
        refusal: string | null
        retries: number
        retryBackoffSeconds: number
        rowVersion: number
        serviceId: string
        steps:
            | {
                  command?: string | null
                  env?: Record<string, string> | null
                  image?: string | null
                  name: string
                  timeoutSeconds?: number | null
              }[]
            | null
        timeoutSeconds: number
        timezone: string
        ttlSeconds: number
        updatedAt: string
    }[]
}

export interface ServicesSchedulesPauseRequest {
    params: {
        scheduleId: string
        serviceId: string
    }
    body?: {
        reason?: string
    }
}

export type ServicesSchedulesPauseResponse = {
    command: string | null
    createdAt: string
    enabled: boolean
    expression: string
    id: string
    kind: 'cron' | 'interval'
    missedRunPolicy: 'skip' | 'run_once'
    name: string
    nextRunAt: string | null
    overlap: 'skip' | 'allow' | 'replace'
    pausedAt: string | null
    pausedBy: string | null
    refusal: string | null
    retries: number
    retryBackoffSeconds: number
    rowVersion: number
    serviceId: string
    steps:
        | {
              command?: string | null
              env?: Record<string, string> | null
              image?: string | null
              name: string
              timeoutSeconds?: number | null
          }[]
        | null
    timeoutSeconds: number
    timezone: string
    ttlSeconds: number
    updatedAt: string
}

export interface ServicesSchedulesRemoveRequest {
    params: {
        scheduleId: string
        serviceId: string
    }
}

export type ServicesSchedulesRemoveResponse = {
    deleted: true
}

export interface ServicesSchedulesResumeRequest {
    params: {
        scheduleId: string
        serviceId: string
    }
}

export type ServicesSchedulesResumeResponse = {
    command: string | null
    createdAt: string
    enabled: boolean
    expression: string
    id: string
    kind: 'cron' | 'interval'
    missedRunPolicy: 'skip' | 'run_once'
    name: string
    nextRunAt: string | null
    overlap: 'skip' | 'allow' | 'replace'
    pausedAt: string | null
    pausedBy: string | null
    refusal: string | null
    retries: number
    retryBackoffSeconds: number
    rowVersion: number
    serviceId: string
    steps:
        | {
              command?: string | null
              env?: Record<string, string> | null
              image?: string | null
              name: string
              timeoutSeconds?: number | null
          }[]
        | null
    timeoutSeconds: number
    timezone: string
    ttlSeconds: number
    updatedAt: string
}

export interface ServicesSchedulesRunRequest {
    params: {
        runId: string
        scheduleId: string
        serviceId: string
    }
}

export type ServicesSchedulesRunResponse = {
    attempts: {
        attempt: number
        containerId: string | null
        createdAt: string
        error: string | null
        exitCode: number | null
        finishedAt: string | null
        id: string
        runId: string
        startedAt: string | null
        status: 'running' | 'success' | 'failed' | 'timeout' | 'skipped'
        stepName: string
    }[]
    run: {
        actor: string | null
        attempt: number
        containerId: string | null
        createdAt: string
        error: string | null
        exitCode: number | null
        finishedAt: string | null
        hasLogs: boolean
        id: string
        scheduleId: string
        scheduledFor: string | null
        startedAt: string | null
        status: 'queued' | 'running' | 'success' | 'failed' | 'skipped'
        stepResults:
            | {
                  attempts: number
                  containerId: string | null
                  durationMs: number
                  error: string | null
                  exitCode: number | null
                  finishedAt: string
                  name: string
                  startedAt: string
                  status: 'success' | 'failed' | 'skipped'
              }[]
            | null
        trigger: 'clock' | 'manual' | 'webhook'
    }
}

export interface ServicesSchedulesRunLogsRequest {
    params: {
        runId: string
        scheduleId: string
        serviceId: string
    }
    query?: {
        afterSequence?: number
        limit?: number
    }
}

export type ServicesSchedulesRunLogsResponse = {
    data: {
        attempt: number
        chunk: string
        createdAt: string
        sequence: number
        stepName: string
        stream: 'stdout' | 'stderr' | 'system'
        truncated: boolean
    }[]
    nextSequence: number | null
    truncated: boolean
}

export interface ServicesSchedulesRunNowRequest {
    params: {
        scheduleId: string
        serviceId: string
    }
}

export type ServicesSchedulesRunNowResponse = {
    actor: string | null
    attempt: number
    containerId: string | null
    createdAt: string
    error: string | null
    exitCode: number | null
    finishedAt: string | null
    hasLogs: boolean
    id: string
    scheduleId: string
    scheduledFor: string | null
    startedAt: string | null
    status: 'queued' | 'running' | 'success' | 'failed' | 'skipped'
    stepResults:
        | {
              attempts: number
              containerId: string | null
              durationMs: number
              error: string | null
              exitCode: number | null
              finishedAt: string
              name: string
              startedAt: string
              status: 'success' | 'failed' | 'skipped'
          }[]
        | null
    trigger: 'clock' | 'manual' | 'webhook'
}

export interface ServicesSchedulesRunsRequest {
    params: {
        scheduleId: string
        serviceId: string
    }
    query?: {
        limit?: number
    }
}

export type ServicesSchedulesRunsResponse = {
    data: {
        actor: string | null
        attempt: number
        containerId: string | null
        createdAt: string
        error: string | null
        exitCode: number | null
        finishedAt: string | null
        hasLogs: boolean
        id: string
        scheduleId: string
        scheduledFor: string | null
        startedAt: string | null
        status: 'queued' | 'running' | 'success' | 'failed' | 'skipped'
        stepResults:
            | {
                  attempts: number
                  containerId: string | null
                  durationMs: number
                  error: string | null
                  exitCode: number | null
                  finishedAt: string
                  name: string
                  startedAt: string
                  status: 'success' | 'failed' | 'skipped'
              }[]
            | null
        trigger: 'clock' | 'manual' | 'webhook'
    }[]
}

export interface ServicesSchedulesUpdateRequest {
    params: {
        scheduleId: string
        serviceId: string
    }
    body: {
        command?: string
        enabled?: boolean
        expectedRowVersion: number
        expression?: string
        kind?: 'cron' | 'interval'
        missedRunPolicy?: 'skip' | 'run_once'
        name?: string
        overlap?: 'skip' | 'allow' | 'replace'
        retries?: number
        retryBackoffSeconds?: number
        steps?: {
            command?: string | null
            env?: Record<string, string> | null
            image?: string | null
            name: string
            timeoutSeconds?: number | null
        }[]
        timeoutSeconds?: number
        timezone?: string
        ttlSeconds?: number
    }
}

export type ServicesSchedulesUpdateResponse = {
    command: string | null
    createdAt: string
    enabled: boolean
    expression: string
    id: string
    kind: 'cron' | 'interval'
    missedRunPolicy: 'skip' | 'run_once'
    name: string
    nextRunAt: string | null
    overlap: 'skip' | 'allow' | 'replace'
    pausedAt: string | null
    pausedBy: string | null
    refusal: string | null
    retries: number
    retryBackoffSeconds: number
    rowVersion: number
    serviceId: string
    steps:
        | {
              command?: string | null
              env?: Record<string, string> | null
              image?: string | null
              name: string
              timeoutSeconds?: number | null
          }[]
        | null
    timeoutSeconds: number
    timezone: string
    ttlSeconds: number
    updatedAt: string
}

export interface ServicesSchedulesValidateRequest {
    params: {
        serviceId: string
    }
    body: {
        expression: string
        kind: 'cron' | 'interval'
        timezone?: string
    }
}

export type ServicesSchedulesValidateResponse = {
    nextRuns: string[]
    reason: string | null
    valid: boolean
}

export interface ServicesServicePortProcessesRequest {
    params: {
        serviceId: string
    }
    query: {
        containerPort: number
        protocol?: 'tcp' | 'udp'
    }
}

export type ServicesServicePortProcessesResponse = {
    association: 'container'
    containerPort: number
    containers: {
        id: string
        name: string
        status: string
    }[]
    declaredProcesses: {
        command: string | null
        name: string
        replicas: number
        role: 'web' | 'worker'
    }[]
    denied: ('containers' | 'processes')[]
    generatedAt: string
    notChecked: ('containers' | 'processes')[]
    processes: {
        command: string
        containerId: string
        containerName: string
        cpuPercent: number
        memoryPercent: number
        pid: number
        startedAt: string
        state: string
        user: string
    }[]
    protocol: 'tcp' | 'udp'
    serviceId: string
}

export interface ServicesServicePortsRequest {
    params: {
        serviceId: string
    }
}

export type ServicesServicePortsResponse = {
    containers: {
        id: string
        name: string
        status: string
    }[]
    declaredProcesses: {
        command: string | null
        name: string
        replicas: number
        role: 'web' | 'worker'
    }[]
    denied: 'containers'[]
    generatedAt: string
    notChecked: 'containers'[]
    ports: {
        containerId: string | null
        containerName: string | null
        containerPort: number
        hostPort: number | null
        id: string
        name: string | null
        protocol: 'tcp' | 'udp'
        provenance: 'declared' | 'detected'
        source: string
    }[]
    processesDeclared: boolean
    serviceId: string
}

export interface ServicesSettingsRequest {
    params: {
        serviceId: string
    }
    query?: {
        environmentKind?: string
    }
}

export type ServicesSettingsResponse = {
    etag: string
    issues: {
        code:
            | 'unknown-key'
            | 'wrong-scope'
            | 'not-allowed'
            | 'out-of-range'
            | 'enforced'
            | 'merge-removes-enforced'
        key: string
        message: string
    }[]
    promotion?: {
        allowedRoles: ('owner' | 'maintainer' | 'deployer' | 'member')[]
        canPromote: boolean
        disabledReason?: string
        enabled: boolean
        targetKinds: ('stable' | 'preview' | 'ephemeral')[]
        viewerRole: 'owner' | 'maintainer' | 'deployer' | 'member' | null
    }
    values: {
        disabledReason?: string
        key: string
        locked: boolean
        lockedBy?: 'default' | 'project' | 'group' | 'service' | 'environment'
        secret: boolean
        set: boolean
        source:
            'default' | 'project' | 'group' | 'service' | 'environment' | null
        sourceLabel?: string
        sourceLevelId?: string
        value?: Schema0Output
        visible: boolean
    }[]
}

export interface ServicesSettingsImpactRequest {
    params: {
        id: string
    }
    body?: {
        environmentKind?: string
        set?: Record<string, unknown>
        unset?: string[]
    }
}

export type ServicesSettingsImpactResponse = {
    blocked: {
        code:
            | 'refused'
            | 'no-consumer'
            | 'invalid'
            | 'capability'
            | 'enforced'
            | 'conflict'
        fix?: string
        message: string
        path: string
    }[]
    confirmations: string[]
    impactHash: string
    items: {
        artifact: string
        confirmation?: boolean
        destructive?: boolean
        explanation: string
        path: string
        severity:
            | 'noop'
            | 'scale'
            | 'rollout'
            | 'recreate'
            | 'route'
            | 'release'
            | 'approval'
            | 'destructive'
    }[]
    notices: string[]
    readyToSave: boolean
    truncated: boolean
}

export interface ServicesUpdateRequest {
    params: {
        serviceId: string
    }
    body?: {
        active?: boolean
        buildCommand?: string | null
        buildImage?: string | null
        builder?:
            | 'auto'
            | 'dockerfile'
            | 'static'
            | 'compose'
            | 'nixpacks'
            | 'railpack'
            | 'buildpack'
        builderConfig?: Record<string, unknown>
        cacheControl?: {
            assets?: string
            default?: string
        } | null
        cleanUrls?: boolean | null
        composeFile?: string | null
        composeProfiles?: string[] | null
        configFiles?:
            | {
                  content: string
                  name: string
                  readOnly?: boolean
                  target: string
              }[]
            | null
        deploymentStrategy?: {
            canaryPauseSeconds?: number
            canaryWeight?: number
            drainSeconds?: number
            maxSurge?: number
            maxUnavailable?: number
            mode: 'rolling' | 'recreate' | 'blue-green' | 'canary'
            perEnvironment?: Record<
                string,
                'rolling' | 'recreate' | 'blue-green' | 'canary'
            >
            progressDeadlineSeconds?: number
        } | null
        description?: string | null
        errorPage?: string | null
        healthCheckCommand?: string | null
        healthCheckExpectedStatus?: number | null
        healthCheckInterval?: number | null
        healthCheckMethod?: 'GET' | 'HEAD' | 'POST' | null
        healthCheckPath?: string | null
        healthCheckPort?: number | null
        healthCheckRetries?: number | null
        healthCheckScheme?: 'http' | 'https' | null
        healthCheckStartPeriod?: number | null
        healthCheckTimeout?: number | null
        indexFile?: string | null
        name?: string
        outputDir?: string | null
        patches?:
            | {
                  content: string
                  path: string
              }[]
            | null
        port?: number | null
        portMappings?:
            | {
                  containerPort: number
                  hostPort?: number
                  name?: string
                  protocol?: 'tcp' | 'udp'
              }[]
            | null
        processes?:
            | {
                  command?: string
                  environmentVariables?: Record<string, string>
                  healthCheck?: {
                      command: string
                      intervalSeconds?: number
                      retries?: number
                      startPeriodSeconds?: number
                      timeoutSeconds?: number
                  }
                  name: string
                  replicas?: number
                  resourceLimits?: {
                      cpu?: string
                      memory?: string
                  }
                  role: 'web' | 'worker'
              }[]
            | null
        providerConfig?: Record<string, unknown>
        replicas?: number
        resourceLimits?: Record<string, unknown> | null
        restartPolicy?: {
            condition?: 'none' | 'on-failure' | 'any'
            delaySeconds?: number
            maxAttempts?: number
        } | null
        sidecars?:
            | {
                  args?: string[]
                  command?: string[]
                  cpu?: string
                  env?: Record<string, string>
                  envSecretKeys?: string[]
                  image: string
                  memory?: string
                  name: string
                  ports?: number[]
                  readOnlyRoot?: boolean
              }[]
            | null
        spaFallback?: boolean | null
        trailingSlash?: 'always' | 'never' | 'ignore' | null
    }
}

export type ServicesUpdateResponse = {
    message: string | null
    ok: boolean
}

export interface ServicesUpdateDependencyRequest {
    params: {
        dependencyId: string
        serviceId: string
    }
    body?: {
        isRequired?: boolean
        targetConfig?: {
            environment?: string | null
            lifecycle?: 'destroy' | 'keep'
            link?: Record<string, string>
            mode?: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
            seed?: 'none' | 'schema' | 'latest-backup'
        }
    }
}

export type ServicesUpdateDependencyResponse = {
    createdAt: string
    dependsOnServiceId: string
    id: string
    isRequired: boolean
    serviceId: string
    targetConfig: {
        environment: string | null
        lifecycle: 'destroy' | 'keep'
        link: Record<string, string>
        mode: 'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
        seed: 'none' | 'schema' | 'latest-backup'
    }
}

export interface ServicesUpdateVariableRequest {
    params: {
        environmentId: string
        serviceId: string
        variableId: string
    }
    body?: {
        description?: string | null
        isDynamic?: boolean
        isSecret?: boolean
        key?: string
        template?: string | null
        value?: string
    }
}

export type ServicesUpdateVariableResponse = {
    message: string | null
    ok: boolean
}

export interface ServicesVariablesRequest {
    params: {
        environmentId: string
        serviceId: string
    }
}

export type ServicesVariablesResponse = {
    environment: {
        active: boolean
        description: string | null
        id: string
        kind: 'stable' | 'preview' | 'ephemeral'
        name: string
        requireApproval: boolean
        slug: string
        status: string
    }
    generatedAt: string
    project: {
        id: string
        name: string
    }
    variables: {
        description: string | null
        hasPreviousValue: boolean
        hasResolvedValue: boolean
        hasValue: boolean
        id: string
        isDynamic: boolean
        isSecret: boolean
        key: string
        lastResolved: string | null
        masked: string
        maskedResolved: string | null
        previewOnly: boolean
        previousVersion: number | null
        references: {
            id: string
            path?: string
            property: string
            type: 'project' | 'service' | 'environment' | 'database'
        }[]
        resolutionError: string | null
        resolutionStatus: 'pending' | 'resolved' | 'failed'
        rotatedAt: string | null
        rotationPending: boolean
        scanFindings: {
            confidence: 'high' | 'medium' | 'low'
            label: string
            provider: string
        }[]
        secretReference?: {
            canRead?: boolean
            name: string
            readRule: 'project-read'
            resolvesTo: {
                environmentId: string
                environmentName: string | null
                variableKey: string
            } | null
        }
        secretVersion: number
        serviceId?: string | null
        template: string | null
        value: string | null
        valueRedacted: boolean
    }[]
}

export interface SettingsAccountDeleteRequest {
    body: {
        acknowledgeOwnedResources?: boolean
    }
}

export type SettingsAccountDeleteResponse = {
    deleted: true
}

export type SettingsAccountExportResponse = {
    apiKeys: {
        createdAt: string
        enabled: boolean
        expiresAt: string | null
        id: string
        lastUsedAt: string | null
        name: string | null
    }[]
    audit: {
        action: string
        actorId: string | null
        createdAt: string
        detail: Record<string, unknown>
        id: number
        ip: string | null
        targetId: string | null
        userAgent: string | null
    }[]
    auditTruncated: boolean
    exportedAt: string
    grants: {
        createdAt: string
        effect: 'allow' | 'deny'
        expiresAt: string | null
        permissions: string[] | null
        revokedAt: string | null
        roleName: string | null
        scopeId: string | null
        scopeType: string
        source: string
    }[]
    groupMemberships: {
        createdAt: string
        groupId: string
        groupName: string | null
        role: string
    }[]
    notificationPreferences: {
        digestCadence: string
        digestHour: number
        emailEnabled: boolean
        enabled: boolean
        eventTypes: string[]
        minSeverity: string | null
        quietHoursAllowCritical: boolean
        quietHoursEnabled: boolean
        quietHoursEnd: string
        quietHoursStart: string
        quietHoursTimezone: string
    } | null
    organizationMemberships: {
        joinedAt: string
        organizationId: string
        organizationName: string | null
        role: string
    }[]
    passkeys: {
        backedUp: boolean
        createdAt: string | null
        deviceType: string | null
        id: string
        name: string | null
        transports: string[]
    }[]
    profile: {
        createdAt: string
        email: string
        emailVerified: boolean
        id: string
        image: string | null
        name: string
        role: string | null
    }
    projectMemberships: {
        acceptedAt: string | null
        invitedAt: string
        projectId: string
        projectName: string | null
        role: string
    }[]
    pushDevices: {
        createdAt: string
        deviceName: string | null
        endpoint: string
        id: string
        isActive: boolean
        lastUsedAt: string | null
        userAgent: string | null
    }[]
    sessions: {
        createdAt: string
        expiresAt: string
        id: string
        impersonatedBy: string | null
        ipAddress: string | null
        userAgent: string | null
    }[]
    twoFactorEnabled: boolean
}

export type SettingsAccountGetResponse = {
    generatedAt: string
    notChecked: ('profile' | 'stepUp' | 'ownedResources')[]
    ownedResources: {
        environmentTemplates: number
        environmentVariables: number
        environments: number
        groups: number
        projects: number
        total: number
        variableTemplates: number
    } | null
    profile: {
        createdAt: string
        email: string
        emailVerified: boolean
        id: string
        image: string | null
        name: string
        role: string | null
    } | null
    stepUp: {
        critical: boolean
        expiresAt: string | null
        method: 'passkey' | 'totp' | null
        steppedUp: boolean
        verifiedAt: string | null
        windowSeconds: number
    } | null
}

export interface SettingsAppInstanceRevokeRequest {
    body: {
        instanceId: string
    }
}

export type SettingsAppInstanceRevokeResponse = {
    revoked: boolean
}

export interface SettingsDatabaseTestRequest {
    body: {
        databaseUrl: string
        nodeId: string
    }
}

export type SettingsDatabaseTestResponse = {
    connected: boolean
    error: string | null
    isNewDatabase: boolean | null
}

export interface SettingsManagedWebOriginRequest {
    body: {
        origin: string | null
    }
}

export type SettingsManagedWebOriginResponse = {
    customOrigin: string | null
    detail: string | null
    enabled: boolean
    external: boolean
    healthy: boolean | null
    supervisorState: string | null
    tunnel: {
        hostname: string
        providerId: string
        tunnelId: string
    } | null
    webHostname: string
}

export interface SettingsManagedWebRestartRequest {
    body?: Record<string, never>
}

export type SettingsManagedWebRestartResponse = {
    customOrigin: string | null
    detail: string | null
    enabled: boolean
    external: boolean
    healthy: boolean | null
    supervisorState: string | null
    tunnel: {
        hostname: string
        providerId: string
        tunnelId: string
    } | null
    webHostname: string
}

export interface SettingsManagedWebToggleRequest {
    body?: Record<string, never>
}

export type SettingsManagedWebToggleResponse = {
    customOrigin: string | null
    detail: string | null
    enabled: boolean
    external: boolean
    healthy: boolean | null
    supervisorState: string | null
    tunnel: {
        hostname: string
        providerId: string
        tunnelId: string
    } | null
    webHostname: string
}

export interface SettingsManagedWebTunnelDisableRequest {
    body?: Record<string, never>
}

export type SettingsManagedWebTunnelDisableResponse = {
    customOrigin: string | null
    detail: string | null
    enabled: boolean
    external: boolean
    healthy: boolean | null
    supervisorState: string | null
    tunnel: {
        hostname: string
        providerId: string
        tunnelId: string
    } | null
    webHostname: string
}

export interface SettingsManagedWebTunnelEnableRequest {
    body: {
        hostname: string
    }
}

export type SettingsManagedWebTunnelEnableResponse = {
    customOrigin: string | null
    detail: string | null
    enabled: boolean
    external: boolean
    healthy: boolean | null
    supervisorState: string | null
    tunnel: {
        hostname: string
        providerId: string
        tunnelId: string
    } | null
    webHostname: string
}

export interface SettingsNodeConfigUpdateRequest {
    body: {
        consistencyMode?: 'ap' | 'cp' | 'hybrid' | null
        databaseUrl?: string | null
        meshUrls?: string[]
        nodeId: string
        region?: string | null
        roles?: ('edge' | 'relay' | 'partition-owner' | 'observer')[] | null
        routingMode?:
            'latency' | 'balanced' | 'throughput' | 'resilience' | null
        strategy?: 'local' | 'remote'
        version?: string | null
        zone?: string | null
    }
}

export type SettingsNodeConfigUpdateResponse = {
    configuredAt: string | null
    consistencyMode: 'ap' | 'cp' | 'hybrid' | null
    databaseUrlMasked: string | null
    lifecycleState: string | null
    meshUrls: string[]
    nodeId: string
    region: string | null
    roles: ('edge' | 'relay' | 'partition-owner' | 'observer')[]
    routingMode: 'latency' | 'balanced' | 'throughput' | 'resilience' | null
    strategy: 'local' | 'remote'
    updatedAt: string
    version: string | null
    zone: string | null
}

export type SettingsNodeGetResponse = {
    config: {
        configuredAt: string | null
        consistencyMode: 'ap' | 'cp' | 'hybrid' | null
        databaseUrlMasked: string | null
        lifecycleState: string | null
        meshUrls: string[]
        nodeId: string
        region: string | null
        roles: ('edge' | 'relay' | 'partition-owner' | 'observer')[]
        routingMode: 'latency' | 'balanced' | 'throughput' | 'resilience' | null
        strategy: 'local' | 'remote'
        updatedAt: string
        version: string | null
        zone: string | null
    } | null
    denied: ('managedWeb' | 'meshAgent' | 'instances' | 'config')[]
    generatedAt: string
    instances: {
        createdAt: string
        id: string
        kind: 'managed' | 'external'
        label: string
        lastSeenAt: string
        status: 'active' | 'stale' | 'revoked'
    }[]
    managedWeb: {
        customOrigin: string | null
        detail: string | null
        enabled: boolean
        external: boolean
        healthy: boolean | null
        supervisorState: string | null
        tunnel: {
            hostname: string
            providerId: string
            tunnelId: string
        } | null
        webHostname: string
    } | null
    meshAgent: {
        available: boolean
        error: string | null
        members: {
            address: string
            local: boolean
            nodeId: string
            version: string | null
        }[]
        replicas: number
    } | null
    notChecked: ('managedWeb' | 'meshAgent' | 'instances' | 'config')[]
}

export type SettingsSecretsGetResponse = {
    denied: 'inventory'[]
    generatedAt: string
    notChecked: 'inventory'[]
    secrets: {
        behind: number
        consumers: string[]
        currentFingerprint: string | null
        currentGeneration: number | null
        earlierGenerations: number[]
        id: 'mesh' | 'platform'
        nodes: {
            adoptedAt: string | null
            fingerprint: string | null
            generation: number | null
            nodeId: string
            status: 'current' | 'stale' | 'missing' | 'unreachable'
        }[]
        purpose: string
    }[]
}

export interface SettingsSecretsRetireRequest {
    body: {
        generation: number
    }
}

export type SettingsSecretsRetireResponse = {
    generation: number
    reached: string[]
    unreachable: string[]
}

export interface SettingsSecretsRotateRequest {
    body?: Record<string, never>
}

export type SettingsSecretsRotateResponse = {
    generation: number
}

export type SettingsSecretsStoredResponse = {
    byGeneration: {
        generation: number
        rows: number
    }[]
    legacy: number
    plaintext: number
}

export type SettingsStepUpGetResponse = {
    critical: boolean
    expiresAt: string | null
    method: 'passkey' | 'totp' | null
    steppedUp: boolean
    verifiedAt: string | null
    windowSeconds: number
}

export interface StatusPageChecksRequest {
    body: {
        serviceIds?: string[]
    }
}

export type StatusPageChecksResponse = {
    generatedAt: string
    services: {
        availability: 'available' | 'no-route' | 'unknown'
        availabilityReason: string | null
        certificate: {
            checkedAt: string | null
            expiresAt: string | null
            issuer: string | null
            state: 'valid' | 'expiring' | 'expired' | 'unknown'
        }
        enabled: boolean
        last: {
            error: string | null
            latencyMs: number
            observedAt: string
            outcome: 'up' | 'down'
            statusCode: number | null
        } | null
        reasons: string[]
        serviceActive: boolean
        serviceId: string
        serviceName: string
        state: 'operational' | 'degraded' | 'not-checked'
        target: {
            host: string
            path: string | null
            url: string
        } | null
        uptime: {
            day: {
                percentage: number | null
                samples: number
                state: 'known' | 'unknown'
            }
            month: {
                percentage: number | null
                samples: number
                state: 'known' | 'unknown'
            }
            week: {
                percentage: number | null
                samples: number
                state: 'known' | 'unknown'
            }
        }
    }[]
}

export interface StatusPageConfirmSubscriptionRequest {
    body: {
        token: string
    }
}

export type StatusPageConfirmSubscriptionResponse = {
    confirmed: true
}

export interface StatusPageGetRequest {
    params: {
        slug: string
    }
}

export type StatusPageGetResponse = {
    generatedAt: string
    incidents: {
        openedAt: string
        severity: 'blocking' | 'action'
        status?: 'investigating' | 'identified' | 'monitoring' | 'resolved'
        title: string
        updates?: {
            at: string
            body: string
            kind:
                | 'investigating'
                | 'identified'
                | 'monitoring'
                | 'resolved'
                | 'note'
        }[]
    }[]
    message: string
    notChecked: ('incidents' | 'checks')[]
    overall:
        'operational' | 'degraded' | 'major' | 'not-checked' | 'no-services'
    services: {
        certificate: {
            expiresAt: string | null
            state: 'valid' | 'expiring' | 'expired' | 'unknown'
        }
        name: string
        state: 'operational' | 'degraded' | 'not-checked'
        uptime: {
            day: number | null
            month: number | null
            week: number | null
        }
    }[]
    title: string
}

export interface StatusPageIncidentCreateRequest {
    body: {
        rootId: string
        severity?: 'blocking' | 'action'
        status?: 'investigating' | 'identified' | 'monitoring' | 'resolved'
        title: string
    }
}

export type StatusPageIncidentCreateResponse = {
    id: string
    incidentKey: string
    openedAt: string
    severity: 'blocking' | 'action'
    status: 'investigating' | 'identified' | 'monitoring' | 'resolved'
    title: string
    updates: {
        at: string
        authorUserId: string | null
        body: string
        id: string
        kind:
            'investigating' | 'identified' | 'monitoring' | 'resolved' | 'note'
    }[]
}

export interface StatusPageIncidentsListRequest {
    query: {
        rootId: string
    }
}

export type StatusPageIncidentsListResponse = {
    items: {
        id: string
        incidentKey: string
        openedAt: string
        severity: 'blocking' | 'action'
        status: 'investigating' | 'identified' | 'monitoring' | 'resolved'
        title: string
        updates: {
            at: string
            authorUserId: string | null
            body: string
            id: string
            kind:
                | 'investigating'
                | 'identified'
                | 'monitoring'
                | 'resolved'
                | 'note'
        }[]
    }[]
}

export interface StatusPageIncidentUpdateCreateRequest {
    body: {
        body: string
        incidentId?: string
        incidentKey?: string
        kind?:
            'investigating' | 'identified' | 'monitoring' | 'resolved' | 'note'
        rootId: string
    }
}

export type StatusPageIncidentUpdateCreateResponse = {
    at: string
    authorUserId: string | null
    body: string
    id: string
    kind: 'investigating' | 'identified' | 'monitoring' | 'resolved' | 'note'
}

export interface StatusPageInvalidateRequest {
    body: {
        enabled: boolean
        previousSlug?: string
        rootId: string
        slug: string
    }
}

export type StatusPageInvalidateResponse = {
    action: 'status-page.publish' | 'status-page.unpublish'
    invalidated: true
}

export interface StatusPagePreviewRequest {
    body: {
        draft?: {
            enabled: boolean
            message: string
            slug: string
            title: string
        }
        rootId?: string
    }
}

export type StatusPagePreviewResponse = {
    dirty: boolean
    enabled: boolean
    slug: string
    view: {
        generatedAt: string
        incidents: {
            openedAt: string
            severity: 'blocking' | 'action'
            status?: 'investigating' | 'identified' | 'monitoring' | 'resolved'
            title: string
            updates?: {
                at: string
                body: string
                kind:
                    | 'investigating'
                    | 'identified'
                    | 'monitoring'
                    | 'resolved'
                    | 'note'
            }[]
        }[]
        message: string
        notChecked: ('incidents' | 'checks')[]
        overall:
            'operational' | 'degraded' | 'major' | 'not-checked' | 'no-services'
        services: {
            certificate: {
                expiresAt: string | null
                state: 'valid' | 'expiring' | 'expired' | 'unknown'
            }
            name: string
            state: 'operational' | 'degraded' | 'not-checked'
            uptime: {
                day: number | null
                month: number | null
                week: number | null
            }
        }[]
        title: string
    }
}

export interface StatusPageRefreshChecksRequest {
    body: {
        serviceIds?: string[]
    }
}

export type StatusPageRefreshChecksResponse = {
    accepted: boolean
    running: boolean
    startedAt: string | null
}

export interface StatusPageSetCheckRequest {
    params: {
        serviceId: string
    }
    body: {
        enabled: boolean
    }
}

export type StatusPageSetCheckResponse = {
    availability: 'available' | 'no-route' | 'unknown'
    availabilityReason: string | null
    certificate: {
        checkedAt: string | null
        expiresAt: string | null
        issuer: string | null
        state: 'valid' | 'expiring' | 'expired' | 'unknown'
    }
    enabled: boolean
    last: {
        error: string | null
        latencyMs: number
        observedAt: string
        outcome: 'up' | 'down'
        statusCode: number | null
    } | null
    reasons: string[]
    serviceActive: boolean
    serviceId: string
    serviceName: string
    state: 'operational' | 'degraded' | 'not-checked'
    target: {
        host: string
        path: string | null
        url: string
    } | null
    uptime: {
        day: {
            percentage: number | null
            samples: number
            state: 'known' | 'unknown'
        }
        month: {
            percentage: number | null
            samples: number
            state: 'known' | 'unknown'
        }
        week: {
            percentage: number | null
            samples: number
            state: 'known' | 'unknown'
        }
    }
}

export interface StatusPageSubscribeRequest {
    params: {
        slug: string
    }
    body: {
        address: string
        channel: 'email' | 'webhook'
    }
}

export type StatusPageSubscribeResponse = {
    status: 'pending'
    subscribed: true
}

export interface StatusPageUnsubscribeRequest {
    body: {
        token: string
    }
}

export type StatusPageUnsubscribeResponse = {
    unsubscribed: true
}

export interface StatusPageValidateRequest {
    body: {
        enabled: boolean
        rootId: string
        slug: string
    }
}

export type StatusPageValidateResponse = {
    ok: true
}

export interface StorageCredentialsListRequest {
    params: {
        bucketId: string
    }
}

export type StorageCredentialsListResponse = {
    data: {
        accessKeyId: string
        backendRevocation: 'supported' | 'recorded-only'
        expiresAt: string | null
        id: string
        isCurrent: boolean
        issuedAt: string
        origin: 'minio-sts' | 'operator'
        revokedAt: string | null
        status: 'active' | 'revoked' | 'expired'
    }[]
}

export interface StorageCredentialsRevokeRequest {
    params: {
        bucketId: string
    }
    body: {
        accessKeyId: string
    }
}

export type StorageCredentialsRevokeResponse = {
    backendRevocation: 'recorded-only'
    credential: {
        accessKeyId: string
        backendRevocation: 'supported' | 'recorded-only'
        expiresAt: string | null
        id: string
        isCurrent: boolean
        issuedAt: string
        origin: 'minio-sts' | 'operator'
        revokedAt: string | null
        status: 'active' | 'revoked' | 'expired'
    }
    reason: string
}

export interface StorageCredentialsRotateRequest {
    params: {
        bucketId: string
    }
    body?: {
        expiresSeconds?: number
    }
}

export type StorageCredentialsRotateResponse = {
    credential: {
        accessKeyId: string
        backendRevocation: 'supported' | 'recorded-only'
        expiresAt: string | null
        id: string
        isCurrent: boolean
        issuedAt: string
        origin: 'minio-sts' | 'operator'
        revokedAt: string | null
        status: 'active' | 'revoked' | 'expired'
    }
    notes: string[]
}

export interface StoragePolicyDeleteRequest {
    params: {
        bucketId: string
    }
}

export type StoragePolicyDeleteResponse = {
    removed: true
}

export interface StoragePolicyGetRequest {
    params: {
        bucketId: string
    }
}

export type StoragePolicyGetResponse = {
    policy: {
        appliedAt: string | null
        appliedBy: string | null
        bucketId: string
        lastError: string | null
        policy: Record<string, unknown> | null
        status: 'pending' | 'applied' | 'failed' | 'removed'
        version: number
        visibility: 'private' | 'public-read'
    } | null
}

export interface StoragePolicyPutRequest {
    params: {
        bucketId: string
    }
    body: {
        policy?: Record<string, unknown> | null
        visibility: 'private' | 'public-read'
    }
}

export type StoragePolicyPutResponse = {
    appliedAt: string | null
    appliedBy: string | null
    bucketId: string
    lastError: string | null
    policy: Record<string, unknown> | null
    status: 'pending' | 'applied' | 'failed' | 'removed'
    version: number
    visibility: 'private' | 'public-read'
}

export interface StorageBucketsCorsDeleteRequest {
    params: {
        bucketId: string
    }
}

export type StorageBucketsCorsDeleteResponse = {
    success: boolean
}

export interface StorageBucketsCorsGetRequest {
    params: {
        bucketId: string
    }
}

export type StorageBucketsCorsGetResponse = {
    rules:
        | {
              allowedHeaders?: string[]
              allowedMethods: ('GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD')[]
              allowedOrigins: string[]
              exposeHeaders?: string[]
              id?: string
              maxAgeSeconds?: number
          }[]
        | null
}

export interface StorageBucketsCorsPutRequest {
    params: {
        bucketId: string
    }
    body: {
        rules: {
            allowedHeaders?: string[]
            allowedMethods: ('GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD')[]
            allowedOrigins: string[]
            exposeHeaders?: string[]
            id?: string
            maxAgeSeconds?: number
        }[]
    }
}

export type StorageBucketsCorsPutResponse = {
    rules:
        | {
              allowedHeaders?: string[]
              allowedMethods: ('GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD')[]
              allowedOrigins: string[]
              exposeHeaders?: string[]
              id?: string
              maxAgeSeconds?: number
          }[]
        | null
}

export interface StorageBucketsCreateRequest {
    body: {
        cors?: {
            allowedHeaders?: string[]
            allowedMethods: ('GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD')[]
            allowedOrigins: string[]
            exposeHeaders?: string[]
            id?: string
            maxAgeSeconds?: number
        }[]
        credentials?: {
            accessKeyId: string
            secretAccessKey: string
            sessionToken?: string
        }
        lifecycle?: {
            enabled?: boolean
            expirationDays: number
            id?: string
            prefix?: string
        }[]
        name: string
        prefix?: string | null
        projectId?: string | null
        region?: string
        retentionDays?: number | null
    }
}

export type StorageBucketsCreateResponse = {
    accessKeyId: string
    backend: 'minio' | 'external-s3'
    bucketName: string
    cors:
        | {
              allowedHeaders?: string[]
              allowedMethods: ('GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD')[]
              allowedOrigins: string[]
              exposeHeaders?: string[]
              id?: string
              maxAgeSeconds?: number
          }[]
        | null
    createdAt: string
    delivery: 'object-store'
    endpoint: string
    forcePathStyle: boolean
    hasSecret: boolean
    id: string
    lastError: string | null
    lastMeasuredAt: string | null
    lifecycle:
        | {
              enabled?: boolean
              expirationDays: number
              id?: string
              prefix?: string
          }[]
        | null
    name: string
    objectCount: number
    prefix: string | null
    projectId: string | null
    region: string
    retentionDays: number | null
    sizeBytes: number
    status: 'provisioning' | 'ready' | 'degraded' | 'failed' | 'deleting'
    updatedAt: string
}

export interface StorageBucketsDeleteRequest {
    params: {
        bucketId: string
    }
    body?: {
        force?: boolean
    }
}

export type StorageBucketsDeleteResponse = {
    message: string
    success: boolean
}

export interface StorageBucketsGetRequest {
    params: {
        bucketId: string
    }
}

export type StorageBucketsGetResponse = {
    accessKeyId: string
    backend: 'minio' | 'external-s3'
    bucketName: string
    cors:
        | {
              allowedHeaders?: string[]
              allowedMethods: ('GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD')[]
              allowedOrigins: string[]
              exposeHeaders?: string[]
              id?: string
              maxAgeSeconds?: number
          }[]
        | null
    createdAt: string
    delivery: 'object-store'
    endpoint: string
    forcePathStyle: boolean
    hasSecret: boolean
    id: string
    lastError: string | null
    lastMeasuredAt: string | null
    lifecycle:
        | {
              enabled?: boolean
              expirationDays: number
              id?: string
              prefix?: string
          }[]
        | null
    name: string
    objectCount: number
    prefix: string | null
    projectId: string | null
    region: string
    retentionDays: number | null
    sizeBytes: number
    status: 'provisioning' | 'ready' | 'degraded' | 'failed' | 'deleting'
    updatedAt: string
}

export interface StorageBucketsHealthRequest {
    params: {
        bucketId: string
    }
}

export type StorageBucketsHealthResponse = {
    bucketId: string
    healthy: boolean
    reason: string | null
    status: 'provisioning' | 'ready' | 'degraded' | 'failed' | 'deleting'
}

export interface StorageBucketsLifecycleDeleteRequest {
    params: {
        bucketId: string
    }
}

export type StorageBucketsLifecycleDeleteResponse = {
    success: boolean
}

export interface StorageBucketsLifecycleGetRequest {
    params: {
        bucketId: string
    }
}

export type StorageBucketsLifecycleGetResponse = {
    retentionDays: number | null
    rules:
        | {
              enabled?: boolean
              expirationDays: number
              id?: string
              prefix?: string
          }[]
        | null
}

export interface StorageBucketsLifecyclePutRequest {
    params: {
        bucketId: string
    }
    body?: {
        retentionDays?: number | null
        rules?: {
            enabled?: boolean
            expirationDays: number
            id?: string
            prefix?: string
        }[]
    }
}

export type StorageBucketsLifecyclePutResponse = {
    retentionDays: number | null
    rules:
        | {
              enabled?: boolean
              expirationDays: number
              id?: string
              prefix?: string
          }[]
        | null
}

export interface StorageBucketsListRequest {
    query?: {
        limit?: number
        name?: string
        offset?: number
        projectId?: string
        status?: 'provisioning' | 'ready' | 'degraded' | 'failed' | 'deleting'
    }
}

export type StorageBucketsListResponse = {
    data: {
        accessKeyId: string
        backend: 'minio' | 'external-s3'
        bucketName: string
        cors:
            | {
                  allowedHeaders?: string[]
                  allowedMethods: ('GET' | 'PUT' | 'POST' | 'DELETE' | 'HEAD')[]
                  allowedOrigins: string[]
                  exposeHeaders?: string[]
                  id?: string
                  maxAgeSeconds?: number
              }[]
            | null
        createdAt: string
        delivery: 'object-store'
        endpoint: string
        forcePathStyle: boolean
        hasSecret: boolean
        id: string
        lastError: string | null
        lastMeasuredAt: string | null
        lifecycle:
            | {
                  enabled?: boolean
                  expirationDays: number
                  id?: string
                  prefix?: string
              }[]
            | null
        name: string
        objectCount: number
        prefix: string | null
        projectId: string | null
        region: string
        retentionDays: number | null
        sizeBytes: number
        status: 'provisioning' | 'ready' | 'degraded' | 'failed' | 'deleting'
        updatedAt: string
    }[]
    total: number
}

export interface StorageBucketsMeasureRequest {
    params: {
        bucketId: string
    }
}

export type StorageBucketsMeasureResponse = {
    bucketId: string
    measuredAt: string
    objectCount: number
    sizeBytes: number
    truncated: boolean
}

export interface StorageBucketsMeasureAllRequest {
    body: Record<string, never>
}

export type StorageBucketsMeasureAllResponse = {
    failed: {
        bucketId: string
        reason: string
    }[]
    measured: number
    truncated: boolean
}

export interface StorageBucketsPresignGetRequest {
    params: {
        bucketId: string
    }
    body: {
        expiresSeconds: number
        key: string
    }
}

export type StorageBucketsPresignGetResponse = {
    expiresAt: string
    headers: Record<string, string>
    method: 'GET' | 'PUT'
    url: string
}

export interface StorageBucketsPresignPutRequest {
    params: {
        bucketId: string
    }
    body: {
        contentType?: string
        expiresSeconds: number
        key: string
    }
}

export type StorageBucketsPresignPutResponse = {
    expiresAt: string
    headers: Record<string, string>
    method: 'GET' | 'PUT'
    url: string
}

export interface StorageBucketsUsageRequest {
    params: {
        bucketId: string
    }
    query?: {
        limit?: number
    }
}

export type StorageBucketsUsageResponse = {
    bucketId: string
    measuredAt: string
    objectCount: number
    samples: {
        measuredAt: string
        objectCount: number
        sizeBytes: number
    }[]
    sizeBytes: number
    truncated: boolean
}

export type SystemInfoResponse = {
    apiVersion: 1
    buildVersion: string
    contractVersion: string
    protocolVersion: number
    serverTime: string
    service: 'bff'
    startedAt: string
}

export interface TemplateApplyVersionMigrationRequest {
    body: {
        confirm?: boolean
        direction: 'up' | 'down'
        dryRun?: boolean
        expectedCurrentVersion?: string
        installationId?: string
        kind:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        sourceConfig:
            | {
                  defaultBranch?: string
                  provider:
                      | 'github'
                      | 'gitlab'
                      | 'gitea'
                      | 'bitbucket'
                      | 'upload'
                      | 'custom'
                  secretRefs?: string[]
                  supportsPreview?: boolean
                  webhookEvents?: (
                      'push' | 'pull_request' | 'tag' | 'release'
                  )[]
              }
            | {
                  buildCommand?: string
                  cacheEnabled?: boolean
                  contextDir?: string
                  dockerfilePath?: string
                  envAllowlist?: string[]
                  installCommand?: string
                  outputDir?: string
                  strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
              }
            | {
                  deploymentTimeoutSec?: number
                  healthCheckPath?: string
                  healthCheckTimeoutSec?: number
                  maxSurge?: number
                  maxUnavailable?: number
                  rollbackOnFailure?: boolean
                  strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
              }
            | {
                  entrypoints?: ('web' | 'websecure')[]
                  healthProbeEnabled?: boolean
                  hostPattern: string
                  middlewares?: string[]
                  tlsEnabled?: boolean
                  tlsResolver?: string
              }
            | {
                  autoDeleteOnClose?: boolean
                  autoDeleteOnMerge?: boolean
                  envOverlayStrategy?: 'inherit' | 'merge' | 'replace'
                  namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                  ttlHours?: number
                  urlPattern: string
              }
            | {
                  failureIsolation?: 'service' | 'project' | 'fleet'
                  gateOnDependencyHealth?: boolean
                  orderingStrategy?: 'topological' | 'explicit' | 'hybrid'
                  retryPolicy: {
                      backoffMs?: number
                      maxAttempts?: number
                  }
                  rolloutMode?: 'ordered' | 'parallel' | 'rolling' | 'canary'
              }
            | {
                  databaseName?: string
                  engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                  healthcheckTest?: string[]
                  image: string
                  initScript?: string
                  port: number
                  requires?: {
                      architectures?: string[]
                      engineVersions?: string[]
                      images?: string[]
                      operatingSystems?: string[]
                  }
                  username?: string
                  volumePath: string
                  volumeSizeGb?: number
              }
            | {
                  args?: string[]
                  command?: string[]
                  docsUrl?: string
                  env?: Record<string, string>
                  generatedSecrets?: Record<
                      string,
                      'password' | 'hex32' | 'uuid'
                  >
                  healthcheck?: {
                      intervalMs?: number
                      retries?: number
                      startPeriodMs?: number
                      test?: string[]
                      timeoutMs?: number
                  }
                  homepage?: string
                  image: string
                  mounts?: {
                      readOnly?: boolean
                      target: string
                      volume: string
                  }[]
                  port?: number
                  requires?: {
                      architectures?: string[]
                      engineVersions?: string[]
                      images?: string[]
                      operatingSystems?: string[]
                  }
              }
        sourceVersion: string
        strict?: boolean
        target?: {
            architecture?: string | null
            availableImages?: string[] | null
            engineVersion?: string | null
            nodeId?: string
            os?: string | null
        }
        targetVersion: string
        templateId: string
    }
}

export type TemplateApplyVersionMigrationResponse = {
    applied: boolean
    changes: {
        after?: unknown
        before?: unknown
        change: 'added' | 'removed' | 'changed'
        path: (string | number)[]
    }[]
    dryRun: boolean
    installationsUpdated: number
    issues: {
        code: string
        kind?:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        message: string
        metadata?: Record<string, unknown>
        path: (string | number)[]
        severity: 'error' | 'warning' | 'info'
    }[]
    migratedConfig?:
        | {
              defaultBranch: string
              provider:
                  | 'github'
                  | 'gitlab'
                  | 'gitea'
                  | 'bitbucket'
                  | 'upload'
                  | 'custom'
              secretRefs: string[]
              supportsPreview: boolean
              webhookEvents: ('push' | 'pull_request' | 'tag' | 'release')[]
          }
        | {
              buildCommand?: string
              cacheEnabled: boolean
              contextDir: string
              dockerfilePath?: string
              envAllowlist: string[]
              installCommand?: string
              outputDir?: string
              strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
          }
        | {
              deploymentTimeoutSec: number
              healthCheckPath: string
              healthCheckTimeoutSec: number
              maxSurge: number
              maxUnavailable: number
              rollbackOnFailure: boolean
              strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
          }
        | {
              entrypoints: ('web' | 'websecure')[]
              healthProbeEnabled: boolean
              hostPattern: string
              middlewares: string[]
              tlsEnabled: boolean
              tlsResolver: string
          }
        | {
              autoDeleteOnClose: boolean
              autoDeleteOnMerge: boolean
              envOverlayStrategy: 'inherit' | 'merge' | 'replace'
              namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
              ttlHours: number
              urlPattern: string
          }
        | {
              failureIsolation: 'service' | 'project' | 'fleet'
              gateOnDependencyHealth: boolean
              orderingStrategy: 'topological' | 'explicit' | 'hybrid'
              retryPolicy: {
                  backoffMs: number
                  maxAttempts: number
              }
              rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
          }
        | {
              databaseName: string
              engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
              healthcheckTest: string[]
              image: string
              initScript?: string
              port: number
              requires?: {
                  architectures: string[]
                  engineVersions: string[]
                  images: string[]
                  operatingSystems: string[]
              }
              username: string
              volumePath: string
              volumeSizeGb: number
          }
        | {
              args: string[]
              command: string[]
              docsUrl?: string
              env: Record<string, string>
              generatedSecrets: Record<string, 'password' | 'hex32' | 'uuid'>
              healthcheck?: {
                  intervalMs: number
                  retries: number
                  startPeriodMs: number
                  test: string[]
                  timeoutMs: number
              }
              homepage?: string
              image: string
              mounts: {
                  readOnly: boolean
                  target: string
                  volume: string
              }[]
              port?: number
              requires?: {
                  architectures: string[]
                  engineVersions: string[]
                  images: string[]
                  operatingSystems: string[]
              }
          }
    nextVersion: string
    previousVersion: string
    safetyChecks: {
        id: string
        message: string
        remediation?: string
        severity: 'error' | 'warning' | 'info'
        status: 'pass' | 'fail' | 'skip' | 'unknown'
        title: string
    }[]
    selectedTransform?: {
        direction: 'up' | 'down'
        fromVersion: string
        id: string
        introducesBreakingChange: boolean
        kind?:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        operations: {
            description?: string
            fromPath?: string
            op: 'set' | 'unset' | 'rename' | 'move' | 'merge' | 'split'
            toPath?: string
            value?: unknown
        }[]
        title: string
        toVersion: string
    }
    templateId: string
    transforms: {
        direction: 'up' | 'down'
        fromVersion: string
        id: string
        introducesBreakingChange: boolean
        kind?:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        operations: {
            description?: string
            fromPath?: string
            op: 'set' | 'unset' | 'rename' | 'move' | 'merge' | 'split'
            toPath?: string
            value?: unknown
        }[]
        title: string
        toVersion: string
    }[]
}

export interface TemplateBrowseCatalogueRequest {
    query?: {
        category?: string
        kind?: 'app' | 'database'
        page?: number
        pageSize?: number
        provider?: 'platform' | 'custom' | 'registry'
        q?: string
        runtime?: string
        sort?: 'popular' | 'newest' | 'name'
        verifiedOnly?: boolean | 'true' | 'false'
    }
}

export type TemplateBrowseCatalogueResponse = {
    facets: {
        categories: {
            count: number
            label: string
            value: string
        }[]
        kinds: {
            count: number
            label: string
            value: string
        }[]
        providers: {
            count: number
            label: string
            value: string
        }[]
        runtimes: {
            count: number
            label: string
            value: string
        }[]
    }
    items: {
        about: string | null
        categories: string[]
        category: string
        creates: {
            resources: {
                detail: string
                name: string
                type:
                    | 'service'
                    | 'database'
                    | 'volume'
                    | 'generated_secret'
                    | 'environment'
            }[]
        }
        description: string | null
        installCount: number
        key: string
        kind: 'app' | 'database'
        latestVersion: string
        name: string
        parameters: {
            hasSecrets: boolean
            required: number
            total: number
        }
        provider: {
            kind: 'platform' | 'custom' | 'registry'
            label: string
            registryId: string | null
        }
        releasedAt: string | null
        tags: string[]
        templateId: string
        updatedAt: string
        verified: {
            checkedAt: string | null
            evidence: Record<string, unknown> | null
            state: 'verified' | 'unverified' | 'failed'
            version: string | null
        }
        versions: {
            breaking: boolean
            changelog: string | null
            config:
                | {
                      defaultBranch: string
                      provider:
                          | 'github'
                          | 'gitlab'
                          | 'gitea'
                          | 'bitbucket'
                          | 'upload'
                          | 'custom'
                      secretRefs: string[]
                      supportsPreview: boolean
                      webhookEvents: (
                          'push' | 'pull_request' | 'tag' | 'release'
                      )[]
                  }
                | {
                      buildCommand?: string
                      cacheEnabled: boolean
                      contextDir: string
                      dockerfilePath?: string
                      envAllowlist: string[]
                      installCommand?: string
                      outputDir?: string
                      strategy:
                          'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
                  }
                | {
                      deploymentTimeoutSec: number
                      healthCheckPath: string
                      healthCheckTimeoutSec: number
                      maxSurge: number
                      maxUnavailable: number
                      rollbackOnFailure: boolean
                      strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
                  }
                | {
                      entrypoints: ('web' | 'websecure')[]
                      healthProbeEnabled: boolean
                      hostPattern: string
                      middlewares: string[]
                      tlsEnabled: boolean
                      tlsResolver: string
                  }
                | {
                      autoDeleteOnClose: boolean
                      autoDeleteOnMerge: boolean
                      envOverlayStrategy: 'inherit' | 'merge' | 'replace'
                      namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                      ttlHours: number
                      urlPattern: string
                  }
                | {
                      failureIsolation: 'service' | 'project' | 'fleet'
                      gateOnDependencyHealth: boolean
                      orderingStrategy: 'topological' | 'explicit' | 'hybrid'
                      retryPolicy: {
                          backoffMs: number
                          maxAttempts: number
                      }
                      rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
                  }
                | {
                      databaseName: string
                      engine:
                          'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                      healthcheckTest: string[]
                      image: string
                      initScript?: string
                      port: number
                      requires?: {
                          architectures: string[]
                          engineVersions: string[]
                          images: string[]
                          operatingSystems: string[]
                      }
                      username: string
                      volumePath: string
                      volumeSizeGb: number
                  }
                | {
                      args: string[]
                      command: string[]
                      docsUrl?: string
                      env: Record<string, string>
                      generatedSecrets: Record<
                          string,
                          'password' | 'hex32' | 'uuid'
                      >
                      healthcheck?: {
                          intervalMs: number
                          retries: number
                          startPeriodMs: number
                          test: string[]
                          timeoutMs: number
                      }
                      homepage?: string
                      image: string
                      mounts: {
                          readOnly: boolean
                          target: string
                          volume: string
                      }[]
                      port?: number
                      requires?: {
                          architectures: string[]
                          engineVersions: string[]
                          images: string[]
                          operatingSystems: string[]
                      }
                  }
            deprecated: boolean
            installable: boolean
            registry: {
                id: string
                name: string
                trust: 'trusted' | 'untrusted'
                url: string | null
            } | null
            releasedAt: string | null
            requirements: {
                architectures: string[]
                engineVersions: string[]
                images: string[]
                operatingSystems: string[]
            } | null
            source: 'builtin' | 'registry'
            status: 'draft' | 'active' | 'deprecated' | 'archived'
            templateId: string
            version: string
        }[]
    }[]
    page: number
    pageSize: number
    total: number
    totalPages: number
}

export interface TemplateCatalogueRequest {
    query?: {
        query?: {
            filter?: Schema04
            limit?: number
            offset?: number
            sortBy?: 'createdAt' | 'updatedAt' | 'name' | 'key' | 'version'
            sortDirection?: 'asc' | 'desc'
        }
    }
}

export type TemplateCatalogueResponse = {
    data: {
        config:
            | {
                  defaultBranch: string
                  provider:
                      | 'github'
                      | 'gitlab'
                      | 'gitea'
                      | 'bitbucket'
                      | 'upload'
                      | 'custom'
                  secretRefs: string[]
                  supportsPreview: boolean
                  webhookEvents: ('push' | 'pull_request' | 'tag' | 'release')[]
              }
            | {
                  buildCommand?: string
                  cacheEnabled: boolean
                  contextDir: string
                  dockerfilePath?: string
                  envAllowlist: string[]
                  installCommand?: string
                  outputDir?: string
                  strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
              }
            | {
                  deploymentTimeoutSec: number
                  healthCheckPath: string
                  healthCheckTimeoutSec: number
                  maxSurge: number
                  maxUnavailable: number
                  rollbackOnFailure: boolean
                  strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
              }
            | {
                  entrypoints: ('web' | 'websecure')[]
                  healthProbeEnabled: boolean
                  hostPattern: string
                  middlewares: string[]
                  tlsEnabled: boolean
                  tlsResolver: string
              }
            | {
                  autoDeleteOnClose: boolean
                  autoDeleteOnMerge: boolean
                  envOverlayStrategy: 'inherit' | 'merge' | 'replace'
                  namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                  ttlHours: number
                  urlPattern: string
              }
            | {
                  failureIsolation: 'service' | 'project' | 'fleet'
                  gateOnDependencyHealth: boolean
                  orderingStrategy: 'topological' | 'explicit' | 'hybrid'
                  retryPolicy: {
                      backoffMs: number
                      maxAttempts: number
                  }
                  rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
              }
            | {
                  databaseName: string
                  engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                  healthcheckTest: string[]
                  image: string
                  initScript?: string
                  port: number
                  requires?: {
                      architectures: string[]
                      engineVersions: string[]
                      images: string[]
                      operatingSystems: string[]
                  }
                  username: string
                  volumePath: string
                  volumeSizeGb: number
              }
            | {
                  args: string[]
                  command: string[]
                  docsUrl?: string
                  env: Record<string, string>
                  generatedSecrets: Record<
                      string,
                      'password' | 'hex32' | 'uuid'
                  >
                  healthcheck?: {
                      intervalMs: number
                      retries: number
                      startPeriodMs: number
                      test: string[]
                      timeoutMs: number
                  }
                  homepage?: string
                  image: string
                  mounts: {
                      readOnly: boolean
                      target: string
                      volume: string
                  }[]
                  port?: number
                  requires?: {
                      architectures: string[]
                      engineVersions: string[]
                      images: string[]
                      operatingSystems: string[]
                  }
              }
        createdAt: string
        createdBy: string | null
        description: string | null
        id: string
        isSystem: boolean
        key: string
        kind:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        metadata: Record<string, unknown> | null
        name: string
        scope: 'global' | 'provider' | 'project' | 'environment' | 'run'
        status: 'draft' | 'active' | 'deprecated' | 'archived'
        updatedAt: string
        version: string
    }[]
    entries: {
        key: string
        latestVersion: string
        templateId: string
        versions: {
            breaking: boolean
            changelog: string | null
            config:
                | {
                      defaultBranch: string
                      provider:
                          | 'github'
                          | 'gitlab'
                          | 'gitea'
                          | 'bitbucket'
                          | 'upload'
                          | 'custom'
                      secretRefs: string[]
                      supportsPreview: boolean
                      webhookEvents: (
                          'push' | 'pull_request' | 'tag' | 'release'
                      )[]
                  }
                | {
                      buildCommand?: string
                      cacheEnabled: boolean
                      contextDir: string
                      dockerfilePath?: string
                      envAllowlist: string[]
                      installCommand?: string
                      outputDir?: string
                      strategy:
                          'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
                  }
                | {
                      deploymentTimeoutSec: number
                      healthCheckPath: string
                      healthCheckTimeoutSec: number
                      maxSurge: number
                      maxUnavailable: number
                      rollbackOnFailure: boolean
                      strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
                  }
                | {
                      entrypoints: ('web' | 'websecure')[]
                      healthProbeEnabled: boolean
                      hostPattern: string
                      middlewares: string[]
                      tlsEnabled: boolean
                      tlsResolver: string
                  }
                | {
                      autoDeleteOnClose: boolean
                      autoDeleteOnMerge: boolean
                      envOverlayStrategy: 'inherit' | 'merge' | 'replace'
                      namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                      ttlHours: number
                      urlPattern: string
                  }
                | {
                      failureIsolation: 'service' | 'project' | 'fleet'
                      gateOnDependencyHealth: boolean
                      orderingStrategy: 'topological' | 'explicit' | 'hybrid'
                      retryPolicy: {
                          backoffMs: number
                          maxAttempts: number
                      }
                      rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
                  }
                | {
                      databaseName: string
                      engine:
                          'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                      healthcheckTest: string[]
                      image: string
                      initScript?: string
                      port: number
                      requires?: {
                          architectures: string[]
                          engineVersions: string[]
                          images: string[]
                          operatingSystems: string[]
                      }
                      username: string
                      volumePath: string
                      volumeSizeGb: number
                  }
                | {
                      args: string[]
                      command: string[]
                      docsUrl?: string
                      env: Record<string, string>
                      generatedSecrets: Record<
                          string,
                          'password' | 'hex32' | 'uuid'
                      >
                      healthcheck?: {
                          intervalMs: number
                          retries: number
                          startPeriodMs: number
                          test: string[]
                          timeoutMs: number
                      }
                      homepage?: string
                      image: string
                      mounts: {
                          readOnly: boolean
                          target: string
                          volume: string
                      }[]
                      port?: number
                      requires?: {
                          architectures: string[]
                          engineVersions: string[]
                          images: string[]
                          operatingSystems: string[]
                      }
                  }
            deprecated: boolean
            installable: boolean
            registry: {
                id: string
                name: string
                trust: 'trusted' | 'untrusted'
                url: string | null
            } | null
            releasedAt: string | null
            requirements: {
                architectures: string[]
                engineVersions: string[]
                images: string[]
                operatingSystems: string[]
            } | null
            source: 'builtin' | 'registry'
            status: 'draft' | 'active' | 'deprecated' | 'archived'
            templateId: string
            version: string
        }[]
    }[]
    latestVersions: {
        kind:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        version: string
    }[]
    notChecked: 'migrations'[]
}

export interface TemplateCreateRequest {
    body:
        | {
              config: {
                  defaultBranch?: string
                  provider:
                      | 'github'
                      | 'gitlab'
                      | 'gitea'
                      | 'bitbucket'
                      | 'upload'
                      | 'custom'
                  secretRefs?: string[]
                  supportsPreview?: boolean
                  webhookEvents?: (
                      'push' | 'pull_request' | 'tag' | 'release'
                  )[]
              }
              description?: string
              isSystem?: boolean
              key: string
              kind: 'provider'
              metadata?: Record<string, unknown>
              name: string
              scope?: 'global' | 'provider' | 'project' | 'environment' | 'run'
              status?: 'draft' | 'active' | 'deprecated' | 'archived'
              version?: string
          }
        | {
              config: {
                  buildCommand?: string
                  cacheEnabled?: boolean
                  contextDir?: string
                  dockerfilePath?: string
                  envAllowlist?: string[]
                  installCommand?: string
                  outputDir?: string
                  strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
              }
              description?: string
              isSystem?: boolean
              key: string
              kind: 'build'
              metadata?: Record<string, unknown>
              name: string
              scope?: 'global' | 'provider' | 'project' | 'environment' | 'run'
              status?: 'draft' | 'active' | 'deprecated' | 'archived'
              version?: string
          }
        | {
              config: {
                  deploymentTimeoutSec?: number
                  healthCheckPath?: string
                  healthCheckTimeoutSec?: number
                  maxSurge?: number
                  maxUnavailable?: number
                  rollbackOnFailure?: boolean
                  strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
              }
              description?: string
              isSystem?: boolean
              key: string
              kind: 'deploy'
              metadata?: Record<string, unknown>
              name: string
              scope?: 'global' | 'provider' | 'project' | 'environment' | 'run'
              status?: 'draft' | 'active' | 'deprecated' | 'archived'
              version?: string
          }
        | {
              config: {
                  entrypoints?: ('web' | 'websecure')[]
                  healthProbeEnabled?: boolean
                  hostPattern: string
                  middlewares?: string[]
                  tlsEnabled?: boolean
                  tlsResolver?: string
              }
              description?: string
              isSystem?: boolean
              key: string
              kind: 'route'
              metadata?: Record<string, unknown>
              name: string
              scope?: 'global' | 'provider' | 'project' | 'environment' | 'run'
              status?: 'draft' | 'active' | 'deprecated' | 'archived'
              version?: string
          }
        | {
              config: {
                  autoDeleteOnClose?: boolean
                  autoDeleteOnMerge?: boolean
                  envOverlayStrategy?: 'inherit' | 'merge' | 'replace'
                  namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                  ttlHours?: number
                  urlPattern: string
              }
              description?: string
              isSystem?: boolean
              key: string
              kind: 'preview'
              metadata?: Record<string, unknown>
              name: string
              scope?: 'global' | 'provider' | 'project' | 'environment' | 'run'
              status?: 'draft' | 'active' | 'deprecated' | 'archived'
              version?: string
          }
        | {
              config: {
                  failureIsolation?: 'service' | 'project' | 'fleet'
                  gateOnDependencyHealth?: boolean
                  orderingStrategy?: 'topological' | 'explicit' | 'hybrid'
                  retryPolicy: {
                      backoffMs?: number
                      maxAttempts?: number
                  }
                  rolloutMode?: 'ordered' | 'parallel' | 'rolling' | 'canary'
              }
              description?: string
              isSystem?: boolean
              key: string
              kind: 'dependency'
              metadata?: Record<string, unknown>
              name: string
              scope?: 'global' | 'provider' | 'project' | 'environment' | 'run'
              status?: 'draft' | 'active' | 'deprecated' | 'archived'
              version?: string
          }
        | {
              config: {
                  args?: string[]
                  command?: string[]
                  docsUrl?: string
                  env?: Record<string, string>
                  generatedSecrets?: Record<
                      string,
                      'password' | 'hex32' | 'uuid'
                  >
                  healthcheck?: {
                      intervalMs?: number
                      retries?: number
                      startPeriodMs?: number
                      test?: string[]
                      timeoutMs?: number
                  }
                  homepage?: string
                  image: string
                  mounts?: {
                      readOnly?: boolean
                      target: string
                      volume: string
                  }[]
                  port?: number
                  requires?: {
                      architectures?: string[]
                      engineVersions?: string[]
                      images?: string[]
                      operatingSystems?: string[]
                  }
              }
              description?: string
              isSystem?: boolean
              key: string
              kind: 'app'
              metadata?: Record<string, unknown>
              name: string
              scope?: 'global' | 'provider' | 'project' | 'environment' | 'run'
              status?: 'draft' | 'active' | 'deprecated' | 'archived'
              version?: string
          }
        | {
              config: {
                  databaseName?: string
                  engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                  healthcheckTest?: string[]
                  image: string
                  initScript?: string
                  port: number
                  requires?: {
                      architectures?: string[]
                      engineVersions?: string[]
                      images?: string[]
                      operatingSystems?: string[]
                  }
                  username?: string
                  volumePath: string
                  volumeSizeGb?: number
              }
              description?: string
              isSystem?: boolean
              key: string
              kind: 'database'
              metadata?: Record<string, unknown>
              name: string
              scope?: 'global' | 'provider' | 'project' | 'environment' | 'run'
              status?: 'draft' | 'active' | 'deprecated' | 'archived'
              version?: string
          }
}

export type TemplateCreateResponse = {
    config:
        | {
              defaultBranch: string
              provider:
                  | 'github'
                  | 'gitlab'
                  | 'gitea'
                  | 'bitbucket'
                  | 'upload'
                  | 'custom'
              secretRefs: string[]
              supportsPreview: boolean
              webhookEvents: ('push' | 'pull_request' | 'tag' | 'release')[]
          }
        | {
              buildCommand?: string
              cacheEnabled: boolean
              contextDir: string
              dockerfilePath?: string
              envAllowlist: string[]
              installCommand?: string
              outputDir?: string
              strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
          }
        | {
              deploymentTimeoutSec: number
              healthCheckPath: string
              healthCheckTimeoutSec: number
              maxSurge: number
              maxUnavailable: number
              rollbackOnFailure: boolean
              strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
          }
        | {
              entrypoints: ('web' | 'websecure')[]
              healthProbeEnabled: boolean
              hostPattern: string
              middlewares: string[]
              tlsEnabled: boolean
              tlsResolver: string
          }
        | {
              autoDeleteOnClose: boolean
              autoDeleteOnMerge: boolean
              envOverlayStrategy: 'inherit' | 'merge' | 'replace'
              namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
              ttlHours: number
              urlPattern: string
          }
        | {
              failureIsolation: 'service' | 'project' | 'fleet'
              gateOnDependencyHealth: boolean
              orderingStrategy: 'topological' | 'explicit' | 'hybrid'
              retryPolicy: {
                  backoffMs: number
                  maxAttempts: number
              }
              rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
          }
        | {
              databaseName: string
              engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
              healthcheckTest: string[]
              image: string
              initScript?: string
              port: number
              requires?: {
                  architectures: string[]
                  engineVersions: string[]
                  images: string[]
                  operatingSystems: string[]
              }
              username: string
              volumePath: string
              volumeSizeGb: number
          }
        | {
              args: string[]
              command: string[]
              docsUrl?: string
              env: Record<string, string>
              generatedSecrets: Record<string, 'password' | 'hex32' | 'uuid'>
              healthcheck?: {
                  intervalMs: number
                  retries: number
                  startPeriodMs: number
                  test: string[]
                  timeoutMs: number
              }
              homepage?: string
              image: string
              mounts: {
                  readOnly: boolean
                  target: string
                  volume: string
              }[]
              port?: number
              requires?: {
                  architectures: string[]
                  engineVersions: string[]
                  images: string[]
                  operatingSystems: string[]
              }
          }
    createdAt: string
    createdBy: string | null
    description: string | null
    id: string
    isSystem: boolean
    key: string
    kind:
        | 'provider'
        | 'build'
        | 'deploy'
        | 'route'
        | 'preview'
        | 'dependency'
        | 'app'
        | 'database'
    metadata: Record<string, unknown> | null
    name: string
    scope: 'global' | 'provider' | 'project' | 'environment' | 'run'
    status: 'draft' | 'active' | 'deprecated' | 'archived'
    updatedAt: string
    version: string
}

export interface TemplateDeleteRequest {
    params: {
        id: string
    }
}

export type TemplateDeleteResponse = {
    message?: string
    success: boolean
}

export interface TemplateDetailRequest {
    params: {
        templateId: string
    }
    body?: {
        target?: {
            architecture?: string | null
            availableImages?: string[] | null
            engineVersion?: string | null
            nodeId?: string
            os?: string | null
        }
    }
}

export type TemplateDetailResponse = {
    compatibility: {
        checks: {
            detail: string
            dimension:
                | 'provider'
                | 'build'
                | 'deploy'
                | 'environment'
                | 'architecture'
                | 'engine'
                | 'image'
                | 'os'
            id: string
            status: 'pass' | 'fail' | 'unknown'
            title: string
        }[]
        compatible: boolean
        evaluated: {
            buildStrategy?:
                | 'static'
                | 'dockerfile'
                | 'docker_compose'
                | 'nixpacks'
                | 'buildpack'
                | 'railpack'
                | 'external'
            deployStrategy?: 'recreate' | 'rolling' | 'blue_green' | 'canary'
            environment?: 'development' | 'preview' | 'staging' | 'production'
            nodeId?: string
            provider?:
                | 'github'
                | 'gitlab'
                | 'gitea'
                | 'bitbucket'
                | 'upload'
                | 'custom'
        }
        reasons: string[]
        status: 'compatible' | 'incompatible' | 'unknown'
        warnings: string[]
    } | null
    compatibilitySource: 'server-facts' | 'operator-what-if' | 'none'
    config: {
        defaults: Record<string, string>
        editable: string[]
        generated: string[]
        groups: {
            description: string | null
            fields: {
                defaultValue: string | null
                description: string | null
                editable: boolean
                generated: boolean
                group: string
                key: string
                kind: 'text' | 'url' | 'number' | 'boolean' | 'secret'
                label: string
                required: boolean
                secret: boolean
            }[]
            id: string
            label: string
        }[]
        required: string[]
    }
    creates: {
        resources: {
            detail: string
            name: string
            type:
                | 'service'
                | 'database'
                | 'volume'
                | 'generated_secret'
                | 'environment'
        }[]
    }
    installCompatibility: {
        checks: {
            detail: string
            dimension:
                | 'provider'
                | 'build'
                | 'deploy'
                | 'environment'
                | 'architecture'
                | 'engine'
                | 'image'
                | 'os'
            id: string
            status: 'pass' | 'fail' | 'unknown'
            title: string
        }[]
        compatible: boolean
        evaluated: {
            buildStrategy?:
                | 'static'
                | 'dockerfile'
                | 'docker_compose'
                | 'nixpacks'
                | 'buildpack'
                | 'railpack'
                | 'external'
            deployStrategy?: 'recreate' | 'rolling' | 'blue_green' | 'canary'
            environment?: 'development' | 'preview' | 'staging' | 'production'
            nodeId?: string
            provider?:
                | 'github'
                | 'gitlab'
                | 'gitea'
                | 'bitbucket'
                | 'upload'
                | 'custom'
        }
        reasons: string[]
        status: 'compatible' | 'incompatible' | 'unknown'
        warnings: string[]
    } | null
    installations: {
        createdAt: string
        deploymentId: string | null
        environmentId: string | null
        id: string
        metadata: Record<string, unknown> | null
        name: string
        projectId: string
        serviceId: string | null
        status: 'installed' | 'deploying' | 'failed'
        templateId: string
        templateKey: string
        templateVersion: string
        updatedAt: string
    }[]
    migrations: {
        latestVersions: {
            kind:
                | 'provider'
                | 'build'
                | 'deploy'
                | 'route'
                | 'preview'
                | 'dependency'
                | 'app'
                | 'database'
            version: string
        }[]
        transforms: {
            direction: 'up' | 'down'
            fromVersion: string
            id: string
            introducesBreakingChange: boolean
            kind?:
                | 'provider'
                | 'build'
                | 'deploy'
                | 'route'
                | 'preview'
                | 'dependency'
                | 'app'
                | 'database'
            operations: {
                description?: string
                fromPath?: string
                op: 'set' | 'unset' | 'rename' | 'move' | 'merge' | 'split'
                toPath?: string
                value?: unknown
            }[]
            title: string
            toVersion: string
        }[]
    }
    notChecked: (
        | 'installations'
        | 'migrations'
        | 'validation'
        | 'installCompatibility'
        | 'compatibility'
        | 'versions'
        | 'verification'
    )[]
    parameters: {
        defaultValue: string | null
        generated: boolean
        group: string
        helpText: string | null
        key: string
        label: string
        maxLength: number | null
        maximum: number | null
        minLength: number | null
        minimum: number | null
        options: {
            label: string
            value: string
        }[]
        pattern: string | null
        placeholder: string | null
        required: boolean
        secret: boolean
        type: 'string' | 'number' | 'boolean' | 'select' | 'secret'
    }[]
    template: {
        config:
            | {
                  defaultBranch: string
                  provider:
                      | 'github'
                      | 'gitlab'
                      | 'gitea'
                      | 'bitbucket'
                      | 'upload'
                      | 'custom'
                  secretRefs: string[]
                  supportsPreview: boolean
                  webhookEvents: ('push' | 'pull_request' | 'tag' | 'release')[]
              }
            | {
                  buildCommand?: string
                  cacheEnabled: boolean
                  contextDir: string
                  dockerfilePath?: string
                  envAllowlist: string[]
                  installCommand?: string
                  outputDir?: string
                  strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
              }
            | {
                  deploymentTimeoutSec: number
                  healthCheckPath: string
                  healthCheckTimeoutSec: number
                  maxSurge: number
                  maxUnavailable: number
                  rollbackOnFailure: boolean
                  strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
              }
            | {
                  entrypoints: ('web' | 'websecure')[]
                  healthProbeEnabled: boolean
                  hostPattern: string
                  middlewares: string[]
                  tlsEnabled: boolean
                  tlsResolver: string
              }
            | {
                  autoDeleteOnClose: boolean
                  autoDeleteOnMerge: boolean
                  envOverlayStrategy: 'inherit' | 'merge' | 'replace'
                  namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                  ttlHours: number
                  urlPattern: string
              }
            | {
                  failureIsolation: 'service' | 'project' | 'fleet'
                  gateOnDependencyHealth: boolean
                  orderingStrategy: 'topological' | 'explicit' | 'hybrid'
                  retryPolicy: {
                      backoffMs: number
                      maxAttempts: number
                  }
                  rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
              }
            | {
                  databaseName: string
                  engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                  healthcheckTest: string[]
                  image: string
                  initScript?: string
                  port: number
                  requires?: {
                      architectures: string[]
                      engineVersions: string[]
                      images: string[]
                      operatingSystems: string[]
                  }
                  username: string
                  volumePath: string
                  volumeSizeGb: number
              }
            | {
                  args: string[]
                  command: string[]
                  docsUrl?: string
                  env: Record<string, string>
                  generatedSecrets: Record<
                      string,
                      'password' | 'hex32' | 'uuid'
                  >
                  healthcheck?: {
                      intervalMs: number
                      retries: number
                      startPeriodMs: number
                      test: string[]
                      timeoutMs: number
                  }
                  homepage?: string
                  image: string
                  mounts: {
                      readOnly: boolean
                      target: string
                      volume: string
                  }[]
                  port?: number
                  requires?: {
                      architectures: string[]
                      engineVersions: string[]
                      images: string[]
                      operatingSystems: string[]
                  }
              }
        createdAt: string
        createdBy: string | null
        description: string | null
        id: string
        isSystem: boolean
        key: string
        kind:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        metadata: Record<string, unknown> | null
        name: string
        scope: 'global' | 'provider' | 'project' | 'environment' | 'run'
        status: 'draft' | 'active' | 'deprecated' | 'archived'
        updatedAt: string
        version: string
    }
    validation: {
        issues: {
            code: string
            kind?:
                | 'provider'
                | 'build'
                | 'deploy'
                | 'route'
                | 'preview'
                | 'dependency'
                | 'app'
                | 'database'
            message: string
            metadata?: Record<string, unknown>
            path: (string | number)[]
            severity: 'error' | 'warning' | 'info'
        }[]
        normalizedTemplate?:
            | {
                  config: {
                      defaultBranch: string
                      provider:
                          | 'github'
                          | 'gitlab'
                          | 'gitea'
                          | 'bitbucket'
                          | 'upload'
                          | 'custom'
                      secretRefs: string[]
                      supportsPreview: boolean
                      webhookEvents: (
                          'push' | 'pull_request' | 'tag' | 'release'
                      )[]
                  }
                  description?: string
                  isSystem: boolean
                  key: string
                  kind: 'provider'
                  metadata?: Record<string, unknown>
                  name: string
                  scope:
                      'global' | 'provider' | 'project' | 'environment' | 'run'
                  status: 'draft' | 'active' | 'deprecated' | 'archived'
                  version: string
              }
            | {
                  config: {
                      buildCommand?: string
                      cacheEnabled: boolean
                      contextDir: string
                      dockerfilePath?: string
                      envAllowlist: string[]
                      installCommand?: string
                      outputDir?: string
                      strategy:
                          'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
                  }
                  description?: string
                  isSystem: boolean
                  key: string
                  kind: 'build'
                  metadata?: Record<string, unknown>
                  name: string
                  scope:
                      'global' | 'provider' | 'project' | 'environment' | 'run'
                  status: 'draft' | 'active' | 'deprecated' | 'archived'
                  version: string
              }
            | {
                  config: {
                      deploymentTimeoutSec: number
                      healthCheckPath: string
                      healthCheckTimeoutSec: number
                      maxSurge: number
                      maxUnavailable: number
                      rollbackOnFailure: boolean
                      strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
                  }
                  description?: string
                  isSystem: boolean
                  key: string
                  kind: 'deploy'
                  metadata?: Record<string, unknown>
                  name: string
                  scope:
                      'global' | 'provider' | 'project' | 'environment' | 'run'
                  status: 'draft' | 'active' | 'deprecated' | 'archived'
                  version: string
              }
            | {
                  config: {
                      entrypoints: ('web' | 'websecure')[]
                      healthProbeEnabled: boolean
                      hostPattern: string
                      middlewares: string[]
                      tlsEnabled: boolean
                      tlsResolver: string
                  }
                  description?: string
                  isSystem: boolean
                  key: string
                  kind: 'route'
                  metadata?: Record<string, unknown>
                  name: string
                  scope:
                      'global' | 'provider' | 'project' | 'environment' | 'run'
                  status: 'draft' | 'active' | 'deprecated' | 'archived'
                  version: string
              }
            | {
                  config: {
                      autoDeleteOnClose: boolean
                      autoDeleteOnMerge: boolean
                      envOverlayStrategy: 'inherit' | 'merge' | 'replace'
                      namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                      ttlHours: number
                      urlPattern: string
                  }
                  description?: string
                  isSystem: boolean
                  key: string
                  kind: 'preview'
                  metadata?: Record<string, unknown>
                  name: string
                  scope:
                      'global' | 'provider' | 'project' | 'environment' | 'run'
                  status: 'draft' | 'active' | 'deprecated' | 'archived'
                  version: string
              }
            | {
                  config: {
                      failureIsolation: 'service' | 'project' | 'fleet'
                      gateOnDependencyHealth: boolean
                      orderingStrategy: 'topological' | 'explicit' | 'hybrid'
                      retryPolicy: {
                          backoffMs: number
                          maxAttempts: number
                      }
                      rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
                  }
                  description?: string
                  isSystem: boolean
                  key: string
                  kind: 'dependency'
                  metadata?: Record<string, unknown>
                  name: string
                  scope:
                      'global' | 'provider' | 'project' | 'environment' | 'run'
                  status: 'draft' | 'active' | 'deprecated' | 'archived'
                  version: string
              }
            | {
                  config: {
                      args: string[]
                      command: string[]
                      docsUrl?: string
                      env: Record<string, string>
                      generatedSecrets: Record<
                          string,
                          'password' | 'hex32' | 'uuid'
                      >
                      healthcheck?: {
                          intervalMs: number
                          retries: number
                          startPeriodMs: number
                          test: string[]
                          timeoutMs: number
                      }
                      homepage?: string
                      image: string
                      mounts: {
                          readOnly: boolean
                          target: string
                          volume: string
                      }[]
                      port?: number
                      requires?: {
                          architectures: string[]
                          engineVersions: string[]
                          images: string[]
                          operatingSystems: string[]
                      }
                  }
                  description?: string
                  isSystem: boolean
                  key: string
                  kind: 'app'
                  metadata?: Record<string, unknown>
                  name: string
                  scope:
                      'global' | 'provider' | 'project' | 'environment' | 'run'
                  status: 'draft' | 'active' | 'deprecated' | 'archived'
                  version: string
              }
            | {
                  config: {
                      databaseName: string
                      engine:
                          'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                      healthcheckTest: string[]
                      image: string
                      initScript?: string
                      port: number
                      requires?: {
                          architectures: string[]
                          engineVersions: string[]
                          images: string[]
                          operatingSystems: string[]
                      }
                      username: string
                      volumePath: string
                      volumeSizeGb: number
                  }
                  description?: string
                  isSystem: boolean
                  key: string
                  kind: 'database'
                  metadata?: Record<string, unknown>
                  name: string
                  scope:
                      'global' | 'provider' | 'project' | 'environment' | 'run'
                  status: 'draft' | 'active' | 'deprecated' | 'archived'
                  version: string
              }
        semanticValid: boolean
        structuralValid: boolean
        valid: boolean
    } | null
    verification: {
        checkedAt: string | null
        evidence: Record<string, unknown> | null
        state: 'verified' | 'unverified' | 'failed'
        version: string | null
    }
    versionManifests: {
        breaking: boolean
        changelog: string | null
        changes: {
            change: 'added' | 'removed' | 'renamed' | 'changed'
            defaultAfter: string | null
            defaultBefore: string | null
            description: string | null
            fieldKind: 'text' | 'url' | 'number' | 'boolean' | 'secret' | null
            key: string | null
            migrationId: string | null
            path: (string | number)[]
            requiredAfter: boolean | null
            requiredBefore: boolean | null
        }[]
        fromVersion: string
        id: string
        kind:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        migrations: {
            direction: 'up' | 'down'
            id: string
            title: string
        }[]
        title: string
        toVersion: string
    }[]
    versions: {
        breaking: boolean
        changelog: string | null
        config:
            | {
                  defaultBranch: string
                  provider:
                      | 'github'
                      | 'gitlab'
                      | 'gitea'
                      | 'bitbucket'
                      | 'upload'
                      | 'custom'
                  secretRefs: string[]
                  supportsPreview: boolean
                  webhookEvents: ('push' | 'pull_request' | 'tag' | 'release')[]
              }
            | {
                  buildCommand?: string
                  cacheEnabled: boolean
                  contextDir: string
                  dockerfilePath?: string
                  envAllowlist: string[]
                  installCommand?: string
                  outputDir?: string
                  strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
              }
            | {
                  deploymentTimeoutSec: number
                  healthCheckPath: string
                  healthCheckTimeoutSec: number
                  maxSurge: number
                  maxUnavailable: number
                  rollbackOnFailure: boolean
                  strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
              }
            | {
                  entrypoints: ('web' | 'websecure')[]
                  healthProbeEnabled: boolean
                  hostPattern: string
                  middlewares: string[]
                  tlsEnabled: boolean
                  tlsResolver: string
              }
            | {
                  autoDeleteOnClose: boolean
                  autoDeleteOnMerge: boolean
                  envOverlayStrategy: 'inherit' | 'merge' | 'replace'
                  namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                  ttlHours: number
                  urlPattern: string
              }
            | {
                  failureIsolation: 'service' | 'project' | 'fleet'
                  gateOnDependencyHealth: boolean
                  orderingStrategy: 'topological' | 'explicit' | 'hybrid'
                  retryPolicy: {
                      backoffMs: number
                      maxAttempts: number
                  }
                  rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
              }
            | {
                  databaseName: string
                  engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                  healthcheckTest: string[]
                  image: string
                  initScript?: string
                  port: number
                  requires?: {
                      architectures: string[]
                      engineVersions: string[]
                      images: string[]
                      operatingSystems: string[]
                  }
                  username: string
                  volumePath: string
                  volumeSizeGb: number
              }
            | {
                  args: string[]
                  command: string[]
                  docsUrl?: string
                  env: Record<string, string>
                  generatedSecrets: Record<
                      string,
                      'password' | 'hex32' | 'uuid'
                  >
                  healthcheck?: {
                      intervalMs: number
                      retries: number
                      startPeriodMs: number
                      test: string[]
                      timeoutMs: number
                  }
                  homepage?: string
                  image: string
                  mounts: {
                      readOnly: boolean
                      target: string
                      volume: string
                  }[]
                  port?: number
                  requires?: {
                      architectures: string[]
                      engineVersions: string[]
                      images: string[]
                      operatingSystems: string[]
                  }
              }
        deprecated: boolean
        installable: boolean
        registry: {
            id: string
            name: string
            trust: 'trusted' | 'untrusted'
            url: string | null
        } | null
        releasedAt: string | null
        requirements: {
            architectures: string[]
            engineVersions: string[]
            images: string[]
            operatingSystems: string[]
        } | null
        source: 'builtin' | 'registry'
        status: 'draft' | 'active' | 'deprecated' | 'archived'
        templateId: string
        version: string
    }[]
}

export interface TemplateImportRegistryManifestRequest {
    body: {
        allowUntrusted?: boolean
        manifest: {
            apiVersion: 'deployer.template-registry/v1'
            kind?: 'TemplateRegistry'
            source: {
                id: string
                name: string
                trust: 'trusted' | 'untrusted'
                url: string | null
            }
            templates: {
                description?: string | null
                isSystem?: boolean
                key: string
                kind:
                    | 'provider'
                    | 'build'
                    | 'deploy'
                    | 'route'
                    | 'preview'
                    | 'dependency'
                    | 'app'
                    | 'database'
                metadata?: Record<string, unknown>
                name: string
                scope?:
                    'global' | 'provider' | 'project' | 'environment' | 'run'
                status?: 'draft' | 'active' | 'deprecated' | 'archived'
                versions: {
                    breaking?: boolean
                    changelog?: string | null
                    config:
                        | {
                              defaultBranch?: string
                              provider:
                                  | 'github'
                                  | 'gitlab'
                                  | 'gitea'
                                  | 'bitbucket'
                                  | 'upload'
                                  | 'custom'
                              secretRefs?: string[]
                              supportsPreview?: boolean
                              webhookEvents?: (
                                  'push' | 'pull_request' | 'tag' | 'release'
                              )[]
                          }
                        | {
                              buildCommand?: string
                              cacheEnabled?: boolean
                              contextDir?: string
                              dockerfilePath?: string
                              envAllowlist?: string[]
                              installCommand?: string
                              outputDir?: string
                              strategy:
                                  | 'dockerfile'
                                  | 'nixpacks'
                                  | 'buildpacks'
                                  | 'custom'
                          }
                        | {
                              deploymentTimeoutSec?: number
                              healthCheckPath?: string
                              healthCheckTimeoutSec?: number
                              maxSurge?: number
                              maxUnavailable?: number
                              rollbackOnFailure?: boolean
                              strategy:
                                  | 'recreate'
                                  | 'rolling'
                                  | 'blue_green'
                                  | 'canary'
                          }
                        | {
                              entrypoints?: ('web' | 'websecure')[]
                              healthProbeEnabled?: boolean
                              hostPattern: string
                              middlewares?: string[]
                              tlsEnabled?: boolean
                              tlsResolver?: string
                          }
                        | {
                              autoDeleteOnClose?: boolean
                              autoDeleteOnMerge?: boolean
                              envOverlayStrategy?:
                                  'inherit' | 'merge' | 'replace'
                              namingStrategy:
                                  'pr' | 'branch' | 'branch_hash' | 'custom'
                              ttlHours?: number
                              urlPattern: string
                          }
                        | {
                              failureIsolation?: 'service' | 'project' | 'fleet'
                              gateOnDependencyHealth?: boolean
                              orderingStrategy?:
                                  'topological' | 'explicit' | 'hybrid'
                              retryPolicy: {
                                  backoffMs?: number
                                  maxAttempts?: number
                              }
                              rolloutMode?:
                                  'ordered' | 'parallel' | 'rolling' | 'canary'
                          }
                        | {
                              databaseName?: string
                              engine:
                                  | 'postgres'
                                  | 'mysql'
                                  | 'mariadb'
                                  | 'mongodb'
                                  | 'redis'
                              healthcheckTest?: string[]
                              image: string
                              initScript?: string
                              port: number
                              requires?: {
                                  architectures?: string[]
                                  engineVersions?: string[]
                                  images?: string[]
                                  operatingSystems?: string[]
                              }
                              username?: string
                              volumePath: string
                              volumeSizeGb?: number
                          }
                        | {
                              args?: string[]
                              command?: string[]
                              docsUrl?: string
                              env?: Record<string, string>
                              generatedSecrets?: Record<
                                  string,
                                  'password' | 'hex32' | 'uuid'
                              >
                              healthcheck?: {
                                  intervalMs?: number
                                  retries?: number
                                  startPeriodMs?: number
                                  test?: string[]
                                  timeoutMs?: number
                              }
                              homepage?: string
                              image: string
                              mounts?: {
                                  readOnly?: boolean
                                  target: string
                                  volume: string
                              }[]
                              port?: number
                              requires?: {
                                  architectures?: string[]
                                  engineVersions?: string[]
                                  images?: string[]
                                  operatingSystems?: string[]
                              }
                          }
                    configManifest?: {
                        breaking: boolean
                        changelog: string | null
                        changes: {
                            change: 'added' | 'removed' | 'renamed' | 'changed'
                            defaultAfter: string | null
                            defaultBefore: string | null
                            description: string | null
                            fieldKind:
                                | 'text'
                                | 'url'
                                | 'number'
                                | 'boolean'
                                | 'secret'
                                | null
                            key: string | null
                            migrationId: string | null
                            path: (string | number)[]
                            requiredAfter: boolean | null
                            requiredBefore: boolean | null
                        }[]
                        fromVersion: string
                        id: string
                        kind:
                            | 'provider'
                            | 'build'
                            | 'deploy'
                            | 'route'
                            | 'preview'
                            | 'dependency'
                            | 'app'
                            | 'database'
                        migrations?: {
                            direction: 'up' | 'down'
                            id: string
                            title: string
                        }[]
                        title: string
                        toVersion: string
                    }
                    deprecated?: boolean
                    installable?: boolean
                    releasedAt?: string | null
                    version: string
                }[]
            }[]
        }
    }
}

export type TemplateImportRegistryManifestResponse = {
    inserted: number
    sourceId: string
    templates: number
    trust: 'trusted' | 'untrusted'
    updated: number
    versions: number
}

export interface TemplateInstallRequest {
    body: {
        deploy?: boolean
        env?: Record<string, string>
        environment: 'development' | 'preview' | 'staging' | 'production'
        idempotencyKey?: string
        name?: string
        parameters?: Record<string, string>
        projectId?: string
        projectName?: string
        publicPortTimeoutSeconds?: number
        templateId: string
        version: string
    }
}

export type TemplateInstallResponse = {
    createdAt: string
    deploymentId: string | null
    environmentId: string | null
    id: string
    metadata: Record<string, unknown> | null
    name: string
    projectId: string
    serviceId: string | null
    status: 'installed' | 'deploying' | 'failed'
    templateId: string
    templateKey: string
    templateVersion: string
    updatedAt: string
}

export interface TemplatePreviewVersionMigrationRequest {
    body: {
        direction: 'up' | 'down'
        installationId?: string
        kind:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        sourceConfig:
            | {
                  defaultBranch?: string
                  provider:
                      | 'github'
                      | 'gitlab'
                      | 'gitea'
                      | 'bitbucket'
                      | 'upload'
                      | 'custom'
                  secretRefs?: string[]
                  supportsPreview?: boolean
                  webhookEvents?: (
                      'push' | 'pull_request' | 'tag' | 'release'
                  )[]
              }
            | {
                  buildCommand?: string
                  cacheEnabled?: boolean
                  contextDir?: string
                  dockerfilePath?: string
                  envAllowlist?: string[]
                  installCommand?: string
                  outputDir?: string
                  strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
              }
            | {
                  deploymentTimeoutSec?: number
                  healthCheckPath?: string
                  healthCheckTimeoutSec?: number
                  maxSurge?: number
                  maxUnavailable?: number
                  rollbackOnFailure?: boolean
                  strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
              }
            | {
                  entrypoints?: ('web' | 'websecure')[]
                  healthProbeEnabled?: boolean
                  hostPattern: string
                  middlewares?: string[]
                  tlsEnabled?: boolean
                  tlsResolver?: string
              }
            | {
                  autoDeleteOnClose?: boolean
                  autoDeleteOnMerge?: boolean
                  envOverlayStrategy?: 'inherit' | 'merge' | 'replace'
                  namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                  ttlHours?: number
                  urlPattern: string
              }
            | {
                  failureIsolation?: 'service' | 'project' | 'fleet'
                  gateOnDependencyHealth?: boolean
                  orderingStrategy?: 'topological' | 'explicit' | 'hybrid'
                  retryPolicy: {
                      backoffMs?: number
                      maxAttempts?: number
                  }
                  rolloutMode?: 'ordered' | 'parallel' | 'rolling' | 'canary'
              }
            | {
                  databaseName?: string
                  engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                  healthcheckTest?: string[]
                  image: string
                  initScript?: string
                  port: number
                  requires?: {
                      architectures?: string[]
                      engineVersions?: string[]
                      images?: string[]
                      operatingSystems?: string[]
                  }
                  username?: string
                  volumePath: string
                  volumeSizeGb?: number
              }
            | {
                  args?: string[]
                  command?: string[]
                  docsUrl?: string
                  env?: Record<string, string>
                  generatedSecrets?: Record<
                      string,
                      'password' | 'hex32' | 'uuid'
                  >
                  healthcheck?: {
                      intervalMs?: number
                      retries?: number
                      startPeriodMs?: number
                      test?: string[]
                      timeoutMs?: number
                  }
                  homepage?: string
                  image: string
                  mounts?: {
                      readOnly?: boolean
                      target: string
                      volume: string
                  }[]
                  port?: number
                  requires?: {
                      architectures?: string[]
                      engineVersions?: string[]
                      images?: string[]
                      operatingSystems?: string[]
                  }
              }
        sourceVersion: string
        strict?: boolean
        target?: {
            architecture?: string | null
            availableImages?: string[] | null
            engineVersion?: string | null
            nodeId?: string
            os?: string | null
        }
        targetVersion: string
        templateId: string
    }
}

export type TemplatePreviewVersionMigrationResponse = {
    canMigrate: boolean
    changes: {
        after?: unknown
        before?: unknown
        change: 'added' | 'removed' | 'changed'
        path: (string | number)[]
    }[]
    issues: {
        code: string
        kind?:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        message: string
        metadata?: Record<string, unknown>
        path: (string | number)[]
        severity: 'error' | 'warning' | 'info'
    }[]
    migratedConfig?:
        | {
              defaultBranch: string
              provider:
                  | 'github'
                  | 'gitlab'
                  | 'gitea'
                  | 'bitbucket'
                  | 'upload'
                  | 'custom'
              secretRefs: string[]
              supportsPreview: boolean
              webhookEvents: ('push' | 'pull_request' | 'tag' | 'release')[]
          }
        | {
              buildCommand?: string
              cacheEnabled: boolean
              contextDir: string
              dockerfilePath?: string
              envAllowlist: string[]
              installCommand?: string
              outputDir?: string
              strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
          }
        | {
              deploymentTimeoutSec: number
              healthCheckPath: string
              healthCheckTimeoutSec: number
              maxSurge: number
              maxUnavailable: number
              rollbackOnFailure: boolean
              strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
          }
        | {
              entrypoints: ('web' | 'websecure')[]
              healthProbeEnabled: boolean
              hostPattern: string
              middlewares: string[]
              tlsEnabled: boolean
              tlsResolver: string
          }
        | {
              autoDeleteOnClose: boolean
              autoDeleteOnMerge: boolean
              envOverlayStrategy: 'inherit' | 'merge' | 'replace'
              namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
              ttlHours: number
              urlPattern: string
          }
        | {
              failureIsolation: 'service' | 'project' | 'fleet'
              gateOnDependencyHealth: boolean
              orderingStrategy: 'topological' | 'explicit' | 'hybrid'
              retryPolicy: {
                  backoffMs: number
                  maxAttempts: number
              }
              rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
          }
        | {
              databaseName: string
              engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
              healthcheckTest: string[]
              image: string
              initScript?: string
              port: number
              requires?: {
                  architectures: string[]
                  engineVersions: string[]
                  images: string[]
                  operatingSystems: string[]
              }
              username: string
              volumePath: string
              volumeSizeGb: number
          }
        | {
              args: string[]
              command: string[]
              docsUrl?: string
              env: Record<string, string>
              generatedSecrets: Record<string, 'password' | 'hex32' | 'uuid'>
              healthcheck?: {
                  intervalMs: number
                  retries: number
                  startPeriodMs: number
                  test: string[]
                  timeoutMs: number
              }
              homepage?: string
              image: string
              mounts: {
                  readOnly: boolean
                  target: string
                  volume: string
              }[]
              port?: number
              requires?: {
                  architectures: string[]
                  engineVersions: string[]
                  images: string[]
                  operatingSystems: string[]
              }
          }
    safetyChecks: {
        id: string
        message: string
        remediation?: string
        severity: 'error' | 'warning' | 'info'
        status: 'pass' | 'fail' | 'skip' | 'unknown'
        title: string
    }[]
    selectedTransform?: {
        direction: 'up' | 'down'
        fromVersion: string
        id: string
        introducesBreakingChange: boolean
        kind?:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        operations: {
            description?: string
            fromPath?: string
            op: 'set' | 'unset' | 'rename' | 'move' | 'merge' | 'split'
            toPath?: string
            value?: unknown
        }[]
        title: string
        toVersion: string
    }
    transforms: {
        direction: 'up' | 'down'
        fromVersion: string
        id: string
        introducesBreakingChange: boolean
        kind?:
            | 'provider'
            | 'build'
            | 'deploy'
            | 'route'
            | 'preview'
            | 'dependency'
            | 'app'
            | 'database'
        operations: {
            description?: string
            fromPath?: string
            op: 'set' | 'unset' | 'rename' | 'move' | 'merge' | 'split'
            toPath?: string
            value?: unknown
        }[]
        title: string
        toVersion: string
    }[]
}

export interface TemplateRunVerificationRequest {
    body: {
        templateId: string
        version: string
    }
}

export type TemplateRunVerificationResponse = {
    checkedAt: string
    checkedBy: string | null
    evidence: {
        assertions: {
            detail: string
            id: string
            label: string
            passed: boolean
        }[]
        failures: string[]
        mode: 'install-shape'
        resources: {
            detail: string
            name: string
            type:
                | 'service'
                | 'database'
                | 'volume'
                | 'generated_secret'
                | 'environment'
        }[]
    }
    key: string
    status: 'passed' | 'failed'
    templateId: string
    version: string
}

export interface TemplateUpdateRequest {
    params: {
        id: string
    }
    body?: {
        config?:
            | {
                  defaultBranch?: string
                  provider:
                      | 'github'
                      | 'gitlab'
                      | 'gitea'
                      | 'bitbucket'
                      | 'upload'
                      | 'custom'
                  secretRefs?: string[]
                  supportsPreview?: boolean
                  webhookEvents?: (
                      'push' | 'pull_request' | 'tag' | 'release'
                  )[]
              }
            | {
                  buildCommand?: string
                  cacheEnabled?: boolean
                  contextDir?: string
                  dockerfilePath?: string
                  envAllowlist?: string[]
                  installCommand?: string
                  outputDir?: string
                  strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
              }
            | {
                  deploymentTimeoutSec?: number
                  healthCheckPath?: string
                  healthCheckTimeoutSec?: number
                  maxSurge?: number
                  maxUnavailable?: number
                  rollbackOnFailure?: boolean
                  strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
              }
            | {
                  entrypoints?: ('web' | 'websecure')[]
                  healthProbeEnabled?: boolean
                  hostPattern: string
                  middlewares?: string[]
                  tlsEnabled?: boolean
                  tlsResolver?: string
              }
            | {
                  autoDeleteOnClose?: boolean
                  autoDeleteOnMerge?: boolean
                  envOverlayStrategy?: 'inherit' | 'merge' | 'replace'
                  namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
                  ttlHours?: number
                  urlPattern: string
              }
            | {
                  failureIsolation?: 'service' | 'project' | 'fleet'
                  gateOnDependencyHealth?: boolean
                  orderingStrategy?: 'topological' | 'explicit' | 'hybrid'
                  retryPolicy: {
                      backoffMs?: number
                      maxAttempts?: number
                  }
                  rolloutMode?: 'ordered' | 'parallel' | 'rolling' | 'canary'
              }
            | {
                  databaseName?: string
                  engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
                  healthcheckTest?: string[]
                  image: string
                  initScript?: string
                  port: number
                  requires?: {
                      architectures?: string[]
                      engineVersions?: string[]
                      images?: string[]
                      operatingSystems?: string[]
                  }
                  username?: string
                  volumePath: string
                  volumeSizeGb?: number
              }
            | {
                  args?: string[]
                  command?: string[]
                  docsUrl?: string
                  env?: Record<string, string>
                  generatedSecrets?: Record<
                      string,
                      'password' | 'hex32' | 'uuid'
                  >
                  healthcheck?: {
                      intervalMs?: number
                      retries?: number
                      startPeriodMs?: number
                      test?: string[]
                      timeoutMs?: number
                  }
                  homepage?: string
                  image: string
                  mounts?: {
                      readOnly?: boolean
                      target: string
                      volume: string
                  }[]
                  port?: number
                  requires?: {
                      architectures?: string[]
                      engineVersions?: string[]
                      images?: string[]
                      operatingSystems?: string[]
                  }
              }
        description?: string | null
        key?: string
        metadata?: Record<string, unknown> | null
        name?: string
        scope?: 'global' | 'provider' | 'project' | 'environment' | 'run'
        status?: 'draft' | 'active' | 'deprecated' | 'archived'
        version?: string
    }
}

export type TemplateUpdateResponse = {
    config:
        | {
              defaultBranch: string
              provider:
                  | 'github'
                  | 'gitlab'
                  | 'gitea'
                  | 'bitbucket'
                  | 'upload'
                  | 'custom'
              secretRefs: string[]
              supportsPreview: boolean
              webhookEvents: ('push' | 'pull_request' | 'tag' | 'release')[]
          }
        | {
              buildCommand?: string
              cacheEnabled: boolean
              contextDir: string
              dockerfilePath?: string
              envAllowlist: string[]
              installCommand?: string
              outputDir?: string
              strategy: 'dockerfile' | 'nixpacks' | 'buildpacks' | 'custom'
          }
        | {
              deploymentTimeoutSec: number
              healthCheckPath: string
              healthCheckTimeoutSec: number
              maxSurge: number
              maxUnavailable: number
              rollbackOnFailure: boolean
              strategy: 'recreate' | 'rolling' | 'blue_green' | 'canary'
          }
        | {
              entrypoints: ('web' | 'websecure')[]
              healthProbeEnabled: boolean
              hostPattern: string
              middlewares: string[]
              tlsEnabled: boolean
              tlsResolver: string
          }
        | {
              autoDeleteOnClose: boolean
              autoDeleteOnMerge: boolean
              envOverlayStrategy: 'inherit' | 'merge' | 'replace'
              namingStrategy: 'pr' | 'branch' | 'branch_hash' | 'custom'
              ttlHours: number
              urlPattern: string
          }
        | {
              failureIsolation: 'service' | 'project' | 'fleet'
              gateOnDependencyHealth: boolean
              orderingStrategy: 'topological' | 'explicit' | 'hybrid'
              retryPolicy: {
                  backoffMs: number
                  maxAttempts: number
              }
              rolloutMode: 'ordered' | 'parallel' | 'rolling' | 'canary'
          }
        | {
              databaseName: string
              engine: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
              healthcheckTest: string[]
              image: string
              initScript?: string
              port: number
              requires?: {
                  architectures: string[]
                  engineVersions: string[]
                  images: string[]
                  operatingSystems: string[]
              }
              username: string
              volumePath: string
              volumeSizeGb: number
          }
        | {
              args: string[]
              command: string[]
              docsUrl?: string
              env: Record<string, string>
              generatedSecrets: Record<string, 'password' | 'hex32' | 'uuid'>
              healthcheck?: {
                  intervalMs: number
                  retries: number
                  startPeriodMs: number
                  test: string[]
                  timeoutMs: number
              }
              homepage?: string
              image: string
              mounts: {
                  readOnly: boolean
                  target: string
                  volume: string
              }[]
              port?: number
              requires?: {
                  architectures: string[]
                  engineVersions: string[]
                  images: string[]
                  operatingSystems: string[]
              }
          }
    createdAt: string
    createdBy: string | null
    description: string | null
    id: string
    isSystem: boolean
    key: string
    kind:
        | 'provider'
        | 'build'
        | 'deploy'
        | 'route'
        | 'preview'
        | 'dependency'
        | 'app'
        | 'database'
    metadata: Record<string, unknown> | null
    name: string
    scope: 'global' | 'provider' | 'project' | 'environment' | 'run'
    status: 'draft' | 'active' | 'deprecated' | 'archived'
    updatedAt: string
    version: string
}

export interface TemplateValidateParametersRequest {
    body: {
        templateId: string
        values: Record<string, string>
        version?: string
    }
}

export type TemplateValidateParametersResponse = {
    fieldErrors: {
        code:
            | 'required'
            | 'invalid_type'
            | 'pattern_mismatch'
            | 'too_short'
            | 'too_long'
            | 'out_of_range'
            | 'invalid_option'
            | 'unknown_field'
            | 'secret_not_allowed'
        field: string
        message: string
    }[]
    normalizedValues: Record<string, string>
    parameters: {
        defaultValue: string | null
        generated: boolean
        group: string
        helpText: string | null
        key: string
        label: string
        maxLength: number | null
        maximum: number | null
        minLength: number | null
        minimum: number | null
        options: {
            label: string
            value: string
        }[]
        pattern: string | null
        placeholder: string | null
        required: boolean
        secret: boolean
        type: 'string' | 'number' | 'boolean' | 'select' | 'secret'
    }[]
    valid: boolean
}

export interface UpgradeApplyRequest {
    body: {
        confirm?: boolean
        operationId: string
    }
}

export type UpgradeApplyResponse = {
    backupId: string | null
    backupVerifiedAt: string | null
    currentVersion: string | null
    deployedReleaseVersion: string | null
    deployedServices: {
        image: string
        name: string
        version: string
    }[]
    detail: string | null
    generatedAt: string
    operationId: string | null
    preflight: {
        checkedAt: string
        checks: {
            detail: string
            fix: string | null
            id: 'version' | 'migrations' | 'images' | 'disk'
            label: string
            outcome: 'ok' | 'failed' | 'unknown'
        }[]
        currentVersion: string | null
        ready: boolean
        targetVersion: string | null
    } | null
    status:
        | 'idle'
        | 'planned'
        | 'backup_verified'
        | 'orchestrator_replaced'
        | 'tier_rolling'
        | 'agent_rolling'
        | 'succeeded'
        | 'rolled_back'
        | 'failed'
    steps: {
        detail: string | null
        id:
            | 'planned'
            | 'backup_verified'
            | 'orchestrator_replaced'
            | 'tier_rolling'
            | 'agent_rolling'
            | 'succeeded'
        label: string
        state: 'pending' | 'active' | 'done' | 'failed' | 'skipped' | 'unknown'
    }[]
    targetVersion: string | null
    warnings: string[]
}

export interface UpgradeBeginRequest {
    body: {
        confirm?: boolean
        planId: string
    }
}

export type UpgradeBeginResponse = {
    backupId: string | null
    backupVerifiedAt: string | null
    currentVersion: string | null
    deployedReleaseVersion: string | null
    deployedServices: {
        image: string
        name: string
        version: string
    }[]
    detail: string | null
    generatedAt: string
    operationId: string | null
    preflight: {
        checkedAt: string
        checks: {
            detail: string
            fix: string | null
            id: 'version' | 'migrations' | 'images' | 'disk'
            label: string
            outcome: 'ok' | 'failed' | 'unknown'
        }[]
        currentVersion: string | null
        ready: boolean
        targetVersion: string | null
    } | null
    status:
        | 'idle'
        | 'planned'
        | 'backup_verified'
        | 'orchestrator_replaced'
        | 'tier_rolling'
        | 'agent_rolling'
        | 'succeeded'
        | 'rolled_back'
        | 'failed'
    steps: {
        detail: string | null
        id:
            | 'planned'
            | 'backup_verified'
            | 'orchestrator_replaced'
            | 'tier_rolling'
            | 'agent_rolling'
            | 'succeeded'
        label: string
        state: 'pending' | 'active' | 'done' | 'failed' | 'skipped' | 'unknown'
    }[]
    targetVersion: string | null
    warnings: string[]
}

export interface UpgradePlanRequest {
    body: {
        channel?: 'stable' | 'canary'
        confirm?: boolean
    }
}

export type UpgradePlanResponse = {
    currentVersion: string | null
    generatedAt: string
    imageSource: 'registry' | 'local-build'
    images: {
        key: string
        ref: string
    }[]
    planId: string
    preflight: {
        checkedAt: string
        checks: {
            detail: string
            fix: string | null
            id: 'version' | 'migrations' | 'images' | 'disk'
            label: string
            outcome: 'ok' | 'failed' | 'unknown'
        }[]
        currentVersion: string | null
        ready: boolean
        targetVersion: string | null
    } | null
    services: {
        currentVersion: string | null
        image: string
        migration: string | null
        name: string
        targetVersion: string
    }[]
    steps: {
        detail: string | null
        id:
            | 'planned'
            | 'backup_verified'
            | 'orchestrator_replaced'
            | 'tier_rolling'
            | 'agent_rolling'
            | 'succeeded'
        label: string
        state: 'pending' | 'active' | 'done' | 'failed' | 'skipped' | 'unknown'
    }[]
    targetVersion: string
    warnings: string[]
}

export interface UpgradePreflightRequest {
    body: {
        channel?: 'stable' | 'canary'
        targetVersion?: string
    }
}

export type UpgradePreflightResponse = {
    checkedAt: string
    checks: {
        detail: string
        fix: string | null
        id: 'version' | 'migrations' | 'images' | 'disk'
        label: string
        outcome: 'ok' | 'failed' | 'unknown'
    }[]
    currentVersion: string | null
    ready: boolean
    targetVersion: string | null
}

export interface UpgradeRollbackRequest {
    body: {
        confirm?: boolean
        operationId: string
    }
}

export type UpgradeRollbackResponse = {
    backupId: string | null
    backupVerifiedAt: string | null
    currentVersion: string | null
    deployedReleaseVersion: string | null
    deployedServices: {
        image: string
        name: string
        version: string
    }[]
    detail: string | null
    generatedAt: string
    operationId: string | null
    preflight: {
        checkedAt: string
        checks: {
            detail: string
            fix: string | null
            id: 'version' | 'migrations' | 'images' | 'disk'
            label: string
            outcome: 'ok' | 'failed' | 'unknown'
        }[]
        currentVersion: string | null
        ready: boolean
        targetVersion: string | null
    } | null
    status:
        | 'idle'
        | 'planned'
        | 'backup_verified'
        | 'orchestrator_replaced'
        | 'tier_rolling'
        | 'agent_rolling'
        | 'succeeded'
        | 'rolled_back'
        | 'failed'
    steps: {
        detail: string | null
        id:
            | 'planned'
            | 'backup_verified'
            | 'orchestrator_replaced'
            | 'tier_rolling'
            | 'agent_rolling'
            | 'succeeded'
        label: string
        state: 'pending' | 'active' | 'done' | 'failed' | 'skipped' | 'unknown'
    }[]
    targetVersion: string | null
    warnings: string[]
}

export interface UpgradeRunsRequest {
    query?: {
        limit?: number
    }
}

export type UpgradeRunsResponse = {
    runs: {
        attempts: number
        backupId: string | null
        backupVerifiedAt: string | null
        channel: 'stable' | 'canary' | null
        createdAt: string
        createdBy: string | null
        currentVersion: string | null
        detail: string | null
        id: string
        imageSource: 'registry' | 'local-build' | null
        operationId: string | null
        planId: string
        preflight: {
            checkedAt: string
            checks: {
                detail: string
                fix: string | null
                id: 'version' | 'migrations' | 'images' | 'disk'
                label: string
                outcome: 'ok' | 'failed' | 'unknown'
            }[]
            currentVersion: string | null
            ready: boolean
            targetVersion: string | null
        }
        status:
            | 'idle'
            | 'planned'
            | 'backup_verified'
            | 'orchestrator_replaced'
            | 'tier_rolling'
            | 'agent_rolling'
            | 'succeeded'
            | 'rolled_back'
            | 'failed'
        steps: {
            detail: string | null
            id:
                | 'planned'
                | 'backup_verified'
                | 'orchestrator_replaced'
                | 'tier_rolling'
                | 'agent_rolling'
                | 'succeeded'
            label: string
            state:
                'pending' | 'active' | 'done' | 'failed' | 'skipped' | 'unknown'
        }[]
        targetVersion: string
        updatedAt: string
    }[]
}

export type UpgradeStatusResponse = {
    backupId: string | null
    backupVerifiedAt: string | null
    currentVersion: string | null
    deployedReleaseVersion: string | null
    deployedServices: {
        image: string
        name: string
        version: string
    }[]
    detail: string | null
    generatedAt: string
    operationId: string | null
    preflight: {
        checkedAt: string
        checks: {
            detail: string
            fix: string | null
            id: 'version' | 'migrations' | 'images' | 'disk'
            label: string
            outcome: 'ok' | 'failed' | 'unknown'
        }[]
        currentVersion: string | null
        ready: boolean
        targetVersion: string | null
    } | null
    status:
        | 'idle'
        | 'planned'
        | 'backup_verified'
        | 'orchestrator_replaced'
        | 'tier_rolling'
        | 'agent_rolling'
        | 'succeeded'
        | 'rolled_back'
        | 'failed'
    steps: {
        detail: string | null
        id:
            | 'planned'
            | 'backup_verified'
            | 'orchestrator_replaced'
            | 'tier_rolling'
            | 'agent_rolling'
            | 'succeeded'
        label: string
        state: 'pending' | 'active' | 'done' | 'failed' | 'skipped' | 'unknown'
    }[]
    targetVersion: string | null
    warnings: string[]
}

export type UpgradeUpdatesResponse = {
    channels: {
        changelog: {
            channel: 'stable' | 'canary'
            notes: string[]
            publishedAt: string | null
            version: string
        }[]
        channel: 'stable' | 'canary'
        detail: string | null
        latest: {
            channel: 'stable' | 'canary'
            notes: string[]
            publishedAt: string | null
            version: string
        } | null
        updateAvailable: boolean
    }[]
    checkedAt: string
    currentVersion: string | null
    source:
        | 'channel-index'
        | 'manifest'
        | 'unconfigured'
        | 'unreachable'
        | 'invalid'
    sourceUrls: string[]
    warnings: string[]
}

export interface UploadsGetRequest {
    params: {
        archiveId: string
    }
}

export type UploadsGetResponse = {
    archiveId: string
    expiresAt: string
    fileName: string
    fileSize: number
    mimeType: string
    sha256: string
    storedAt: string
}

export interface UsageGetRequest {
    query?: {
        range?: '7d' | '30d' | '90d'
    }
}

export type UsageGetResponse = {
    denied: ('deployments' | 'reports' | 'schedules')[]
    figures: {
        cpuHours: number | null
        egressBytes: number | null
        memoryGibHours: number | null
        releases: number | null
    }
    generatedAt: string
    groups: {
        cpuHours: number | null
        egressBytes: number | null
        key: string
        memoryGibHours: number | null
        name: string
        releases: number | null
        rollbacks: number
        storageBytes: number | null
    }[]
    notChecked: ('deployments' | 'reports' | 'schedules')[]
    range: '7d' | '30d' | '90d'
    reports: {
        createdAt: string | null
        format: 'csv' | 'json' | 'pdf'
        id: string
        kind: 'usage' | 'deployments' | 'audit' | 'slo' | 'incident' | null
        name: string
        periodEnd: string
        periodStart: string
        sizeBytes: number | null
        status: 'pending' | 'generating' | 'completed' | 'failed'
    }[]
    schedules: {
        cadence: 'daily' | 'weekly' | 'monthly' | null
        createdAt: string
        enabled: boolean
        format: 'csv' | 'json' | 'pdf' | null
        id: string
        kind: 'usage' | 'deployments' | 'audit' | 'slo' | 'incident' | null
        lastDelivery: {
            at: string
            error: string | null
            format: string
            periodEnd: string
            periodStart: string
            recipients: string[]
            status: 'delivered' | 'failed'
        } | null
        name: string
        recipients: string[]
        updatedAt: string
    }[]
    series: {
        cpu: {
            times: string[]
            values: number[]
        } | null
        egress: {
            times: string[]
            values: number[]
        } | null
        memory: {
            times: string[]
            values: number[]
        } | null
        releases: {
            times: string[]
            values: number[]
        } | null
    }
}

export interface UsageReportDeleteRequest {
    body: {
        reportId: string
    }
}

export type UsageReportDeleteResponse = {
    deleted: boolean
}

export interface UsageReportFileRequest {
    body: {
        reportId: string
    }
}

export type UsageReportFileResponse = {
    filename: string
    mediaType: string
    text: string
}

export interface UsageReportGenerateRequest {
    body: {
        format: 'csv' | 'json'
        kind: 'usage' | 'deployments' | 'audit' | 'slo' | 'incident'
        range: '7d' | '30d' | '90d'
    }
}

export type UsageReportGenerateResponse = {
    message: string
    reportId: string
    status: 'pending' | 'generating' | 'completed' | 'failed'
}

export interface UsageScheduleCreateRequest {
    body: {
        cadence: 'weekly' | 'monthly'
        format?: 'csv' | 'pdf'
        kind: 'usage' | 'deployments' | 'audit'
        recipient: string
    }
}

export type UsageScheduleCreateResponse = {
    cadence: 'daily' | 'weekly' | 'monthly' | null
    createdAt: string
    enabled: boolean
    format: 'csv' | 'json' | 'pdf' | null
    id: string
    kind: 'usage' | 'deployments' | 'audit' | 'slo' | 'incident' | null
    lastDelivery: {
        at: string
        error: string | null
        format: string
        periodEnd: string
        periodStart: string
        recipients: string[]
        status: 'delivered' | 'failed'
    } | null
    name: string
    recipients: string[]
    updatedAt: string
}

export interface UsageScheduleDeleteRequest {
    body: {
        id: string
    }
}

export type UsageScheduleDeleteResponse = {
    deleted: boolean
}

export interface UsageScheduleUpdateRequest {
    body: {
        cadence?: 'weekly' | 'monthly'
        enabled: boolean
        id: string
    }
}

export type UsageScheduleUpdateResponse = {
    cadence: 'daily' | 'weekly' | 'monthly' | null
    createdAt: string
    enabled: boolean
    format: 'csv' | 'json' | 'pdf' | null
    id: string
    kind: 'usage' | 'deployments' | 'audit' | 'slo' | 'incident' | null
    lastDelivery: {
        at: string
        error: string | null
        format: string
        periodEnd: string
        periodStart: string
        recipients: string[]
        status: 'delivered' | 'failed'
    } | null
    name: string
    recipients: string[]
    updatedAt: string
}

export interface WebhooksCreateRequest {
    body: {
        active?: boolean
        enabled?: boolean
        eventTypes: (
            | 'deployment.created'
            | 'deployment.status.updated'
            | 'deployment.succeeded'
            | 'deployment.failed'
            | 'deployment.cancelled'
            | 'deployment.deleted'
            | 'service.created'
            | 'service.updated'
            | 'service.deleted'
            | 'service.activation.updated'
            | 'service.down'
            | 'service.up'
            | 'node.up'
            | 'node.down'
            | 'node.silent'
            | 'node.removed'
            | 'node.workloads.evacuated'
            | 'mesh.link.up'
            | 'mesh.link.down'
            | 'mesh.link.relayed'
            | 'mesh.handshake.stale'
            | 'certificate.expiring'
            | 'certificate.expired'
            | 'certificate.renewed'
            | 'approval.requested'
            | 'platform.health.down'
            | 'platform.health.up'
            | 'backup.failed'
            | 'backup.succeeded'
        )[]
        headers?: Record<string, string>
        name: string
        retry?: {
            backoffBaseMs?: number
            backoffMaxMs?: number
            maxAttempts?: number
        }
        secret?: string
        timeoutMs?: number
        url: string
    }
}

export type WebhooksCreateResponse = {
    secret: string
    webhook: {
        active: boolean
        createdAt: string
        enabled: boolean
        eventTypes: (
            | 'deployment.created'
            | 'deployment.status.updated'
            | 'deployment.succeeded'
            | 'deployment.failed'
            | 'deployment.cancelled'
            | 'deployment.deleted'
            | 'service.created'
            | 'service.updated'
            | 'service.deleted'
            | 'service.activation.updated'
            | 'service.down'
            | 'service.up'
            | 'node.up'
            | 'node.down'
            | 'node.silent'
            | 'node.removed'
            | 'node.workloads.evacuated'
            | 'mesh.link.up'
            | 'mesh.link.down'
            | 'mesh.link.relayed'
            | 'mesh.handshake.stale'
            | 'certificate.expiring'
            | 'certificate.expired'
            | 'certificate.renewed'
            | 'approval.requested'
            | 'platform.health.down'
            | 'platform.health.up'
            | 'backup.failed'
            | 'backup.succeeded'
        )[]
        headerNames: string[]
        id: string
        lastDelivery: {
            attempts: number
            completedAt: string | null
            createdAt: string
            eventId: string
            eventType: string
            id: string
            lastError: string | null
            lastStatusCode: number | null
            maxAttempts: number
            nextAttemptAt: string | null
            occurredAt: string
            status:
                | 'pending'
                | 'delivering'
                | 'retrying'
                | 'delivered'
                | 'failed'
                | 'dead-letter'
            subscriptionId: string
            subscriptionName: string | null
            updatedAt: string
        } | null
        name: string
        retry: {
            backoffBaseMs: number
            backoffMaxMs: number
            maxAttempts: number
        }
        secretConfigured: boolean
        secretRotatedAt: string | null
        timeoutMs: number
        updatedAt: string
        url: string
    }
}

export interface WebhooksDeleteRequest {
    params: {
        id: string
    }
}

export type WebhooksDeleteResponse = {
    deleted: true
}

export interface WebhooksDeliveriesRequest {
    query?: {
        cursor?: string
        limit?: number
        search?: string
        status?:
            | 'pending'
            | 'delivering'
            | 'retrying'
            | 'delivered'
            | 'failed'
            | 'dead-letter'
        subscriptionId?: string
    }
}

export type WebhooksDeliveriesResponse = {
    deliveries: {
        attempts: number
        completedAt: string | null
        createdAt: string
        eventId: string
        eventType: string
        id: string
        lastError: string | null
        lastStatusCode: number | null
        maxAttempts: number
        nextAttemptAt: string | null
        occurredAt: string
        status:
            | 'pending'
            | 'delivering'
            | 'retrying'
            | 'delivered'
            | 'failed'
            | 'dead-letter'
        subscriptionId: string
        subscriptionName: string | null
        updatedAt: string
    }[]
    generatedAt: string
    nextCursor: string | null
}

export interface WebhooksDeliveryRequest {
    params: {
        id: string
    }
}

export type WebhooksDeliveryResponse = {
    attempts: {
        attempt: number
        createdAt: string
        deliveryId: string
        error: string | null
        finishedAt: string
        id: string
        requestPayload: unknown
        responseBody: string | null
        startedAt: string
        status: 'delivered' | 'failed'
        statusCode: number | null
    }[]
    delivery: {
        attempts: number
        completedAt: string | null
        createdAt: string
        eventId: string
        eventType: string
        id: string
        lastError: string | null
        lastStatusCode: number | null
        maxAttempts: number
        nextAttemptAt: string | null
        occurredAt: string
        status:
            | 'pending'
            | 'delivering'
            | 'retrying'
            | 'delivered'
            | 'failed'
            | 'dead-letter'
        subscriptionId: string
        subscriptionName: string | null
        updatedAt: string
    }
    generatedAt: string
    payload: unknown
}

export type WebhooksListResponse = {
    generatedAt: string
    webhooks: {
        active: boolean
        createdAt: string
        enabled: boolean
        eventTypes: (
            | 'deployment.created'
            | 'deployment.status.updated'
            | 'deployment.succeeded'
            | 'deployment.failed'
            | 'deployment.cancelled'
            | 'deployment.deleted'
            | 'service.created'
            | 'service.updated'
            | 'service.deleted'
            | 'service.activation.updated'
            | 'service.down'
            | 'service.up'
            | 'node.up'
            | 'node.down'
            | 'node.silent'
            | 'node.removed'
            | 'node.workloads.evacuated'
            | 'mesh.link.up'
            | 'mesh.link.down'
            | 'mesh.link.relayed'
            | 'mesh.handshake.stale'
            | 'certificate.expiring'
            | 'certificate.expired'
            | 'certificate.renewed'
            | 'approval.requested'
            | 'platform.health.down'
            | 'platform.health.up'
            | 'backup.failed'
            | 'backup.succeeded'
        )[]
        headerNames: string[]
        id: string
        lastDelivery: {
            attempts: number
            completedAt: string | null
            createdAt: string
            eventId: string
            eventType: string
            id: string
            lastError: string | null
            lastStatusCode: number | null
            maxAttempts: number
            nextAttemptAt: string | null
            occurredAt: string
            status:
                | 'pending'
                | 'delivering'
                | 'retrying'
                | 'delivered'
                | 'failed'
                | 'dead-letter'
            subscriptionId: string
            subscriptionName: string | null
            updatedAt: string
        } | null
        name: string
        retry: {
            backoffBaseMs: number
            backoffMaxMs: number
            maxAttempts: number
        }
        secretConfigured: boolean
        secretRotatedAt: string | null
        timeoutMs: number
        updatedAt: string
        url: string
    }[]
}

export interface WebhooksRedeliverRequest {
    params: {
        id: string
    }
}

export type WebhooksRedeliverResponse = {
    attempts: number
    completedAt: string | null
    createdAt: string
    eventId: string
    eventType: string
    id: string
    lastError: string | null
    lastStatusCode: number | null
    maxAttempts: number
    nextAttemptAt: string | null
    occurredAt: string
    status:
        | 'pending'
        | 'delivering'
        | 'retrying'
        | 'delivered'
        | 'failed'
        | 'dead-letter'
    subscriptionId: string
    subscriptionName: string | null
    updatedAt: string
}

export interface WebhooksRotateSecretRequest {
    params: {
        id: string
    }
    body?: {
        secret?: string
    }
}

export type WebhooksRotateSecretResponse = {
    secret: string
    webhook: {
        active: boolean
        createdAt: string
        enabled: boolean
        eventTypes: (
            | 'deployment.created'
            | 'deployment.status.updated'
            | 'deployment.succeeded'
            | 'deployment.failed'
            | 'deployment.cancelled'
            | 'deployment.deleted'
            | 'service.created'
            | 'service.updated'
            | 'service.deleted'
            | 'service.activation.updated'
            | 'service.down'
            | 'service.up'
            | 'node.up'
            | 'node.down'
            | 'node.silent'
            | 'node.removed'
            | 'node.workloads.evacuated'
            | 'mesh.link.up'
            | 'mesh.link.down'
            | 'mesh.link.relayed'
            | 'mesh.handshake.stale'
            | 'certificate.expiring'
            | 'certificate.expired'
            | 'certificate.renewed'
            | 'approval.requested'
            | 'platform.health.down'
            | 'platform.health.up'
            | 'backup.failed'
            | 'backup.succeeded'
        )[]
        headerNames: string[]
        id: string
        lastDelivery: {
            attempts: number
            completedAt: string | null
            createdAt: string
            eventId: string
            eventType: string
            id: string
            lastError: string | null
            lastStatusCode: number | null
            maxAttempts: number
            nextAttemptAt: string | null
            occurredAt: string
            status:
                | 'pending'
                | 'delivering'
                | 'retrying'
                | 'delivered'
                | 'failed'
                | 'dead-letter'
            subscriptionId: string
            subscriptionName: string | null
            updatedAt: string
        } | null
        name: string
        retry: {
            backoffBaseMs: number
            backoffMaxMs: number
            maxAttempts: number
        }
        secretConfigured: boolean
        secretRotatedAt: string | null
        timeoutMs: number
        updatedAt: string
        url: string
    }
}

export interface WebhooksTestRequest {
    params: {
        id: string
    }
}

export type WebhooksTestResponse = {
    at: string
    delivered: boolean
    error: string | null
    eventId: string
    statusCode: number | null
}

export interface WebhooksUpdateRequest {
    params: {
        id: string
    }
    body?: {
        active?: boolean
        enabled?: boolean
        eventTypes?: (
            | 'deployment.created'
            | 'deployment.status.updated'
            | 'deployment.succeeded'
            | 'deployment.failed'
            | 'deployment.cancelled'
            | 'deployment.deleted'
            | 'service.created'
            | 'service.updated'
            | 'service.deleted'
            | 'service.activation.updated'
            | 'service.down'
            | 'service.up'
            | 'node.up'
            | 'node.down'
            | 'node.silent'
            | 'node.removed'
            | 'node.workloads.evacuated'
            | 'mesh.link.up'
            | 'mesh.link.down'
            | 'mesh.link.relayed'
            | 'mesh.handshake.stale'
            | 'certificate.expiring'
            | 'certificate.expired'
            | 'certificate.renewed'
            | 'approval.requested'
            | 'platform.health.down'
            | 'platform.health.up'
            | 'backup.failed'
            | 'backup.succeeded'
        )[]
        headers?: Record<string, string> | null
        name?: string
        retry?: {
            backoffBaseMs?: number
            backoffMaxMs?: number
            maxAttempts?: number
        }
        secret?: string
        timeoutMs?: number
        url?: string
    }
}

export type WebhooksUpdateResponse = {
    active: boolean
    createdAt: string
    enabled: boolean
    eventTypes: (
        | 'deployment.created'
        | 'deployment.status.updated'
        | 'deployment.succeeded'
        | 'deployment.failed'
        | 'deployment.cancelled'
        | 'deployment.deleted'
        | 'service.created'
        | 'service.updated'
        | 'service.deleted'
        | 'service.activation.updated'
        | 'service.down'
        | 'service.up'
        | 'node.up'
        | 'node.down'
        | 'node.silent'
        | 'node.removed'
        | 'node.workloads.evacuated'
        | 'mesh.link.up'
        | 'mesh.link.down'
        | 'mesh.link.relayed'
        | 'mesh.handshake.stale'
        | 'certificate.expiring'
        | 'certificate.expired'
        | 'certificate.renewed'
        | 'approval.requested'
        | 'platform.health.down'
        | 'platform.health.up'
        | 'backup.failed'
        | 'backup.succeeded'
    )[]
    headerNames: string[]
    id: string
    lastDelivery: {
        attempts: number
        completedAt: string | null
        createdAt: string
        eventId: string
        eventType: string
        id: string
        lastError: string | null
        lastStatusCode: number | null
        maxAttempts: number
        nextAttemptAt: string | null
        occurredAt: string
        status:
            | 'pending'
            | 'delivering'
            | 'retrying'
            | 'delivered'
            | 'failed'
            | 'dead-letter'
        subscriptionId: string
        subscriptionName: string | null
        updatedAt: string
    } | null
    name: string
    retry: {
        backoffBaseMs: number
        backoffMaxMs: number
        maxAttempts: number
    }
    secretConfigured: boolean
    secretRotatedAt: string | null
    timeoutMs: number
    updatedAt: string
    url: string
}

export interface WorkloadIdentityCreateRequest {
    body: {
        allowedScopes?: string[]
        audience: string
        environmentId?: string | null
        expiresAt?: string | null
        grantedRole: string
        issuer: string
        maxTtlSeconds?: number
        name: string
        projectId?: string | null
        serviceId?: string | null
        subject: string
    }
}

export type WorkloadIdentityCreateResponse = {
    allowedScopes: string[]
    audience: string
    createdAt: string
    environmentId: string | null
    expiresAt: string | null
    grantedRole: string
    id: string
    issuer: string
    lastExchangedAt: string | null
    maxTtlSeconds: number
    name: string
    organizationId: string
    projectId: string | null
    revokedAt: string | null
    serviceId: string | null
    status: 'active' | 'disabled' | 'revoked'
    subject: string
    updatedAt: string
}

export interface WorkloadIdentityExchangeRequest {
    body: {
        audience?: string
        environmentId?: string
        identityId?: string
        issuer?: string
        projectId?: string
        scopes?: string[]
        token: string
    }
}

export type WorkloadIdentityExchangeResponse = {
    apiKeyId: string
    expiresAt: string | null
    key: string
    role: string
    ttlSeconds: number
}

export type WorkloadIdentityListResponse = {
    items: {
        allowedScopes: string[]
        audience: string
        createdAt: string
        environmentId: string | null
        expiresAt: string | null
        grantedRole: string
        id: string
        issuer: string
        lastExchangedAt: string | null
        maxTtlSeconds: number
        name: string
        organizationId: string
        projectId: string | null
        revokedAt: string | null
        serviceId: string | null
        status: 'active' | 'disabled' | 'revoked'
        subject: string
        updatedAt: string
    }[]
}

export interface WorkloadIdentityRevokeRequest {
    params: {
        id: string
    }
}

export type WorkloadIdentityRevokeResponse = {
    allowedScopes: string[]
    audience: string
    createdAt: string
    environmentId: string | null
    expiresAt: string | null
    grantedRole: string
    id: string
    issuer: string
    lastExchangedAt: string | null
    maxTtlSeconds: number
    name: string
    organizationId: string
    projectId: string | null
    revokedAt: string | null
    serviceId: string | null
    status: 'active' | 'disabled' | 'revoked'
    subject: string
    updatedAt: string
}

export interface WorkloadIdentityUpdateRequest {
    params: {
        id: string
    }
    body?: {
        allowedScopes?: string[]
        audience?: string
        environmentId?: string | null
        expiresAt?: string | null
        grantedRole?: string
        issuer?: string
        maxTtlSeconds?: number
        name?: string
        projectId?: string | null
        serviceId?: string | null
        status?: 'active' | 'disabled' | 'revoked'
        subject?: string
    }
}

export type WorkloadIdentityUpdateResponse = {
    allowedScopes: string[]
    audience: string
    createdAt: string
    environmentId: string | null
    expiresAt: string | null
    grantedRole: string
    id: string
    issuer: string
    lastExchangedAt: string | null
    maxTtlSeconds: number
    name: string
    organizationId: string
    projectId: string | null
    revokedAt: string | null
    serviceId: string | null
    status: 'active' | 'disabled' | 'revoked'
    subject: string
    updatedAt: string
}
