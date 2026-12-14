import { Context, Effect } from 'effect'

import type { FleetActivity, FleetActivityItem } from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { CommandUsageError } from '../../../runtime/output-errors/errors'

import type { CredentialStore } from '../../../client/credential-store'
import type { StreamSource } from '../../../client/streams'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

export type EventsOptions = {
    readonly status?: FleetActivityItem['status']
    readonly source?: string
    readonly since?: string
    readonly limit: number
    readonly offset: number
}

export type EventsCommandServiceShape = {
    readonly list: (
        options: EventsOptions
    ) => Effect.Effect<
        CommandResult<FleetActivity>,
        CommandError,
        BffClient | CredentialStore
    >
    /** The live engine-activity event iterator. */
    readonly follow: (options: {
        readonly status?: FleetActivityItem['status']
        readonly source?: string
    }) => Effect.Effect<
        StreamSource<FleetActivityItem>,
        CommandError,
        BffClient | CredentialStore
    >
}

class EventsCommandServiceImpl implements EventsCommandServiceShape {
    list(
        options: EventsOptions
    ): ReturnType<EventsCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const cutoff =
                options.since === undefined
                    ? undefined
                    : parseSince(options.since)
            if (cutoff === undefined && options.since !== undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['options', 'since'],
                        message: `expected a duration such as 15m or 1h, received "${options.since}"`,
                    },
                ])
            }
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.fleet.activity({
                query: {
                    limit: options.limit,
                    offset: options.offset,
                    ...(options.status === undefined
                        ? {}
                        : { status: options.status }),
                    ...(options.source === undefined
                        ? {}
                        : { source: options.source }),
                },
            })
            const filtered =
                cutoff === undefined
                    ? page.items
                    : page.items.filter(
                          (item) => Date.parse(item.occurredAt) >= cutoff
                      )
            const view =
                cutoff === undefined
                    ? page
                    : {
                          ...page,
                          items: filtered,
                          total: filtered.length,
                      }
            return {
                data: view,
                human: renderActivity(view),
            }
        }).pipe(Effect.withSpan('cli.events.list'))
    }

    follow(options: {
        readonly status?: FleetActivityItem['status']
        readonly source?: string
    }): ReturnType<EventsCommandServiceShape['follow']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            return yield* client.fleet.activityStream({
                query: {
                    ...(options.status === undefined
                        ? {}
                        : { status: options.status }),
                    ...(options.source === undefined
                        ? {}
                        : { source: options.source }),
                },
            })
        }).pipe(Effect.withSpan('cli.events.follow'))
    }
}

const DURATION = /^(\d+)(s|m|h|d)$/

/** `15m` → epoch ms 15 minutes ago. ISO dates are accepted as a floor. */
export function parseSince(value: string): number | undefined {
    const duration = DURATION.exec(value.trim())
    if (duration !== null) {
        const amount = Number(duration[1])
        const unit = duration[2]
        const multiplier =
            unit === 's'
                ? 1_000
                : unit === 'm'
                  ? 60_000
                  : unit === 'h'
                    ? 3_600_000
                    : 86_400_000
        return Date.now() - amount * multiplier
    }
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? undefined : parsed
}

function renderActivity(page: FleetActivity): string {
    if (page.items.length === 0) {
        const notChecked =
            page.notChecked.length === 0
                ? ''
                : ` Not checked: ${page.notChecked.join(', ')}.`
        return `No engine activity.${notChecked}`
    }
    const lines = page.items.map((item) => {
        const subject =
            item.subject === null || item.subject.length === 0
                ? ''
                : `  ${item.subject}`
        const message =
            item.message === null || item.message.length === 0
                ? ''
                : `  ${item.message}`
        return `${item.occurredAt}  ${item.severity}  ${item.source}/${item.action}  ${item.status}${subject}${message}`
    })
    if (page.total !== null) {
        lines.push(`Total: ${String(page.total)}`)
    }
    if (page.notChecked.length > 0) {
        lines.push(`Not checked: ${page.notChecked.join(', ')}`)
    }
    return lines.join('\n')
}

export class EventsCommandService extends Context.Service<
    EventsCommandService,
    EventsCommandServiceShape
>()('cli/commands/EventsCommandService') {
    static readonly live = EventsCommandServiceImpl
}
