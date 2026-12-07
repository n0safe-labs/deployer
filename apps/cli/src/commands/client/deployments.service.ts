import { Context, Effect } from 'effect'

import type {
    ReleaseList,
    ReleaseLogs,
    ReleaseRow,
    ReleaseStarted,
    ReleaseTriggerResult,
} from '@deployer/bff-contracts'

import { BffClient } from '../../client/bff-client'
import { forEachStream, type StreamSource } from '../../client/streams'
import { CliError } from '../../runtime/errors'

import { formatLogLine, renderLogs } from './log-format'
import { resolveEnvironmentId } from './services.service'

import type { CredentialStore } from '../../client/credential-store'
import type { CliOutputShape, CommandResult } from '../../runtime/cli-output'
import type { CommandError } from '../../runtime/effect-command'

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
                    ? undefined
                    : yield* resolveEnvironmentId(
                          client,
                          options.serviceId,
                          options.environment
                      )
            const result = yield* client.releases.trigger({
                serviceId: options.serviceId,
                ...(environmentId === undefined ? {} : { environmentId }),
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
