import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { OrchestratorLifecycleResult } from '@deployer/orchestrator-contracts'

import { forEachStream } from '../../../client/streams'
import { OrchestratorClient } from '../../../local/clients/orchestrator-client'
import { CliOutput } from '../../../runtime/output-errors/cli-output'
import { Command, Option } from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

const logsInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        follow: z.boolean().default(false),
        tail: z.coerce.number().int().min(1).max(5000).default(200),
        since: z.string().trim().min(1).max(64).optional(),
    }),
})

const restartInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

@Command({
    name: 'logs',
    description: 'Stream a platform service’s logs (orchestrator-backed)',
})
@Injectable()
export class PlatformLogsCommand extends CliCommand<
    OrchestratorClient | CliOutput
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<never>,
        CommandError,
        OrchestratorClient | CliOutput
    > {
        return Effect.gen(function* () {
            const parsed = logsInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [service] = parsed.data.args
            if (service === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a platform service name is required',
                    },
                ])
            }
            const orchestrator = yield* OrchestratorClient
            const output = yield* CliOutput
            const events = yield* orchestrator.platformLogs({
                service,
                follow: parsed.data.options.follow,
                tail: parsed.data.options.tail,
                ...(parsed.data.options.since === undefined
                    ? {}
                    : { since: parsed.data.options.since }),
            })

            yield* forEachStream(events, (event) => {
                if (event.type === 'ended') {
                    if (
                        event.reason !== undefined &&
                        output.mode === 'human' &&
                        !output.quiet
                    ) {
                        Effect.runSync(output.text(event.reason))
                    }
                    return false
                }
                Effect.runSync(
                    output.mode === 'json'
                        ? output.record(event)
                        : output.text(
                              event.node === undefined
                                  ? event.line
                                  : `[${event.node}] ${event.line}`
                          )
                )
                return true
            })

            return { data: undefined as never, human: '', streamed: true }
        }).pipe(Effect.withSpan('cli.logs.command'))
    }

    @Option({
        flags: '-f, --follow',
        description: 'Follow the platform service log',
    })
    parseFollow(): boolean {
        return true
    }

    @Option({
        flags: '--tail <count>',
        description: 'Lines to read (1-5000, default 200)',
    })
    parseTail(value: string): string {
        return value
    }

    @Option({
        flags: '--since <duration>',
        description: 'Only lines newer than 15m, 1h, 2d or an ISO date',
    })
    parseSince(value: string): string {
        return value
    }
}

@Command({
    name: 'restart',
    description: 'Restart a platform service through the orchestrator',
})
@Injectable()
export class PlatformRestartCommand extends CliCommand<OrchestratorClient> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<OrchestratorLifecycleResult>,
        CommandError,
        OrchestratorClient
    > {
        return Effect.gen(function* () {
            const parsed = restartInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [service] = parsed.data.args
            if (service === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a platform service name is required',
                    },
                ])
            }
            const orchestrator = yield* OrchestratorClient
            const result = yield* orchestrator.restartPlatformService({
                service,
            })
            return {
                data: result,
                human:
                    result.detail === undefined
                        ? `Restarted ${service}.`
                        : `Restarted ${service}: ${result.detail}`,
            }
        }).pipe(Effect.withSpan('cli.restart.command'))
    }
}
