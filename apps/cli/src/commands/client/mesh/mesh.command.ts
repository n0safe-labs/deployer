import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { FleetIssuedToken } from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import {
    CliOutput,
    type CommandResult,
} from '../../../runtime/output-errors/cli-output'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import {
    MeshCommandService,
    type MeshAdmissionView,
    type MeshConnectView,
    type MeshGuestsView,
} from './mesh.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CliOutputShape } from '../../../runtime/output-errors/cli-output'

type Requirements = MeshCommandService | BffClient | CredentialStore | CliOutput

const noArgs = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

const issueInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        ttl: z.coerce.number().int().min(1).max(24).optional(),
        scope: z.string().trim().min(1).optional(),
        node: z.string().trim().min(1).max(128).optional(),
    }),
})

const revokeInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const connectInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

@SubCommand({
    name: 'admission',
    description: 'Show this node’s overlay admission',
})
@Injectable()
export class MeshAdmissionCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<MeshAdmissionView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* MeshCommandService
            return yield* service.admission()
        }).pipe(Effect.withSpan('cli.mesh.admission.command'))
    }
}

@SubCommand({
    name: 'retry-admission',
    description: 'Retry this node’s overlay address admission',
})
@Injectable()
export class MeshRetryAdmissionCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<MeshAdmissionView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* MeshCommandService
            return yield* service.retryAdmission()
        }).pipe(Effect.withSpan('cli.mesh.retry-admission.command'))
    }
}

@SubCommand({
    name: 'list',
    description: 'List time-boxed guest admissions and their events',
})
@Injectable()
export class MeshGuestsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<MeshGuestsView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* MeshCommandService
            return yield* service.listGuests()
        }).pipe(Effect.withSpan('cli.mesh.guests.list.command'))
    }
}

@SubCommand({
    name: 'issue',
    description: 'Issue a time-boxed, scoped guest admission token',
})
@Injectable()
export class MeshGuestsIssueCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FleetIssuedToken>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = issueInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* MeshCommandService
            return yield* service.issueGuest({
                ...(parsed.data.options.ttl === undefined
                    ? {}
                    : { ttlHours: parsed.data.options.ttl }),
                ...(parsed.data.options.scope === undefined
                    ? {}
                    : { scope: splitList(parsed.data.options.scope) }),
                ...(parsed.data.options.node === undefined
                    ? {}
                    : { nodeId: parsed.data.options.node }),
            })
        }).pipe(Effect.withSpan('cli.mesh.guests.issue.command'))
    }

    @Option({
        flags: '--ttl <hours>',
        description: 'Hours the guest is admitted (1-24)',
    })
    parseTtl(value: string): string {
        return value
    }

    @Option({
        flags: '--scope <scope>',
        description: 'Comma-separated scopes (mesh, console, lane:private, …)',
    })
    parseScope(value: string): string {
        return value
    }

    @Option({
        flags: '--node <id>',
        description: 'Bind the token to this node id',
    })
    parseNode(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'revoke',
    description: 'Revoke one guest admission',
})
@Injectable()
export class MeshGuestsRevokeCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly ok: boolean }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = revokeInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [nodeId] = parsed.data.args
            if (nodeId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a guest node id is required',
                    },
                ])
            }
            const service = yield* MeshCommandService
            return yield* service.revokeGuest(nodeId)
        }).pipe(Effect.withSpan('cli.mesh.guests.revoke.command'))
    }
}

@SubCommand({
    name: 'guests',
    description: 'List, issue and revoke guest admissions',
    subCommands: [
        MeshGuestsListCommand,
        MeshGuestsIssueCommand,
        MeshGuestsRevokeCommand,
    ],
})
@Injectable()
export class MeshGuestsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `mesh guests list`, `mesh guests issue` or `mesh guests revoke`',
                },
            ])
        )
    }
}

@SubCommand({
    name: 'connect',
    description: 'Preview an invite and write the mesh profile',
})
@Injectable()
export class MeshConnectCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<MeshConnectView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = connectInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [token] = parsed.data.args
            if (token === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'an invite token is required',
                    },
                ])
            }
            const service = yield* MeshCommandService
            return yield* service.connect({
                token,
                ...(parsed.data.options.api === undefined
                    ? {}
                    : { apiUrl: parsed.data.options.api }),
            })
        }).pipe(Effect.withSpan('cli.mesh.connect.command'))
    }
}

@SubCommand({
    name: 'list',
    description: 'Deprecated alias of `mesh guests list`',
})
@Injectable()
export class MeshAdmissionsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<MeshGuestsView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const output = yield* CliOutput
            yield* deprecation(output, 'mesh guests list')
            const service = yield* MeshCommandService
            return yield* service.listGuests()
        }).pipe(Effect.withSpan('cli.mesh.admissions.list.command'))
    }
}

@SubCommand({
    name: 'issue',
    description: 'Deprecated alias of `mesh guests issue`',
})
@Injectable()
export class MeshAdmissionsIssueCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FleetIssuedToken>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = issueInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const output = yield* CliOutput
            yield* deprecation(output, 'mesh guests issue')
            const service = yield* MeshCommandService
            return yield* service.issueGuest({
                ...(parsed.data.options.ttl === undefined
                    ? {}
                    : { ttlHours: parsed.data.options.ttl }),
                ...(parsed.data.options.scope === undefined
                    ? {}
                    : { scope: splitList(parsed.data.options.scope) }),
                ...(parsed.data.options.node === undefined
                    ? {}
                    : { nodeId: parsed.data.options.node }),
            })
        }).pipe(Effect.withSpan('cli.mesh.admissions.issue.command'))
    }

    @Option({
        flags: '--ttl <hours>',
        description: 'Hours the guest is admitted (1-24)',
    })
    parseTtl(value: string): string {
        return value
    }

    @Option({
        flags: '--scope <scope>',
        description: 'Comma-separated scopes (mesh, console, lane:private, …)',
    })
    parseScope(value: string): string {
        return value
    }

    @Option({
        flags: '--node <id>',
        description: 'Bind the token to this node id',
    })
    parseNode(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'revoke',
    description: 'Deprecated alias of `mesh guests revoke`',
})
@Injectable()
export class MeshAdmissionsRevokeCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly ok: boolean }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = revokeInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [nodeId] = parsed.data.args
            if (nodeId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a guest node id is required',
                    },
                ])
            }
            const output = yield* CliOutput
            yield* deprecation(output, 'mesh guests revoke')
            const service = yield* MeshCommandService
            return yield* service.revokeGuest(nodeId)
        }).pipe(Effect.withSpan('cli.mesh.admissions.revoke.command'))
    }
}

@SubCommand({
    name: 'admissions',
    description: 'Deprecated alias of `mesh guests`',
    subCommands: [
        MeshAdmissionsListCommand,
        MeshAdmissionsIssueCommand,
        MeshAdmissionsRevokeCommand,
    ],
})
@Injectable()
export class MeshAdmissionsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        '`mesh admissions` is deprecated; choose `mesh guests list`, `issue` or `revoke`',
                },
            ])
        )
    }
}

@Command({
    name: 'mesh',
    description: 'Inspect this node’s mesh admission and manage guest access',
    subCommands: [
        MeshAdmissionCommand,
        MeshRetryAdmissionCommand,
        MeshGuestsCommand,
        MeshConnectCommand,
        MeshAdmissionsCommand,
    ],
})
@Injectable()
export class MeshCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `mesh admission`, `mesh retry-admission`, `mesh guests`, `mesh connect` or the deprecated `mesh admissions`',
                },
            ])
        )
    }
}

function splitList(value: string): readonly string[] {
    return value
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
}

function deprecation(
    output: CliOutputShape,
    replacement: string
): Effect.Effect<void> {
    return output.log({
        level: 'warn',
        message: `\`mesh admissions\` is deprecated; use \`${replacement}\`.`,
    })
}
