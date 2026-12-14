'use client'

import { useState } from 'react'

import type {
    IntegrationChannel,
    IntegrationChannelKind,
    IntegrationChannels,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    NotChecked,
    Panel,
    ReadError,
    StatusMark,
    Switch,
    Time,
} from '@deployer/ui/dashboard'

import { ChannelSheet } from '@/domains/integrations/components/channel-sheet'
import { PushPanel } from '@/domains/integrations/components/push-panel'
import {
    useChannels,
    useDeleteChannel,
    useTestChannel,
    useUpdateChannel,
} from '@/domains/integrations/hooks'
import {
    attemptMark,
    CHANNEL_KIND_LABEL,
    describeEvents,
    httpLabel,
    mapWithConcurrency,
} from '@/domains/integrations/model'
import {
    ChannelConfiguredMark,
    EventMatrix,
} from '@/domains/notifications/components/event-matrix'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { SettingsIntegrationsDeliveries } from '@/routes'

import { AcknowledgementsPanel } from './_components/panels/acks-panel'
import { DigestsPanel } from './_components/panels/digests-panel'
import { RoutingRulesPanel } from './_components/panels/routing-panel'

/** Tests run concurrently, but bounded: a slow target must not fan out to every row. */
const TEST_ALL_CONCURRENCY = 4

const SCHEMA = {
    new: param.oneOf(
        [
            '',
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
        ] as const,
        ''
    ),
    edit: param.string(),
    route: param.string(),
    newRoute: param.bool(false),
}

function EnabledSwitch({ channel }: { channel: IntegrationChannel }) {
    const update = useUpdateChannel({
        label: 'Update channel',
        success: 'Channel updated',
    })
    return (
        <Switch
            aria-label={`Send alerts to ${channel.name}`}
            checked={channel.enabled}
            disabled={update.pending}
            onCheckedChange={(enabled) => {
                update.mutate({ params: { id: channel.id }, body: { enabled } })
            }}
        />
    )
}

function LastAttempt({
    channel,
    attempts,
}: {
    channel: IntegrationChannel
    attempts: IntegrationChannels['attempts']
}) {
    const attempt = channel.lastAttempt
    if (attempt === null) {
        return (
            <span className="text-muted-foreground">
                {attempts === 'unavailable'
                    ? 'Not checked'
                    : attempts === 'partial'
                      ? 'None in the latest 100 attempts'
                      : 'No attempt yet'}
            </span>
        )
    }
    const mark = attemptMark(attempt)
    const http = httpLabel(attempt.statusCode)
    return (
        <div className="space-y-0.5">
            <span className="flex flex-wrap items-center gap-2">
                <StatusMark tone={mark.tone} word={mark.word} />
                {http === null ? null : (
                    <span className="text-muted-foreground text-sm">
                        {http}
                    </span>
                )}
            </span>
            <span className="text-muted-foreground block text-xs">
                <Time value={attempt.at} />
                {attempt.attempts > 1
                    ? ` · ${String(attempt.attempts)} attempts`
                    : ''}
            </span>
            {channel.changedSinceAttempt ? (
                <span className="block text-xs">
                    Edited since this attempt. Send a test again.
                </span>
            ) : null}
        </div>
    )
}

export default function NotificationsPage() {
    const query = useChannels()
    const { state, set } = useUrlState(SCHEMA)
    const data = query.data
    const retry = () => void query.refetch()
    const wholeFailure = query.isError && !data
    const channelsUnread = data?.notChecked.includes('channels')
    const attemptsUnread = data?.notChecked.includes('attempts')
    const channels = data?.channels ?? []
    const events = data?.events ?? []
    const switchable = events.filter((event) => event.switchable).length

    const test = useTestChannel()
    const remove = useDeleteChannel()
    const matrix = useUpdateChannel({
        label: 'Update event routing',
        success: 'Event routing saved',
    })
    const [removing, setRemoving] = useState<IntegrationChannel | null>(null)
    const [testingAll, setTestingAll] = useState(false)

    const editing =
        state.edit === ''
            ? null
            : (channels.find((c) => c.id === state.edit) ?? null)
    const creating = state.new !== ''
    const sheetOpen = creating || editing !== null
    const initialKind: IntegrationChannelKind | undefined =
        state.new === '' ? undefined : state.new

    const testAll = async () => {
        setTestingAll(true)
        try {
            await mapWithConcurrency(
                channels.filter((candidate) => candidate.configured),
                TEST_ALL_CONCURRENCY,
                async (channel) => {
                    try {
                        await test.mutateAsync({ params: { id: channel.id } })
                    } catch {
                        // The mutation already told the person which test failed.
                    }
                }
            )
        } finally {
            setTestingAll(false)
        }
    }

    return (
        <>
            <Panel
                title="Channels"
                description="Where the platform sends alerts. A channel is never called connected: only what an attempt answered is shown."
                meta={
                    wholeFailure || channelsUnread
                        ? undefined
                        : String(channels.length)
                }
                actions={
                    <div className="flex flex-wrap gap-2">
                        <Button
                            variant="primary"
                            onClick={() => {
                                set({ new: 'slack', edit: '' })
                            }}
                        >
                            Add channel
                        </Button>
                        <Button
                            variant="secondary"
                            loading={testingAll}
                            disabled={channels.length === 0 || test.isPending}
                            onClick={() => void testAll()}
                        >
                            Test all channels
                        </Button>
                    </div>
                }
            >
                {attemptsUnread ? (
                    <div className="p-4 pb-0">
                        <NotChecked
                            sources={['delivery attempts']}
                            onRetry={retry}
                        />
                    </div>
                ) : null}
                <DataTable<IntegrationChannel>
                    caption="Notification channels"
                    rows={channels}
                    getRowId={(channel) => channel.id}
                    columns={[
                        {
                            id: 'name',
                            header: 'Channel',
                            primary: true,
                            cell: (channel) => (
                                <div className="space-y-0.5">
                                    <button
                                        type="button"
                                        className="text-left font-medium hover:underline"
                                        onClick={() => {
                                            set({ edit: channel.id, new: '' })
                                        }}
                                    >
                                        {channel.name}
                                    </button>
                                    <span className="text-muted-foreground block font-mono text-xs">
                                        {channel.maskedTarget ??
                                            (channel.kind === 'push'
                                                ? 'Devices of the listed accounts'
                                                : 'No address')}
                                    </span>
                                </div>
                            ),
                        },
                        {
                            id: 'kind',
                            header: 'Kind',
                            cell: (channel) => (
                                <Badge>
                                    {CHANNEL_KIND_LABEL[channel.kind]}
                                </Badge>
                            ),
                        },
                        {
                            id: 'setup',
                            header: 'Setup',
                            hideBelow: 'md',
                            cell: (channel) => (
                                <ChannelConfiguredMark channel={channel} />
                            ),
                        },
                        {
                            id: 'events',
                            header: 'Events',
                            hideBelow: 'md',
                            cell: (channel) =>
                                describeEvents(
                                    channel.allEvents,
                                    channel.receives.length,
                                    switchable
                                ),
                        },
                        {
                            id: 'last',
                            header: 'Last attempt',
                            cell: (channel) => (
                                <LastAttempt
                                    channel={channel}
                                    attempts={data?.attempts ?? 'unavailable'}
                                />
                            ),
                        },
                        {
                            id: 'enabled',
                            header: 'Sending',
                            cell: (channel) => (
                                <EnabledSwitch channel={channel} />
                            ),
                        },
                    ]}
                    onRowClick={(channel) => {
                        set({ edit: channel.id, new: '' })
                    }}
                    rowActions={(channel) => [
                        {
                            label: channel.configured
                                ? 'Send test'
                                : 'Send test (needs setup)',
                            disabled:
                                test.isPending ||
                                testingAll ||
                                !channel.configured,
                            onSelect: () => {
                                test.mutate({ params: { id: channel.id } })
                            },
                        },
                        {
                            label: 'Edit channel',
                            onSelect: () => {
                                set({ edit: channel.id, new: '' })
                            },
                        },
                        {
                            label: 'View delivery log',
                            href: SettingsIntegrationsDeliveries(undefined, {
                                channel: channel.id,
                            }),
                        },
                        {
                            label: 'Delete channel',
                            tone: 'danger',
                            separatorBefore: true,
                            onSelect: () => {
                                setRemoving(channel)
                            },
                        },
                    ]}
                    rowActionsLabel={(channel) => `Actions for ${channel.name}`}
                    link={AppLink}
                    loading={query.isPending}
                    error={
                        wholeFailure ? (
                            <ReadError
                                what="the notification channels"
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    notChecked={
                        channelsUnread ? (
                            <NotChecked
                                sources={['notification channels']}
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No channel yet"
                            hint="A channel is one place alerts go: a Slack or Discord webhook, a signed webhook, or the devices of named accounts."
                            action={
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        set({ new: 'slack' })
                                    }}
                                >
                                    Add channel
                                </Button>
                            }
                        />
                    }
                    maxHeight="none"
                />
            </Panel>

            <Panel
                title="Event routing"
                description="One row per event, one column per channel. A switch is stored server-side; a channel marked “Needs setup” cannot deliver until it is completed."
                meta={
                    events.length === 0
                        ? undefined
                        : `${String(events.filter((event) => event.switchable).length)} routable events`
                }
            >
                {channels.length === 0 || events.length === 0 ? (
                    <div className="p-4">
                        <p className="text-muted-foreground text-sm">
                            Add a channel to choose which events it receives.
                        </p>
                    </div>
                ) : (
                    <EventMatrix
                        events={events}
                        channels={channels}
                        pendingChannelId={
                            matrix.isPending ? matrix.variables.params.id : null
                        }
                        onSave={(channelId, rules) => {
                            matrix.mutate({
                                params: { id: channelId },
                                body: { eventRules: rules },
                            })
                        }}
                    />
                )}
            </Panel>

            <RoutingRulesPanel
                editingId={state.route}
                creating={state.newRoute}
                onEdit={(id) => {
                    set({ route: id, newRoute: false })
                }}
                onCreate={() => {
                    set({ route: '', newRoute: true })
                }}
                onClose={() => {
                    set({ route: '', newRoute: false })
                }}
            />

            <AcknowledgementsPanel />

            <DigestsPanel />

            <PushPanel />

            {sheetOpen && data !== undefined ? (
                <ChannelSheet
                    key={editing?.id ?? `new-${state.new}`}
                    open
                    channel={editing}
                    events={events}
                    {...(initialKind === undefined ? {} : { initialKind })}
                    onOpenChange={(open) => {
                        if (!open) set({ new: '', edit: '' })
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Delete channel ${removing?.name ?? ''}?`}
                consequence="Its delivery history is deleted with it. Alerts already sent cannot be recalled."
                confirmLabel="Delete channel"
                destructive
                pending={remove.pending}
                onConfirm={() =>
                    removing === null
                        ? undefined
                        : remove.mutateAsync({ params: { id: removing.id } })
                }
            />
        </>
    )
}
