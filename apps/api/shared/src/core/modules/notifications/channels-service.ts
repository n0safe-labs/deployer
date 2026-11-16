import { Context, Effect } from 'effect'

import {
    NotificationChannelInvalid,
    NotificationChannelNotFound,
} from './errors'
import { NOTIFIABLE_EVENT_TYPES, type ChannelKind } from './types'

import type { NotificationDispatcherShape } from './dispatcher'
import type {
    ChannelPatch,
    NotificationChannelRow,
    NotificationRepositoryShape,
} from './repository'
import type { DeliveryOutcome } from './types'
import type { StorageFailure } from '../database/storage'

export type NotificationChannelView = {
    readonly id: string
    readonly scope: 'platform' | 'project'
    readonly projectId: string | null
    readonly kind: ChannelKind
    readonly name: string
    readonly maskedTarget: string | null
    readonly eventTypes: string[]
    readonly enabled: boolean
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type CreateChannelInput = {
    readonly scope: 'platform' | 'project'
    readonly projectId?: string | undefined
    readonly kind: ChannelKind
    readonly name: string
    readonly url?: string | undefined
    readonly signingSecret?: string | undefined
    readonly userIds?: readonly string[] | undefined
    readonly eventTypes?: readonly string[] | undefined
    readonly enabled?: boolean | undefined
}

export type UpdateChannelInput = {
    readonly kind?: ChannelKind | undefined
    readonly name?: string | undefined
    readonly url?: string | undefined
    readonly signingSecret?: string | undefined
    readonly userIds?: readonly string[] | undefined
    readonly eventTypes?: readonly string[] | undefined
    readonly enabled?: boolean | undefined
}

export const HTTP_CHANNEL_KINDS: readonly ChannelKind[] = [
    'slack',
    'discord',
    'webhook',
]

/**
 * The secret is never returned. The mask keeps the origin (which host, so an operator
 * can tell two Slack workspaces apart) and the last four characters of the path (which
 * webhook), and nothing else: the token that grants posting never leaves the service.
 */
export function maskTarget(target: string | null): string | null {
    if (target === null) return null
    try {
        const url = new URL(target)
        const last = url.pathname.split('/').filter(Boolean).pop() ?? ''
        return `${url.origin}/…${last.slice(-4)}`
    } catch {
        return '…'
    }
}

const viewOf = (row: NotificationChannelRow): NotificationChannelView => ({
    id: row.id,
    scope: row.scope,
    projectId: row.projectId,
    kind: row.kind,
    name: row.name,
    maskedTarget: maskTarget(row.target),
    eventTypes: [...row.eventTypes],
    enabled: row.enabled,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const invalid = (reason: string) => new NotificationChannelInvalid({ reason })

const fail = (reason: string) => Effect.fail(invalid(reason))

/** A URL is validated for SHAPE here (https, absolute); SSRF is enforced at send time. */
const assertUsableUrl = (
    raw: string
): Effect.Effect<string, NotificationChannelInvalid> =>
    Effect.suspend(() => {
        try {
            const url = new URL(raw)
            if (url.protocol !== 'https:')
                return Effect.fail(invalid('channel URL must use https'))
            if (url.hostname === '')
                return Effect.fail(invalid('channel URL must have a host'))
            return Effect.succeed(raw)
        } catch {
            return Effect.fail(invalid('channel URL is not a valid URL'))
        }
    })

const assertEventTypes = (
    eventTypes: readonly string[]
): Effect.Effect<readonly string[], NotificationChannelInvalid> => {
    const known: readonly string[] = NOTIFIABLE_EVENT_TYPES
    const unknown = eventTypes.filter((type) => !known.includes(type))
    return unknown.length === 0
        ? Effect.succeed(eventTypes)
        : Effect.fail(invalid(`unknown event type(s): ${unknown.join(', ')}`))
}

export type NotificationChannelsServiceShape = {
    readonly list: (
        projectId: string | null
    ) => Effect.Effect<NotificationChannelView[], StorageFailure>
    readonly create: (
        input: CreateChannelInput
    ) => Effect.Effect<
        NotificationChannelView,
        StorageFailure | NotificationChannelInvalid
    >
    readonly update: (
        channelId: string,
        input: UpdateChannelInput
    ) => Effect.Effect<
        NotificationChannelView,
        | StorageFailure
        | NotificationChannelInvalid
        | NotificationChannelNotFound
    >
    readonly remove: (
        channelId: string
    ) => Effect.Effect<void, StorageFailure | NotificationChannelNotFound>
    /** Real delivery through the adapter, reporting what the target answered. */
    readonly test: (
        channelId: string
    ) => Effect.Effect<
        DeliveryOutcome,
        StorageFailure | NotificationChannelNotFound
    >
}

/**
 * Channel configuration (`OBS-013`): CRUD plus a real test delivery.
 *
 * The write path validates shape and never echoes the secret back; the read path
 * masks it. Everything else (adapter support, target reachability) is answered by an
 * actual send, not by a stored `verified` flag that would go stale.
 */
export class NotificationChannelsService extends Context.Service<
    NotificationChannelsService,
    NotificationChannelsServiceShape
>()('shared/NotificationChannelsService') {
    static readonly live = class NotificationChannelsServiceImpl implements NotificationChannelsServiceShape {
        constructor(
            private readonly repository: NotificationRepositoryShape,
            private readonly dispatcher: NotificationDispatcherShape
        ) {}

        list(
            projectId: string | null
        ): Effect.Effect<NotificationChannelView[], StorageFailure> {
            return Effect.map(this.repository.listChannels(projectId), (rows) =>
                rows.map(viewOf)
            )
        }

        create(
            input: CreateChannelInput
        ): Effect.Effect<
            NotificationChannelView,
            StorageFailure | NotificationChannelInvalid
        > {
            const { repository } = this
            return Effect.gen(function* () {
                if (input.scope === 'project' && input.projectId === undefined)
                    return yield* fail('project channels need a project id')
                if (input.scope === 'platform' && input.projectId !== undefined)
                    return yield* fail(
                        'platform channels are not project-scoped'
                    )

                const eventTypes = yield* assertEventTypes(
                    input.eventTypes ?? []
                )
                if (input.name.trim().length === 0)
                    return yield* fail('channel name is required')

                const isHttp = HTTP_CHANNEL_KINDS.includes(input.kind)
                const url =
                    input.url === undefined
                        ? null
                        : yield* assertUsableUrl(input.url)
                if (isHttp && url === null)
                    return yield* fail(`${input.kind} channels need a URL`)
                if (input.kind === 'push') {
                    if ((input.userIds ?? []).length === 0)
                        return yield* fail(
                            'push channels need at least one user id'
                        )
                    if (url !== null)
                        return yield* fail('push channels do not take a URL')
                }

                const row = yield* repository.createChannel({
                    scope: input.scope,
                    projectId: input.projectId ?? null,
                    kind: input.kind,
                    name: input.name,
                    target: url,
                    signingSecret: input.signingSecret ?? null,
                    config: { userIds: input.userIds ?? [] },
                    eventTypes,
                    enabled: input.enabled ?? true,
                })
                return viewOf(row)
            })
        }

        update(
            channelId: string,
            input: UpdateChannelInput
        ): Effect.Effect<
            NotificationChannelView,
            | StorageFailure
            | NotificationChannelInvalid
            | NotificationChannelNotFound
        > {
            const { repository } = this
            return Effect.gen(function* () {
                const existing = yield* repository.findChannel(channelId)
                if (existing === null)
                    return yield* new NotificationChannelNotFound({
                        channelId,
                    })

                const patch: ChannelPatch = {}
                if (input.kind !== undefined) patch.kind = input.kind
                if (input.name !== undefined) patch.name = input.name
                if (input.enabled !== undefined) patch.enabled = input.enabled
                if (input.eventTypes !== undefined)
                    patch.eventTypes = yield* assertEventTypes(input.eventTypes)
                if (input.url !== undefined)
                    patch.target = yield* assertUsableUrl(input.url)
                if (input.signingSecret !== undefined)
                    patch.signingSecret = input.signingSecret
                if (input.userIds !== undefined)
                    patch.config = { userIds: input.userIds }

                const row = yield* repository.updateChannel(channelId, patch)
                if (row === null)
                    return yield* new NotificationChannelNotFound({
                        channelId,
                    })
                return viewOf(row)
            })
        }

        remove(
            channelId: string
        ): Effect.Effect<void, StorageFailure | NotificationChannelNotFound> {
            const { repository } = this
            return Effect.gen(function* () {
                const deleted = yield* repository.deleteChannel(channelId)
                if (!deleted)
                    return yield* new NotificationChannelNotFound({ channelId })
            })
        }

        test(
            channelId: string
        ): Effect.Effect<
            DeliveryOutcome,
            StorageFailure | NotificationChannelNotFound
        > {
            return this.dispatcher.testChannel(channelId)
        }
    }
}
