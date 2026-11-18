'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Checkbox } from '@n0safe-labs/ui/components/shadcn/checkbox'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { Form, FormField, FormSheet } from '@/components/forms'
import {
    NOTIFICATION_EVENTS,
    type NotificationEventType,
} from '@/domains/notifications/events'
import {
    useCreateNotificationChannel,
    useUpdateNotificationChannel,
    type NotificationChannel,
} from '@/domains/notifications/hooks'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

const KINDS = [
    { value: 'slack', label: 'Slack' },
    { value: 'discord', label: 'Discord' },
    { value: 'webhook', label: 'Webhook' },
    { value: 'push', label: 'Web push' },
] as const

type Kind = (typeof KINDS)[number]['value']

/** Slack/Discord/webhook post to a URL; push delivers to accounts' devices. */
const URL_KINDS: readonly Kind[] = ['slack', 'discord', 'webhook']

/** Every event the dispatcher can deliver; `[]` means the same thing on the API. */
const EVENT_TYPES: readonly NotificationEventType[] = NOTIFICATION_EVENTS.map(
    (event) => event.type
)

interface ChannelDraft {
    kind: Kind
    name: string
    url: string
    signingSecret: string
    userIds: string
    enabled: boolean
    events: readonly string[]
}

function draftOf(channel: NotificationChannel | undefined): ChannelDraft {
    const known =
        channel === undefined
            ? []
            : channel.eventTypes.filter((type) =>
                  EVENT_TYPES.some((entry) => entry === type)
              )
    return {
        kind: channel?.kind ?? 'slack',
        name: channel?.name ?? '',
        url: '',
        signingSecret: '',
        userIds: '',
        enabled: channel?.enabled ?? true,
        // An empty stored filter means "every event"; a filter that names only
        // unknown types is unrepresentable here, so it starts at every event
        // and the warning below says those names are dropped on save.
        events:
            channel === undefined ||
            channel.eventTypes.length === 0 ||
            known.length === 0
                ? EVENT_TYPES
                : known,
    }
}

/**
 * Create or edit one delivery channel (`OBS-013`).
 *
 * A form, so it lives in a `FormSheet`, not a decision dialog. Mounted only
 * while `?channel=` names it, so the form initialises from `channel` once — no
 * effect syncing props into state. The target is write-only on the API: editing
 * without typing a new URL keeps the stored one.
 *
 * The event choice is sent at creation, so a channel is never born subscribed
 * to events the grid cannot show (wave-4 03 D12).
 */
export function ChannelSheet({
    channel,
    onClose,
}: {
    channel?: NotificationChannel
    onClose: () => void
}) {
    const create = useCreateNotificationChannel()
    const update = useUpdateNotificationChannel()
    const editing = channel !== undefined
    // One snapshot for the dirty guard, captured on mount in a lazy initialiser:
    // a ref would be read during render, and the sheet is mounted per channel.
    const [initial] = useState<ChannelDraft>(() => draftOf(channel))
    const [kind, setKind] = useState<Kind>(initial.kind)
    const [name, setName] = useState(initial.name)
    const [url, setUrl] = useState(initial.url)
    const [signingSecret, setSigningSecret] = useState(initial.signingSecret)
    const [userIds, setUserIds] = useState(initial.userIds)
    const [enabled, setEnabled] = useState(initial.enabled)
    const [events, setEvents] = useState<readonly string[]>(initial.events)
    const [serverError, setServerError] = useState<string | null>(null)

    const needsUrl = URL_KINDS.includes(kind)
    // On edit only a change of kind needs a fresh target: omitting `url` keeps
    // the stored one, but a new kind would keep a target it cannot use.
    const kindChanged = channel !== undefined && channel.kind !== kind
    const needsNewTarget = !editing || kindChanged
    const canSubmit =
        events.length > 0 &&
        name.trim().length > 0 &&
        (!needsUrl || !needsNewTarget || url.trim().length > 0) &&
        (kind !== 'push' || !needsNewTarget || userIds.trim().length > 0)

    const pending = create.isPending || update.isPending
    const current: ChannelDraft = {
        kind,
        name,
        url,
        signingSecret,
        userIds,
        enabled,
        events,
    }

    const toggleEvent = (type: NotificationEventType) => {
        setEvents((previous) => {
            if (!previous.includes(type)) return [...previous, type]
            // The API cannot store "no events": an empty list means every event.
            // Keep the last box on rather than silently muting nothing.
            if (previous.length === 1) return previous
            return previous.filter((entry) => entry !== type)
        })
    }

    const submit = async () => {
        if (!canSubmit) return
        setServerError(null)
        const recipients = userIds
            .split(',')
            .map((id) => id.trim())
            .filter((id) => id.length > 0)
        const body = {
            kind,
            name: name.trim(),
            enabled,
            // An empty list is the API's "every event"; sending it explicitly
            // states the choice instead of letting the server default it.
            eventTypes: events.length === EVENT_TYPES.length ? [] : [...events],
            ...(needsUrl && url.trim().length > 0 ? { url: url.trim() } : {}),
            ...(kind === 'webhook' && signingSecret.trim().length > 0
                ? { signingSecret: signingSecret.trim() }
                : {}),
            ...(kind === 'push' && recipients.length > 0
                ? { userIds: recipients }
                : {}),
        }
        try {
            if (channel !== undefined) {
                await update.mutateAsync({
                    params: { id: channel.id },
                    body,
                })
                notify.done('Channel updated', `${body.name} saved.`)
            } else {
                await create.mutateAsync({ ...body, scope: 'platform' })
                notify.done('Channel created', `${body.name} added.`)
            }
            onClose()
        } catch (error) {
            setServerError(getErrorMessage(error))
        }
    }

    const unknownStored =
        channel === undefined
            ? []
            : channel.eventTypes.filter(
                  (type) => !EVENT_TYPES.some((known) => known === type)
              )

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={editing ? 'Edit channel' : 'Add a notification channel'}
            description="Platform channels see every project. The target is stored encrypted and never read back; the list shows a mask only."
            guard={{ initial, current }}
            onDiscard={onClose}
            pending={pending}
            footer={
                <>
                    <Button variant="outline" disabled={pending} onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        disabled={!canSubmit || pending}
                        onClick={() => {
                            void submit()
                        }}
                    >
                        {pending ? 'Saving…' : editing ? 'Save' : 'Create'}
                    </Button>
                </>
            }
        >
            <Form
                className="space-y-4"
                pending={pending}
                onSubmit={() => {
                    void submit()
                }}
            >
                {serverError === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {serverError}
                    </p>
                )}

                <FormField
                    label="Name"
                    hint="Read in the grid and in every alert this channel receives."
                    required
                    validate={(value) =>
                        value.trim() === '' ? 'A name is required.' : undefined
                    }
                >
                    <Input
                        value={name}
                        placeholder="Ops Slack"
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                    />
                </FormField>

                <div className="space-y-2">
                    <Label htmlFor="channel-kind">Kind</Label>
                    <Select
                        value={kind}
                        onValueChange={(value) => {
                            const next = KINDS.find(
                                (entry) => entry.value === value
                            )
                            if (next !== undefined) setKind(next.value)
                        }}
                    >
                        <SelectTrigger id="channel-kind">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {KINDS.map((entry) => (
                                <SelectItem key={entry.value} value={entry.value}>
                                    {entry.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                {needsUrl ? (
                    <FormField
                        label={kind === 'webhook' ? 'Endpoint URL' : 'Webhook URL'}
                        hint={
                            editing
                                ? kindChanged
                                    ? 'Changing the kind requires the new target.'
                                    : 'Leave empty to keep the stored target.'
                                : 'Must be https.'
                        }
                        required={needsNewTarget}
                    >
                        <Input
                            type="url"
                            value={url}
                            placeholder="https://…"
                            onChange={(event) => {
                                setUrl(event.target.value)
                            }}
                        />
                    </FormField>
                ) : null}

                {kind === 'webhook' ? (
                    <FormField
                        label="Signing secret"
                        hint="Optional, 16–256 characters. Leave empty to keep the stored secret."
                    >
                        <Input
                            type="password"
                            value={signingSecret}
                            placeholder="16–256 characters"
                            onChange={(event) => {
                                setSigningSecret(event.target.value)
                            }}
                        />
                    </FormField>
                ) : null}

                {kind === 'push' ? (
                    <FormField
                        label="Recipient account ids"
                        hint={
                            editing && !kindChanged
                                ? 'Comma-separated. Leave empty to keep the stored recipients.'
                                : 'Comma-separated account ids.'
                        }
                        required={needsNewTarget}
                    >
                        <Input
                            value={userIds}
                            placeholder="user-1, user-2"
                            onChange={(event) => {
                                setUserIds(event.target.value)
                            }}
                        />
                    </FormField>
                ) : null}

                <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">
                        Events this channel receives
                    </legend>
                    <p className="text-muted-foreground text-xs">
                        Every event selected is stored as “all events”, including
                        ones added later. Clearing a box narrows the channel to
                        the boxes left; at least one box must stay on, because an
                        empty filter means every event.
                    </p>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                        {NOTIFICATION_EVENTS.map((event) => {
                            const checked = events.includes(event.type)
                            return (
                                <Label
                                    key={event.type}
                                    htmlFor={`channel-event-${event.type}`}
                                    className="flex items-start gap-2 text-sm font-normal"
                                >
                                    <Checkbox
                                        id={`channel-event-${event.type}`}
                                        checked={checked}
                                        onCheckedChange={() => {
                                            toggleEvent(event.type)
                                        }}
                                    />
                                    <span>
                                        {event.label}
                                        <span className="text-muted-foreground block text-xs">
                                            {event.description}
                                        </span>
                                    </span>
                                </Label>
                            )
                        })}
                    </div>
                    {unknownStored.length === 0 ? null : (
                        <p className="text-status-pending text-xs">
                            The stored filter also names{' '}
                            {unknownStored.join(', ')}, which the dispatcher never
                            emits. Saving drops{' '}
                            {unknownStored.length === 1 ? 'it' : 'them'}.
                        </p>
                    )}
                </fieldset>

                <div className="flex items-center justify-between">
                    <Label htmlFor="channel-enabled">Enabled</Label>
                    <Switch
                        id="channel-enabled"
                        checked={enabled}
                        onCheckedChange={setEnabled}
                    />
                </div>

                {!canSubmit ? (
                    <p className="text-muted-foreground text-xs">
                        Fill the required fields to save.
                    </p>
                ) : null}
            </Form>
        </FormSheet>
    )
}
