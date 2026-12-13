import type { ChatopsProvider } from '@deployer/bff-contracts/modules/chatops'

/**
 * Provider payload parsers and the command grammar — pure functions.
 *
 * A parser's only job is to name the four facts dispatch needs (event id,
 * workspace, external user, text) from bytes that have NOT been trusted yet;
 * signature verification happens afterwards, against the located connection.
 * The text is then read by the one command grammar (`status|deploy|rollback|
 * approve …`) every provider shares, so a command means the same thing in a
 * Slack channel and a Teams chat.
 */

export type NormalizedChatopsEvent = {
    readonly provider: ChatopsProvider
    readonly providerEventId: string
    readonly workspaceId: string
    readonly externalUserId: string | null
    readonly channelId: string | null
    readonly text: string
    /** The parsed payload with credential-shaped keys stripped (see `redact`). */
    readonly payload: Readonly<Record<string, unknown>>
}

const asRecord = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}

const asString = (value: unknown): string | null =>
    typeof value === 'string' && value !== '' ? value : null

const SECRET_KEY =
    /(secret|token|signature|authorization|password|api[-_]?key)/i

/** Strip credential-shaped keys recursively before a payload is stored. */
export function redactChatopsPayload(
    value: unknown,
    depth = 0
): Record<string, unknown> {
    if (depth > 6 || typeof value !== 'object' || value === null) return {}
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(
        value as Record<string, unknown>
    )) {
        if (SECRET_KEY.test(key)) continue
        out[key] =
            typeof entry === 'object' && entry !== null && !Array.isArray(entry)
                ? redactChatopsPayload(entry, depth + 1)
                : entry
    }
    return out
}

const parsedJson = (rawBody: string): Record<string, unknown> => {
    try {
        return asRecord(JSON.parse(rawBody))
    } catch {
        return {}
    }
}

/**
 * Slack arrives two ways: slash commands as `application/x-www-form-urlencoded`
 * (`command=%2Fdeploy&text=…&user_id=…`) and event callbacks as JSON.
 */
export function parseSlackEvent(rawBody: string): NormalizedChatopsEvent {
    const trimmed = rawBody.trimStart()
    if (trimmed.startsWith('{')) {
        const payload = parsedJson(rawBody)
        const event = asRecord(payload.event)
        const text = asString(event.text) ?? asString(payload.text) ?? ''
        return {
            provider: 'slack',
            providerEventId:
                asString(payload.event_id) ??
                asString(payload.event_time) ??
                'slack:event',
            workspaceId: asString(payload.team_id) ?? '',
            externalUserId: asString(event.user) ?? asString(payload.user_id),
            channelId: asString(event.channel) ?? asString(payload.channel_id),
            text,
            payload: redactChatopsPayload(payload),
        }
    }
    const form = new URLSearchParams(rawBody)
    const command = form.get('command') ?? ''
    const text = [command.replace(/^\//, ''), form.get('text') ?? '']
        .join(' ')
        .trim()
    return {
        provider: 'slack',
        providerEventId: form.get('trigger_id') ?? 'slack:command',
        workspaceId: form.get('team_id') ?? '',
        externalUserId: form.get('user_id'),
        channelId: form.get('channel_id'),
        text,
        payload: redactChatopsPayload(Object.fromEntries(form.entries())),
    }
}

/** Discord application interactions: `data.name` plus string options. */
export function parseDiscordEvent(rawBody: string): NormalizedChatopsEvent {
    const payload = parsedJson(rawBody)
    const data = asRecord(payload.data)
    const member = asRecord(payload.member)
    const user = asRecord(member.user ?? payload.user)
    const options = Array.isArray(data.options) ? data.options : []
    const optionText = options
        .map((entry) => {
            const option = asRecord(entry)
            const value = option.value
            return typeof value === 'string' || typeof value === 'number'
                ? `${asString(option.name) ?? ''}=${String(value)}`
                : ''
        })
        .filter((entry) => entry !== '')
        .join(' ')
    const name = asString(data.name) ?? ''
    return {
        provider: 'discord',
        providerEventId: asString(payload.id) ?? 'discord:interaction',
        workspaceId:
            asString(payload.guild_id) ??
            asString(payload.application_id) ??
            '',
        externalUserId: asString(user.id),
        channelId: asString(payload.channel_id),
        text: [name, optionText].join(' ').trim(),
        payload: redactChatopsPayload(payload),
    }
}

/** Teams activities: `text` carries the message (mention tags stripped). */
export function parseTeamsEvent(rawBody: string): NormalizedChatopsEvent {
    const payload = parsedJson(rawBody)
    const from = asRecord(payload.from)
    const channelData = asRecord(payload.channelData)
    const team = asRecord(channelData.team)
    const conversation = asRecord(payload.conversation)
    const rawText = asString(payload.text) ?? ''
    const text = rawText
        .replace(/<at>[^<]*<\/at>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    const value = asRecord(payload.value)
    const valueText =
        asString(value.command) ??
        [asString(value.name) ?? '', asString(value.text) ?? '']
            .join(' ')
            .trim()
    return {
        provider: 'teams',
        providerEventId: asString(payload.id) ?? 'teams:activity',
        workspaceId: asString(conversation.tenantId) ?? asString(team.id) ?? '',
        externalUserId: asString(from.id),
        channelId: asString(conversation.id),
        text: text === '' ? valueText : text,
        payload: redactChatopsPayload(payload),
    }
}

export function parseChatopsEvent(
    provider: ChatopsProvider,
    rawBody: string
): NormalizedChatopsEvent {
    switch (provider) {
        case 'slack':
            return parseSlackEvent(rawBody)
        case 'discord':
            return parseDiscordEvent(rawBody)
        case 'teams':
            return parseTeamsEvent(rawBody)
    }
}

export type ChatopsCommand =
    | { readonly kind: 'status'; readonly releaseId: string }
    | {
          readonly kind: 'deploy'
          readonly serviceId: string
          readonly environmentId: string
          readonly ref: string | null
      }
    | {
          readonly kind: 'rollback'
          readonly releaseId: string
          readonly targetId: string
      }
    | { readonly kind: 'approve'; readonly releaseId: string }
    | { readonly kind: 'unknown'; readonly raw: string }

/**
 * The one grammar: `status <id>` · `deploy <serviceId> <environmentId> [ref]` ·
 * `rollback <id> <targetId>` · `approve <id>`. Anything else is `unknown` and
 * dispatch answers `refused` without touching releases.
 */
export function parseChatopsCommand(text: string): ChatopsCommand {
    const tokens = text
        .trim()
        .split(/\s+/)
        .filter((token) => token !== '')
    const [verb, first, second, third] = tokens
    switch (verb) {
        case 'status':
            return first === undefined
                ? { kind: 'unknown', raw: text }
                : { kind: 'status', releaseId: first }
        case 'deploy':
            return first === undefined || second === undefined
                ? { kind: 'unknown', raw: text }
                : {
                      kind: 'deploy',
                      serviceId: first,
                      environmentId: second,
                      ref: third ?? null,
                  }
        case 'rollback':
            return first === undefined || second === undefined
                ? { kind: 'unknown', raw: text }
                : {
                      kind: 'rollback',
                      releaseId: first,
                      targetId: second,
                  }
        case 'approve':
            return first === undefined
                ? { kind: 'unknown', raw: text }
                : { kind: 'approve', releaseId: first }
        default:
            return { kind: 'unknown', raw: text }
    }
}

/** The stored command word for an invocation row. */
export function chatopsCommandWord(command: ChatopsCommand): string {
    return command.kind === 'unknown' ? 'unknown' : command.kind
}
