import { writeFile } from 'node:fs/promises'

import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    PlatformAuditExport,
    PlatformAuditPage,
    PlatformAuditRetention,
    PlatformAuditVerification,
} from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { AuditCommandService } from './audit.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

type Requirements = AuditCommandService | BffClient | CredentialStore

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        action: z.string().trim().min(1).max(200).optional(),
        beforeId: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
})

const verifyInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        fromId: z.coerce.number().int().positive().optional(),
        toId: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().min(1).max(5000).default(1000),
    }),
})

const exportInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        action: z.string().trim().min(1).max(200).optional(),
        format: z.enum(['ndjson', 'csv']).default('ndjson'),
        limit: z.coerce.number().int().min(1).max(10_000).default(10_000),
        out: z.string().trim().min(1).optional(),
    }),
})

const noArgs = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

@SubCommand({
    name: 'list',
    description: 'Read the platform audit log',
})
@Injectable()
export class AuditListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<PlatformAuditPage>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AuditCommandService
            return yield* service.list({
                limit: parsed.data.options.limit,
                ...(parsed.data.options.action === undefined
                    ? {}
                    : { action: parsed.data.options.action }),
                ...(parsed.data.options.beforeId === undefined
                    ? {}
                    : { beforeId: parsed.data.options.beforeId }),
            })
        }).pipe(Effect.withSpan('cli.audit.list.command'))
    }

    @Option({
        flags: '--action <action>',
        description: 'Only this recorded action',
    })
    parseAction(value: string): string {
        return value
    }

    @Option({
        flags: '--before-id <id>',
        description: 'Read the next older page before this id',
    })
    parseBeforeId(value: string): string {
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
    name: 'verify',
    description: 'Verify a window of the audit hash chain',
})
@Injectable()
export class AuditVerifyCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<PlatformAuditVerification>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = verifyInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AuditCommandService
            return yield* service.verify({
                limit: parsed.data.options.limit,
                ...(parsed.data.options.fromId === undefined
                    ? {}
                    : { fromId: parsed.data.options.fromId }),
                ...(parsed.data.options.toId === undefined
                    ? {}
                    : { toId: parsed.data.options.toId }),
            })
        }).pipe(Effect.withSpan('cli.audit.verify.command'))
    }

    @Option({
        flags: '--from-id <id>',
        description: 'Start of the window (default: newest rows)',
    })
    parseFromId(value: string): string {
        return value
    }

    @Option({
        flags: '--to-id <id>',
        description: 'End of the window (default: newest event)',
    })
    parseToId(value: string): string {
        return value
    }

    @Option({
        flags: '--limit <count>',
        description: 'Rows to walk (1-5000, default 1000)',
    })
    parseLimit(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'export',
    description: 'Export a filtered audit window to a file',
})
@Injectable()
export class AuditExportCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<PlatformAuditExport & { readonly path: string }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = exportInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AuditCommandService
            const exported = yield* service.export({
                format: parsed.data.options.format,
                limit: parsed.data.options.limit,
                ...(parsed.data.options.action === undefined
                    ? {}
                    : { action: parsed.data.options.action }),
            })
            const path = parsed.data.options.out ?? exported.data.filename
            yield* fromAbortable(
                () => writeFile(path, exported.data.text, 'utf8'),
                (error) =>
                    new CommandUsageError([
                        {
                            path: ['options', 'out'],
                            message: `could not write ${path}: ${error instanceof Error ? error.message : String(error)}`,
                        },
                    ])
            )
            return {
                data: { ...exported.data, path },
                human: `${exported.human}\nWrote ${path}`,
            }
        }).pipe(Effect.withSpan('cli.audit.export.command'))
    }

    @Option({
        flags: '--action <action>',
        description: 'Only this recorded action',
    })
    parseAction(value: string): string {
        return value
    }

    @Option({
        flags: '--format <format>',
        description: 'ndjson | csv (default ndjson)',
    })
    parseFormat(value: string): string {
        return value
    }

    @Option({
        flags: '--limit <count>',
        description: 'Row cap (1-10000, default 10000)',
    })
    parseLimit(value: string): string {
        return value
    }

    @Option({
        flags: '--out <path>',
        description: 'File to write (default: the export’s filename)',
    })
    parseOut(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'retention',
    description: 'Show the audit retention window and checkpoints',
})
@Injectable()
export class AuditRetentionCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<PlatformAuditRetention>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AuditCommandService
            return yield* service.retention()
        }).pipe(Effect.withSpan('cli.audit.retention.command'))
    }
}

@Command({
    name: 'audit',
    description:
        'Read, verify, export and inspect retention of the platform audit log',
    subCommands: [
        AuditListCommand,
        AuditVerifyCommand,
        AuditExportCommand,
        AuditRetentionCommand,
    ],
})
@Injectable()
export class AuditCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `audit list`, `verify`, `export` or `retention`',
                },
            ])
        )
    }
}
