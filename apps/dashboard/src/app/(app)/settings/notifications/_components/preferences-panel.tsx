'use client'

import { useState } from 'react'

import type {
    NotificationMinSeverity,
    NotificationPreference,
    NotificationPreferencesView,
} from '@deployer/bff-contracts/modules/notifications'
import {
    Button,
    Checkbox,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    SkeletonRows,
    Switch,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useNotificationPreferences,
    useUpdateNotificationPreferences,
} from './hooks'

const CADENCE_OPTIONS = [
    {
        value: 'immediate',
        label: 'Immediately',
        description: 'One message per event, subject to quiet hours.',
    },
    {
        value: 'hourly',
        label: 'Hourly digest',
        description: 'One email an hour while anything is waiting.',
    },
    {
        value: 'daily',
        label: 'Daily digest',
        description: 'One email a day at the local hour you choose.',
    },
] as const

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
    value: String(hour),
    label: `${String(hour).padStart(2, '0')}:00`,
}))

const TONES = [
    { value: 'critical', label: 'Critical only' },
    { value: 'warning', label: 'Warning and above' },
    { value: 'info', label: 'Everything' },
] as const

function PreferenceForm({
    data,
    onSaved,
}: {
    data: NotificationPreferencesView
    onSaved: () => void
}) {
    const preference = data.preference
    const switchable = data.events.filter((event) => event.switchable)
    const [enabled, setEnabled] = useState(preference.enabled)
    const [emailEnabled, setEmailEnabled] = useState(preference.emailEnabled)
    const [allEvents, setAllEvents] = useState(
        preference.eventTypes.length === 0
    )
    const [selected, setSelected] = useState<string[]>(
        preference.eventTypes.length === 0
            ? switchable.map((event) => event.type)
            : [...preference.eventTypes]
    )
    const [minSeverity, setMinSeverity] = useState<NotificationMinSeverity>(
        preference.minSeverity ?? 'info'
    )
    const [quietEnabled, setQuietEnabled] = useState(
        preference.quietHours.enabled
    )
    const [quietStart, setQuietStart] = useState(preference.quietHours.start)
    const [quietEnd, setQuietEnd] = useState(preference.quietHours.end)
    const [quietTimezone, setQuietTimezone] = useState(
        preference.quietHours.timezone
    )
    const [allowCritical, setAllowCritical] = useState(
        preference.quietHours.allowCritical
    )
    const [cadence, setCadence] = useState(preference.digest.cadence)
    const [digestHour, setDigestHour] = useState(String(preference.digest.hour))
    const update = useUpdateNotificationPreferences(onSaved)
    const [saved, setSaved] = useState(false)

    const toggleEvent = (type: string, checked: boolean) => {
        setSaved(false)
        setSelected((current) =>
            checked
                ? [...new Set([...current, type])]
                : current.filter((entry) => entry !== type)
        )
    }

    const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        setSaved(false)
        update.mutate(
            {
                enabled,
                emailEnabled,
                eventTypes: allEvents ? [] : selected,
                minSeverity: minSeverity === 'info' ? null : minSeverity,
                quietHours: {
                    enabled: quietEnabled,
                    start: quietStart,
                    end: quietEnd,
                    timezone: quietTimezone.trim(),
                    allowCritical,
                },
                digest: {
                    cadence,
                    hour: Number(digestHour),
                },
            },
            {
                onSuccess: () => {
                    setSaved(true)
                },
            }
        )
    }

    return (
        <form onSubmit={submit} className="space-y-6 p-4">
            {update.isError ? (
                <InlineAlert tone="danger" title="Preferences were not saved">
                    {errorMessage(update.error)}
                </InlineAlert>
            ) : null}
            {saved ? (
                <InlineAlert tone="info" title="Preferences saved">
                    The next matching event uses these rules.
                </InlineAlert>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Personal notifications"
                    hint="When off, no personal email is sent for any event. Shared channels keep delivering."
                >
                    <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        label="Enabled"
                    />
                </Field>
                <Field
                    label="Email address"
                    hint={
                        data.email === null
                            ? 'Your account has no email address, so personal delivery cannot work.'
                            : data.smtpConfigured
                              ? `Events go to ${data.email}.`
                              : `Events would go to ${data.email}, but SMTP is not configured on this platform.`
                    }
                >
                    <Switch
                        checked={emailEnabled}
                        onCheckedChange={setEmailEnabled}
                        label="Email me personally"
                        disabled={data.email === null}
                    />
                </Field>
            </div>

            <Field
                label="Event subscriptions"
                hint="An explicit list narrows delivery. Recovery messages are never silenced by the minimum severity."
            >
                <div className="space-y-3">
                    <Checkbox
                        checked={allEvents}
                        onCheckedChange={(checked) => {
                            setAllEvents(checked)
                            if (!checked && selected.length === 0) {
                                setSelected(
                                    switchable.map((event) => event.type)
                                )
                            }
                        }}
                        label="Every notifiable event"
                        description="Includes events added by a future platform release."
                    />
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {switchable.map((event) => (
                            <Checkbox
                                key={event.type}
                                checked={
                                    allEvents || selected.includes(event.type)
                                }
                                disabled={allEvents}
                                onCheckedChange={(checked) => {
                                    toggleEvent(event.type, checked)
                                }}
                                label={event.type}
                                description={event.severity}
                            />
                        ))}
                    </div>
                </div>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Minimum severity"
                    hint="A warning floor still delivers a critical event and every recovery."
                >
                    <Select
                        value={minSeverity}
                        onValueChange={(value) => {
                            setMinSeverity(value as NotificationMinSeverity)
                        }}
                        options={[...TONES]}
                    />
                </Field>
                <Field
                    label="Digest cadence"
                    hint="Quiet hours are applied to the digest's due instant too."
                >
                    <Select
                        value={cadence}
                        onValueChange={(value) => {
                            setCadence(
                                value as NotificationPreference['digest']['cadence']
                            )
                        }}
                        options={CADENCE_OPTIONS.map((option) => ({
                            value: option.value,
                            label: option.label,
                            description: option.description,
                        }))}
                    />
                </Field>
            </div>

            <Field
                label="Quiet hours"
                hint="Local wall-clock time in the zone below. A range that crosses midnight is allowed; critical and recovery messages break it unless you say otherwise."
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Switch
                        checked={quietEnabled}
                        onCheckedChange={setQuietEnabled}
                        label="Enable quiet hours"
                    />
                    <Switch
                        checked={allowCritical}
                        onCheckedChange={setAllowCritical}
                        label="Let critical and recovery break quiet hours"
                        disabled={!quietEnabled}
                    />
                    <Field label="Starts" hint="Local time, HH:mm.">
                        <TextInput
                            type="time"
                            value={quietStart}
                            onChange={(event) => {
                                setQuietStart(event.target.value)
                            }}
                            disabled={!quietEnabled}
                        />
                    </Field>
                    <Field label="Ends" hint="Local time, HH:mm.">
                        <TextInput
                            type="time"
                            value={quietEnd}
                            onChange={(event) => {
                                setQuietEnd(event.target.value)
                            }}
                            disabled={!quietEnabled}
                        />
                    </Field>
                    <Field
                        label="Timezone"
                        hint="IANA zone, e.g. Europe/Paris or America/New_York."
                    >
                        <TextInput
                            value={quietTimezone}
                            onChange={(event) => {
                                setQuietTimezone(event.target.value)
                            }}
                            disabled={!quietEnabled}
                            autoComplete="off"
                        />
                    </Field>
                    <Field
                        label="Daily digest hour"
                        hint="Local hour a daily digest is sent."
                    >
                        <Select
                            value={digestHour}
                            onValueChange={setDigestHour}
                            options={HOUR_OPTIONS}
                            disabled={cadence !== 'daily'}
                        />
                    </Field>
                </div>
            </Field>

            <div className="flex items-center justify-between gap-3">
                <p className="text-muted-foreground text-sm">
                    {allEvents
                        ? 'Subscribed to every event.'
                        : `${String(selected.length)} event type${selected.length === 1 ? '' : 's'} selected.`}
                </p>
                <Button type="submit" loading={update.isPending}>
                    Save preferences
                </Button>
            </div>
        </form>
    )
}

/**
 * Settings → Notifications: this person's quiet hours, subscriptions and digest.
 *
 * The shared channel count stays on the page above/below; this panel is only the
 * routing the caller owns. The form is keyed by `updatedAt` so a save re-seeds it
 * from the server's row instead of keeping a local copy that drifted.
 */
export function NotificationPreferencesPanel() {
    const query = useNotificationPreferences()
    const data = query.data

    return (
        <Panel
            title="Your notification routing"
            description="Event subscriptions, quiet hours and digest cadence for the signed-in person."
            meta={
                data?.preference.updatedAt === null ||
                data?.preference.updatedAt === undefined
                    ? 'Defaults'
                    : 'Saved'
            }
        >
            {query.isError && data === undefined ? (
                <div className="p-4">
                    <ReadError
                        what="your notification preferences"
                        onRetry={() => void query.refetch()}
                    />
                </div>
            ) : query.isPending && data === undefined ? (
                <div className="p-4">
                    <SkeletonRows rows={6} />
                </div>
            ) : data === undefined ? null : (
                <PreferenceForm
                    key={`${data.preference.updatedAt ?? 'defaults'}:${String(query.dataUpdatedAt)}`}
                    data={data}
                    onSaved={() => void query.refetch()}
                />
            )}
        </Panel>
    )
}
