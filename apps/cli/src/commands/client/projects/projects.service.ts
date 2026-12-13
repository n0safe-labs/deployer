import { Context, Effect } from 'effect'

import type {
    ProjectDetailView,
    ProjectListView,
    ReleaseLogs,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { forEachStream } from '../../../client/streams'
import { CliError } from '../../../runtime/output-errors/errors'

import { formatLogLine, renderLogs } from '../log-format'

import type { CredentialStore } from '../../../client/credential-store'
import type { CliOutputShape } from '../../../runtime/output-errors/cli-output'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

export type ProjectListOptions = {
    readonly limit: number
    readonly offset: number
    readonly search?: string
}

export type ProjectCreateOptions = {
    readonly name: string
    readonly description?: string
    readonly baseDomain?: string
}

export type ProjectCreated = {
    readonly id: string
    readonly name: string
}

export type ProjectLogsOptions = {
    readonly projectId: string
    readonly serviceId?: string
    readonly follow: boolean
    readonly limit: number
    readonly level?: 'debug' | 'info' | 'warn' | 'error'
    readonly phase?: string
}

export type ProjectsCommandServiceShape = {
    readonly list: (
        options: ProjectListOptions
    ) => Effect.Effect<
        CommandResult<ProjectListView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly show: (
        projectId: string
    ) => Effect.Effect<
        CommandResult<ProjectDetailView>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly create: (
        options: ProjectCreateOptions
    ) => Effect.Effect<
        CommandResult<ProjectCreated>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly logs: (
        options: ProjectLogsOptions,
        output: CliOutputShape
    ) => Effect.Effect<
        CommandResult<ReleaseLogs | { readonly releaseId: string }>,
        CommandError,
        BffClient | CredentialStore
    >
}

class ProjectsCommandServiceImpl implements ProjectsCommandServiceShape {
    list(
        options: ProjectListOptions
    ): ReturnType<ProjectsCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.projects.list({
                query: {
                    limit: options.limit,
                    offset: options.offset,
                    ...(options.search === undefined
                        ? {}
                        : { search: options.search }),
                },
            })
            return {
                data: page,
                human: renderProjectList(page),
            }
        }).pipe(Effect.withSpan('cli.projects.list'))
    }

    show(projectId: string): ReturnType<ProjectsCommandServiceShape['show']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const detail = yield* client.projects.get({
                params: { projectId },
            })
            return {
                data: detail,
                human: renderProjectDetail(detail),
            }
        }).pipe(Effect.withSpan('cli.projects.show'))
    }

    create(
        options: ProjectCreateOptions
    ): ReturnType<ProjectsCommandServiceShape['create']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const created = yield* client.projects.create({
                name: options.name,
                ...(options.description === undefined
                    ? {}
                    : { description: options.description }),
                ...(options.baseDomain === undefined
                    ? {}
                    : { baseDomain: options.baseDomain }),
            })
            return {
                data: created,
                human: `Created project ${created.name} (${created.id}).`,
            }
        }).pipe(Effect.withSpan('cli.projects.create'))
    }

    logs(
        options: ProjectLogsOptions,
        output: CliOutputShape
    ): ReturnType<ProjectsCommandServiceShape['logs']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const releases = yield* client.releases.list({
                query: {
                    projectId: options.projectId,
                    limit: 1,
                    ...(options.serviceId === undefined
                        ? {}
                        : { serviceId: options.serviceId }),
                },
            })
            const release = releases.items[0]
            if (release === undefined) {
                return yield* new CliError({
                    code: 'NO_RELEASES',
                    exitCode: 1,
                    reason: `project ${options.projectId} has no releases to read logs from`,
                    hint: 'Create a deployment first: `deployer deployments create <serviceId>`.',
                })
            }

            if (options.follow) {
                const stream = yield* client.releases.logStream({
                    params: { id: release.id },
                    query: {
                        ...(options.level === undefined
                            ? {}
                            : { level: options.level }),
                        ...(options.phase === undefined
                            ? {}
                            : { phase: options.phase }),
                    },
                })
                yield* forEachStream(stream, (line) => {
                    Effect.runSync(output.record(line))
                    Effect.runSync(
                        output.text(
                            formatLogLine(line as ReleaseLogs['lines'][number])
                        )
                    )
                    return true
                })
                return {
                    data: { releaseId: release.id },
                    human: '',
                    streamed: true,
                }
            }

            const logs = yield* client.releases.logs({
                params: { id: release.id },
                query: {
                    limit: options.limit,
                    ...(options.level === undefined
                        ? {}
                        : { level: options.level }),
                    ...(options.phase === undefined
                        ? {}
                        : { phase: options.phase }),
                },
            })
            return {
                data: logs,
                human: renderLogs(logs, release.id),
            }
        }).pipe(Effect.withSpan('cli.projects.logs'))
    }
}

function renderProjectList(page: ProjectListView): string {
    if (page.items.length === 0) return 'No projects.'
    return page.items
        .map(
            (project) =>
                `${project.id}  ${project.name}  ${String(project.services)} service(s)  ${String(project.environments)} env(s)`
        )
        .join('\n')
}

function renderProjectDetail(detail: ProjectDetailView): string {
    const project = detail.project
    const lines = [
        `${project.name}  ${project.id}`,
        `Description: ${project.description ?? '(none)'}`,
        `Services: ${String(project.services)} · environments: ${String(project.environments)} · members: ${String(project.members)}`,
    ]
    if (project.latestRelease !== null) {
        lines.push(
            `Latest release: ${project.latestRelease.id} ${project.latestRelease.status}`
        )
    }
    if (detail.services.length > 0) {
        lines.push('Services:')
        for (const service of detail.services) {
            lines.push(
                `  ${service.id}  ${service.name}  ${service.active ? 'active' : 'inactive'}`
            )
        }
    }
    if (detail.environments.length > 0) {
        lines.push('Environments:')
        for (const environment of detail.environments) {
            lines.push(`  ${environment.id}  ${environment.name}`)
        }
    }
    if (detail.notChecked.length > 0) {
        lines.push(`Not checked: ${detail.notChecked.join(', ')}`)
    }
    return lines.join('\n')
}

export class ProjectsCommandService extends Context.Service<
    ProjectsCommandService,
    ProjectsCommandServiceShape
>()('cli/commands/ProjectsCommandService') {
    static readonly live = ProjectsCommandServiceImpl
}
