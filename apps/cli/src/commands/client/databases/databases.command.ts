import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    DatabaseBackupExecution,
    ManagedDatabase,
} from '@deployer/contracts-entities'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import {
    DatabasesCommandService,
    type DatabaseConnection,
} from './databases.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

type Requirements = DatabasesCommandService | BffClient | CredentialStore

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        project: z.string().trim().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).default(0),
    }),
})

const idInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const createInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        project: z.string().trim().min(1),
        engine: z.string().trim().min(1).max(32).default('postgres'),
        image: z.string().trim().min(1).max(300).optional(),
        databaseName: z.string().trim().min(1).max(63).optional(),
        username: z.string().trim().min(1).max(63).optional(),
    }),
})

@SubCommand({
    name: 'list',
    description: 'List managed databases',
})
@Injectable()
export class DatabasesListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{
            readonly databases: readonly ManagedDatabase[]
            readonly total: number
        }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DatabasesCommandService
            return yield* service.list({
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
                ...(parsed.data.options.project === undefined
                    ? {}
                    : { projectId: parsed.data.options.project }),
            })
        }).pipe(Effect.withSpan('cli.databases.list.command'))
    }

    @Option({
        flags: '--project <id>',
        description: 'Only databases of this project',
    })
    parseProject(value: string): string {
        return value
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
}

@SubCommand({
    name: 'show',
    description: 'Show one managed database',
})
@Injectable()
export class DatabasesShowCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [databaseId] = parsed.data.args
            if (databaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a database id is required' },
                ])
            }
            const service = yield* DatabasesCommandService
            return yield* service.show(databaseId)
        }).pipe(Effect.withSpan('cli.databases.show.command'))
    }
}

@SubCommand({
    name: 'create',
    description: 'Provision a managed database',
})
@Injectable()
export class DatabasesCreateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = createInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [name] = parsed.data.args
            if (name === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a database name is required',
                    },
                ])
            }
            const service = yield* DatabasesCommandService
            return yield* service.create({
                projectId: parsed.data.options.project,
                name,
                engine: parsed.data.options.engine,
                ...(parsed.data.options.image === undefined
                    ? {}
                    : { image: parsed.data.options.image }),
                ...(parsed.data.options.databaseName === undefined
                    ? {}
                    : { databaseName: parsed.data.options.databaseName }),
                ...(parsed.data.options.username === undefined
                    ? {}
                    : { username: parsed.data.options.username }),
            })
        }).pipe(Effect.withSpan('cli.databases.create.command'))
    }

    @Option({
        flags: '--project <id>',
        description: 'Project that owns the database',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--engine <engine>',
        description: 'Database engine (default postgres)',
    })
    parseEngine(value: string): string {
        return value
    }

    @Option({
        flags: '--image <image>',
        description: 'Engine image (defaults to the platform’s)',
    })
    parseImage(value: string): string {
        return value
    }

    @Option({
        flags: '--database <name>',
        description: 'Initial database name',
    })
    parseDatabaseName(value: string): string {
        return value
    }

    @Option({
        flags: '--user <name>',
        description: 'Initial database user',
    })
    parseUsername(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'delete',
    description: 'Delete a managed database (its volume is kept)',
})
@Injectable()
export class DatabasesDeleteCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly ok: boolean }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [databaseId] = parsed.data.args
            if (databaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a database id is required' },
                ])
            }
            const service = yield* DatabasesCommandService
            return yield* service.remove(databaseId)
        }).pipe(Effect.withSpan('cli.databases.delete.command'))
    }
}

@SubCommand({
    name: 'start',
    description: 'Start a stopped managed database',
})
@Injectable()
export class DatabasesStartCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [databaseId] = parsed.data.args
            if (databaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a database id is required' },
                ])
            }
            const service = yield* DatabasesCommandService
            return yield* service.start(databaseId)
        }).pipe(Effect.withSpan('cli.databases.start.command'))
    }
}

@SubCommand({
    name: 'stop',
    description: 'Stop a managed database',
})
@Injectable()
export class DatabasesStopCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [databaseId] = parsed.data.args
            if (databaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a database id is required' },
                ])
            }
            const service = yield* DatabasesCommandService
            return yield* service.stop(databaseId)
        }).pipe(Effect.withSpan('cli.databases.stop.command'))
    }
}

@SubCommand({
    name: 'restart',
    description: 'Restart a managed database',
})
@Injectable()
export class DatabasesRestartCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ManagedDatabase>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [databaseId] = parsed.data.args
            if (databaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a database id is required' },
                ])
            }
            const service = yield* DatabasesCommandService
            return yield* service.restart(databaseId)
        }).pipe(Effect.withSpan('cli.databases.restart.command'))
    }
}

@SubCommand({
    name: 'connection',
    description: 'Reveal the one-time connection string for a database',
})
@Injectable()
export class DatabasesConnectionCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<DatabaseConnection>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [databaseId] = parsed.data.args
            if (databaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a database id is required' },
                ])
            }
            const service = yield* DatabasesCommandService
            return yield* service.connection(databaseId)
        }).pipe(Effect.withSpan('cli.databases.connection.command'))
    }
}

@SubCommand({
    name: 'backups',
    description: 'List backup executions for a database',
})
@Injectable()
export class DatabasesBackupsCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<readonly DatabaseBackupExecution[]>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [databaseId] = parsed.data.args
            if (databaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a database id is required' },
                ])
            }
            const service = yield* DatabasesCommandService
            return yield* service.backups(databaseId)
        }).pipe(Effect.withSpan('cli.databases.backups.command'))
    }
}

@Command({
    name: 'databases',
    description:
        'List, create, inspect, start, stop, restart, connect and back up managed databases',
    subCommands: [
        DatabasesListCommand,
        DatabasesShowCommand,
        DatabasesCreateCommand,
        DatabasesDeleteCommand,
        DatabasesStartCommand,
        DatabasesStopCommand,
        DatabasesRestartCommand,
        DatabasesConnectionCommand,
        DatabasesBackupsCommand,
    ],
})
@Injectable()
export class DatabasesCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `databases list`, `show`, `create`, `delete`, `start`, `stop`, `restart`, `connection` or `backups`',
                },
            ])
        )
    }
}
