import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { Command, Option } from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { LogoutCommandService } from './logout.service'

import type { LogoutView } from './logout.service'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CliError } from '../../../runtime/output-errors/errors'

type LogoutRequirements = LogoutCommandService | CredentialStore

const logoutInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        profile: z.string().min(1).max(32).optional(),
        all: z.boolean().default(false),
    }),
})

@Command({
    name: 'logout',
    description: 'Revoke the server session and remove stored credentials',
})
@Injectable()
export class LogoutCommand extends CliCommand<LogoutRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<LogoutView>,
        CommandUsageError | CliError,
        LogoutRequirements
    > {
        return Effect.gen(function* () {
            const parsed = logoutInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* LogoutCommandService
            return yield* service.run({
                ...(parsed.data.options.api === undefined
                    ? {}
                    : { apiUrl: parsed.data.options.api }),
                ...(parsed.data.options.profile === undefined
                    ? {}
                    : { profile: parsed.data.options.profile }),
                all: parsed.data.options.all,
            })
        }).pipe(Effect.withSpan('cli.logout.command'))
    }

    @Option({
        flags: '--profile <name>',
        description: 'Credential profile to remove',
    })
    parseProfile(value: string): string {
        return value
    }

    @Option({
        flags: '--all',
        description:
            'Revoke the account session and remove every profile for the API',
    })
    parseAll(): boolean {
        return true
    }
}
