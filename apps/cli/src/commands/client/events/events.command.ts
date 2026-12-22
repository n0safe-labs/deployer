import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { FleetActivity } from '@deployer/bff-contracts'

import { forEachStream } from '../../../client/streams'
import { Command, Option } from '../../../runtime/command/effect-command'
import { CliOutput } from '../../../runtime/output-errors/cli-output'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { EventsCommandService } from './events.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements =
    EventsCommandService | BffClient | CredentialStore | CliOutput

const activityStatuses = [
    'queued',
    'running',
    'completed',
    'error',
    'info',
] as const

const eventsInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        follow: z.boolean().default(false),
        type: z.string().trim().min(1).max(64).optional(),
        status: z.enum(activityStatuses).optional(),
        since: z.string().trim().min(1).max(64).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        offset: z.coerce.number().int().min(0).default(0),
    }),
})

@Command({
    name: 'events',
    description:
        'Read engine activity (container/image/network/service events) for this node',
})
@Injectable()
export class EventsCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FleetActivity | null>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = eventsInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* EventsCommandService
            if (parsed.data.options.follow) {
                const output = yield* CliOutput
                const events = yield* service.follow({
                    ...(parsed.data.options.type === undefined
                        ? {}
                        : { source: parsed.data.options.type }),
                    ...(parsed.data.options.status === undefined
                        ? {}
                        : { status: parsed.data.options.status }),
                })
                yield* forEachStream(events, (item) => {
                    Effect.runSync(
                        output.mode === 'json'
                            ? output.record(item)
                            : output.text(
                                  `${item.occurredAt}  ${item.severity}  ${item.source}/${item.action}  ${item.status}${item.subject === null ? '' : `  ${item.subject}`}${item.message === null ? '' : `  ${item.message}`}`
                              )
                    )
                    return true
                })
                return { data: null, human: '', streamed: true }
            }
            return yield* service.list({
                ...(parsed.data.options.type === undefined
                    ? {}
                    : { source: parsed.data.options.type }),
                ...(parsed.data.options.status === undefined
                    ? {}
                    : { status: parsed.data.options.status }),
                ...(parsed.data.options.since === undefined
                    ? {}
                    : { since: parsed.data.options.since }),
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
            })
        }).pipe(Effect.withSpan('cli.events.command'))
    }

    @Option({
        flags: '-f, --follow',
        description: 'Follow the activity stream (not contract-backed yet)',
    })
    parseFollow(): boolean {
        return true
    }

    @Option({
        flags: '--type <source>',
        description: 'Only this engine activity source',
    })
    parseType(value: string): string {
        return value
    }

    @Option({
        flags: '--status <status>',
        description: `Only this status: ${activityStatuses.join(' | ')}`,
    })
    parseStatus(value: string): string {
        return value
    }

    @Option({
        flags: '--since <duration>',
        description: 'Only activity newer than 15m, 1h, 2d or an ISO date',
    })
    parseSince(value: string): string {
        return value
    }

    @Option({
        flags: '--limit <count>',
        description: 'Page size (1-200, default 50)',
    })
    parseLimit(value: string): string {
        return value
    }

    @Option({
        flags: '--offset <count>',
        description: 'Rows to skip (default 0)',
    })
    parseOffset(value: string): string {
        return value
    }
}
