'use client'

import type {
    IntegrationChannel,
    IntegrationChannelKind,
    IntegrationEvent,
} from '@deployer/bff-contracts'
import {
    Checkbox,
    errorMessage,
    Field,
    type FormErrors,
    FormSheet,
    Select,
    StatusMark,
    Switch,
    TextInput,
    Textarea,
    useFormState,
} from '@deployer/ui/dashboard'

import { parseSeverity, SEVERITY_OPTIONS } from '@/domains/notifications/matrix'

import { channelCapabilities, STATE_TONE, STATE_WORD } from '../capabilities'
import { useCreateChannel, useUpdateChannel } from '../hooks'
import {
    CHANNEL_KIND_LABEL,
    isHttpsUrl,
    parseRecipients,
    requiresUrl,
    toggleEvent,
} from '../model'

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type Values = {
    kind: IntegrationChannelKind
    name: string
    url: string
    signingSecret: string
    recipients: string
    token: string
    userKey: string
    apiKey: string
    larkSecret: string
    topic: string
    priority: string
    channelName: string
    username: string
    from: string
    urls: string
    tag: string
    severityThreshold: string
    enabled: boolean
    events: string[]
}

const KINDS: IntegrationChannelKind[] = [
    'slack',
    'discord',
    'webhook',
    'push',
    'email',
    'ntfy',
    'gotify',
    'pushover',
    'mattermost',
    'teams',
    'lark',
    'resend',
    'apprise',
]

const URL_HINTS: Partial<Record<IntegrationChannelKind, string>> = {
    webhook: 'Where each alert is posted as JSON. Must be https.',
    slack: 'The incoming webhook address from your Slack app. Must be https.',
    discord:
        'The webhook address from the Discord channel settings. Must be https.',
    ntfy: 'Your ntfy server origin (https://ntfy.sh or a self-hosted server). The topic is appended.',
    gotify: 'Your Gotify server origin. `/message` is appended.',
    mattermost:
        'The incoming webhook address from Mattermost channel settings. Must be https.',
    teams: 'The Workflows (Power Automate) webhook address for the channel. Must be https.',
    lark: 'The bot webhook address from the Lark group. Must be https.',
    apprise:
        'The Apprise API endpoint (`/notify/{key}` or `/notify`). Must be https.',
}

const URL_PLACEHOLDERS: Partial<Record<IntegrationChannelKind, string>> = {
    slack: 'https://hooks.slack.com/services/…',
    discord: 'https://discord.com/api/webhooks/…',
    ntfy: 'https://ntfy.sh',
    gotify: 'https://gotify.example.com',
    teams: 'https://prod-…logic.azure.com/workflows/…',
    lark: 'https://open.larksuite.com/open-apis/bot/v2/hook/…',
    apprise: 'https://apprise.example.com/notify/deployer',
}

function configOf(values: Values): Record<string, unknown> {
    const config: Record<string, unknown> = {}
    if (values.kind === 'ntfy') {
        if (values.topic.trim() !== '') config.topic = values.topic.trim()
        if (values.priority !== '') config.priority = Number(values.priority)
    }
    if (values.kind === 'gotify' && values.priority !== '')
        config.priority = Number(values.priority)
    if (values.kind === 'pushover' && values.priority !== '')
        config.priority = Number(values.priority)
    if (values.kind === 'mattermost') {
        if (values.channelName.trim() !== '')
            config.channel = values.channelName.trim()
        if (values.username.trim() !== '')
            config.username = values.username.trim()
    }
    if (values.kind === 'resend' && values.from.trim() !== '')
        config.from = values.from.trim()
    if (values.kind === 'apprise' && values.tag.trim() !== '')
        config.tag = values.tag.trim()
    return config
}

function secretsOf(values: Values): Record<string, string | string[]> {
    const secrets: Record<string, string | string[]> = {}
    if (
        values.token.trim() !== '' &&
        (values.kind === 'ntfy' || values.kind === 'gotify')
    )
        secrets.token = values.token.trim()
    if (values.kind === 'pushover') {
        if (values.token.trim() !== '') secrets.token = values.token.trim()
        if (values.userKey.trim() !== '')
            secrets.userKey = values.userKey.trim()
    }
    if (values.kind === 'resend' && values.apiKey.trim() !== '')
        secrets.apiKey = values.apiKey.trim()
    if (values.kind === 'lark' && values.larkSecret.trim() !== '')
        secrets.larkSecret = values.larkSecret.trim()
    if (values.kind === 'apprise') {
        // Apprise destinations are credentials; they travel with the sealed
        // secrets and are never returned by a read.
        const urls = parseRecipients(values.urls)
        if (urls.length > 0) secrets.urls = urls
    }
    return secrets
}

/**
 * Add a channel, or edit one (`channel` set).
 *
 * The target and every credential are write-only: the API returns a mask and a
 * `configured` flag, so on edit an empty field keeps what is stored. The kind is
 * fixed once created, because another kind needs another target shape.
 */
export function ChannelSheet({
    open,
    channel,
    events,
    initialKind,
    onOpenChange,
}: {
    open: boolean
    channel: IntegrationChannel | null
    events: readonly IntegrationEvent[]
    initialKind?: IntegrationChannelKind
    onOpenChange: (open: boolean) => void
}) {
    const switchable = events.filter((event) => event.switchable)
    const planned = events.filter((event) => !event.switchable)
    const editing = channel !== null

    const form = useFormState<Values>({
        initial: {
            kind: channel?.kind ?? initialKind ?? 'slack',
            name: channel?.name ?? '',
            url: '',
            signingSecret: '',
            recipients: (
                channel?.config.userIds ??
                channel?.config.recipients ??
                []
            ).join(', '),
            token: '',
            userKey: '',
            apiKey: '',
            larkSecret: '',
            topic: channel?.config.topic ?? '',
            priority:
                channel?.config.priority === undefined
                    ? ''
                    : String(channel.config.priority),
            channelName: channel?.config.channel ?? '',
            username: channel?.config.username ?? '',
            from: channel?.config.from ?? '',
            // Destination URLs are write-only (sealed); a read has no value to prefill.
            urls: '',
            tag: channel?.config.tag ?? '',
            severityThreshold: channel?.severityThreshold ?? '',
            enabled: channel?.enabled ?? true,
            events: channel?.receives ?? switchable.map((event) => event.type),
        },
        validate: (values) => {
            const errors: FormErrors<Values> = {}
            if (values.name.trim() === '') errors.name = 'Enter a name'
            const url = values.url.trim()
            if (requiresUrl(values.kind) && url === '' && !editing) {
                errors.url = 'Enter the https address to post to'
            } else if (url !== '' && !isHttpsUrl(url)) {
                errors.url = 'Use an https address'
            }
            if (
                values.kind === 'webhook' &&
                values.signingSecret !== '' &&
                (values.signingSecret.length < 16 ||
                    values.signingSecret.length > 256)
            ) {
                errors.signingSecret = 'Use 16 to 256 characters'
            }
            if (
                values.kind === 'ntfy' &&
                !editing &&
                values.topic.trim() === ''
            ) {
                errors.topic = 'Enter the ntfy topic'
            }
            if (
                (values.kind === 'gotify' || values.kind === 'pushover') &&
                !editing &&
                values.token.trim() === ''
            ) {
                errors.token = 'Enter the application token'
            }
            if (
                values.kind === 'pushover' &&
                !editing &&
                values.userKey.trim() === ''
            ) {
                errors.userKey = 'Enter the Pushover user key'
            }
            if (
                values.kind === 'resend' &&
                !editing &&
                values.apiKey.trim() === ''
            ) {
                errors.apiKey = 'Enter the Resend API key'
            }
            if (
                values.kind === 'resend' &&
                values.from.trim() === '' &&
                !editing
            ) {
                errors.from = 'Enter the verified sender address'
            }
            if (
                (values.kind === 'push' ||
                    values.kind === 'resend' ||
                    values.kind === 'email') &&
                !editing &&
                parseRecipients(values.recipients).length === 0
            ) {
                errors.recipients =
                    values.kind === 'push'
                        ? 'Enter at least one account id'
                        : 'Enter at least one recipient address'
            }
            if (values.events.length === 0) {
                errors.events = 'Choose at least one event'
            }
            return errors
        },
    })
    const create = useCreateChannel()
    const update = useUpdateChannel({
        label: 'Save channel',
        success: 'Channel saved',
    })
    const mutation = editing ? update : create
    const kind = form.values.kind

    const close = (next: boolean) => {
        if (!next) {
            form.reset()
            create.reset()
            update.reset()
        }
        onOpenChange(next)
    }

    const submit = form.submit((values) => {
        const url = values.url.trim()
        const secret = values.signingSecret
        const recipients = parseRecipients(values.recipients)
        const config = configOf(values)
        const secrets = secretsOf(values)
        const target = {
            ...(requiresUrl(values.kind) && url !== '' ? { url } : {}),
            ...(values.kind === 'webhook' && secret !== ''
                ? { signingSecret: secret }
                : {}),
            ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
            ...(Object.keys(config).length > 0 ? { config } : {}),
            ...((values.kind === 'resend' || values.kind === 'email') &&
            recipients.length > 0
                ? { recipients }
                : {}),
            ...(values.kind === 'push' && recipients.length > 0
                ? { userIds: recipients }
                : {}),
            severityThreshold: parseSeverity(values.severityThreshold),
        }
        const done = {
            onSuccess: () => {
                close(false)
            },
        }
        if (channel === null) {
            create.mutate(
                {
                    kind: values.kind,
                    name: values.name.trim(),
                    enabled: values.enabled,
                    events: values.events,
                    ...target,
                },
                done
            )
        } else {
            update.mutate(
                {
                    params: { id: channel.id },
                    body: {
                        name: values.name.trim(),
                        enabled: values.enabled,
                        events: values.events,
                        ...target,
                    },
                },
                done
            )
        }
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title={editing ? `Edit ${channel.name}` : 'Add a channel'}
            description="A channel is one place alerts go. Addresses and credentials are stored encrypted and never shown again; the list shows a mask."
            submitLabel={editing ? 'Save channel' : 'Add channel'}
            pending={mutation.pending}
            error={mutation.error ? errorMessage(mutation.error) : undefined}
            onSubmit={submit}
            size="lg"
        >
            <Field label="Name" error={form.error('name')} required>
                <TextInput
                    {...form.bind('name')}
                    placeholder="Ops Slack"
                    autoComplete="off"
                />
            </Field>

            <Field
                label="Type"
                hint={
                    editing
                        ? 'The type cannot change. Add a new channel to use another type.'
                        : undefined
                }
            >
                <Select
                    value={kind}
                    onValueChange={(value) => {
                        const next = KINDS.find((entry) => entry === value)
                        if (next !== undefined) {
                            // A target typed for one kind means nothing for another.
                            form.setValues({
                                kind: next,
                                url: '',
                                signingSecret: '',
                                token: '',
                                userKey: '',
                                apiKey: '',
                                larkSecret: '',
                            })
                        }
                    }}
                    disabled={editing}
                    options={KINDS.map((entry) => ({
                        value: entry,
                        label: CHANNEL_KIND_LABEL[entry],
                    }))}
                />
            </Field>

            {requiresUrl(kind) ? (
                <Field
                    label={`${CHANNEL_KIND_LABEL[kind]} address`}
                    hint={
                        editing
                            ? `Stored: ${channel.maskedTarget ?? 'none'}. Leave empty to keep it.`
                            : URL_HINTS[kind]
                    }
                    error={form.error('url')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('url')}
                        mono
                        inputMode="url"
                        placeholder={
                            URL_PLACEHOLDERS[kind] ??
                            'https://example.com/hooks/deployer'
                        }
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {kind === 'ntfy' ? (
                <Field
                    label="Topic"
                    hint="The ntfy topic the notification is published to."
                    error={form.error('topic')}
                    required
                >
                    <TextInput
                        {...form.bind('topic')}
                        placeholder="deployer-alerts"
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {kind === 'webhook' ? (
                <Field
                    label="Signing secret"
                    hint={
                        editing
                            ? 'Leave empty to keep the stored secret. Fill it to replace it.'
                            : 'Signs each payload so the receiver can verify it. 16 to 256 characters.'
                    }
                    error={form.error('signingSecret')}
                    optional
                >
                    <TextInput
                        {...form.bind('signingSecret')}
                        type="password"
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {kind === 'ntfy' || kind === 'gotify' || kind === 'pushover' ? (
                <Field
                    label={
                        kind === 'pushover'
                            ? 'Application token'
                            : 'Access token'
                    }
                    hint={
                        editing
                            ? 'Leave empty to keep the stored token. Fill it to replace it.'
                            : 'Write-only. Stored encrypted; never shown in a read.'
                    }
                    error={form.error('token')}
                    required={!editing && kind !== 'ntfy'}
                    optional={editing || kind === 'ntfy'}
                >
                    <TextInput
                        {...form.bind('token')}
                        type="password"
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {kind === 'pushover' ? (
                <Field
                    label="User key"
                    hint={
                        editing
                            ? 'Leave empty to keep the stored user key.'
                            : 'The recipient (user) key from the Pushover dashboard.'
                    }
                    error={form.error('userKey')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('userKey')}
                        type="password"
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {kind === 'resend' ? (
                <>
                    <Field
                        label="API key"
                        hint={
                            editing
                                ? 'Leave empty to keep the stored key.'
                                : 'A Resend API key. Stored encrypted; never shown in a read.'
                        }
                        error={form.error('apiKey')}
                        required={!editing}
                    >
                        <TextInput
                            {...form.bind('apiKey')}
                            type="password"
                            autoComplete="off"
                        />
                    </Field>
                    <Field
                        label="Sender address"
                        hint="A verified sender on the Resend account."
                        error={form.error('from')}
                        required={!editing}
                    >
                        <TextInput
                            {...form.bind('from')}
                            inputMode="email"
                            placeholder="alerts@example.com"
                            autoComplete="off"
                        />
                    </Field>
                </>
            ) : null}

            {kind === 'lark' ? (
                <Field
                    label="Signing secret"
                    hint={
                        editing
                            ? 'Leave empty to keep a stored secret. Fill it to replace it.'
                            : 'Optional. When set, each request carries Lark’s timestamp + sign.'
                    }
                    error={form.error('larkSecret')}
                    optional
                >
                    <TextInput
                        {...form.bind('larkSecret')}
                        type="password"
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {kind === 'push' || kind === 'resend' || kind === 'email' ? (
                <Field
                    label={
                        kind === 'push'
                            ? 'Recipient account ids'
                            : 'Recipient addresses'
                    }
                    hint={
                        editing
                            ? 'Separate with commas. Leave empty to keep the stored recipients.'
                            : kind === 'push'
                              ? 'Separate with commas. Each account receives alerts on the devices it turned notifications on for.'
                              : kind === 'email'
                                ? 'Separate with commas. Each address receives the alert by email through the platform SMTP transport.'
                                : 'Separate with commas. Each address receives the alert through Resend.'
                    }
                    error={form.error('recipients')}
                    required={!editing}
                >
                    <Textarea {...form.bind('recipients')} mono rows={2} />
                </Field>
            ) : null}

            {kind === 'mattermost' ? (
                <>
                    <Field label="Channel override" optional>
                        <TextInput
                            {...form.bind('channelName')}
                            placeholder="town-square"
                            autoComplete="off"
                        />
                    </Field>
                    <Field label="Bot display name" optional>
                        <TextInput
                            {...form.bind('username')}
                            placeholder="Deployer"
                            autoComplete="off"
                        />
                    </Field>
                </>
            ) : null}

            {kind === 'ntfy' || kind === 'gotify' || kind === 'pushover' ? (
                <Field
                    label="Priority"
                    hint={
                        kind === 'pushover'
                            ? 'Pushover priority from -2 to 1.'
                            : 'Transport priority. Leave empty for the severity default.'
                    }
                    optional
                >
                    <TextInput
                        {...form.bind('priority')}
                        inputMode="numeric"
                        placeholder="default"
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {kind === 'apprise' ? (
                <>
                    <Field
                        label="Destination URLs"
                        hint={
                            editing
                                ? 'Stored destinations are never shown. Leave empty to keep them, or enter new ones to replace them.'
                                : 'Optional. Apprise destinations to notify; separate with commas. They are stored encrypted and never shown again.'
                        }
                        optional
                    >
                        <Textarea {...form.bind('urls')} mono rows={2} />
                    </Field>
                    <Field label="Tag" optional>
                        <TextInput
                            {...form.bind('tag')}
                            placeholder="ops"
                            autoComplete="off"
                        />
                    </Field>
                </>
            ) : null}

            <Field
                label="Events this channel receives"
                hint="Choose at least one. Choosing every event also covers events added later; use the matrix on the page for per-event thresholds."
                error={form.error('events')}
                group
            >
                <div className="grid gap-3">
                    {switchable.map((event) => (
                        <Checkbox
                            key={event.type}
                            checked={form.values.events.includes(event.type)}
                            onCheckedChange={(on) => {
                                form.set(
                                    'events',
                                    toggleEvent(
                                        form.values.events,
                                        event.type,
                                        on
                                    )
                                )
                            }}
                            label={event.label}
                            description={event.description}
                        />
                    ))}
                </div>
            </Field>
            {planned.length > 0 ? (
                <p className="text-muted-foreground text-sm">
                    Not offered because nothing sends them yet:{' '}
                    {planned
                        .map((event) => event.label.toLowerCase())
                        .join(', ')}
                    .
                </p>
            ) : null}
            {channel !== null && channel.unknownEventTypes.length > 0 ? (
                <p className="text-sm">
                    {`The stored filter also names ${channel.unknownEventTypes.join(', ')}, which nothing sends. Saving drops it.`}
                </p>
            ) : null}

            <Field
                label="Minimum severity"
                hint="The channel-wide floor. Per-event overrides live in the matrix on the page."
            >
                <Select
                    value={form.values.severityThreshold}
                    onValueChange={(value) => {
                        form.set('severityThreshold', value)
                    }}
                    options={SEVERITY_OPTIONS.map((option) => ({
                        value: option.value,
                        label: option.label,
                    }))}
                />
            </Field>

            <Switch
                checked={form.values.enabled}
                onCheckedChange={(on) => {
                    form.set('enabled', on)
                }}
                label="Send alerts to this channel"
                description="Turn off to pause it without deleting it."
            />

            {channel === null ? null : (
                <div className="border-border rounded-lg border p-4">
                    <p className="mb-2 text-sm font-medium">
                        What this channel can do
                    </p>
                    {channel.configured ? null : (
                        <p className="text-muted-foreground mb-2 text-sm">
                            {channel.notConfiguredReason ??
                                'This channel still needs configuration before it can deliver.'}
                        </p>
                    )}
                    <ul className="space-y-2">
                        {channelCapabilities({
                            kind: channel.kind,
                            enabled: channel.enabled,
                            lastAttempt: channel.lastAttempt?.status ?? null,
                        }).map((capability) => (
                            <li
                                key={capability.id}
                                className="flex items-start justify-between gap-3"
                            >
                                <span className="min-w-0">
                                    <span className="block text-sm">
                                        {capability.label}
                                    </span>
                                    {capability.detail === undefined ? null : (
                                        <span className="text-muted-foreground block text-xs">
                                            {capability.detail}
                                        </span>
                                    )}
                                </span>
                                <StatusMark
                                    tone={STATE_TONE[capability.state]}
                                    word={STATE_WORD[capability.state]}
                                />
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </FormSheet>
    )
}
