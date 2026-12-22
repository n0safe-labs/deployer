import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { Command, Option } from '../../../runtime/command/effect-command'
import { CliOutput } from '../../../runtime/output-errors/cli-output'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { LoginCommandService } from './login.service'

import type { LoginView } from './login.service'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CliError } from '../../../runtime/output-errors/errors'

type LoginRequirements = LoginCommandService | CredentialStore | CliOutput

const loginInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        profile: z.string().min(1).max(32).optional(),
        noBrowser: z.boolean().default(false),
    }),
})

@Command({
    name: 'login',
    description: 'Authenticate with the Better Auth device flow',
})
@Injectable()
export class LoginCommand extends CliCommand<LoginRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<LoginView>,
        CommandUsageError | CliError,
        LoginRequirements
    > {
        return Effect.gen(function* () {
            const parsed = loginInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* LoginCommandService
            const output = yield* CliOutput
            return yield* service.run({
                ...(parsed.data.options.api === undefined
                    ? {}
                    : { apiUrl: parsed.data.options.api }),
                ...(parsed.data.options.profile === undefined
                    ? {}
                    : { profile: parsed.data.options.profile }),
                noBrowser: parsed.data.options.noBrowser,
                onPrompt: (prompt) => {
                    Effect.runSync(
                        output.progress({
                            step: 'login',
                            state: 'start',
                            message: prompt,
                        })
                    )
                },
            })
        }).pipe(Effect.withSpan('cli.login.command'))
    }

    @Option({
        flags: '--profile <name>',
        description: 'Credential profile to write',
    })
    parseProfile(value: string): string {
        return value
    }

    @Option({
        flags: '--no-browser',
        description: 'Do not try to open the approval page',
    })
    parseNoBrowser(): boolean {
        return true
    }
}
