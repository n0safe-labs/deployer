import type {
    BffConfigRepoApplyResult,
    BffConfigRepoConnection,
    BffConfigRepoConnections,
    BffConfigRepoConnectionConnect,
    BffConfigRepoDrift,
    BffConfigRepoHistory,
    BffConfigRepoPlan,
    BffConfigRepoPublishPreview,
    BffConfigRepoPublishResult,
    BffConfigRepoRollbackResult,
    BffConfigRepoStatus,
    BffConfigRepoSyncResult,
} from '@deployer/bff-contracts/modules/config-repo/config-repo'

/**
 * Pure model and copy for Settings → Config repo (H07 feature 1).
 *
 * The screen never displays a token, resolved config or secret value. Drift and
 * plan views carry field/entity names, counts and hashes only; a failed read is
 * shown as a typed refusal, never as a clean result. Copy lives here so the TSX
 * literal scan sees variables only.
 */

export const CONFIG_REPO_COPY = {
    pageTitle: 'Configuration repository',
    pageDescription:
        'The git-backed source of truth for platform configuration. Connect a tenant repository, review drift and plans, apply approved commits, and publish files explicitly.',
    loadingLabel: 'Loading configuration repository settings',
    errorArea: 'config repository settings',
    refresh: 'Refresh',
    notClean: 'Not verified: the last request did not answer.',
    loading: 'Loading…',
    none: '—',
    yes: 'Yes',
    no: 'No',

    connectionsTitle: 'Connections',
    connectionsDescription:
        'Tenant-scoped repository connections. The access token is write-only and never displayed; connecting proves the remote with a real git operation.',
    connectionsEmpty: 'No connection is configured for this organization.',
    connectionsReadRefused: 'The connection list could not be read',
    connectionColumnName: 'Connection',
    connectionColumnProvider: 'Provider',
    connectionColumnRemote: 'Remote',
    connectionColumnBranch: 'Branch',
    connectionColumnToken: 'Token',
    connectionTokenStored: 'stored (write-only)',
    connectionTokenNotStored: 'not stored',
    connectTitle: 'Connect repository',
    connectNameLabel: 'Name',
    connectNamePlaceholder: 'platform',
    connectProviderLabel: 'Provider',
    connectProviderAuto: 'Auto-detect from URL',
    connectRemoteLabel: 'Remote URL',
    connectRemotePlaceholder: 'https://github.com/acme/config.git',
    connectRemoteHint:
        'Credential-free URL. Do not embed a username/password; use the token field or ambient git credentials.',
    connectBranchLabel: 'Branch',
    connectBranchPlaceholder: 'main',
    connectTokenLabel: 'Access token',
    connectTokenPlaceholder: 'Write-only token (leave empty for public/SSH)',
    connectTokenHint:
        'Stored encrypted and never returned. Leave empty to rely on SSH keys or a git credential helper on the server.',
    connectSubmit: 'Connect repository',
    connectRefused: 'Could not connect the repository',
    disconnectAction: 'Disconnect',
    disconnectTitle: 'Disconnect this repository?',
    disconnectConsequence:
        'Operations fall back to the environment repository (if configured). The config revision ledger is kept.',
    disconnectConfirm: 'Disconnect',
    disconnectRefused: 'Could not disconnect the repository',

    statusTitle: 'Repository status',
    statusDescription:
        'Current HEAD, redacted remote, dirty state, trust policy and ledger count.',
    statusNoCommits: 'The repository has no commits yet.',
    statusDirty: 'Working tree is dirty.',
    statusClean: 'Working tree is clean.',
    statusTrusted: 'HEAD is trusted.',
    statusUntrusted:
        'HEAD is not trusted; apply is refused until a trusted commit is checked out.',
    statusHeadLabel: 'HEAD',
    statusSubjectLabel: 'Subject',
    statusRemoteLabel: 'Remote',
    statusBranchLabel: 'Policy',
    statusDirtyLabel: 'Dirty',
    statusTrustLabel: 'Trust',
    statusRevisionLabel: 'Revisions',
    statusPolicyLabel: 'Trusted signers / authors / allow untrusted',
    statusReadRefused: 'The status could not be read',
    statusNoHead: 'no commit',

    driftTitle: 'Drift',
    driftDescription:
        'Compares the last applied commit with live state. Field names only; resolved config and secret values are never shown.',
    driftAction: 'Check drift',
    driftDriftedHeadline: 'Live state has drifted from the applied commit.',
    driftCleanHeadline: 'Live state matches the applied commit.',
    driftUnverifiedHeadline: 'Drift was not verified.',
    driftRefused: 'The drift check did not complete',
    driftNoProjects: 'No projects in the drift report.',
    driftUnmanaged: 'Unmanaged resources (reported, never deleted)',
    driftChanges: 'changes',
    driftCommit: 'Commit',
    driftPlanHash: 'Plan hash',
    driftProject: 'Project',

    planTitle: 'Plan and apply',
    planDescription:
        'Plan a commit without effects; apply requires the exact plan hash and a trusted HEAD.',
    planCommitLabel: 'Commit (optional, defaults to HEAD)',
    planCommitPlaceholder: '40-character commit sha',
    planAction: 'Plan',
    planRefused: 'The plan could not be computed',
    planHeadline: 'Plan summary',
    planHashLabel: 'Plan hash',
    planTrustLabel: 'Trust',
    planSummaryLabel: 'Changes',
    planCanApply: 'Plan has no validation errors.',
    planHasErrors: 'Plan has validation errors and cannot be applied.',
    planNoProjects: 'No projects in the plan.',
    planApplyTitle: 'Apply this plan',
    planApplyLabel: 'Type the full plan hash to confirm',
    planApplyPlaceholder: 'exact plan hash',
    planApplyAction: 'Apply plan',
    planApplyRefused: 'The apply was refused',
    planApplySuccess: 'Applied',
    planApplyIdempotent: 'Already applied (idempotent replay)',
    planExpectedHashMismatch: 'Type the exact plan hash shown above.',
    planErrorsLabel: 'Errors',
    planChangesLabel: 'Changes (field names only)',

    rollbackTitle: 'Rollback',
    rollbackDescription:
        'Re-apply a prior applied commit. Git history is never rewritten.',
    rollbackTargetLabel: 'Target commit',
    rollbackTargetPlaceholder: 'applied commit sha',
    rollbackPlanHashLabel: 'Expected rollback plan hash (optional)',
    rollbackPlanHashPlaceholder: 'leave empty unless you have a plan hash',
    rollbackConfirmLabel: 'Type the target commit to confirm',
    rollbackConfirmPlaceholder: 'exact target commit',
    rollbackAction: 'Roll back',
    rollbackRefused: 'The rollback was refused',
    rollbackConfirmMismatch: 'Type the exact target commit shown above.',
    rollbackSuccess: 'Rolled back',

    publishTitle: 'Publish files',
    publishDescription:
        'Preview and explicitly commit YAML drafts. Push updates the branch; pull-request pushes a branch and opens a PR when a provider token exists, otherwise it returns the honest compare URL.',
    publishPathLabel: 'Repository path',
    publishPathPlaceholder: 'projects/acme/project.yaml',
    publishContentLabel: 'Document content',
    publishContentPlaceholder: 'apiVersion: deployer/v1 …',
    publishModeLabel: 'Mode',
    publishModePush: 'Push to branch',
    publishModePullRequest: 'Pull request',
    publishMessageLabel: 'Commit message',
    publishMessagePlaceholder: 'Update config',
    publishBranchLabel: 'Branch (optional)',
    publishBranchPlaceholder: 'leave empty for default',
    publishPreviewAction: 'Preview publish',
    publishPreviewRefused: 'The publish preview was refused',
    publishPreviewHeadline: 'Publish preview',
    publishPreviewHashLabel: 'Preview hash',
    publishBaseCommitLabel: 'Base commit',
    publishFileDiffLabel: 'Files',
    publishBlockersLabel: 'Blockers',
    publishCanPublish: 'The preview can be published.',
    publishBlocked: 'The preview is blocked until the blockers are resolved.',
    publishConfirmHashLabel: 'Type the full preview hash to confirm',
    publishConfirmHashPlaceholder: 'exact preview hash',
    publishConfirmBaseLabel: 'Type the base commit to confirm',
    publishConfirmBasePlaceholder:
        'exact base commit or leave empty for an empty repo',
    publishAction: 'Publish approved files',
    publishRefused: 'The publish was refused',
    publishConfirmMismatch:
        'Type the exact preview hash and base commit shown above.',
    publishSuccess: 'Published',
    publishPushedLabel: 'Pushed',
    publishCommitLabel: 'Commit',
    publishBranchResultLabel: 'Branch',
    publishPrCreated: 'Pull/merge request created',
    publishPrNotCreated: 'No pull request created by the provider API',
    publishCompareLabel: 'Compare URL',
    publishPullRequestLabel: 'Pull/merge request URL',
    publishDegradedCompare:
        'No provider token was used (or the remote is not a supported provider), so no PR exists yet. Open the compare URL to create it manually.',
    publishDegradedNoCompare:
        'No provider token was used and this remote has no compare URL; push succeeded but no PR was created.',

    historyTitle: 'Revision ledger',
    historyDescription:
        'Applied and rolled-back commits recorded by this platform.',
    historyEmpty: 'No config revisions have been recorded.',
    historyRefused: 'The revision ledger could not be read',
    historyOperationLabel: 'Operation',
    historyCommitLabel: 'Commit',
    historyAuthorLabel: 'Applied by',
    historyPlanHashLabel: 'Plan hash',

    managedTitle: 'Managed fields',
    managedDescription:
        'Fields the applied repository files own; dashboard writes to these are locked.',
    managedAction: 'Read managed fields',
    managedEmpty: 'No managed fields are recorded.',
    managedRefused: 'Managed fields could not be read',
    managedResourceLabel: 'Resource',
    managedFieldsLabel: 'Fields',

    syncTitle: 'Sync from remote',
    syncDescription:
        'Fast-forward the local repository from its remote after verifying the incoming commit trust.',
    syncAction: 'Sync now',
    syncRefused: 'The sync was refused',
    syncUpdated: 'Updated from remote.',
    syncUnchanged: 'Already up to date with remote.',

    stalePlanTitle: 'Plan is stale',
    stalePlanMessage:
        'The plan or preview changed since it was approved; request a fresh plan/preview and approve the new hash.',
    forbiddenTitle: 'Not allowed',
    forbiddenFallback:
        'Your role cannot perform this configuration repository action.',
    unavailableTitle: 'Repository unavailable',
    unavailableFallback:
        'The repository provider could not be reached or authenticated.',
    validationTitle: 'Refused',
    unknownErrorTitle: 'Request failed',
    unknownErrorFallback: 'The API refused the request.',
    copyTruncated: '…',
} as const

export const CONFIG_REPO_PROVIDER_OPTIONS: readonly {
    readonly value: string
    readonly label: string
}[] = [
    { value: 'github', label: 'GitHub' },
    { value: 'gitlab', label: 'GitLab' },
    { value: 'bitbucket', label: 'Bitbucket' },
    { value: 'gitea', label: 'Gitea' },
    { value: 'generic', label: 'Generic git' },
]

export const CONFIG_REPO_PUBLISH_MODE_OPTIONS: readonly {
    readonly value: 'push' | 'pull-request'
    readonly label: string
}[] = [
    { value: 'push', label: CONFIG_REPO_COPY.publishModePush },
    { value: 'pull-request', label: CONFIG_REPO_COPY.publishModePullRequest },
]

export type ConfigRepoConnectionForm = {
    readonly name: string
    readonly provider: string
    readonly remoteUrl: string
    readonly branch: string
    readonly accessToken: string
}

export type ConfigRepoPublishForm = {
    readonly path: string
    readonly content: string
    readonly mode: 'push' | 'pull-request'
    readonly branch: string
    readonly message: string
}

export function configRepoProviderLabel(provider: string): string {
    return (
        CONFIG_REPO_PROVIDER_OPTIONS.find((option) => option.value === provider)
            ?.label ?? provider
    )
}

/** Strip credentials from a remote URL before rendering it. */
export function redactRemoteUrl(url: string | null): string | null {
    if (url === null) return null
    const trimmed = url.trim()
    if (trimmed === '') return trimmed
    if (/^[^/@\s]+@[^:/\s]+:.+/.test(trimmed) && !trimmed.includes('://')) {
        return trimmed
    }
    try {
        const parsed = new URL(trimmed)
        if (
            parsed.protocol === 'http:' ||
            parsed.protocol === 'https:' ||
            parsed.protocol === 'ssh:' ||
            parsed.protocol === 'git:'
        ) {
            parsed.username = ''
            parsed.password = ''
        }
        return parsed.toString()
    } catch {
        return trimmed.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1')
    }
}

export function connectionFormToInput(
    form: ConfigRepoConnectionForm
): BffConfigRepoConnectionConnect {
    const provider = form.provider.trim()
    const branch = form.branch.trim()
    const token = form.accessToken.trim()
    return {
        name: form.name.trim(),
        remoteUrl: form.remoteUrl.trim(),
        ...(provider === '' ? {} : { provider: provider as never }),
        branch: branch === '' ? 'main' : branch,
        ...(token === '' ? {} : { accessToken: token }),
    }
}

export function connectionView(connection: BffConfigRepoConnection) {
    return {
        id: connection.id,
        name: connection.name,
        providerLabel: configRepoProviderLabel(connection.provider),
        remoteUrl: redactRemoteUrl(connection.remoteUrl) ?? '',
        branch: connection.branch,
        tokenLabel: connection.hasAccessToken
            ? CONFIG_REPO_COPY.connectionTokenStored
            : CONFIG_REPO_COPY.connectionTokenNotStored,
        activeLabel: connection.isActive
            ? CONFIG_REPO_COPY.yes
            : CONFIG_REPO_COPY.no,
    }
}

export function connectionsView(
    connections: BffConfigRepoConnections | undefined
): readonly ReturnType<typeof connectionView>[] {
    return (connections?.connections ?? []).map(connectionView)
}

export function statusViewModel(status: BffConfigRepoStatus) {
    const head = status.head
    const trust = head?.trust ?? null
    const headline =
        head === null
            ? CONFIG_REPO_COPY.statusNoCommits
            : trust?.status === 'trusted'
              ? CONFIG_REPO_COPY.statusTrusted
              : CONFIG_REPO_COPY.statusUntrusted
    const dirtyLabel = status.dirty
        ? CONFIG_REPO_COPY.statusDirty
        : CONFIG_REPO_COPY.statusClean
    const trustLabel =
        trust === null
            ? CONFIG_REPO_COPY.statusNoHead
            : trust.status === 'trusted'
              ? `${trust.via ?? CONFIG_REPO_COPY.none}${trust.signerFingerprint === null ? '' : ` · ${trust.signerFingerprint}`}`
              : CONFIG_REPO_COPY.statusUntrusted
    return {
        headline,
        dirty: status.dirty,
        dirtyLabel,
        headSha: head?.sha ?? CONFIG_REPO_COPY.none,
        subject: head?.subject ?? CONFIG_REPO_COPY.none,
        author:
            head === null
                ? CONFIG_REPO_COPY.none
                : `${head.authorName} <${head.authorEmail}>`,
        authoredAt: head?.authoredAt ?? CONFIG_REPO_COPY.none,
        remoteUrl: redactRemoteUrl(status.remoteUrl) ?? CONFIG_REPO_COPY.none,
        branch: status.branch,
        trustLabel,
        untrusted: trust === null || trust.status !== 'trusted',
        policySummary: `${status.policy.trustedSigners.length} / ${status.policy.trustedAuthors.length} / ${String(status.policy.allowUntrusted)}`,
        revisionCount: status.revisionCount,
    }
}

export function driftViewModel(drift: BffConfigRepoDrift) {
    const projects = drift.projects.map((project) => ({
        project: project.project,
        managed: project.managed,
        changes: project.changes.map((change) => ({
            entity: change.entity,
            name: change.name,
            action: change.action,
            fieldsLabel: change.fields.join(', '),
        })),
    }))
    const unmanaged = [
        ...drift.unmanaged.projects.map((name) => ({ kind: 'project', name })),
        ...drift.unmanaged.services.map((entry) => ({
            kind: 'service',
            name: `${entry.project}/${entry.name}`,
        })),
        ...drift.unmanaged.environments.map((entry) => ({
            kind: 'environment',
            name: `${entry.project}/${entry.name}`,
        })),
    ]
    return {
        headline: drift.drifted
            ? CONFIG_REPO_COPY.driftDriftedHeadline
            : CONFIG_REPO_COPY.driftCleanHeadline,
        drifted: drift.drifted,
        commit: drift.commit,
        planHash: drift.planHash,
        projects,
        unmanaged,
        changeCount: projects.reduce(
            (total, project) => total + project.changes.length,
            0
        ),
        hasUnmanaged: unmanaged.length > 0,
    }
}

export function planViewModel(plan: BffConfigRepoPlan) {
    return {
        headline: CONFIG_REPO_COPY.planHeadline,
        commit: plan.commit,
        planHash: plan.planHash,
        trustLabel:
            plan.trust.status === 'trusted'
                ? CONFIG_REPO_COPY.statusTrusted
                : CONFIG_REPO_COPY.statusUntrusted,
        canApply: plan.errors.length === 0,
        errorsLabel: plan.errors
            .map((issue) => `${issue.file}: ${issue.message}`)
            .join(' · '),
        summaryLine: `${String(plan.summary.create)} create · ${String(plan.summary.update)} update · ${String(plan.summary.unchanged)} unchanged · ${String(plan.summary.errors)} errors`,
        organization: plan.organization ?? CONFIG_REPO_COPY.none,
        errors: plan.errors.map((issue) => ({
            file: issue.file,
            message: issue.message,
        })),
        projects: plan.projects.map((project) => ({
            project: project.project,
            noop: project.noop,
            planHash: project.planHash,
            summaryLine: `${String(project.summary.create)} create · ${String(project.summary.update)} update · ${String(project.summary.unchanged)} unchanged · ${String(project.summary.errors)} errors`,
            changes: project.changes.map((change) => ({
                entity: change.entity,
                name: change.name,
                action: change.action,
                fieldsLabel: change.fields
                    .map((field) => field.field)
                    .join(', '),
            })),
            issueCount: project.issues.length,
        })),
    }
}

export function applyConfirmationProblem(
    plan: BffConfigRepoPlan | null,
    typedPlanHash: string
): string | null {
    if (plan === null) return CONFIG_REPO_COPY.planExpectedHashMismatch
    if (plan.errors.length > 0) return CONFIG_REPO_COPY.planHasErrors
    if (typedPlanHash.trim() === '' || typedPlanHash.trim() !== plan.planHash) {
        return CONFIG_REPO_COPY.planExpectedHashMismatch
    }
    return null
}

export function applyResultViewModel(result: BffConfigRepoApplyResult) {
    return {
        applied: result.applied,
        headline: result.applied
            ? CONFIG_REPO_COPY.planApplySuccess
            : CONFIG_REPO_COPY.planApplyIdempotent,
        commit: result.commit,
        planHash: result.planHash,
        revisionId: result.revisionId ?? CONFIG_REPO_COPY.none,
        appliedAt: result.appliedAt ?? CONFIG_REPO_COPY.none,
        projects: result.projects.map((project) => ({
            project: project.project,
            applied: project.applied
                .map((entry) => `${entry.action} ${entry.entity}/${entry.name}`)
                .join(', '),
            skipped: project.skipped
                .map((entry) => `${entry.name}: ${entry.reason}`)
                .join(', '),
        })),
    }
}

export function rollbackConfirmationProblem(
    targetCommit: string,
    typedTarget: string
): string | null {
    const target = targetCommit.trim()
    if (target === '' || typedTarget.trim() !== target) {
        return CONFIG_REPO_COPY.rollbackConfirmMismatch
    }
    return null
}

export function rollbackResultViewModel(result: BffConfigRepoRollbackResult) {
    return {
        rolledBackTo: result.rolledBackTo,
        commit: result.commit,
        planHash: result.planHash,
        revisionId: result.revisionId ?? CONFIG_REPO_COPY.none,
        appliedAt: result.appliedAt ?? CONFIG_REPO_COPY.none,
    }
}

export function publishFormToDraft(
    form: Pick<ConfigRepoPublishForm, 'path' | 'content'>
): { readonly path: string; readonly content: string } | null {
    const path = form.path.trim()
    if (path === '' || form.content.trim() === '') return null
    return { path, content: form.content }
}

export function publishPreviewViewModel(preview: BffConfigRepoPublishPreview) {
    return {
        headline: CONFIG_REPO_COPY.publishPreviewHeadline,
        previewHash: preview.previewHash,
        baseCommit: preview.baseCommit ?? '',
        branch: preview.branch,
        mode: preview.mode,
        modeLabel:
            preview.mode === 'push'
                ? CONFIG_REPO_COPY.publishModePush
                : CONFIG_REPO_COPY.publishModePullRequest,
        dirty: preview.dirty,
        canPublish: preview.canPublish && preview.blockers.length === 0,
        blockers: preview.blockers,
        files: preview.files.map((file) => file.path),
        fileDiff: preview.fileDiff.map((entry) => ({
            path: entry.path,
            status: entry.status,
        })),
    }
}

export function publishConfirmationProblem(
    preview: BffConfigRepoPublishPreview | null,
    typedPreviewHash: string,
    typedBaseCommit: string
): string | null {
    if (preview === null) return CONFIG_REPO_COPY.publishConfirmMismatch
    if (!preview.canPublish || preview.blockers.length > 0) {
        return CONFIG_REPO_COPY.publishBlocked
    }
    const expectedBase = preview.baseCommit ?? ''
    if (typedPreviewHash.trim() !== preview.previewHash) {
        return CONFIG_REPO_COPY.publishConfirmMismatch
    }
    if (typedBaseCommit.trim() !== expectedBase) {
        return CONFIG_REPO_COPY.publishConfirmMismatch
    }
    return null
}

export function publishResultViewModel(result: BffConfigRepoPublishResult) {
    const degraded =
        result.mode === 'pull-request' && !result.pullRequestCreated
    const compareUrl = redactRemoteUrl(result.compareUrl)
    const pullRequestUrl = redactRemoteUrl(result.pullRequestUrl)
    return {
        headline: CONFIG_REPO_COPY.publishSuccess,
        modeLabel:
            result.mode === 'push'
                ? CONFIG_REPO_COPY.publishModePush
                : CONFIG_REPO_COPY.publishModePullRequest,
        commit: result.commit,
        branch: result.branch,
        pushed: result.pushed,
        pushedLabel: result.pushed ? CONFIG_REPO_COPY.yes : CONFIG_REPO_COPY.no,
        pullRequestCreated: result.pullRequestCreated,
        pullRequestLabel: result.pullRequestCreated
            ? CONFIG_REPO_COPY.publishPrCreated
            : CONFIG_REPO_COPY.publishPrNotCreated,
        pullRequestUrl,
        compareUrl,
        degraded,
        degradedMessage: !degraded
            ? null
            : compareUrl !== null
              ? CONFIG_REPO_COPY.publishDegradedCompare
              : CONFIG_REPO_COPY.publishDegradedNoCompare,
        previewHash: result.previewHash,
        publishedAt: result.publishedAt,
    }
}

export type ConfigRepoErrorKind =
    | 'stalePlan'
    | 'forbidden'
    | 'unavailable'
    | 'notFound'
    | 'validation'
    | 'conflict'
    | 'unknown'

function fieldOf(value: unknown, key: string): unknown {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)[key]
        : undefined
}

export function classifyConfigRepoError(error: unknown): {
    readonly kind: ConfigRepoErrorKind
    readonly code: string | null
    readonly message: string
} {
    const codeValue = fieldOf(error, 'code')
    const statusValue = fieldOf(error, 'status')
    const code = typeof codeValue === 'string' ? codeValue : null
    const status = typeof statusValue === 'number' ? statusValue : null
    const rawMessage =
        error instanceof Error
            ? error.message
            : typeof fieldOf(error, 'message') === 'string'
              ? (fieldOf(error, 'message') as string)
              : typeof fieldOf(error, 'reason') === 'string'
                ? (fieldOf(error, 'reason') as string)
                : ''
    const message = rawMessage.trim()
    const looksStale =
        /(plan|preview).*(changed|stale|moved)|re-plan|re-plan and re-approve|repository moved|preview the change again|does not match/i.test(
            message
        )
    if (code === 'CONFLICT' || status === 409) {
        return {
            kind: looksStale ? 'stalePlan' : 'conflict',
            code,
            message: looksStale
                ? message === ''
                    ? CONFIG_REPO_COPY.stalePlanMessage
                    : message
                : message === ''
                  ? CONFIG_REPO_COPY.unknownErrorFallback
                  : message,
        }
    }
    if (code === 'FORBIDDEN' || status === 403) {
        return {
            kind: 'forbidden',
            code,
            message:
                message === '' ? CONFIG_REPO_COPY.forbiddenFallback : message,
        }
    }
    if (code === 'BAD_GATEWAY' || status === 502) {
        return {
            kind: 'unavailable',
            code,
            message:
                message === '' ? CONFIG_REPO_COPY.unavailableFallback : message,
        }
    }
    if (code === 'NOT_FOUND' || status === 404) {
        return {
            kind: 'notFound',
            code,
            message:
                message === ''
                    ? CONFIG_REPO_COPY.unknownErrorFallback
                    : message,
        }
    }
    if (code === 'BAD_REQUEST' || status === 400) {
        return {
            kind: 'validation',
            code,
            message:
                message === ''
                    ? CONFIG_REPO_COPY.unknownErrorFallback
                    : message,
        }
    }
    return {
        kind: 'unknown',
        code,
        message:
            message === '' ? CONFIG_REPO_COPY.unknownErrorFallback : message,
    }
}

export function isStaleConfigRepoConflict(error: unknown): boolean {
    return classifyConfigRepoError(error).kind === 'stalePlan'
}

export function errorTitle(error: unknown): string {
    switch (classifyConfigRepoError(error).kind) {
        case 'stalePlan':
            return CONFIG_REPO_COPY.stalePlanTitle
        case 'forbidden':
            return CONFIG_REPO_COPY.forbiddenTitle
        case 'unavailable':
            return CONFIG_REPO_COPY.unavailableTitle
        case 'validation':
            return CONFIG_REPO_COPY.validationTitle
        default:
            return CONFIG_REPO_COPY.unknownErrorTitle
    }
}

export function historyViewModel(history: BffConfigRepoHistory | undefined) {
    return (history?.revisions ?? []).map((revision) => ({
        id: revision.id,
        commit: revision.commit,
        operation: revision.operation,
        author: revision.authorName || revision.authorEmail,
        appliedAt: revision.appliedAt,
        appliedBy: revision.appliedBy ?? CONFIG_REPO_COPY.none,
        expectedPlanHash: revision.expectedPlanHash,
        actualPlanHash: revision.actualPlanHash,
    }))
}

export function syncViewModel(result: BffConfigRepoSyncResult) {
    return {
        headline: result.updated
            ? CONFIG_REPO_COPY.syncUpdated
            : CONFIG_REPO_COPY.syncUnchanged,
        updated: result.updated,
        from: result.from ?? CONFIG_REPO_COPY.none,
        to: result.to ?? CONFIG_REPO_COPY.none,
        remoteUrl: redactRemoteUrl(result.remoteUrl) ?? CONFIG_REPO_COPY.none,
    }
}

export function managedViewModel(
    managed:
        | {
              readonly resources: readonly {
                  readonly resource: string
                  readonly name: string
                  readonly project: string | null
                  readonly fields: readonly string[]
              }[]
          }
        | undefined
) {
    return (managed?.resources ?? []).map((resource) => ({
        resource: resource.resource,
        name: resource.name,
        project: resource.project ?? CONFIG_REPO_COPY.none,
        fields: resource.fields.join(', '),
    }))
}
