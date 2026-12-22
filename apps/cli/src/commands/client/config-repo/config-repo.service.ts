import { readFile } from 'node:fs/promises'

import { Context, Effect } from 'effect'

import type {
    BffConfigRepoApplyResult,
    BffConfigRepoConnectionConnect,
    BffConfigRepoConnections,
    BffConfigRepoDrift,
    BffConfigRepoHistory,
    BffConfigRepoPlan,
    BffConfigRepoPublishPreview,
    BffConfigRepoPublishResult,
    BffConfigRepoRollbackResult,
    BffConfigRepoStatus,
    BffConfigRepoSyncResult,
} from '@deployer/bff-contracts/modules/config-repo/config-repo'

import { BffClient } from '../../../client/bff-client'
import { CliError } from '../../../runtime/output-errors/errors'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = BffClient | CredentialStore

export type ConfigRepoSyncOptions = {
    readonly branch?: string
}

export type ConfigRepoPublishOptions = {
    readonly file: string
    readonly path: string
    readonly mode: 'push' | 'pull-request'
    readonly message: string
    readonly branch?: string
    readonly yes: boolean
    readonly confirm: (label: string) => Promise<boolean>
}

export type ConfigRepoApplyOptions = {
    readonly commit: string
    readonly planHash: string
    readonly yes: boolean
    readonly confirm: (label: string) => Promise<boolean>
}

export type ConfigRepoRollbackOptions = {
    readonly toCommit: string
    readonly planHash?: string
    readonly yes: boolean
    readonly confirm: (label: string) => Promise<boolean>
}

export type ConfigRepoConnectOptions = {
    readonly name: string
    readonly remoteUrl: string
    readonly provider?: 'github' | 'gitlab' | 'bitbucket' | 'gitea' | 'generic'
    readonly branch?: string
    readonly accessToken?: string
}

export type ConfigRepoCommandServiceShape = {
    readonly status: () => Effect.Effect<
        CommandResult<BffConfigRepoStatus>,
        CommandError,
        Requirements
    >
    readonly connections: () => Effect.Effect<
        CommandResult<BffConfigRepoConnections>,
        CommandError,
        Requirements
    >
    readonly connect: (
        options: ConfigRepoConnectOptions
    ) => Effect.Effect<
        CommandResult<{ readonly connection: unknown }>,
        CommandError,
        Requirements
    >
    readonly disconnect: (
        connectionId: string,
        yes: boolean,
        confirm: (label: string) => Promise<boolean>
    ) => Effect.Effect<CommandResult, CommandError, Requirements>
    readonly pull: (
        options: ConfigRepoSyncOptions
    ) => Effect.Effect<
        CommandResult<BffConfigRepoSyncResult>,
        CommandError,
        Requirements
    >
    readonly plan: (input: {
        readonly commit?: string
    }) => Effect.Effect<
        CommandResult<BffConfigRepoPlan>,
        CommandError,
        Requirements
    >
    readonly drift: (input: {
        readonly commit?: string
    }) => Effect.Effect<
        CommandResult<BffConfigRepoDrift>,
        CommandError,
        Requirements
    >
    readonly apply: (
        options: ConfigRepoApplyOptions
    ) => Effect.Effect<
        CommandResult<BffConfigRepoApplyResult>,
        CommandError,
        Requirements
    >
    readonly rollback: (
        options: ConfigRepoRollbackOptions
    ) => Effect.Effect<
        CommandResult<BffConfigRepoRollbackResult>,
        CommandError,
        Requirements
    >
    readonly history: (
        limit: number
    ) => Effect.Effect<
        CommandResult<BffConfigRepoHistory>,
        CommandError,
        Requirements
    >
    readonly publish: (
        options: ConfigRepoPublishOptions
    ) => Effect.Effect<
        CommandResult<BffConfigRepoPublishResult>,
        CommandError,
        Requirements
    >
}

/** Strip any embedded credentials from a displayed URL (defence in depth). */
export function redactCliRemoteUrl(url: string | null): string | null {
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

function staleConflict(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        message?: unknown
        reason?: unknown
    }
    const code = typeof candidate.code === 'string' ? candidate.code : ''
    const status = typeof candidate.status === 'number' ? candidate.status : 0
    const message =
        typeof candidate.message === 'string'
            ? candidate.message
            : typeof candidate.reason === 'string'
              ? candidate.reason
              : ''
    if (code === 'CONFLICT' || status === 409) return true
    return /(plan|preview).*(changed|stale|moved)|re-plan|preview the change again|does not match/i.test(
        message
    )
}

function staleError(error: unknown, action: string): unknown {
    if (!staleConflict(error)) return error
    return new CliError({
        code: 'PLAN_STALE',
        exitCode: 1,
        reason: `the approved ${action} is stale: the plan, preview or repository head changed`,
        hint: 'Run the plan or publish preview again and approve the new hash.',
        cause: error,
    })
}

function renderStatus(status: BffConfigRepoStatus): string {
    const remote = redactCliRemoteUrl(status.remoteUrl) ?? '(none)'
    const head =
        status.head === null
            ? 'no commits yet'
            : `${status.head.sha} "${status.head.subject}" by ${status.head.authorName}`
    return [
        `HEAD: ${head}`,
        `Remote: ${remote}`,
        `Branch: ${status.branch}`,
        `Dirty: ${String(status.dirty)}`,
        `Trust: ${status.head?.trust.status ?? 'untrusted'}${status.head?.trust.via ? ` (${status.head.trust.via})` : ''}`,
        `Revisions: ${String(status.revisionCount)}`,
    ].join('\n')
}

function renderConnections(result: BffConfigRepoConnections): string {
    if (result.connections.length === 0) return 'No config repo connections.'
    return result.connections
        .map(
            (connection) =>
                `${connection.id}  ${connection.name}  ${connection.provider}  ${redactCliRemoteUrl(connection.remoteUrl) ?? ''}  branch=${connection.branch}  token=${connection.hasAccessToken ? 'stored (write-only)' : 'not stored'}`
        )
        .join('\n')
}

function renderPlan(plan: BffConfigRepoPlan): string {
    const lines = [
        `Plan ${plan.planHash} for commit ${plan.commit}`,
        `Trust: ${plan.trust.status}${plan.trust.via ? ` (${plan.trust.via})` : ''}`,
        `${String(plan.summary.create)} create, ${String(plan.summary.update)} update, ${String(plan.summary.unchanged)} unchanged, ${String(plan.summary.errors)} errors`,
    ]
    for (const project of plan.projects) {
        lines.push(
            `  project ${project.project} ${project.noop ? '(noop)' : ''} planHash=${project.planHash}`
        )
        for (const change of project.changes) {
            const fields = change.fields.map((field) => field.field)
            lines.push(
                `    ${change.action} ${change.entity} ${change.name}${fields.length > 0 ? ` (${fields.join(', ')})` : ''}`
            )
        }
    }
    for (const issue of plan.errors) {
        lines.push(`  error ${issue.file}: ${issue.message}`)
    }
    return lines.join('\n')
}

function renderDrift(drift: BffConfigRepoDrift): string {
    const lines = [
        drift.drifted
            ? `Drifted from commit ${drift.commit} (plan ${drift.planHash})`
            : `No drift reported from commit ${drift.commit} (plan ${drift.planHash})`,
    ]
    for (const project of drift.projects) {
        lines.push(
            `  project ${project.project} managed=${String(project.managed)}`
        )
        for (const change of project.changes) {
            lines.push(
                `    ${change.action} ${change.entity} ${change.name}${change.fields.length > 0 ? ` (${change.fields.join(', ')})` : ''}`
            )
        }
    }
    const unmanaged = [
        ...drift.unmanaged.projects.map((name) => `project ${name}`),
        ...drift.unmanaged.services.map(
            (entry) => `service ${entry.project}/${entry.name}`
        ),
        ...drift.unmanaged.environments.map(
            (entry) => `environment ${entry.project}/${entry.name}`
        ),
    ]
    if (unmanaged.length > 0) {
        lines.push('  unmanaged (reported, never deleted):')
        for (const entry of unmanaged) lines.push(`    ${entry}`)
    }
    return lines.join('\n')
}

function renderPreview(preview: BffConfigRepoPublishPreview): string {
    const lines = [
        `Publish preview ${preview.previewHash}`,
        `Mode: ${preview.mode}  Branch: ${preview.branch}  Base: ${preview.baseCommit ?? '(empty)'}`,
        `Can publish: ${String(preview.canPublish)}`,
    ]
    for (const file of preview.fileDiff) {
        lines.push(`  ${file.status} ${file.path}`)
    }
    for (const blocker of preview.blockers) {
        lines.push(`  blocker: ${blocker}`)
    }
    return lines.join('\n')
}

function renderPublishResult(result: BffConfigRepoPublishResult): string {
    const lines = [
        `Published ${result.mode} commit ${result.commit} on ${result.branch} (pushed=${String(result.pushed)})`,
    ]
    if (result.mode === 'pull-request') {
        if (result.pullRequestCreated && result.pullRequestUrl !== null) {
            lines.push(
                `Pull/merge request created: ${redactCliRemoteUrl(result.pullRequestUrl) ?? ''}`
            )
        } else {
            const compare = redactCliRemoteUrl(result.compareUrl)
            lines.push(
                compare === null
                    ? 'No provider token was used and this remote has no compare URL; no pull request was created.'
                    : `No provider token was used (or the remote is not supported), so no PR exists yet. Open the compare URL to create it manually: ${compare}`
            )
        }
    }
    return lines.join('\n')
}

function renderApply(result: BffConfigRepoApplyResult): string {
    return [
        result.applied
            ? `Applied commit ${result.commit} (plan ${result.planHash})`
            : `Already applied commit ${result.commit} (plan ${result.planHash})`,
        `Revision: ${result.revisionId ?? '(none)'}`,
    ].join('\n')
}

function renderRollback(result: BffConfigRepoRollbackResult): string {
    return `Rolled back to ${result.rolledBackTo}; new commit ${result.commit} (plan ${result.planHash})`
}

function renderSync(result: BffConfigRepoSyncResult): string {
    return [
        result.updated
            ? 'Updated from remote.'
            : 'Already up to date with remote.',
        `From: ${result.from ?? '(none)'}  To: ${result.to ?? '(none)'}`,
        `Remote: ${redactCliRemoteUrl(result.remoteUrl) ?? '(none)'}`,
    ].join('\n')
}

async function confirmWith(
    yes: boolean,
    label: string,
    confirm: (label: string) => Promise<boolean>,
    cancelCode: string
): Promise<boolean> {
    if (yes) return true
    const accepted = await confirm(label)
    if (!accepted) {
        throw new CliError({
            code: cancelCode,
            exitCode: 1,
            reason: 'cancelled',
            hint: 'Re-run with --yes to confirm explicitly.',
        })
    }
    return true
}

class ConfigRepoCommandServiceImpl implements ConfigRepoCommandServiceShape {
    status(): ReturnType<ConfigRepoCommandServiceShape['status']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.configRepo.status({})
            return { data: result, human: renderStatus(result) }
        }).pipe(Effect.withSpan('cli.config-repo.status'))
    }

    connections(): ReturnType<ConfigRepoCommandServiceShape['connections']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.configRepo.connections({})
            return { data: result, human: renderConnections(result) }
        }).pipe(Effect.withSpan('cli.config-repo.connections'))
    }

    connect(
        options: ConfigRepoConnectOptions
    ): ReturnType<ConfigRepoCommandServiceShape['connect']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const input: BffConfigRepoConnectionConnect = {
                name: options.name,
                remoteUrl: options.remoteUrl,
                ...(options.provider === undefined
                    ? {}
                    : { provider: options.provider }),
                ...(options.branch === undefined
                    ? {}
                    : { branch: options.branch }),
                ...(options.accessToken === undefined ||
                options.accessToken === ''
                    ? {}
                    : { accessToken: options.accessToken }),
            }
            const result = yield* client.configRepo.connect(input)
            const connection = result.connection
            return {
                data: result,
                human: `Connected ${connection.name} (${connection.id}) provider=${connection.provider} remote=${redactCliRemoteUrl(connection.remoteUrl) ?? ''} branch=${connection.branch} token=${connection.hasAccessToken ? 'stored (write-only)' : 'not stored'}`,
            }
        }).pipe(Effect.withSpan('cli.config-repo.connect'))
    }

    disconnect(
        connectionId: string,
        yes: boolean,
        confirm: (label: string) => Promise<boolean>
    ): ReturnType<ConfigRepoCommandServiceShape['disconnect']> {
        return Effect.gen(function* () {
            yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await confirmWith(
                        yes,
                        `Disconnect ${connectionId}? Existing revision history is kept. [y/N] `,
                        confirm,
                        'DISCONNECT_CANCELLED'
                    )
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) => error,
            })
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.configRepo.disconnect({
                connectionId,
            })
            return {
                data: result,
                human: `Disconnected ${result.connectionId}.`,
            }
        }).pipe(Effect.withSpan('cli.config-repo.disconnect'))
    }

    pull(
        options: ConfigRepoSyncOptions
    ): ReturnType<ConfigRepoCommandServiceShape['pull']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.configRepo.sync(
                options.branch === undefined ? {} : { branch: options.branch }
            )
            return { data: result, human: renderSync(result) }
        }).pipe(Effect.withSpan('cli.config-repo.pull'))
    }

    plan(input: {
        readonly commit?: string
    }): ReturnType<ConfigRepoCommandServiceShape['plan']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.configRepo.plan(
                input.commit === undefined ? {} : { commit: input.commit }
            )
            return { data: result, human: renderPlan(result) }
        }).pipe(Effect.withSpan('cli.config-repo.plan'))
    }

    drift(input: {
        readonly commit?: string
    }): ReturnType<ConfigRepoCommandServiceShape['drift']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.configRepo.drift(
                input.commit === undefined ? {} : { commit: input.commit }
            )
            return { data: result, human: renderDrift(result) }
        }).pipe(Effect.withSpan('cli.config-repo.drift'))
    }

    apply(
        options: ConfigRepoApplyOptions
    ): ReturnType<ConfigRepoCommandServiceShape['apply']> {
        return Effect.gen(function* () {
            yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await confirmWith(
                        options.yes,
                        `Apply commit ${options.commit} with plan ${options.planHash}? [y/N] `,
                        options.confirm,
                        'APPLY_CANCELLED'
                    )
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) => error,
            })
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.configRepo
                .apply({
                    commit: options.commit,
                    planHash: options.planHash,
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(staleError(error, 'apply'))
                    )
                )
            return { data: result, human: renderApply(result) }
        }).pipe(Effect.withSpan('cli.config-repo.apply'))
    }

    rollback(
        options: ConfigRepoRollbackOptions
    ): ReturnType<ConfigRepoCommandServiceShape['rollback']> {
        return Effect.gen(function* () {
            yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await confirmWith(
                        options.yes,
                        `Roll back to ${options.toCommit}${options.planHash === undefined ? '' : ` with plan ${options.planHash}`}? [y/N] `,
                        options.confirm,
                        'ROLLBACK_CANCELLED'
                    )
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) => error,
            })
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.configRepo
                .rollback({
                    toCommit: options.toCommit,
                    ...(options.planHash === undefined
                        ? {}
                        : { planHash: options.planHash }),
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(staleError(error, 'rollback'))
                    )
                )
            return { data: result, human: renderRollback(result) }
        }).pipe(Effect.withSpan('cli.config-repo.rollback'))
    }

    history(
        limit: number
    ): ReturnType<ConfigRepoCommandServiceShape['history']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.configRepo.history({ limit })
            const human =
                result.revisions.length === 0
                    ? 'No config revisions.'
                    : result.revisions
                          .map(
                              (revision) =>
                                  `${revision.operation} ${revision.commit} plan=${revision.actualPlanHash} by=${revision.appliedBy ?? '(unknown)'} at=${revision.appliedAt}`
                          )
                          .join('\n')
            return { data: result, human }
        }).pipe(Effect.withSpan('cli.config-repo.history'))
    }

    publish(
        options: ConfigRepoPublishOptions
    ): ReturnType<ConfigRepoCommandServiceShape['publish']> {
        return Effect.gen(function* () {
            const content = yield* Effect.tryPromise({
                try: (signal) =>
                    readFile(options.file, { encoding: 'utf8', signal }),
                catch: (error: unknown) =>
                    new CliError({
                        code: 'CONFIG_FILE',
                        exitCode: 1,
                        reason:
                            error instanceof Error
                                ? `could not read ${options.file}: ${error.message}`
                                : `could not read ${options.file}`,
                        cause: error,
                    }),
            })
            const path = options.path.trim()
            if (path === '' || content.trim() === '') {
                return yield* Effect.fail(
                    new CliError({
                        code: 'CONFIG_REPO_INVALID',
                        exitCode: 2,
                        reason: 'publish needs a non-empty repository path and file',
                        hint: 'Pass --path <projects/...> and a non-empty --file.',
                    })
                )
            }
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const files = [{ path, content }]
            const preview = yield* client.configRepo.publishPreview({
                files,
                mode: options.mode,
                message: options.message,
                ...(options.branch === undefined
                    ? {}
                    : { branch: options.branch }),
            })
            if (!preview.canPublish || preview.blockers.length > 0) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'PUBLISH_BLOCKED',
                        exitCode: 1,
                        reason:
                            preview.blockers.length > 0
                                ? `publish preview is blocked: ${preview.blockers.join(' ')}`
                                : 'publish preview is blocked',
                        details: { blockers: preview.blockers },
                    })
                )
            }
            yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await confirmWith(
                        options.yes,
                        `Publish ${String(files.length)} file(s) (${options.mode}) preview ${preview.previewHash} base ${preview.baseCommit ?? '(empty)'}? [y/N] `,
                        options.confirm,
                        'PUBLISH_CANCELLED'
                    )
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) => error,
            })
            const result = yield* client.configRepo
                .publish({
                    files,
                    mode: options.mode,
                    message: options.message,
                    previewHash: preview.previewHash,
                    baseCommit: preview.baseCommit,
                    ...(options.branch === undefined
                        ? {}
                        : { branch: options.branch }),
                })
                .pipe(
                    Effect.catch((error) =>
                        Effect.fail(staleError(error, 'publish preview'))
                    )
                )
            return {
                data: result,
                human: `${renderPreview(preview)}\n${renderPublishResult(result)}`,
            }
        }).pipe(Effect.withSpan('cli.config-repo.publish'))
    }
}

export class ConfigRepoCommandService extends Context.Service<
    ConfigRepoCommandService,
    ConfigRepoCommandServiceShape
>()('cli/commands/ConfigRepoCommandService') {
    static readonly live = ConfigRepoCommandServiceImpl
}
