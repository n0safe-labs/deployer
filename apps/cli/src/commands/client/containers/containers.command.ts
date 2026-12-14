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

import {
    ContainersCommandService,
    type ContainerExecView,
} from './containers.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

type Requirements = ContainersCommandService | BffClient | CredentialStore

const shells = ['bash', 'sh', 'zsh', 'ash'] as const

const execInput = z.object({
    args: z.array(z.string()).min(2),
    options: globalOptions.extend({
        shell: z.enum(shells).default('sh'),
        user: z.string().trim().min(1).max(128).optional(),
        workdir: z.string().trim().min(1).max(4096).optional(),
    }),
})

@SubCommand({
    name: 'exec',
    description: 'Run one command in a container and print its output',
})
@Injectable()
export class ContainersExecCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ContainerExecView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = execInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [containerId, ...command] = parsed.data.args
            if (containerId === undefined || command.length === 0) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message:
                            'a container id and a command are required: `containers exec <id> -- <cmd...>`',
                    },
                ])
            }
            const service = yield* ContainersCommandService
            return yield* service.exec({
                containerId,
                command,
                shell: parsed.data.options.shell,
                ...(parsed.data.options.user === undefined
                    ? {}
                    : { user: parsed.data.options.user }),
                ...(parsed.data.options.workdir === undefined
                    ? {}
                    : { workingDir: parsed.data.options.workdir }),
            })
        }).pipe(Effect.withSpan('cli.containers.exec.command'))
    }

    @Option({
        flags: '--shell <shell>',
        description: `Shell to open: ${shells.join(' | ')} (default sh)`,
    })
    parseShell(value: string): string {
        return value
    }

    @Option({
        flags: '--user <name>',
        description: 'Run the command as this container user',
    })
    parseUser(value: string): string {
        return value
    }

    @Option({
        flags: '--workdir <path>',
        description: 'Working directory inside the container',
    })
    parseWorkdir(value: string): string {
        return value
    }
}

@Command({
    name: 'containers',
    description: 'Operate on containers',
    subCommands: [ContainersExecCommand],
})
@Injectable()
export class ContainersCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `containers exec <containerId> -- <cmd...>`',
                },
            ])
        )
    }
}
