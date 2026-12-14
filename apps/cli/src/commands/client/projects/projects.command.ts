import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    ProjectDetailView,
    ProjectListView,
    ReleaseLogs,
} from '@deployer/bff-contracts'

import {
    CliOutput,
    type CommandResult,
} from '../../../runtime/output-errors/cli-output'
import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { ProjectsCommandService } from './projects.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).default(0),
        filter: z.string().trim().min(1).max(200).optional(),
    }),
})

const showInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const createInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        description: z.string().trim().min(1).max(500).optional(),
        baseDomain: z.string().trim().min(1).max(255).optional(),
    }),
})

const logsInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        follow: z.boolean().default(false),
        service: z.string().min(1).optional(),
        tail: z.coerce.number().int().min(1).max(500).default(300),
        level: z.enum(['debug', 'info', 'warn', 'error']).optional(),
        phase: z.string().trim().min(1).max(128).optional(),
    }),
})

const logLevels = ['debug', 'info', 'warn', 'error'] as const

@SubCommand({
    name: 'list',
    description: 'List the projects the caller can see',
})
@Injectable()
export class ProjectsListCommand extends CliCommand<
    ProjectsCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ProjectListView>,
        CommandError,
        ProjectsCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ProjectsCommandService
            return yield* service.list({
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
                ...(parsed.data.options.filter === undefined
                    ? {}
                    : { search: parsed.data.options.filter }),
            })
        }).pipe(Effect.withSpan('cli.projects.list.command'))
    }

    @Option({
        flags: '--limit <count>',
        description: 'Page size (1-100, default 20)',
    })
    parseLimit(value: string): string {
        return value
    }

    @Option({
        flags: '--offset <count>',
        description: 'Rows to skip (default 0)',
    })
    parseOffset(value: string): string {
        return value
    }

    @Option({
        flags: '--filter <text>',
        description: 'Filter projects by name or description',
    })
    parseFilter(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'show',
    description: 'Show one project with its services, environments and domains',
})
@Injectable()
export class ProjectsShowCommand extends CliCommand<
    ProjectsCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ProjectDetailView>,
        CommandError,
        ProjectsCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = showInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [projectId] = parsed.data.args
            if (projectId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a project id is required' },
                ])
            }
            const service = yield* ProjectsCommandService
            return yield* service.show(projectId)
        }).pipe(Effect.withSpan('cli.projects.show.command'))
    }
}

@SubCommand({
    name: 'create',
    description: 'Create a project',
})
@Injectable()
export class ProjectsCreateCommand extends CliCommand<
    ProjectsCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly id: string; readonly name: string }>,
        CommandError,
        ProjectsCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = createInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [name] = parsed.data.args
            if (name === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a project name is required' },
                ])
            }
            const service = yield* ProjectsCommandService
            return yield* service.create({
                name,
                ...(parsed.data.options.description === undefined
                    ? {}
                    : { description: parsed.data.options.description }),
                ...(parsed.data.options.baseDomain === undefined
                    ? {}
                    : { baseDomain: parsed.data.options.baseDomain }),
            })
        }).pipe(Effect.withSpan('cli.projects.create.command'))
    }

    @Option({
        flags: '--description <text>',
        description: 'Project description',
    })
    parseDescription(value: string): string {
        return value
    }

    @Option({
        flags: '--base-domain <domain>',
        description: 'Default domain for the project’s services',
    })
    parseBaseDomain(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'logs',
    description: 'Read the latest release log of a project',
})
@Injectable()
export class ProjectsLogsCommand extends CliCommand<
    ProjectsCommandService | BffClient | CredentialStore | CliOutput
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseLogs | { readonly releaseId: string }>,
        CommandError,
        ProjectsCommandService | BffClient | CredentialStore | CliOutput
    > {
        return Effect.gen(function* () {
            const parsed = logsInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [projectId] = parsed.data.args
            if (projectId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a project id is required' },
                ])
            }
            const service = yield* ProjectsCommandService
            const output = yield* CliOutput
            return yield* service.logs(
                {
                    projectId,
                    ...(parsed.data.options.service === undefined
                        ? {}
                        : { serviceId: parsed.data.options.service }),
                    follow: parsed.data.options.follow,
                    limit: parsed.data.options.tail,
                    ...(parsed.data.options.level === undefined
                        ? {}
                        : { level: parsed.data.options.level }),
                    ...(parsed.data.options.phase === undefined
                        ? {}
                        : { phase: parsed.data.options.phase }),
                },
                output
            )
        }).pipe(Effect.withSpan('cli.projects.logs.command'))
    }

    @Option({
        flags: '-f, --follow',
        description: 'Follow the release log as it grows',
    })
    parseFollow(): boolean {
        return true
    }

    @Option({
        flags: '--service <id>',
        description: 'Read the latest release of this service only',
    })
    parseService(value: string): string {
        return value
    }

    @Option({
        flags: '--tail <count>',
        description: 'Lines to read (1-500, default 300)',
    })
    parseTail(value: string): string {
        return value
    }

    @Option({
        flags: '--level <level>',
        description: `Log level: ${logLevels.join(' | ')}`,
    })
    parseLevel(value: string): string {
        return value
    }

    @Option({
        flags: '--phase <phase>',
        description: 'Only lines from one release phase',
    })
    parsePhase(value: string): string {
        return value
    }
}

@Command({
    name: 'projects',
    description: 'Create projects, read one project and its release logs',
    subCommands: [
        ProjectsListCommand,
        ProjectsShowCommand,
        ProjectsCreateCommand,
        ProjectsLogsCommand,
    ],
})
@Injectable()
export class ProjectsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `projects list`, `projects show` or `projects logs`',
                },
            ])
        )
    }
}
