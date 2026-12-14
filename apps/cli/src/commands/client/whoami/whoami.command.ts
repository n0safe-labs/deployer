import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { Command, Option } from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { WhoamiCommandService } from './whoami.service'

import type { WhoamiView } from './whoami.service'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CliError } from '../../../runtime/output-errors/errors'

type WhoamiRequirements = WhoamiCommandService | CredentialStore

const whoamiInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        profile: z.string().min(1).max(32).optional(),
        verify: z.boolean().default(false),
    }),
})

@Command({
    name: 'whoami',
    description: 'Show the stored credential and, optionally, verify it',
})
@Injectable()
export class WhoamiCommand extends CliCommand<WhoamiRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<WhoamiView>,
        CommandUsageError | CliError,
        WhoamiRequirements
    > {
        return Effect.gen(function* () {
            const parsed = whoamiInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* WhoamiCommandService
            return yield* service.run({
                ...(parsed.data.options.api === undefined
                    ? {}
                    : { apiUrl: parsed.data.options.api }),
                ...(parsed.data.options.profile === undefined
                    ? {}
                    : { profile: parsed.data.options.profile }),
                verify: parsed.data.options.verify,
            })
        }).pipe(Effect.withSpan('cli.whoami.command'))
    }

    @Option({
        flags: '--profile <name>',
        description: 'Credential profile to read',
    })
    parseProfile(value: string): string {
        return value
    }

    @Option({
        flags: '--verify',
        description: 'Ask the API whether the session is still valid',
    })
    parseVerify(): boolean {
        return true
    }
}
