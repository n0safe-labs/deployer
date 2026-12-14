import { Context, Effect } from 'effect'

import {
    CHANNEL_SECRET_FIELDS,
    CHANNEL_SPECS,
    channelReadiness,
    eventRulesFor,
    isUserManagedChannelName,
    parseChannelSecrets,
    transportConfigOf,
    type ChannelEventRuleView,
    type ChannelSecrets,
    type ChannelSpec,
    type NotificationChannelConfig,
    type NotificationChannelEventRule,
    type NotificationSeverity,
} from '../channel-config'
import { isValidEmailAddress, normalizeRecipients } from '../channels/smtp/smtp'
import {
    NotificationChannelInvalid,
    NotificationChannelNotFound,
} from '../errors'
import { NOTIFIABLE_EVENT_TYPES, type ChannelKind } from '../types'

import type { NotificationDispatcherShape } from '../dispatcher/dispatcher'
import type {
    ChannelConfig,
    ChannelPatch,
    DeliveryAttemptRow,
    NotificationChannelRow,
    NotificationRepositoryShape,
} from '../repository'
import type { DeliveryOutcome } from '../types'
import type { StorageFailure } from '../../database/storage'

export type NotificationChannelView = {
    readonly id: string
    readonly scope: 'platform' | 'project'
    readonly projectId: string | null
    readonly kind: ChannelKind
    readonly name: string
    readonly maskedTarget: string | null
    /** Non-secret adapter configuration; credentials are never part of a read. */
    readonly config: NotificationChannelConfig
    /** Explicit per-event switches, including muted ones. */
    readonly eventRules: ChannelEventRuleView[]
    readonly severityThreshold: NotificationSeverity | null
    /** Enough configuration to attempt a delivery (reachability is only a send's answer). */
    readonly configured: boolean
    readonly notConfiguredReason: string | null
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
    /** Write-only credentials; omitted fields are stored as absent. */
    readonly secrets?: ChannelSecrets | undefined
    readonly userIds?: readonly string[] | undefined
    /** `email` / `resend` kinds: non-secret addresses that receive the notification. */
    readonly recipients?: readonly string[] | undefined
    /** Transport-specific non-secret configuration (`topic`, `from`, `priority`, …). */
    readonly config?: NotificationChannelConfig | undefined
    /** `[]` means every notifiable event type. */
    readonly eventTypes?: readonly string[] | undefined
    readonly eventRules?:
        Readonly<Record<string, NotificationChannelEventRule>> | undefined
    readonly severityThreshold?: NotificationSeverity | null | undefined
    readonly enabled?: boolean | undefined
}

export type UpdateChannelInput = {
    readonly kind?: ChannelKind | undefined
    readonly name?: string | undefined
    readonly url?: string | undefined
    readonly signingSecret?: string | undefined
    readonly secrets?: ChannelSecrets | undefined
    readonly userIds?: readonly string[] | undefined
    readonly recipients?: readonly string[] | undefined
    readonly config?: NotificationChannelConfig | undefined
    readonly eventTypes?: readonly string[] | undefined
    readonly eventRules?:
        Readonly<Record<string, NotificationChannelEventRule>> | undefined
    readonly severityThreshold?: NotificationSeverity | null | undefined
    readonly enabled?: boolean | undefined
}

/** Kinds whose adapter posts to an operator-supplied https URL. */
export const HTTP_CHANNEL_KINDS: readonly ChannelKind[] = Object.values(
    CHANNEL_SPECS
)
    .filter((spec: ChannelSpec) => spec.requiresTarget)
    .map((spec) => spec.kind)

const KNOWN_SEVERITIES: readonly NotificationSeverity[] = [
    'critical',
    'warning',
    'info',
    'resolved',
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

/**
 * A read never returns Apprise destinations, including from a row written before
 * they moved into the sealed blob.
 */
const readableConfig = (
    config: NotificationChannelConfig
): NotificationChannelConfig => {
    const copy: NotificationChannelConfig = { ...config }
    delete copy.urls
    return copy
}

const viewOf = (row: NotificationChannelRow): NotificationChannelView => {
    const readiness = channelReadiness({
        kind: row.kind,
        target: row.target,
        config: row.config,
        secrets: parseChannelSecrets(row.secrets),
    })
    return {
        id: row.id,
        scope: row.scope,
        projectId: row.projectId,
        kind: row.kind,
        name: row.name,
        maskedTarget: maskTarget(row.target),
        config: readableConfig(row.config),
        eventRules: eventRulesFor(row.config),
        severityThreshold: row.config.severityThreshold ?? null,
        configured: readiness.configured,
        notConfiguredReason: readiness.reason,
        eventTypes: [...row.eventTypes],
        enabled: row.enabled,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export type DeliveryLedgerInput = {
    readonly channelId?: string | undefined
    readonly cursor?: string | undefined
    readonly limit?: number | undefined
}

export type DeliveryLedgerEntry = {
    readonly id: string
    readonly channelId: string
    readonly channelName: string | null
    /** `test` and `suppressed` are derived from durable facts, not a stored flag. */
    readonly kind: 'alert' | 'test' | 'suppressed'
    readonly eventType: string | null
    readonly status: 'delivered' | 'failed' | 'suppressed'
    readonly statusCode: number | null
    readonly error: string | null
    /** HTTP attempts made inside the adapter's bounded retry budget. */
    readonly attempts: number
    readonly createdAt: Date
}

export type DeliveryLedgerPage = {
    readonly deliveries: DeliveryLedgerEntry[]
    readonly nextCursor: string | null
}

export const DEFAULT_LEDGER_LIMIT = 25

/** Cursor = the last row's id: one opaque handle, resolved by the database. */
export function encodeDeliveryCursor(row: { readonly id: string }): string {
    return row.id
}

/**
 * A test row has no incident, so it has no event: that is the only reliable
 * distinction between a test and an alert, and it is a database fact.
 */
const deliveryViewOf = (row: DeliveryAttemptRow): DeliveryLedgerEntry => ({
    id: row.id,
    channelId: row.channelId,
    channelName: row.channelName,
    kind:
        row.eventType === null
            ? 'test'
            : row.status === 'suppressed'
              ? 'suppressed'
              : 'alert',
    eventType: row.eventType,
    status: row.status,
    statusCode: row.statusCode,
    error: row.error,
    attempts: row.attempts,
    createdAt: row.createdAt,
})

/** An unreadable cursor restarts the ledger rather than failing the read. */
export function parseDeliveryCursor(
    cursor: string | undefined
): { readonly id: string } | null {
    if (cursor === undefined) return null
    const id = cursor.trim()
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        id
    )
        ? { id }
        : null
}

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

/** Email addresses are non-secret, but still validated before a row can store them. */
const assertRecipients = (
    recipients: readonly string[]
): Effect.Effect<readonly string[], NotificationChannelInvalid> => {
    const normalized = normalizeRecipients(recipients)
    return normalized.some((recipient) => !isValidEmailAddress(recipient))
        ? Effect.fail(invalid('email recipients must be valid addresses'))
        : Effect.succeed(normalized)
}

/**
 * Validate the matrix server-side.
 *
 * The event taxonomy is the service's: an unknown type is refused rather than
 * stored, because a switch that names nothing is worse than no switch. An
 * unknown severity is refused for the same reason.
 */
const assertEventRules = (
    rules: Readonly<Record<string, NotificationChannelEventRule>>
): Effect.Effect<
    Readonly<Record<string, NotificationChannelEventRule>>,
    NotificationChannelInvalid
> => {
    const entries = Object.entries(rules)
    const unknown = entries
        .map(([type]) => type)
        .filter(
            (type) =>
                !(NOTIFIABLE_EVENT_TYPES as readonly string[]).includes(type)
        )
    if (unknown.length > 0)
        return Effect.fail(
            invalid(`unknown event type(s): ${unknown.join(', ')}`)
        )
    const badSeverity = entries.find(
        ([, rule]) =>
            rule.minSeverity !== undefined &&
            !KNOWN_SEVERITIES.includes(rule.minSeverity)
    )
    return badSeverity === undefined
        ? Effect.succeed(rules)
        : Effect.fail(
              invalid(
                  `unknown severity for ${badSeverity[0]}: ${String(badSeverity[1].minSeverity)}`
              )
          )
}

const assertSeverity = (
    severity: NotificationSeverity | null
): Effect.Effect<NotificationSeverity | null, NotificationChannelInvalid> =>
    severity === null || KNOWN_SEVERITIES.includes(severity)
        ? Effect.succeed(severity)
        : Effect.fail(invalid(`unknown severity: ${severity}`))

/**
 * Merge a write-only patch over the stored credentials.
 *
 * An empty string clears one string field; an empty `urls` list clears the Apprise
 * destinations. An omitted field keeps whatever is sealed.
 */
function mergeSecrets(
    existing: ChannelSecrets,
    patch: ChannelSecrets | undefined
): ChannelSecrets {
    if (patch === undefined) return existing
    const next: Record<string, string | readonly string[]> = {}
    for (const field of CHANNEL_SECRET_FIELDS) {
        const value = patch[field]
        if (value !== undefined) {
            if (value !== '') next[field] = value
            continue
        }
        const current = existing[field]
        if (current !== undefined && current !== '') next[field] = current
    }
    if (patch.urls !== undefined) {
        if (patch.urls.length > 0) next.urls = [...patch.urls]
    } else if (existing.urls !== undefined && existing.urls.length > 0) {
        next.urls = [...existing.urls]
    }
    return next
}

/**
 * The final target/config/credentials a write would store, with the kind's
 * required fields checked. The readiness error is what the operator sees, and
 * it never echoes a credential value.
 */
const assertUsableChannel = (input: {
    readonly kind: ChannelKind
    readonly target: string | null
    readonly config: ChannelConfig
    readonly secrets: ChannelSecrets
}): Effect.Effect<void, NotificationChannelInvalid> => {
    const spec = CHANNEL_SPECS[input.kind]
    if (spec.requiresTarget && input.target === null)
        return Effect.fail(invalid(`${input.kind} channels need a URL`))
    if (!spec.requiresTarget && input.target !== null)
        return Effect.fail(invalid(`${input.kind} channels do not take a URL`))

    const priority = input.config.priority
    if (priority !== undefined) {
        const range: readonly [number, number] | null =
            input.kind === 'pushover'
                ? [-2, 1]
                : input.kind === 'ntfy'
                  ? [1, 5]
                  : input.kind === 'gotify'
                    ? [0, 10]
                    : null
        if (
            range !== null &&
            (!Number.isInteger(priority) ||
                priority < range[0] ||
                priority > range[1])
        )
            return Effect.fail(
                invalid(
                    `${input.kind} priority must be an integer between ${String(range[0])} and ${String(range[1])}`
                )
            )
    }

    if (input.kind === 'ntfy') {
        const topic = input.config.topic?.trim() ?? ''
        if (topic === '')
            return Effect.fail(invalid('ntfy channels need a topic'))
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(topic))
            return Effect.fail(
                invalid(
                    'ntfy topics may only contain letters, digits, underscores and dashes'
                )
            )
    }

    if (input.kind === 'resend') {
        const from = input.config.from?.trim() ?? ''
        if (from === '')
            return Effect.fail(invalid('resend channels need a sender address'))
        if (!isValidEmailAddress(from))
            return Effect.fail(
                invalid('resend sender must be an email address')
            )
    }

    const recipients = input.config.recipients ?? []
    if (
        (input.kind === 'email' || input.kind === 'resend') &&
        recipients.some((recipient) => !isValidEmailAddress(recipient))
    )
        return Effect.fail(invalid('email recipients must be valid addresses'))

    const readiness = channelReadiness(input)
    return readiness.configured
        ? Effect.succeed(undefined)
        : Effect.fail(invalid(readiness.reason ?? 'channel is not configured'))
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
    /** The attempt ledger: every real send, every failed send, every suppression. */
    readonly deliveries: (
        input: DeliveryLedgerInput
    ) => Effect.Effect<DeliveryLedgerPage, StorageFailure>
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
                if (isUserManagedChannelName(input.name.trim()))
                    return yield* fail(
                        'the user-email: name prefix is reserved for personal notification preferences'
                    )

                const url =
                    input.url === undefined
                        ? null
                        : yield* assertUsableUrl(input.url)
                const recipients =
                    input.recipients === undefined
                        ? null
                        : yield* assertRecipients(input.recipients)
                const eventRules =
                    input.eventRules === undefined
                        ? {}
                        : yield* assertEventRules(input.eventRules)
                const severityThreshold = yield* assertSeverity(
                    input.severityThreshold ?? null
                )

                const config: ChannelConfig = {
                    ...(input.config === undefined
                        ? {}
                        : transportConfigOf(input.config)),
                    ...(input.userIds === undefined
                        ? {}
                        : { userIds: [...input.userIds] }),
                    ...(recipients === null
                        ? {}
                        : { recipients: [...recipients] }),
                    ...(input.eventRules === undefined ? {} : { eventRules }),
                    ...(severityThreshold === null
                        ? {}
                        : { severityThreshold }),
                }
                const secrets = input.secrets ?? {}
                yield* assertUsableChannel({
                    kind: input.kind,
                    target: url,
                    config,
                    secrets,
                })

                const row = yield* repository.createChannel({
                    scope: input.scope,
                    projectId: input.projectId ?? null,
                    kind: input.kind,
                    name: input.name,
                    target: url,
                    signingSecret: input.signingSecret ?? null,
                    secrets,
                    config,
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
                if (input.name !== undefined) {
                    if (isUserManagedChannelName(input.name.trim()))
                        return yield* fail(
                            'the user-email: name prefix is reserved for personal notification preferences'
                        )
                    patch.name = input.name
                }
                if (input.enabled !== undefined) patch.enabled = input.enabled
                if (input.eventTypes !== undefined)
                    patch.eventTypes = yield* assertEventTypes(input.eventTypes)
                if (input.url !== undefined)
                    patch.target = yield* assertUsableUrl(input.url)
                if (input.signingSecret !== undefined)
                    patch.signingSecret = input.signingSecret

                const recipients =
                    input.recipients === undefined
                        ? null
                        : yield* assertRecipients(input.recipients)
                const eventRules =
                    input.eventRules === undefined
                        ? undefined
                        : yield* assertEventRules(input.eventRules)
                const severityThreshold =
                    input.severityThreshold === undefined
                        ? undefined
                        : yield* assertSeverity(input.severityThreshold)

                const nextKind = input.kind ?? existing.kind
                const nextTarget =
                    patch.target === undefined ? existing.target : patch.target
                const nextConfig: ChannelConfig = {
                    ...existing.config,
                    ...(input.config === undefined
                        ? {}
                        : transportConfigOf(input.config)),
                    ...(input.userIds === undefined
                        ? {}
                        : { userIds: [...input.userIds] }),
                    ...(recipients === null
                        ? {}
                        : { recipients: [...recipients] }),
                    ...(eventRules === undefined ? {} : { eventRules }),
                    ...(severityThreshold === undefined
                        ? {}
                        : severityThreshold === null
                          ? { severityThreshold: null }
                          : { severityThreshold }),
                }
                const nextSecrets = mergeSecrets(
                    parseChannelSecrets(existing.secrets),
                    input.secrets
                )
                // A write that only pauses the channel, renames it, or edits the
                // matrix must not be blocked by unrelated missing credentials: the
                // screen needs to be able to say "switched off, needs setup".
                const transportTouched =
                    input.kind !== undefined ||
                    input.url !== undefined ||
                    input.config !== undefined ||
                    input.userIds !== undefined ||
                    input.recipients !== undefined ||
                    input.secrets !== undefined
                if (transportTouched)
                    yield* assertUsableChannel({
                        kind: nextKind,
                        target: nextTarget,
                        config: nextConfig,
                        secrets: nextSecrets,
                    })

                if (
                    input.config !== undefined ||
                    input.userIds !== undefined ||
                    recipients !== null ||
                    eventRules !== undefined ||
                    severityThreshold !== undefined
                )
                    patch.config = nextConfig
                if (input.secrets !== undefined) patch.secrets = nextSecrets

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

        deliveries(
            input: DeliveryLedgerInput
        ): Effect.Effect<DeliveryLedgerPage, StorageFailure> {
            const { repository } = this
            const limit = Math.min(
                Math.max(input.limit ?? DEFAULT_LEDGER_LIMIT, 1),
                100
            )
            return Effect.map(
                repository.listDeliveries({
                    limit,
                    channelId: input.channelId ?? null,
                    before: parseDeliveryCursor(input.cursor),
                }),
                (rows) => {
                    const last = rows[rows.length - 1]
                    return {
                        deliveries: rows.map(deliveryViewOf),
                        nextCursor:
                            last === undefined || rows.length < limit
                                ? null
                                : encodeDeliveryCursor(last),
                    }
                }
            )
        }
    }
}
