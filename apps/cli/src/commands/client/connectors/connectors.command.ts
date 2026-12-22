import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    ConnectorsConnector,
    ConnectorsList,
    ConnectorsQueryResult,
    ConnectorsTest,
} from '@deployer/bff-contracts/modules/connectors/connectors'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { ConnectorsCommandService } from './connectors.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = ConnectorsCommandService | BffClient | CredentialStore

const idInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        dialect: z
            .enum(['postgres', 'postgresql', 'mysql', 'sqlite'])
            .optional(),
        status: z.enum(['untested', 'ok', 'failed']).optional(),
        project: z.string().trim().min(1).max(128).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
})

const createInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        name: z.string().trim().min(1).max(120),
        dialect: z.enum(['postgres', 'postgresql', 'mysql', 'sqlite']),
        host: z.string().trim().min(1).max(255).optional(),
        port: z.coerce.number().int().min(1).max(65535).optional(),
        database: z.string().trim().min(1).max(1024),
        username: z.string().trim().min(1).max(255).optional(),
        password: z.string().min(1).max(4096).optional(),
        sslMode: z
            .enum(['disable', 'prefer', 'require', 'verify-ca', 'verify-full'])
            .optional(),
        project: z.string().trim().min(1).max(128).optional(),
    }),
})

const queryInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        sql: z.string().min(1).max(16_384),
        maxRows: z.coerce.number().int().min(1).max(200).optional(),
        timeoutMs: z.coerce.number().int().min(100).max(5000).optional(),
    }),
})

@SubCommand({
    name: 'list',
    description: 'List external database connectors (no credentials)',
})
@Injectable()
export class ConnectorsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ConnectorsList>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            const service = yield* ConnectorsCommandService
            return yield* service.list({
                limit: opts.limit,
                ...(opts.dialect === 'postgresql'
                    ? ({ dialect: 'postgres' } as const)
                    : opts.dialect === undefined
                      ? {}
                      : { dialect: opts.dialect }),
                ...(opts.status === undefined ? {} : { status: opts.status }),
                ...(opts.project === undefined
                    ? {}
                    : { projectId: opts.project }),
            })
        }).pipe(Effect.withSpan('cli.connectors.list.command'))
    }

    @Option({ flags: '--dialect <dialect>', description: 'Filter by dialect' })
    parseDialect(value: string): string {
        return value
    }

    @Option({
        flags: '--status <status>',
        description: 'Filter by test status',
    })
    parseStatus(value: string): string {
        return value
    }

    @Option({ flags: '--project <id>', description: 'Filter by project id' })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--limit <count>',
        description: 'Page size (1-200, default 50)',
    })
    parseLimit(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'create',
    description:
        'Create an external database connector (password is write-only)',
})
@Injectable()
export class ConnectorsCreateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ConnectorsConnector>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = createInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            const service = yield* ConnectorsCommandService
            return yield* service.create({
                name: opts.name,
                dialect: opts.dialect,
                database: opts.database,
                ...(opts.host === undefined ? {} : { host: opts.host }),
                ...(opts.port === undefined ? {} : { port: opts.port }),
                ...(opts.username === undefined
                    ? {}
                    : { username: opts.username }),
                ...(opts.password === undefined
                    ? {}
                    : { password: opts.password }),
                ...(opts.sslMode === undefined
                    ? {}
                    : { sslMode: opts.sslMode }),
                ...(opts.project === undefined
                    ? {}
                    : { projectId: opts.project }),
            })
        }).pipe(Effect.withSpan('cli.connectors.create.command'))
    }

    @Option({ flags: '--name <name>', description: 'Connector name' })
    parseName(value: string): string {
        return value
    }

    @Option({ flags: '--dialect <dialect>', description: 'Dialect' })
    parseDialect(value: string): string {
        return value
    }

    @Option({ flags: '--host <host>', description: 'Database host' })
    parseHost(value: string): string {
        return value
    }

    @Option({ flags: '--port <port>', description: 'Database port' })
    parsePort(value: string): string {
        return value
    }

    @Option({
        flags: '--database <name>',
        description: 'Database name or file',
    })
    parseDatabase(value: string): string {
        return value
    }

    @Option({ flags: '--username <name>', description: 'Database username' })
    parseUsername(value: string): string {
        return value
    }

    @Option({
        flags: '--password <secret>',
        description:
            'Write-only password (prefer a shell that does not persist history)',
    })
    parsePassword(value: string): string {
        return value
    }

    @Option({ flags: '--ssl-mode <mode>', description: 'TLS mode' })
    parseSslMode(value: string): string {
        return value
    }

    @Option({ flags: '--project <id>', description: 'Optional project id' })
    parseProject(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'test',
    description: 'Run a real driver SELECT 1 and persist the result',
})
@Injectable()
export class ConnectorsTestCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ConnectorsTest>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [connectorId] = parsed.data.args
            if (connectorId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a connector id is required' },
                ])
            }
            const service = yield* ConnectorsCommandService
            return yield* service.test(connectorId)
        }).pipe(Effect.withSpan('cli.connectors.test.command'))
    }
}

@SubCommand({
    name: 'query',
    description: 'Run one read-only SQL statement with row/timeout caps',
})
@Injectable()
export class ConnectorsQueryCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ConnectorsQueryResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = queryInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [connectorId] = parsed.data.args
            if (connectorId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a connector id is required' },
                ])
            }
            const opts = parsed.data.options
            const service = yield* ConnectorsCommandService
            return yield* service.query(connectorId, {
                sql: opts.sql,
                ...(opts.maxRows === undefined
                    ? {}
                    : { maxRows: opts.maxRows }),
                ...(opts.timeoutMs === undefined
                    ? {}
                    : { timeoutMs: opts.timeoutMs }),
            })
        }).pipe(Effect.withSpan('cli.connectors.query.command'))
    }

    @Option({
        flags: '--sql <sql>',
        description: 'One read-only SQL statement',
    })
    parseSql(value: string): string {
        return value
    }

    @Option({ flags: '--max-rows <count>', description: 'Row cap (1-200)' })
    parseMaxRows(value: string): string {
        return value
    }

    @Option({ flags: '--timeout-ms <ms>', description: 'Timeout (100-5000)' })
    parseTimeout(value: string): string {
        return value
    }
}

@Command({
    name: 'connectors',
    description: 'External database connectors and read-only query console',
    subCommands: [
        ConnectorsListCommand,
        ConnectorsCreateCommand,
        ConnectorsTestCommand,
        ConnectorsQueryCommand,
    ],
})
@Injectable()
export class ConnectorsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `connectors list`, `create`, `test` or `query`',
                },
            ])
        )
    }
}
