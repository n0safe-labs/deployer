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

import { channelCapabilities, STATE_TONE, STATE_WORD } from '../capabilities'
import { useCreateChannel, useUpdateChannel } from '../hooks'
import {
    CHANNEL_KIND_LABEL,
    isHttpsUrl,
    parseRecipients,
    postsToAddress,
    toggleEvent,
} from '../model'

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type Values = {
    kind: IntegrationChannelKind
    name: string
    url: string
    signingSecret: string
    recipients: string
    enabled: boolean
    events: string[]
}

const KINDS: IntegrationChannelKind[] = ['slack', 'discord', 'webhook', 'push']

/**
 * Add a channel, or edit one (`channel` set).
 *
 * The target is a credential: the API returns a mask only, so on edit an empty address,
 * secret or recipient list keeps what is stored. The kind is fixed once created, because
 * another kind needs another kind of target.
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
            recipients: '',
            enabled: channel?.enabled ?? true,
            events: channel?.receives ?? switchable.map((event) => event.type),
        },
        validate: (values) => {
            const errors: FormErrors<Values> = {}
            if (values.name.trim() === '') errors.name = 'Enter a name'
            const url = values.url.trim()
            if (postsToAddress(values.kind) && url === '' && !editing) {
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
                values.kind === 'push' &&
                !editing &&
                parseRecipients(values.recipients).length === 0
            ) {
                errors.recipients = 'Enter at least one account id'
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
        const target = {
            ...(postsToAddress(values.kind) && url !== '' ? { url } : {}),
            ...(values.kind === 'webhook' && secret !== ''
                ? { signingSecret: secret }
                : {}),
            ...(values.kind === 'push' && recipients.length > 0
                ? { userIds: recipients }
                : {}),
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
            description="A channel is one place alerts go. The address is stored encrypted and never shown again; the list shows a mask."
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
                                recipients: '',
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

            {postsToAddress(kind) ? (
                <Field
                    label={
                        kind === 'webhook'
                            ? 'Endpoint address'
                            : `${CHANNEL_KIND_LABEL[kind]} webhook address`
                    }
                    hint={
                        editing
                            ? `Stored: ${channel.maskedTarget ?? 'none'}. Leave empty to keep it.`
                            : kind === 'webhook'
                              ? 'Where each alert is posted as JSON. Must be https.'
                              : kind === 'slack'
                                ? 'The incoming webhook address from your Slack app. Must be https.'
                                : 'The webhook address from the Discord channel settings. Must be https.'
                    }
                    error={form.error('url')}
                    required={!editing}
                >
                    <TextInput
                        {...form.bind('url')}
                        mono
                        inputMode="url"
                        placeholder={
                            kind === 'slack'
                                ? 'https://hooks.slack.com/services/…'
                                : kind === 'discord'
                                  ? 'https://discord.com/api/webhooks/…'
                                  : 'https://example.com/hooks/deployer'
                        }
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

            {kind === 'push' ? (
                <Field
                    label="Recipient account ids"
                    hint={
                        editing
                            ? 'Separate with commas. Leave empty to keep the stored recipients.'
                            : 'Separate with commas. Each account receives alerts on the devices it turned notifications on for.'
                    }
                    error={form.error('recipients')}
                    required={!editing}
                >
                    <Textarea {...form.bind('recipients')} mono rows={2} />
                </Field>
            ) : null}

            <Field
                label="Events this channel receives"
                hint="Choose at least one. Choosing every event also covers events added later."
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
