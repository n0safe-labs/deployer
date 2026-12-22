import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    AuditSiemList,
    AuditSiemSink,
    AuditSiemTest,
} from '@deployer/bff-contracts/modules/audit-stream/audit-stream'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { AuditStreamCommandService } from './audit-stream.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = AuditStreamCommandService | BffClient | CredentialStore

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        kind: z.enum(['webhook', 'splunk_hec', 'syslog_tcp']).optional(),
        enabled: z.enum(['true', 'false']).optional(),
    }),
})

const testInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        message: z.string().trim().min(1).max(1000).optional(),
    }),
})

const rowVersionInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        rowVersion: z.coerce.number().int().positive(),
    }),
})

@SubCommand({
    name: 'list',
    description: 'List audit SIEM sinks (no credentials returned)',
})
@Injectable()
export class AuditStreamSinkListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<AuditSiemList>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            const service = yield* AuditStreamCommandService
            return yield* service.listSinks({
                ...(opts.kind === undefined ? {} : { kind: opts.kind }),
                ...(opts.enabled === undefined
                    ? {}
                    : { enabled: opts.enabled === 'true' }),
            })
        }).pipe(Effect.withSpan('cli.audit-stream.sink.list.command'))
    }

    @Option({
        flags: '--kind <kind>',
        description: 'webhook | splunk_hec | syslog_tcp',
    })
    parseKind(value: string): string {
        return value
    }

    @Option({
        flags: '--enabled <true|false>',
        description: 'Filter by enabled state',
    })
    parseEnabled(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'test',
    description: 'Send a real connection-test payload to a sink',
})
@Injectable()
export class AuditStreamSinkTestCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<AuditSiemTest>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = testInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [id] = parsed.data.args
            if (id === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a sink id is required' },
                ])
            }
            const service = yield* AuditStreamCommandService
            return yield* service.testSink(id, parsed.data.options.message)
        }).pipe(Effect.withSpan('cli.audit-stream.sink.test.command'))
    }

    @Option({
        flags: '--message <text>',
        description: 'Optional test payload message (1-1000 chars)',
    })
    parseMessage(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'enable',
    description: 'Enable an audit SIEM sink (checkpoint preserved)',
})
@Injectable()
export class AuditStreamSinkEnableCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<AuditSiemSink>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = rowVersionInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [id] = parsed.data.args
            if (id === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a sink id is required' },
                ])
            }
            const service = yield* AuditStreamCommandService
            return yield* service.enableSink(id, parsed.data.options.rowVersion)
        }).pipe(Effect.withSpan('cli.audit-stream.sink.enable.command'))
    }

    @Option({
        flags: '--row-version <n>',
        description: 'The rowVersion the caller read',
    })
    parseRowVersion(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'disable',
    description: 'Disable an audit SIEM sink (checkpoint preserved)',
})
@Injectable()
export class AuditStreamSinkDisableCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<AuditSiemSink>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = rowVersionInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [id] = parsed.data.args
            if (id === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a sink id is required' },
                ])
            }
            const service = yield* AuditStreamCommandService
            return yield* service.disableSink(
                id,
                parsed.data.options.rowVersion
            )
        }).pipe(Effect.withSpan('cli.audit-stream.sink.disable.command'))
    }

    @Option({
        flags: '--row-version <n>',
        description: 'The rowVersion the caller read',
    })
    parseRowVersion(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'sink',
    description: 'List, test, enable and disable audit SIEM sinks',
    subCommands: [
        AuditStreamSinkListCommand,
        AuditStreamSinkTestCommand,
        AuditStreamSinkEnableCommand,
        AuditStreamSinkDisableCommand,
    ],
})
@Injectable()
export class AuditStreamSinkCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `audit-stream sink list`, `test`, `enable` or `disable`',
                },
            ])
        )
    }
}

@Command({
    name: 'audit-stream',
    description: 'Operate audit SIEM streaming sinks',
    subCommands: [AuditStreamSinkCommand],
})
@Injectable()
export class AuditStreamCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message: 'choose `audit-stream sink`',
                },
            ])
        )
    }
}
