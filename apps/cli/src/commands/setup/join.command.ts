import { randomUUID } from 'node:crypto'

import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { forEachStream } from '../../client/streams'
import { SetupSessionClient } from '../../local/clients/setup-session-client'
import { Command, Option } from '../../runtime/command/effect-command'
import { CliOutput } from '../../runtime/output-errors/cli-output'
import { CliError, CommandUsageError } from '../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../cli-command'

import type { CommandError } from '../../runtime/command/effect-command'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

const joinInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        token: z.string().min(1).optional(),
        tokenFile: z.string().min(1).optional(),
        serverUrl: z.url().optional(),
    }),
})

type JoinRequirements = SetupSessionClient | CliOutput

@Command({
    name: 'join',
    description: 'Join this node to an existing cluster through a setup token',
})
@Injectable()
export class JoinCommand extends CliCommand<JoinRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ target: string }>,
        CommandError,
        JoinRequirements
    > {
        return Effect.gen(function* () {
            const parsed = joinInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [target] = parsed.data.args
            if (target === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a target URL is required' },
                ])
            }
            const token =
                parsed.data.options.token ??
                (parsed.data.options.tokenFile === undefined
                    ? undefined
                    : yield* readTokenFile(parsed.data.options.tokenFile))
            if (token === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['options', 'token'],
                        message:
                            'a join token is required (use --token or --token-file)',
                    },
                ])
            }

            const client = yield* SetupSessionClient
            const output = yield* CliOutput
            const snapshot = yield* client.snapshot()
            const revision = snapshot.revision + 1
            const operationId = randomUUID()

            yield* client.update({
                revision,
                commandId: operationId,
                patch: {
                    strategy: 'remote',
                    token,
                    serverUrl: parsed.data.options.serverUrl ?? target,
                },
                secrets: [],
            })

            // The engine, not the CLI, decides whether a remote join has every
            // field it needs. Applying an invalid revision is the failure mode
            // this gate exists to prevent.
            const validation = yield* client.validate({ revision })
            if (!validation.valid) {
                return yield* new CliError({
                    code: 'JOIN_INVALID',
                    exitCode: 2,
                    reason: `The join configuration is invalid (${String(validation.issues.length)} issue(s)).`,
                    details: { issues: validation.issues },
                })
            }

            const applied = yield* client.apply({ revision, operationId })
            if (applied.status === 'failed') {
                return yield* new CliError({
                    code: applied.error?.code ?? 'JOIN_FAILED',
                    exitCode: 4,
                    reason:
                        applied.error?.message ??
                        'The node could not join the cluster.',
                })
            }
            const events = yield* client.events()
            yield* forEachStream(events, (event) => {
                if (event.type === 'log') {
                    Effect.runSync(
                        output.text(`${event.stepId}: ${event.message}`)
                    )
                }
                if (event.type === 'terminal') {
                    Effect.runSync(output.text(`Setup ${event.status}.`))
                }
                return event.type !== 'terminal'
            })

            return {
                data: { target },
                human:
                    applied.status === 'succeeded'
                        ? `Joined the cluster at ${target}.`
                        : `Join request submitted to ${target}; the run is ${applied.status}.`,
            }
        }).pipe(Effect.withSpan('cli.join.command'))
    }

    @Option({
        flags: '--token <token>',
        description: 'Join token issued by the fleet',
    })
    parseToken(value: string): string {
        return value
    }

    @Option({
        flags: '--token-file <path>',
        description: 'Read the join token from a 0600 file',
    })
    parseTokenFile(value: string): string {
        return value
    }

    @Option({
        flags: '--server-url <url>',
        description: 'Address this node advertises to the cluster',
    })
    parseServerUrl(value: string): string {
        return value
    }
}

function readTokenFile(path: string): Effect.Effect<string, CliError> {
    return Effect.tryPromise({
        try: async () => {
            const { readFile } = await import('node:fs/promises')
            return (await readFile(path, 'utf8')).trim()
        },
        catch: (cause) =>
            new CliError({
                code: 'JOIN_TOKEN_UNREADABLE',
                exitCode: 5,
                reason:
                    cause instanceof Error
                        ? `Could not read the join token: ${cause.message}`
                        : 'Could not read the join token.',
                cause,
            }),
    })
}
