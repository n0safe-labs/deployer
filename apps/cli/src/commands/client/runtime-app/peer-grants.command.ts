import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { PeerGrantsCommandService } from './peer-grants.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = PeerGrantsCommandService | BffClient | CredentialStore

const keyStatus = z.enum(['active', 'retired', 'revoked'])

const listInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({ status: keyStatus.optional() }),
})

const rotateInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        overlapSeconds: z.coerce.number().int().min(0).max(86_400).optional(),
        revision: z.coerce.number().int().positive().optional(),
        reason: z.string().trim().min(1).max(500).optional(),
    }),
})

const keyActionInput = z.object({
    args: z.array(z.string()).length(2),
    options: globalOptions.extend({
        reason: z.string().trim().min(1).max(500).optional(),
    }),
})

@SubCommand({
    name: 'list',
    description: 'List peer keys of a grant (metadata only)',
})
@Injectable()
export class PeerGrantsKeysListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [grantId] = parsed.data.args
            if (grantId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a peer grant id is required' },
                ])
            }
            const service = yield* PeerGrantsCommandService
            return yield* service.listKeys({
                grantId,
                ...(parsed.data.options.status === undefined
                    ? {}
                    : { status: parsed.data.options.status }),
            })
        }).pipe(Effect.withSpan('cli.peer-grants.keys.list.command'))
    }

    @Option({
        flags: '--status <status>',
        description: 'Filter by key status: active | retired | revoked',
    })
    parseStatus(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'rotate',
    description: 'Rotate the active peer key with an overlap window',
})
@Injectable()
export class PeerGrantsKeysRotateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = rotateInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [grantId] = parsed.data.args
            if (grantId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a peer grant id is required' },
                ])
            }
            const opts = parsed.data.options
            const service = yield* PeerGrantsCommandService
            return yield* service.rotateKey({
                grantId,
                ...(opts.overlapSeconds === undefined
                    ? {}
                    : { overlapSeconds: opts.overlapSeconds }),
                ...(opts.revision === undefined
                    ? {}
                    : { revision: opts.revision }),
                ...(opts.reason === undefined ? {} : { reason: opts.reason }),
            })
        }).pipe(Effect.withSpan('cli.peer-grants.keys.rotate.command'))
    }

    @Option({
        flags: '--overlap-seconds <seconds>',
        description:
            'Keep previous active keys valid for this many seconds (0-86400)',
    })
    parseOverlapSeconds(value: string): string {
        return value
    }

    @Option({
        flags: '--revision <revision>',
        description: 'Expected grant revision for optimistic concurrency',
    })
    parseRevision(value: string): string {
        return value
    }

    @Option({
        flags: '--reason <text>',
        description: 'Audit reason for the rotation',
    })
    parseReason(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'retire',
    description: 'Retire a peer key immediately',
})
@Injectable()
export class PeerGrantsKeysRetireCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = keyActionInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [grantId, keyId] = parsed.data.args
            if (grantId === undefined || keyId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a peer grant id and key id are required',
                    },
                ])
            }
            const service = yield* PeerGrantsCommandService
            return yield* service.retireKey({
                grantId,
                keyId,
                ...(parsed.data.options.reason === undefined
                    ? {}
                    : { reason: parsed.data.options.reason }),
            })
        }).pipe(Effect.withSpan('cli.peer-grants.keys.retire.command'))
    }

    @Option({
        flags: '--reason <text>',
        description: 'Audit reason for retiring the key',
    })
    parseReason(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'revoke',
    description: 'Revoke a peer key and record its revocation',
})
@Injectable()
export class PeerGrantsKeysRevokeCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = keyActionInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [grantId, keyId] = parsed.data.args
            if (grantId === undefined || keyId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a peer grant id and key id are required',
                    },
                ])
            }
            const service = yield* PeerGrantsCommandService
            return yield* service.revokeKey({
                grantId,
                keyId,
                ...(parsed.data.options.reason === undefined
                    ? {}
                    : { reason: parsed.data.options.reason }),
            })
        }).pipe(Effect.withSpan('cli.peer-grants.keys.revoke.command'))
    }

    @Option({
        flags: '--reason <text>',
        description: 'Audit reason for revoking the key',
    })
    parseReason(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'keys',
    description: 'Inspect, rotate, retire and revoke peer keys',
    subCommands: [
        PeerGrantsKeysListCommand,
        PeerGrantsKeysRotateCommand,
        PeerGrantsKeysRetireCommand,
        PeerGrantsKeysRevokeCommand,
    ],
})
@Injectable()
export class PeerGrantsKeysCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `peer-grants keys list`, `rotate`, `retire` or `revoke`',
                },
            ])
        )
    }
}

@Command({
    name: 'peer-grants',
    description: 'Runtime-app peer grant keys lifecycle',
    subCommands: [PeerGrantsKeysCommand],
})
@Injectable()
export class PeerGrantsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message: 'choose `peer-grants keys ...`',
                },
            ])
        )
    }
}
