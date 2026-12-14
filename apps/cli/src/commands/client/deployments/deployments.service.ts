import { Context, Effect } from 'effect'

import type {
    ReleaseApprovals,
    ReleaseCancelResult,
    ReleaseDecisionResult,
    ReleaseList,
    ReleaseLogs,
    ReleasePreviewList,
    ReleasePreviewResult,
    ReleaseRow,
    ReleaseSet,
    ReleaseSetList,
    ReleaseSetRollbackResult,
    ReleaseStarted,
    ReleaseTriggerResult,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { forEachStream, type StreamSource } from '../../../client/streams'
import { CliError } from '../../../runtime/output-errors/errors'

import { formatLogLine, renderLogs } from '../log-format'
import {
    resolveDefaultEnvironmentId,
    resolveEnvironmentId,
} from '../services/services.service'

import type { CredentialStore } from '../../../client/credential-store'
import type {
    CliOutputShape,
    CommandResult,
} from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

export type DeploymentState = ReleaseRow['status'] | 'running'

export type DeploymentListOptions = {
    readonly state?: DeploymentState
    readonly serviceId?: string
    readonly projectId?: string
    readonly limit: number
    readonly offset: number
}

export type DeploymentLogsOptions = {
    readonly releaseId: string
    readonly follow: boolean
    readonly limit: number
    readonly level?: 'debug' | 'info' | 'warn' | 'error'
    readonly phase?: string
}

export type DeploymentCreateOptions = {
    readonly serviceId: string
    readonly environment?: string
    readonly branch?: string
    readonly commit?: string
    readonly tag?: string
}

export type DeploymentRollbackOptions = {
    readonly releaseId: string
    readonly targetId?: string
    readonly reason?: string
}

export type DeploymentCancelOptions = {
    readonly releaseId: string
    readonly reason?: string
}

export type DeploymentRetryOptions = {
    readonly releaseId: string
}

export type DeploymentPromoteOptions = {
    readonly releaseId: string
    readonly environment: string
    readonly note?: string
}

export type DeploymentDecisionOptions = {
    readonly releaseId: string
    readonly comment?: string
    readonly reason?: string
}

export type ReleaseSetListOptions = {
    readonly environment?: string
    readonly serviceId?: string
    readonly limit: number
    readonly offset: number
}

export type ReleaseSetCreateOptions = {
    readonly serviceIds?: readonly string[]
    readonly groupId?: string
    readonly environment: string
    readonly environmentId?: string
    readonly idempotencyKey?: string
}

export type ReleaseSetRollbackOptions = {
    readonly releaseSetId: string
    readonly reason?: string
}

export type PreviewListOptions = {
    readonly projectId?: string
}

export type PreviewExtendOptions = {
    readonly previewId: string
    readonly hours: number
}

export type PreviewDestroyOptions = {
    readonly previewId: string
    readonly reason?: string
}

export type DeploymentsCommandServiceShape = {
    readonly list: (
        options: DeploymentListOptions
    ) => Effect.Effect<
        CommandResult<ReleaseList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly logs: (
        options: DeploymentLogsOptions,
        output: CliOutputShape
    ) => Effect.Effect<
        CommandResult<ReleaseLogs | { readonly releaseId: string }>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly create: (
        options: DeploymentCreateOptions
    ) => Effect.Effect<
        CommandResult<ReleaseTriggerResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly rollback: (
        options: DeploymentRollbackOptions
    ) => Effect.Effect<
        CommandResult<ReleaseStarted>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly cancel: (
        options: DeploymentCancelOptions
    ) => Effect.Effect<
        CommandResult<ReleaseCancelResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly retry: (
        options: DeploymentRetryOptions
    ) => Effect.Effect<
        CommandResult<ReleaseStarted>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly promote: (
        options: DeploymentPromoteOptions
    ) => Effect.Effect<
        CommandResult<ReleaseStarted>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly approve: (
        options: DeploymentDecisionOptions
    ) => Effect.Effect<
        CommandResult<ReleaseDecisionResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly reject: (
        options: DeploymentDecisionOptions
    ) => Effect.Effect<
        CommandResult<ReleaseDecisionResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly approvals: () => Effect.Effect<
        CommandResult<ReleaseApprovals>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly listSets: (
        options: ReleaseSetListOptions
    ) => Effect.Effect<
        CommandResult<ReleaseSetList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly getSet: (
        releaseSetId: string
    ) => Effect.Effect<
        CommandResult<ReleaseSet>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly createSet: (
        options: ReleaseSetCreateOptions
    ) => Effect.Effect<
        CommandResult<ReleaseSet>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly rollbackSet: (
        options: ReleaseSetRollbackOptions
    ) => Effect.Effect<
        CommandResult<ReleaseSetRollbackResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly listPreviews: (
        options: PreviewListOptions
    ) => Effect.Effect<
        CommandResult<ReleasePreviewList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly extendPreview: (
        options: PreviewExtendOptions
    ) => Effect.Effect<
        CommandResult<ReleasePreviewResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly destroyPreview: (
        options: PreviewDestroyOptions
    ) => Effect.Effect<
        CommandResult<ReleasePreviewResult>,
        CommandError,
        BffClient | CredentialStore
    >
}

const RUNNING_STATES: readonly ReleaseRow['status'][] = [
    'queued',
    'building',
    'deploying',
]

class DeploymentsCommandServiceImpl implements DeploymentsCommandServiceShape {
    list(
        options: DeploymentListOptions
    ): ReturnType<DeploymentsCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.releases.list({
                query: {
                    limit: options.limit,
                    offset: options.offset,
                    ...(options.serviceId === undefined
                        ? {}
                        : { serviceId: options.serviceId }),
                    ...(options.projectId === undefined
                        ? {}
                        : { projectId: options.projectId }),
                    ...(options.state === undefined
                        ? {}
                        : options.state === 'running'
                          ? { statuses: [...RUNNING_STATES] }
                          : { status: options.state }),
                },
            })
            return {
                data: page,
                human: renderDeploymentList(page),
            }
        }).pipe(Effect.withSpan('cli.deployments.list'))
    }

    logs(
        options: DeploymentLogsOptions,
        output: CliOutputShape
    ): ReturnType<DeploymentsCommandServiceShape['logs']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const filter = {
                ...(options.level === undefined
                    ? {}
                    : { level: options.level }),
                ...(options.phase === undefined
                    ? {}
                    : { phase: options.phase }),
            }

            if (!options.follow) {
                const logs = yield* client.releases.logs({
                    params: { id: options.releaseId },
                    query: { ...filter, limit: options.limit },
                })
                return {
                    data: logs,
                    human: renderLogs(logs, options.releaseId),
                }
            }

            // Read the backlog first, then resume the stream after its newest
            // line. This is what makes `-f --tail` show context before live
            // output instead of dropping everything already recorded.
            const backlog = yield* client.releases.logs({
                params: { id: options.releaseId },
                query: { ...filter, limit: options.limit },
            })
            for (const line of backlog.lines) {
                yield* output.record(line)
                yield* output.text(formatLogLine(line))
            }
            const afterId = backlog.lines.at(-1)?.id

            const stream = (yield* client.releases.logStream({
                params: { id: options.releaseId },
                query: {
                    ...filter,
                    ...(afterId === undefined ? {} : { afterId }),
                },
            })) as StreamSource<ReleaseLogs['lines'][number]>
            yield* forEachStream(stream, (line) => {
                Effect.runSync(output.record(line))
                Effect.runSync(output.text(formatLogLine(line)))
                return true
            })
            return {
                data: { releaseId: options.releaseId },
                human: '',
                streamed: true,
            }
        }).pipe(Effect.withSpan('cli.deployments.logs'))
    }

    create(
        options: DeploymentCreateOptions
    ): ReturnType<DeploymentsCommandServiceShape['create']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const environmentId =
                options.environment === undefined
                    ? yield* resolveDefaultEnvironmentId(
                          client,
                          options.serviceId
                      )
                    : yield* resolveEnvironmentId(
                          client,
                          options.serviceId,
                          options.environment
                      )
            const result = yield* client.releases.trigger({
                serviceId: options.serviceId,
                environmentId,
                ...(options.branch === undefined
                    ? {}
                    : { branch: options.branch }),
                ...(options.commit === undefined
                    ? {}
                    : { commitSha: options.commit }),
                ...(options.tag === undefined ? {} : { tag: options.tag }),
            })
            return {
                data: result,
                human: `${result.releaseId}  ${result.status}  ${result.message}`,
            }
        }).pipe(Effect.withSpan('cli.deployments.create'))
    }

    rollback(
        options: DeploymentRollbackOptions
    ): ReturnType<DeploymentsCommandServiceShape['rollback']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            let targetId = options.targetId
            if (targetId === undefined) {
                const detail = yield* client.releases.get({
                    params: { id: options.releaseId },
                })
                targetId = detail.rollbackTargets[0]?.id
                if (targetId === undefined) {
                    return yield* new CliError({
                        code: 'NO_ROLLBACK_TARGET',
                        exitCode: 1,
                        reason: `release ${options.releaseId} has no earlier successful release to restore`,
                        hint: 'Pass the target release id explicitly: `deployer deployments rollback <id> <targetId>`.',
                    })
                }
            }
            const started = yield* client.releases.rollback({
                params: { id: options.releaseId },
                body: {
                    targetId,
                    ...(options.reason === undefined
                        ? {}
                        : { reason: options.reason }),
                },
            })
            return {
                data: started,
                human: `${started.id}  ${started.message}`,
            }
        }).pipe(Effect.withSpan('cli.deployments.rollback'))
    }

    cancel(
        options: DeploymentCancelOptions
    ): ReturnType<DeploymentsCommandServiceShape['cancel']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.releases.cancel({
                params: { id: options.releaseId },
                ...(options.reason === undefined
                    ? {}
                    : { body: { reason: options.reason } }),
            })
            return {
                data: result,
                human: `${result.id}  ${result.message}`,
            }
        }).pipe(Effect.withSpan('cli.deployments.cancel'))
    }

    retry(
        options: DeploymentRetryOptions
    ): ReturnType<DeploymentsCommandServiceShape['retry']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const started = yield* client.releases.retry({
                params: { id: options.releaseId },
            })
            return {
                data: started,
                human: `${started.id}  ${started.message}`,
            }
        }).pipe(Effect.withSpan('cli.deployments.retry'))
    }

    promote(
        options: DeploymentPromoteOptions
    ): ReturnType<DeploymentsCommandServiceShape['promote']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const detail = yield* client.releases.get({
                params: { id: options.releaseId },
            })
            const environmentId = yield* resolveEnvironmentId(
                client,
                detail.serviceId,
                options.environment
            )
            const started = yield* client.releases.promote({
                params: { id: options.releaseId },
                body: {
                    environmentId,
                    ...(options.note === undefined
                        ? {}
                        : { note: options.note }),
                },
            })
            return {
                data: started,
                human: `${started.id}  ${started.message}`,
            }
        }).pipe(Effect.withSpan('cli.deployments.promote'))
    }

    approve(
        options: DeploymentDecisionOptions
    ): ReturnType<DeploymentsCommandServiceShape['approve']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.releases.approve({
                params: { id: options.releaseId },
                ...(options.comment === undefined
                    ? {}
                    : { body: { comment: options.comment } }),
            })
            return {
                data: result,
                human: renderDecision(result),
            }
        }).pipe(Effect.withSpan('cli.deployments.approve'))
    }

    reject(
        options: DeploymentDecisionOptions
    ): ReturnType<DeploymentsCommandServiceShape['reject']> {
        return Effect.gen(function* () {
            if (options.reason === undefined) {
                return yield* new CliError({
                    code: 'REJECT_REASON_REQUIRED',
                    exitCode: 2,
                    reason: 'a rejection must record a reason',
                    hint: 'Pass --reason "<why>".',
                })
            }
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.releases.reject({
                params: { id: options.releaseId },
                body: { reason: options.reason },
            })
            return {
                data: result,
                human: renderDecision(result),
            }
        }).pipe(Effect.withSpan('cli.deployments.reject'))
    }

    approvals(): ReturnType<DeploymentsCommandServiceShape['approvals']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const pending = yield* client.releases.approvals({})
            return {
                data: pending,
                human: renderApprovals(pending),
            }
        }).pipe(Effect.withSpan('cli.deployments.approvals'))
    }

    listSets(
        options: ReleaseSetListOptions
    ): ReturnType<DeploymentsCommandServiceShape['listSets']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.releases.listSets({
                query: {
                    limit: options.limit,
                    offset: options.offset,
                    ...(options.environment === undefined
                        ? {}
                        : { environment: options.environment }),
                    ...(options.serviceId === undefined
                        ? {}
                        : { serviceId: options.serviceId }),
                },
            })
            return {
                data: page,
                human: renderReleaseSetList(page),
            }
        }).pipe(Effect.withSpan('cli.deployments.sets.list'))
    }

    getSet(
        releaseSetId: string
    ): ReturnType<DeploymentsCommandServiceShape['getSet']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const set = yield* client.releases.getSet({
                params: { releaseSetId },
            })
            return {
                data: set,
                human: renderReleaseSet(set),
            }
        }).pipe(Effect.withSpan('cli.deployments.sets.get'))
    }

    createSet(
        options: ReleaseSetCreateOptions
    ): ReturnType<DeploymentsCommandServiceShape['createSet']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const set = yield* client.releases.createSet({
                ...(options.serviceIds === undefined
                    ? {}
                    : { serviceIds: [...options.serviceIds] }),
                ...(options.groupId === undefined
                    ? {}
                    : { groupId: options.groupId }),
                environment: options.environment,
                ...(options.environmentId === undefined
                    ? {}
                    : { environmentId: options.environmentId }),
                ...(options.idempotencyKey === undefined
                    ? {}
                    : { idempotencyKey: options.idempotencyKey }),
            })
            return {
                data: set,
                human: `${set.id}  ${set.status}  ${String(set.progress.total)} service(s)\n${renderReleaseSet(set)}`,
            }
        }).pipe(Effect.withSpan('cli.deployments.sets.create'))
    }

    rollbackSet(
        options: ReleaseSetRollbackOptions
    ): ReturnType<DeploymentsCommandServiceShape['rollbackSet']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.releases.rollbackSet({
                params: { releaseSetId: options.releaseSetId },
                ...(options.reason === undefined
                    ? {}
                    : { body: { reason: options.reason } }),
            })
            const restored = result.rolledBack.length
            const failed = result.failed.length
            return {
                data: result,
                human: `${result.releaseSetId}  ${result.status}  ${String(restored)} restored, ${String(failed)} failed\n${result.message}`,
            }
        }).pipe(Effect.withSpan('cli.deployments.sets.rollback'))
    }

    listPreviews(
        options: PreviewListOptions
    ): ReturnType<DeploymentsCommandServiceShape['listPreviews']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const previews = yield* client.releases.previews({
                ...(options.projectId === undefined
                    ? {}
                    : { query: { projectId: options.projectId } }),
            })
            return {
                data: previews,
                human: renderPreviews(previews),
            }
        }).pipe(Effect.withSpan('cli.deployments.previews.list'))
    }

    extendPreview(
        options: PreviewExtendOptions
    ): ReturnType<DeploymentsCommandServiceShape['extendPreview']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.releases.previewExtend({
                params: { id: options.previewId },
                body: { hours: options.hours },
            })
            return {
                data: result,
                human: `${result.id}  extended${result.expiresAt === null ? '' : ` to ${result.expiresAt}`}`,
            }
        }).pipe(Effect.withSpan('cli.deployments.previews.extend'))
    }

    destroyPreview(
        options: PreviewDestroyOptions
    ): ReturnType<DeploymentsCommandServiceShape['destroyPreview']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.releases.previewDestroy({
                params: { id: options.previewId },
                ...(options.reason === undefined
                    ? {}
                    : { body: { reason: options.reason } }),
            })
            return {
                data: result,
                human: result.alreadyGone
                    ? `${result.id}  already gone`
                    : `${result.id}  destroyed`,
            }
        }).pipe(Effect.withSpan('cli.deployments.previews.destroy'))
    }
}

function renderDecision(result: ReleaseDecisionResult): string {
    return `${result.id}  approval=${result.approvalStatus}  release=${result.releaseStatus}`
}

function renderApprovals(page: ReleaseApprovals): string {
    if (page.items.length === 0) {
        return page.notChecked.length === 0
            ? 'No approvals waiting.'
            : `No approvals read (not checked: ${page.notChecked.join(', ')}).`
    }
    const lines = page.items.map(
        (approval) =>
            `${approval.releaseId}  ${approval.serviceName ?? '(unknown service)'}  ${approval.environment}  ${String(approval.approvals)}/${String(approval.requiredApprovals)}  ${approval.requestedByYou ? 'requested by you' : `requested by ${approval.requestedByName ?? 'unknown'}`}  expires ${approval.expiresAt}`
    )
    if (page.notChecked.length > 0) {
        lines.push(`Not checked: ${page.notChecked.join(', ')}`)
    }
    return lines.join('\n')
}

function renderReleaseSetList(page: ReleaseSetList): string {
    if (page.items.length === 0) return 'No release sets.'
    const lines = page.items.map(
        (set) =>
            `${set.id}  ${set.status}  ${set.environment}  ${String(set.serviceCount)} service(s)  ${set.createdAt}`
    )
    if (page.notChecked.length > 0) {
        lines.push(`Not checked: ${page.notChecked.join(', ')}`)
    }
    return lines.join('\n')
}

function renderReleaseSet(set: ReleaseSet): string {
    const lines = [
        `${set.id}  ${set.status}  ${set.environment}`,
        `Progress: ${String(set.progress.succeeded)}/${String(set.progress.total)} succeeded, ${String(set.progress.running)} running, ${String(set.progress.failed)} failed, ${String(set.progress.pending)} pending`,
    ]
    for (const wave of set.waves) {
        lines.push(`Wave ${String(wave.index)}:`)
        for (const member of wave.members) {
            lines.push(
                `  ${member.serviceName ?? member.serviceId}  ${member.status}${member.error === null ? '' : `  ${member.error}`}`
            )
        }
    }
    if (set.notChecked.length > 0) {
        lines.push(`Not checked: ${set.notChecked.join(', ')}`)
    }
    return lines.join('\n')
}

function renderPreviews(page: ReleasePreviewList): string {
    if (page.items.length === 0) return 'No previews.'
    const lines = page.items.map(
        (preview) =>
            `${preview.id}  ${preview.host}  ${preview.provisioning}  ${preview.serviceName}  ${preview.branch ?? '(no branch)'}  expires ${preview.expiresAt ?? 'never'}`
    )
    if (page.notChecked.length > 0) {
        lines.push(`Not checked: ${page.notChecked.join(', ')}`)
    }
    return lines.join('\n')
}

export function renderDeploymentList(page: ReleaseList): string {
    if (page.items.length === 0) return 'No deployments.'
    const lines = page.items.map((release) => {
        const service = release.serviceName ?? release.serviceId
        return `${release.id}  ${release.status}  ${service}  ${release.environment}  ${release.createdAt}`
    })
    lines.push(`Total: ${String(page.total)}`)
    if (page.notChecked.length > 0) {
        lines.push(`Not checked: ${page.notChecked.join(', ')}`)
    }
    return lines.join('\n')
}

export class DeploymentsCommandService extends Context.Service<
    DeploymentsCommandService,
    DeploymentsCommandServiceShape
>()('cli/commands/DeploymentsCommandService') {
    static readonly live = DeploymentsCommandServiceImpl
}
