/**
 * The route → action mapping used by the central interceptor.
 *
 * ── WHY A PATH TABLE, NOT A CONTRACT WALK ───────────────────────────────────
 * The interceptor runs OUTSIDE the oRPC handler, so it has the HTTP method, the path and the
 * route params — but not the validated body. Reading the body there would consume the stream the
 * handler still needs. The table therefore derives what it safely can from the path and the
 * response (`service.create` gets the new service id from `{ id }`), and the few operations whose
 * subject is only in the body (environment variable keys, a release trigger) are recorded
 * explicitly by their controller instead. `isExplicitlyRecorded` is what keeps those from being
 * written twice.
 *
 * ── THE HONEST FALLBACK ─────────────────────────────────────────────────────
 * A mutation whose route is not in this table is still recorded, with `action` of
 * `<resource>.mutation` and the method/path/status metadata. That is deliberately less useful
 * than a named action, but inventing a resource id from a path segment that is not one would be
 * worse: an audit row that lies is harder to trust than one that says only what it knows.
 */

export type PlatformAuditRequestFacts = {
    readonly method: string
    readonly path: string
    /** Route params from Express; used by the fallback only. */
    readonly params?: Readonly<
        Record<string, string | readonly string[] | undefined>
    >
    /** The handler's result, when it is a plain JSON object. */
    readonly result?: unknown
    readonly status: number
}

export type PlatformAuditDraft = {
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly summary: string
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

type MutatingMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE'

type NamedIds = {
    readonly resourceId?: string | null | undefined
    readonly projectId?: string | null | undefined
    readonly serviceId?: string | null | undefined
}

type Rule = {
    readonly method: MutatingMethod | readonly MutatingMethod[]
    readonly pattern: RegExp
    readonly action: string
    readonly resourceType: string
    readonly summary: string
    readonly ids?: (
        groups: Readonly<Record<string, string | undefined>>,
        result: unknown
    ) => NamedIds
}

export function normalizeAuditPath(path: string): string {
    const withoutQuery = path.split('?')[0] ?? path
    const withoutApi = withoutQuery.replace(/^\/api(?=\/)/, '')
    if (withoutApi === '/') return '/'
    return withoutApi.replace(/\/+$/, '')
}

function idFromResult(result: unknown): string | null {
    if (result === null || typeof result !== 'object') return null
    const record = result as Record<string, unknown>
    for (const key of [
        'releaseId',
        'id',
        'serviceId',
        'groupId',
        'projectId',
        'nodeId',
        'jobId',
        'deadLetterJobId',
    ]) {
        const value = record[key]
        if (typeof value === 'string' && value.length > 0) return value
    }
    // The minted shapes wrap the row: `{ apiKey: { id, … }, key }`, `{ invitation: … }`.
    for (const key of ['apiKey', 'invitation']) {
        const nested = record[key]
        if (nested === null || typeof nested !== 'object') continue
        const id = (nested as Record<string, unknown>).id
        if (typeof id === 'string' && id.length > 0) return id
    }
    return null
}

function group(
    values: Readonly<Record<string, string | undefined>>,
    key: string
): string | null {
    const value = values[key]
    return value === undefined || value === '' ? null : value
}

/** The rules are checked in order: specific routes before their prefixes. */
const RULES: readonly Rule[] = [
    // ── Projects ────────────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/projects$/,
        action: 'project.create',
        resourceType: 'project',
        summary: 'Created a project',
        ids: (_g, result) => ({
            resourceId: idFromResult(result),
            projectId: idFromResult(result),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/projects\/(?<projectId>[^/]+)\/domains$/,
        action: 'project.domain.add',
        resourceType: 'project_domain',
        summary: 'Added a domain to a project',
        ids: (g) => ({ projectId: group(g, 'projectId') }),
    },
    {
        method: 'POST',
        pattern:
            /^\/projects\/(?<projectId>[^/]+)\/domains\/(?<domainId>[^/]+)\/verify$/,
        action: 'project.domain.verify',
        resourceType: 'project_domain',
        summary: 'Verified a project domain',
        ids: (g) => ({
            resourceId: group(g, 'domainId'),
            projectId: group(g, 'projectId'),
        }),
    },
    {
        method: 'DELETE',
        pattern:
            /^\/projects\/(?<projectId>[^/]+)\/domains\/(?<domainId>[^/]+)$/,
        action: 'project.domain.remove',
        resourceType: 'project_domain',
        summary: 'Removed a project domain',
        ids: (g) => ({
            resourceId: group(g, 'domainId'),
            projectId: group(g, 'projectId'),
        }),
    },
    {
        method: 'PATCH',
        pattern: /^\/projects\/(?<projectId>[^/]+)\/config\/resource$/,
        action: 'project.resource_config.update',
        resourceType: 'project',
        summary: 'Changed a project resource configuration',
        ids: (g) => ({
            resourceId: group(g, 'projectId'),
            projectId: group(g, 'projectId'),
        }),
    },

    // ── Groups (the tree) ───────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/groups$/,
        action: 'group.create',
        resourceType: 'group',
        summary: 'Created a group',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'PATCH',
        pattern: /^\/groups\/(?<groupId>[^/]+)$/,
        action: 'group.update',
        resourceType: 'group',
        summary: 'Changed a group',
        ids: (g) => ({ resourceId: group(g, 'groupId') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/groups\/(?<groupId>[^/]+)$/,
        action: 'group.delete',
        resourceType: 'group',
        summary: 'Deleted a group',
        ids: (g) => ({ resourceId: group(g, 'groupId') }),
    },
    {
        method: 'POST',
        pattern: /^\/groups\/sync$/,
        action: 'group.sync',
        resourceType: 'group',
        summary: 'Synchronized the group tree',
    },
    {
        method: 'POST',
        pattern: /^\/groups\/apply$/,
        action: 'group.apply',
        resourceType: 'group',
        summary: 'Applied a group change set',
    },
    {
        method: 'POST',
        pattern: /^\/groups\/settings$/,
        action: 'group.setting.set',
        resourceType: 'group_setting',
        summary: 'Set a group setting',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'DELETE',
        pattern: /^\/groups\/settings\/(?<settingId>[^/]+)$/,
        action: 'group.setting.reset',
        resourceType: 'group_setting',
        summary: 'Reset a group setting',
        ids: (g) => ({ resourceId: group(g, 'settingId') }),
    },
    {
        method: 'POST',
        pattern: /^\/groups\/environments$/,
        action: 'group.environment.create',
        resourceType: 'group_environment',
        summary: 'Declared a group environment',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'PATCH',
        pattern: /^\/groups\/environments\/(?<environmentId>[^/]+)$/,
        action: 'group.environment.update',
        resourceType: 'group_environment',
        summary: 'Changed a group environment',
        ids: (g) => ({ resourceId: group(g, 'environmentId') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/groups\/environments\/(?<environmentId>[^/]+)$/,
        action: 'group.environment.delete',
        resourceType: 'group_environment',
        summary: 'Removed a group environment',
        ids: (g) => ({ resourceId: group(g, 'environmentId') }),
    },
    {
        method: 'POST',
        pattern: /^\/groups\/blueprint$/,
        action: 'group.blueprint.set',
        resourceType: 'group',
        summary: 'Changed a group blueprint',
    },
    {
        method: 'POST',
        pattern: /^\/groups\/move-service$/,
        action: 'group.service.move',
        resourceType: 'service',
        summary: 'Moved a service to another group',
    },
    {
        method: 'POST',
        pattern: /^\/groups\/(?<groupId>[^/]+)\/dependencies$/,
        action: 'group.dependency.add',
        resourceType: 'group_dependency',
        summary: 'Added a group dependency',
        ids: (g) => ({ resourceId: group(g, 'groupId') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/groups\/(?<groupId>[^/]+)\/dependencies\/(?<id>[^/]+)$/,
        action: 'group.dependency.remove',
        resourceType: 'group_dependency',
        summary: 'Removed a group dependency',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },

    // ── Services ────────────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/services$/,
        action: 'service.create',
        resourceType: 'service',
        summary: 'Created a service',
        ids: (_g, result) => ({
            resourceId: idFromResult(result),
            serviceId: idFromResult(result),
        }),
    },
    {
        method: 'PATCH',
        pattern: /^\/services\/(?<serviceId>[^/]+)$/,
        action: 'service.update',
        resourceType: 'service',
        summary: 'Changed a service',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'DELETE',
        pattern: /^\/services\/(?<serviceId>[^/]+)$/,
        action: 'service.delete',
        resourceType: 'service',
        summary: 'Deleted a service',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'PATCH',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/settings$/,
        action: 'service.settings.update',
        resourceType: 'service',
        summary: 'Changed service settings',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'PATCH',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/build$/,
        action: 'service.build.update',
        resourceType: 'service',
        summary: 'Changed the build settings of a service',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/history\/manifest$/,
        action: 'service.manifest.apply',
        resourceType: 'service',
        summary: 'Applied a service manifest',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'POST',
        pattern:
            /^\/services\/(?<serviceId>[^/]+)\/history\/revisions\/(?<revisionId>[^/]+)\/restore$/,
        action: 'service.revision.restore',
        resourceType: 'service_revision',
        summary: 'Restored a service configuration revision',
        ids: (g) => ({
            resourceId: group(g, 'revisionId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/deploy-hook$/,
        action: 'service.deploy_hook.create',
        resourceType: 'service',
        summary: 'Created or rotated a service deploy hook',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'DELETE',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/deploy-hook$/,
        action: 'service.deploy_hook.revoke',
        resourceType: 'service',
        summary: 'Revoked a service deploy hook',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/domains$/,
        action: 'service.domain.attach',
        resourceType: 'service_domain',
        summary: 'Attached a domain to a service',
        ids: (g) => ({ serviceId: group(g, 'serviceId') }),
    },
    {
        method: 'DELETE',
        pattern:
            /^\/services\/(?<serviceId>[^/]+)\/domains\/(?<mappingId>[^/]+)$/,
        action: 'service.domain.detach',
        resourceType: 'service_domain',
        summary: 'Detached a domain from a service',
        ids: (g) => ({
            resourceId: group(g, 'mappingId'),
            serviceId: group(g, 'serviceId'),
        }),
    },

    // ── Schedules ───────────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/schedules$/,
        action: 'service.schedule.create',
        resourceType: 'service_schedule',
        summary: 'Created a service schedule',
        ids: (g, result) => ({
            resourceId: idFromResult(result),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'PATCH',
        pattern:
            /^\/services\/(?<serviceId>[^/]+)\/schedules\/(?<scheduleId>[^/]+)$/,
        action: 'service.schedule.update',
        resourceType: 'service_schedule',
        summary: 'Changed a service schedule',
        ids: (g) => ({
            resourceId: group(g, 'scheduleId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'DELETE',
        pattern:
            /^\/services\/(?<serviceId>[^/]+)\/schedules\/(?<scheduleId>[^/]+)$/,
        action: 'service.schedule.delete',
        resourceType: 'service_schedule',
        summary: 'Deleted a service schedule',
        ids: (g) => ({
            resourceId: group(g, 'scheduleId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'POST',
        pattern:
            /^\/services\/(?<serviceId>[^/]+)\/schedules\/(?<scheduleId>[^/]+)\/run$/,
        action: 'service.schedule.run',
        resourceType: 'service_schedule',
        summary: 'Ran a service schedule',
        ids: (g) => ({
            resourceId: group(g, 'scheduleId'),
            serviceId: group(g, 'serviceId'),
        }),
    },

    // ── Runtime ─────────────────────────────────────────────────────────────
    {
        method: 'PATCH',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/runtime$/,
        action: 'service.runtime.update',
        resourceType: 'service',
        summary: 'Changed service runtime settings',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/runtime\/scale$/,
        action: 'service.scale',
        resourceType: 'service',
        summary: 'Scaled a service',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/runtime\/restart$/,
        action: 'deploy.restart',
        resourceType: 'deployment',
        summary: 'Queued a restart of a service',
        ids: (g, result) => ({
            resourceId: idFromResult(result),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'PATCH',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/runtime\/preview\/sleep$/,
        action: 'service.preview.sleep',
        resourceType: 'service',
        summary: 'Put a preview of a service to sleep',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/services\/(?<serviceId>[^/]+)\/runtime\/preview\/wake$/,
        action: 'service.preview.wake',
        resourceType: 'service',
        summary: 'Woke a preview of a service',
        ids: (g) => ({
            resourceId: group(g, 'serviceId'),
            serviceId: group(g, 'serviceId'),
        }),
    },

    // ── Releases ────────────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/releases\/run\/(?<id>[^/]+)\/cancel$/,
        action: 'deploy.cancel',
        resourceType: 'deployment',
        summary: 'Cancelled a release',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/releases\/run\/(?<id>[^/]+)\/retry$/,
        action: 'deploy.retry',
        resourceType: 'deployment',
        summary: 'Retried a release',
        ids: (g, result) => ({
            resourceId: idFromResult(result) ?? group(g, 'id'),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/releases\/run\/(?<id>[^/]+)\/rollback$/,
        action: 'deploy.rollback',
        resourceType: 'deployment',
        summary: 'Rolled a release back',
        ids: (g, result) => ({
            resourceId: idFromResult(result) ?? group(g, 'id'),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/releases\/run\/(?<id>[^/]+)\/promote$/,
        action: 'deploy.promote',
        resourceType: 'deployment',
        summary: 'Promoted a release to another environment',
        ids: (g, result) => ({
            resourceId: idFromResult(result) ?? group(g, 'id'),
        }),
    },
    {
        method: 'POST',
        pattern: /^\/releases\/run\/(?<id>[^/]+)\/approve$/,
        action: 'deploy.approve',
        resourceType: 'deployment',
        summary: 'Approved a release',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/releases\/run\/(?<id>[^/]+)\/reject$/,
        action: 'deploy.reject',
        resourceType: 'deployment',
        summary: 'Rejected a release',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/releases\/previews\/(?<id>[^/]+)\/extend$/,
        action: 'deploy.preview.extend',
        resourceType: 'deployment_preview',
        summary: 'Extended a preview deployment',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/releases\/previews\/(?<id>[^/]+)\/destroy$/,
        action: 'deploy.preview.destroy',
        resourceType: 'deployment_preview',
        summary: 'Destroyed a preview deployment',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern:
            /^\/releases\/queue\/dead-letters\/(?<deadLetterJobId>[^/]+)\/replay$/,
        action: 'deploy.queue.replay',
        resourceType: 'deployment_queue_job',
        summary: 'Replayed a dead-lettered deployment job',
        ids: (g) => ({ resourceId: group(g, 'deadLetterJobId') }),
    },

    // ── Approvals (the inbox decision) ──────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/inbox\/approvals\/(?<id>[^/]+)\/decide$/,
        action: 'deploy.approval.decide',
        resourceType: 'approval',
        summary: 'Decided a deployment approval',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },

    // ── Access ──────────────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/access\/users\/(?<id>[^/]+)\/role$/,
        action: 'access.user.role_change',
        resourceType: 'user',
        summary: 'Changed a person’s role',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/access\/users\/(?<id>[^/]+)\/suspension$/,
        action: 'access.user.suspension',
        resourceType: 'user',
        summary: 'Changed a person’s suspension',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/access\/users\/(?<id>[^/]+)\/password$/,
        action: 'access.user.password',
        resourceType: 'user',
        summary: 'Set a person’s password',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'DELETE',
        pattern:
            /^\/access\/users\/(?<id>[^/]+)\/sessions\/(?<sessionId>[^/]+)$/,
        action: 'access.session.revoke',
        resourceType: 'session',
        summary: 'Revoked a person’s session',
        ids: (g) => ({
            resourceId: group(g, 'sessionId'),
        }),
    },
    {
        method: 'DELETE',
        pattern: /^\/access\/users\/(?<id>[^/]+)$/,
        action: 'access.user.delete',
        resourceType: 'user',
        summary: 'Deleted a person’s account',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/access\/roles$/,
        action: 'access.role.create',
        resourceType: 'role',
        summary: 'Created a role',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'PATCH',
        pattern: /^\/access\/roles\/(?<id>[^/]+)$/,
        action: 'access.role.update',
        resourceType: 'role',
        summary: 'Changed a role',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/access\/roles\/(?<id>[^/]+)$/,
        action: 'access.role.delete',
        resourceType: 'role',
        summary: 'Deleted a role',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/access\/invitations$/,
        action: 'access.invitation.create',
        resourceType: 'invitation',
        summary: 'Created an invitation',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'DELETE',
        pattern: /^\/access\/invitations\/(?<id>[^/]+)$/,
        action: 'access.invitation.revoke',
        resourceType: 'invitation',
        summary: 'Revoked an invitation',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/access\/keys$/,
        action: 'access.key.create',
        resourceType: 'api_key',
        summary: 'Created an API key',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'DELETE',
        pattern: /^\/access\/keys\/(?<id>[^/]+)$/,
        action: 'access.key.revoke',
        resourceType: 'api_key',
        summary: 'Revoked an API key',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },

    {
        method: 'POST',
        pattern: /^\/access\/keys\/(?<id>[^/]+)\/rotate$/,
        action: 'access.key.rotate',
        resourceType: 'api_key',
        summary: 'Rotated an API key',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'PATCH',
        pattern: /^\/access\/keys\/(?<id>[^/]+)$/,
        action: 'access.key.update',
        resourceType: 'api_key',
        summary: 'Changed an API key',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },

    // ── Identity SSO configuration ──────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/identity-sso\/providers$/,
        action: 'sso.provider.create',
        resourceType: 'sso_provider',
        summary: 'Added an SSO provider',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'PATCH',
        pattern: /^\/identity-sso\/providers\/(?<id>[^/]+)$/,
        action: 'sso.provider.update',
        resourceType: 'sso_provider',
        summary: 'Changed an SSO provider',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/identity-sso\/providers\/(?<id>[^/]+)$/,
        action: 'sso.provider.delete',
        resourceType: 'sso_provider',
        summary: 'Removed an SSO provider',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/identity-sso\/scim-tokens$/,
        action: 'sso.scim-token.create',
        resourceType: 'scim_token',
        summary: 'Created a SCIM token',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'DELETE',
        pattern: /^\/identity-sso\/scim-tokens\/(?<id>[^/]+)$/,
        action: 'sso.scim-token.revoke',
        resourceType: 'scim_token',
        summary: 'Revoked a SCIM token',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: ['PUT', 'PATCH'],
        pattern: /^\/identity-sso\/security\/mfa-policy$/,
        action: 'sso.mfa-policy.update',
        resourceType: 'mfa_policy',
        summary: 'Changed the MFA policy',
    },

    // ── Capacity ────────────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/metering\/quotas\/update$/,
        action: 'quota.update',
        resourceType: 'quota',
        summary: 'Changed a project quota',
    },

    // ── Settings and admin ──────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/settings\/account\/delete$/,
        action: 'account.delete',
        resourceType: 'account',
        summary: 'Deleted the caller’s account',
    },
    {
        method: 'POST',
        pattern: /^\/settings\/node\/config$/,
        action: 'settings.node.config',
        resourceType: 'node',
        summary: 'Changed the node configuration',
    },
    {
        method: 'POST',
        pattern: /^\/settings\/node\/web\/toggle$/,
        action: 'settings.managed_web.toggle',
        resourceType: 'managed_web',
        summary: 'Toggled the managed web app',
    },
    {
        method: 'POST',
        pattern: /^\/settings\/node\/web\/restart$/,
        action: 'settings.managed_web.restart',
        resourceType: 'managed_web',
        summary: 'Restarted the managed web app',
    },
    {
        method: 'POST',
        pattern: /^\/settings\/node\/web\/origin$/,
        action: 'settings.managed_web.origin',
        resourceType: 'managed_web',
        summary: 'Changed the managed web app origin',
    },
    {
        method: 'POST',
        pattern: /^\/settings\/node\/web\/tunnel\/(?<action>enable|disable)$/,
        action: 'settings.managed_web.tunnel',
        resourceType: 'managed_web',
        summary: 'Changed the managed web app tunnel',
    },
    {
        method: 'POST',
        pattern: /^\/settings\/node\/instances\/revoke$/,
        action: 'settings.app_instance.revoke',
        resourceType: 'web_instance',
        summary: 'Revoked a registered web app instance',
    },
    {
        method: 'POST',
        pattern: /^\/settings\/secrets\/rotate$/,
        action: 'settings.secret.rotate',
        resourceType: 'platform_secret',
        summary: 'Rotated the platform secret',
    },
    {
        method: 'POST',
        pattern: /^\/settings\/secrets\/retire$/,
        action: 'settings.secret.retire',
        resourceType: 'platform_secret',
        summary: 'Retired a platform secret generation',
    },
    {
        method: 'POST',
        pattern: /^\/settings\/registries$/,
        action: 'registry.create',
        resourceType: 'registry',
        summary: 'Created an image registry',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'PATCH',
        pattern: /^\/settings\/registries\/(?<id>[^/]+)$/,
        action: 'registry.update',
        resourceType: 'registry',
        summary: 'Changed an image registry',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/settings\/registries\/(?<id>[^/]+)$/,
        action: 'registry.delete',
        resourceType: 'registry',
        summary: 'Deleted an image registry',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },

    // ── Managed databases ───────────────────────────────────────────────────
    // The connection string is a one-shot reveal: it is the act most worth
    // attributing, and the controller additionally requires a passkey step-up.
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/connection-string$/,
        action: 'database.connection_string.reveal',
        resourceType: 'database',
        summary: 'Revealed the connection string of a managed database',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/backups\/drill$/,
        action: 'database.backup.drill',
        resourceType: 'database',
        summary: 'Ran a restore drill of a managed database backup',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/backups$/,
        action: 'database.backup.run',
        resourceType: 'database',
        summary: 'Ran a managed database backup',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/backups\/schedules$/,
        action: 'database.backup.schedule.create',
        resourceType: 'database_backup_schedule',
        summary: 'Created a managed database backup schedule',
    },
    {
        method: 'DELETE',
        pattern: /^\/databases\/backups\/schedules\/(?<id>[^/]+)$/,
        action: 'database.backup.schedule.delete',
        resourceType: 'database_backup_schedule',
        summary: 'Deleted a managed database backup schedule',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/pitr\/restore$/,
        action: 'database.pitr.restore',
        resourceType: 'database',
        summary: 'Restored a managed database to a point in time',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/pitr\/base$/,
        action: 'database.pitr.base_backup',
        resourceType: 'database',
        summary: 'Ran a base backup for managed database PITR',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/pitr\/enable$/,
        action: 'database.pitr.enable',
        resourceType: 'database',
        summary: 'Enabled point-in-time recovery for a managed database',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/pitr\/disable$/,
        action: 'database.pitr.disable',
        resourceType: 'database',
        summary: 'Disabled point-in-time recovery for a managed database',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/ha\/failover$/,
        action: 'database.ha.failover',
        resourceType: 'database',
        summary: 'Failed over a managed database to a standby',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/ha\/enable$/,
        action: 'database.ha.enable',
        resourceType: 'database',
        summary: 'Enabled streaming replication for a managed database',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/databases\/(?<id>[^/]+)\/ha\/disable$/,
        action: 'database.ha.disable',
        resourceType: 'database',
        summary: 'Disabled streaming replication for a managed database',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },

    // ── Platform database backups ───────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/backups$/,
        action: 'backup.create',
        resourceType: 'platform_backup',
        summary: 'Created a platform database backup',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'POST',
        pattern: /^\/backups\/(?<id>[^/]+)\/restore$/,
        action: 'backup.restore',
        resourceType: 'platform_backup',
        summary: 'Restored the platform database from a backup',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/backups\/(?<id>[^/]+)\/copy$/,
        action: 'backup.copy',
        resourceType: 'platform_backup',
        summary: 'Copied a platform database backup',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'POST',
        pattern: /^\/backups\/(?<id>[^/]+)\/drill$/,
        action: 'backup.drill',
        resourceType: 'platform_backup',
        summary: 'Ran a platform database restore drill',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/backups\/(?<id>[^/]+)$/,
        action: 'backup.delete',
        resourceType: 'platform_backup',
        summary: 'Deleted a platform database backup',
        ids: (g) => ({ resourceId: group(g, 'id') }),
    },

    // ── External secrets providers ──────────────────────────────────────────
    {
        method: 'PUT',
        pattern: /^\/secrets-providers\/(?<provider>[^/]+)$/,
        action: 'secrets_provider.upsert',
        resourceType: 'secrets_provider',
        summary: 'Saved an external secrets provider',
        ids: (g) => ({ resourceId: group(g, 'provider') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/secrets-providers\/(?<provider>[^/]+)$/,
        action: 'secrets_provider.delete',
        resourceType: 'secrets_provider',
        summary: 'Deleted an external secrets provider',
        ids: (g) => ({ resourceId: group(g, 'provider') }),
    },
    {
        method: 'POST',
        pattern: /^\/secrets-providers\/(?<provider>[^/]+)\/rotate$/,
        action: 'secrets_provider.rotate',
        resourceType: 'secrets_provider',
        summary: 'Rotated an external secrets provider credential',
        ids: (g) => ({ resourceId: group(g, 'provider') }),
    },

    // ── Setup ───────────────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/setup\/trigger$/,
        action: 'setup.initialize',
        resourceType: 'installation',
        summary: 'Started platform initialization',
    },
    {
        method: 'POST',
        pattern: /^\/setup\/mesh\/join$/,
        action: 'setup.mesh.join',
        resourceType: 'installation',
        summary: 'Joined the node to the mesh',
    },
    {
        method: 'POST',
        pattern: /^\/setup\/mesh\/token$/,
        action: 'setup.mesh.token',
        resourceType: 'installation',
        summary: 'Issued a mesh join token',
    },
    {
        method: 'POST',
        pattern: /^\/setup\/handover\/retry$/,
        action: 'setup.handover.retry',
        resourceType: 'installation',
        summary: 'Retried the setup handover',
    },
    // ── Runbooks ────────────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/runbooks$/,
        action: 'runbook.created',
        resourceType: 'runbook',
        summary: 'Created a runbook',
        ids: (_g, result) => {
            const row =
                result !== null && typeof result === 'object'
                    ? (result as Record<string, unknown>)
                    : null
            return {
                resourceId: idFromResult(result),
                projectId:
                    typeof row?.projectId === 'string' ? row.projectId : null,
                serviceId:
                    typeof row?.serviceId === 'string' ? row.serviceId : null,
            }
        },
    },
    {
        method: 'PATCH',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)$/,
        action: 'runbook.updated',
        resourceType: 'runbook',
        summary: 'Changed a runbook',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)$/,
        action: 'runbook.deleted',
        resourceType: 'runbook',
        summary: 'Deleted a runbook',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'PUT',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)\/actions$/,
        action: 'runbook.actions-replaced',
        resourceType: 'runbook',
        summary: 'Replaced a runbook’s actions',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'POST',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)\/run$/,
        action: 'runbook.triggered',
        resourceType: 'runbook',
        summary: 'Triggered a runbook',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'POST',
        pattern:
            /^\/runbooks\/(?<runbookId>[^/]+)\/runs\/(?<runId>[^/]+)\/approve$/,
        action: 'runbook.approved',
        resourceType: 'runbook',
        summary: 'Approved a runbook run',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'POST',
        pattern:
            /^\/runbooks\/(?<runbookId>[^/]+)\/runs\/(?<runId>[^/]+)\/reject$/,
        action: 'runbook.rejected',
        resourceType: 'runbook',
        summary: 'Rejected a runbook run',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'POST',
        pattern:
            /^\/runbooks\/(?<runbookId>[^/]+)\/runs\/(?<runId>[^/]+)\/cancel$/,
        action: 'runbook.cancelled',
        resourceType: 'runbook',
        summary: 'Cancelled a runbook run',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    // ── Secret rotation ──────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/secret-rotation\/policies$/,
        action: 'secret_rotation.policy.created',
        resourceType: 'secret_rotation_policy',
        summary: 'Created a secret rotation policy',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'PATCH',
        pattern: /^\/secret-rotation\/policies\/(?<policyId>[^/]+)$/,
        action: 'secret_rotation.policy.updated',
        resourceType: 'secret_rotation_policy',
        summary: 'Updated a secret rotation policy',
        ids: (g) => ({ resourceId: group(g, 'policyId') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/secret-rotation\/policies\/(?<policyId>[^/]+)$/,
        action: 'secret_rotation.policy.deleted',
        resourceType: 'secret_rotation_policy',
        summary: 'Deleted a secret rotation policy',
        ids: (g) => ({ resourceId: group(g, 'policyId') }),
    },
    {
        method: 'POST',
        pattern:
            /^\/secret-rotation\/policies\/(?<policyId>[^/]+)\/rotate-now$/,
        action: 'secret_rotation.policy.rotated',
        resourceType: 'secret_rotation_policy',
        summary: 'Triggered a secret rotation run',
        ids: (g) => ({ resourceId: group(g, 'policyId') }),
    },
    {
        method: 'POST',
        pattern: /^\/secret-rotation\/leases\/(?<leaseId>[^/]+)\/reveal$/,
        action: 'secret_rotation.lease.revealed',
        resourceType: 'secret_lease',
        summary: 'Revealed the one-time credential of a secret lease',
        ids: (g) => ({ resourceId: group(g, 'leaseId') }),
    },
]

/** Routes deliberately not written by the central interceptor. */
const IGNORED: readonly RegExp[] = [
    // A read disguised as a POST: previews, probes, impact predictions, file downloads.
    /^\/ingress\/preview$/,
    /^\/ingress\/chains\/preview$/,
    /^\/services\/[^/]+\/settings\/impact$/,
    /^\/settings\/node\/database-test$/,
    /^\/setup\/probe\/database$/,
    /^\/releases\/run\/[^/]+\/probe-health$/,
    /^\/usage\/reports\/file$/,
    /^\/network\/checks\//,
    /^\/integrations\/[^/]+\/test$/,
    /^\/alerts\/rules\/dry-run$/,
    // An SSO provider probe validates configuration; it writes no provider row.
    /^\/identity-sso\/providers\/probe$/,
    /^\/integrations\/push\/test$/,
    // A restore plan resolves a timestamp without changing anything; a provider
    // key preview and a saved-provider probe are reads disguised as POSTs.
    /^\/databases\/[^/]+\/pitr\/restore\/plan$/,
    /^\/secrets-providers\/[^/]+\/keys$/,
    /^\/secrets-providers\/[^/]+\/test$/,
    /^\/groups\/tree$/,
    // A terminal session is high-frequency input, not a platform mutation.
    /^\/containers\/terminal\//,
    // Per-user inbox bookkeeping (seen/snooze/dismiss) and incident notes.
    /^\/inbox\/(seen|snooze|dismiss)$/,
    /^\/inbox\/incidents\//,
    // Public onboarding: the recipient has no account yet and no privileged mutation is made.
    /^\/access\/invitations\/accept$/,
    // H10 F2: public reviewer-token session is a POST credential read.
    /^\/access\/reviewer-access\/session$/,
]

/**
 * The paths whose controller writes the audit row itself, because the subject is only in the
 * validated body (the variable key, the service a release targets). The central interceptor must
 * not write a second row for the same request.
 */
export function isExplicitlyRecorded(method: string, path: string): boolean {
    const normalized = normalizeAuditPath(path)
    const upper = method.toUpperCase()
    if (upper === 'POST' && normalized === '/releases') return true
    if (
        (upper === 'POST' || upper === 'PATCH' || upper === 'DELETE') &&
        /^\/services\/[^/]+\/environments\/[^/]+\/variables(?:\/[^/]+)?$/.test(
            normalized
        )
    ) {
        return true
    }
    // Retention and legal holds write their own named events (with the reason and
    // the counts the generic interceptor cannot see). One request, one row.
    if (upper === 'PUT' && normalized === '/audit/retention') return true
    if (
        upper === 'POST' &&
        (normalized === '/audit/retention/enforce' ||
            normalized === '/audit/retention/enforce-all' ||
            normalized === '/audit/holds' ||
            normalized === '/audit/evidence' ||
            normalized === '/audit/dsar/export' ||
            normalized === '/audit/dsar/erasure' ||
            /^\/audit\/holds\/[^/]+\/(?:approve|reject|release)$/.test(
                normalized
            ))
    ) {
        return true
    }
    if (upper === 'POST' && normalized === '/notifications/digests/flush')
        return true
    // The runbook and secret-rotation services write their own named events
    // (ids/names/statuses only, never action config, credentials or targetRef).
    if (upper === 'POST' && normalized === '/runbooks') return true
    if (
        (upper === 'PATCH' || upper === 'DELETE') &&
        /^\/runbooks\/[^/]+$/.test(normalized)
    )
        return true
    if (upper === 'PUT' && /^\/runbooks\/[^/]+\/actions$/.test(normalized))
        return true
    if (upper === 'POST' && /^\/runbooks\/[^/]+\/run$/.test(normalized))
        return true
    if (
        upper === 'POST' &&
        /^\/runbooks\/[^/]+\/runs\/[^/]+\/(?:approve|reject|cancel)$/.test(
            normalized
        )
    )
        return true
    if (
        (upper === 'POST' || upper === 'PATCH' || upper === 'DELETE') &&
        normalized.startsWith('/secret-rotation/')
    ) {
        return true
    }
    if (upper === 'POST' && /^\/flags\/[^/]+\/schedules$/.test(normalized))
        return true
    if (
        upper === 'POST' &&
        /^\/flags\/schedules\/[^/]+\/(?:approve|reject|cancel)$/.test(
            normalized
        )
    )
        return true
    if (upper === 'POST' && normalized === '/flags/delegations') return true
    if (upper === 'DELETE' && /^\/flags\/delegations\/[^/]+$/.test(normalized))
        return true
    if (
        (upper === 'POST' || upper === 'PATCH' || upper === 'DELETE') &&
        /^\/audit-stream\/sinks(?:\/[^/]+(?:\/(?:enable|disable|test|rotate-credential))?)?$/.test(
            normalized
        )
    )
        return true
    if (upper === 'PUT' && normalized === '/access/review-reminder-settings')
        return true
    if (
        upper === 'POST' &&
        /^\/access\/review\/[^/]+\/assignments$/.test(normalized)
    )
        return true
    if (
        upper === 'POST' &&
        /^\/access\/review\/[^/]+\/assignments\/[^/]+\/revoke$/.test(normalized)
    )
        return true
    if (
        upper === 'POST' &&
        /^\/access\/reviewer-access\/campaigns\/[^/]+\/items\/[^/]+\/decision$/.test(
            normalized
        )
    )
        return true
    if (
        upper === 'POST' &&
        /^\/status-page\/admin\/subscribers\/[^/]+\/(?:verify|remove|resend|suppress|unsuppress)$/.test(
            normalized
        )
    )
        return true
    if (
        upper === 'POST' &&
        (normalized === '/status-domains/add' ||
            /^\/status-domains\/[^/]+\/(?:verify|certificate\/request|certificate\/install)$/.test(
                normalized
            ))
    )
        return true
    if (upper === 'DELETE' && /^\/status-domains\/[^/]+$/.test(normalized))
        return true
    if (
        (upper === 'POST' || upper === 'PATCH' || upper === 'DELETE') &&
        normalized.startsWith('/inbound-webhooks')
    )
        return true
    return false
}

function ignored(method: string, path: string): boolean {
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS')
        return true
    return IGNORED.some((pattern) => pattern.test(path))
}

function matches(rule: Rule, method: string): boolean {
    return Array.isArray(rule.method)
        ? rule.method.includes(method)
        : rule.method === method
}

const RESOURCE_TYPES: Readonly<Record<string, string>> = {
    access: 'access',
    audit: 'audit',
    containers: 'container',
    fleet: 'node',
    groups: 'group',
    inbox: 'inbox',
    ingress: 'ingress',
    integrations: 'integration',
    network: 'network',
    projects: 'project',
    registries: 'registry',
    releases: 'deployment',
    services: 'service',
    settings: 'settings',
    setup: 'installation',
    templates: 'template',
    uploads: 'upload',
    usage: 'usage',
}

function resourceTypeOf(path: string): string {
    const segment = path.split('/').find(Boolean) ?? 'platform'
    return RESOURCE_TYPES[segment] ?? segment
}

/**
 * The safe event draft for one request, or `null` when it is not a mutation the log records.
 *
 * `result` is the handler's JSON body when there is one; only concrete ids are read from it. A
 * `StreamableFile`/stream is not an object whose fields mean anything here, so it contributes no
 * id rather than a guessed one.
 */
export function mapAuditRequest(
    facts: PlatformAuditRequestFacts
): PlatformAuditDraft | null {
    const method = facts.method.toUpperCase()
    if (!MUTATING.has(method)) return null
    if (!Number.isInteger(facts.status) || facts.status < 100) return null
    const path = normalizeAuditPath(facts.path)
    if (ignored(method, path)) return null
    if (isExplicitlyRecorded(method, path)) return null

    for (const rule of RULES) {
        if (!matches(rule, method)) continue
        const match = rule.pattern.exec(path)
        if (match === null) continue
        const groups = (match.groups ?? {}) as Record<
            string,
            string | undefined
        >
        const ids = rule.ids?.(groups, facts.result) ?? {}
        return {
            action: rule.action,
            resourceType: rule.resourceType,
            resourceId: ids.resourceId ?? group(groups, 'id'),
            projectId: ids.projectId ?? group(groups, 'projectId'),
            serviceId: ids.serviceId ?? group(groups, 'serviceId'),
            summary: rule.summary,
        }
    }

    const resourceType = resourceTypeOf(path)
    const params = facts.params ?? {}
    const firstParam = Object.values(params).find(
        (value): value is string =>
            typeof value === 'string' && value.length > 0
    )
    return {
        action: `${resourceType}.mutation`,
        resourceType,
        resourceId: idFromResult(facts.result) ?? firstParam ?? null,
        projectId:
            typeof params.projectId === 'string' ? params.projectId : null,
        serviceId:
            typeof params.serviceId === 'string' ? params.serviceId : null,
        summary: `A ${method} request changed a ${resourceType.replaceAll('_', ' ')}`,
    }
}
