'use client'

import type {
    IntegrationChannel,
    IntegrationEvent,
} from '@deployer/bff-contracts'
import { Select, StatusMark, Switch } from '@deployer/ui/dashboard'

import {
    cellState,
    channelStateWord,
    parseSeverity,
    SEVERITY_OPTIONS,
    thresholdFor,
    withEvent,
    withThreshold,
    type MatrixRules,
} from '../matrix'

/**
 * The event × channel matrix.
 *
 * Purely presentational: the page owns the mutation and passes the full rule map
 * back to the API. A cell whose channel has no usable configuration is disabled
 * and says why instead of offering a switch that would record a failure.
 */
export function EventMatrix({
    events,
    channels,
    pendingChannelId,
    onSave,
}: {
    events: readonly IntegrationEvent[]
    channels: readonly IntegrationChannel[]
    pendingChannelId: string | null
    onSave: (channelId: string, rules: MatrixRules) => void
}) {
    if (channels.length === 0 || events.length === 0) return null

    return (
        <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] border-collapse text-sm">
                <caption className="sr-only">
                    Which events each notification channel receives
                </caption>
                <thead>
                    <tr className="border-border border-b text-left">
                        <th className="text-muted-foreground p-3 font-medium">
                            Event
                        </th>
                        {channels.map((channel) => (
                            <th
                                key={channel.id}
                                className="min-w-40 p-3 align-top font-medium"
                            >
                                <span className="block">{channel.name}</span>
                                <span className="text-muted-foreground mt-1 block text-xs font-normal">
                                    {channelStateWord(channel)}
                                </span>
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {events.map((event) => (
                        <tr
                            key={event.type}
                            className="border-border border-b last:border-0"
                        >
                            <th
                                scope="row"
                                className="p-3 text-left align-top font-normal"
                            >
                                <span className="block font-medium">
                                    {event.label}
                                </span>
                                <span className="text-muted-foreground block text-xs">
                                    {event.description}
                                </span>
                                {event.switchable ? null : (
                                    <span className="text-muted-foreground mt-1 block text-xs">
                                        Not offered: nothing emits it yet.
                                    </span>
                                )}
                            </th>
                            {channels.map((channel) => {
                                const state = cellState(channel, event)
                                const pending = pendingChannelId === channel.id
                                return (
                                    <td
                                        key={channel.id}
                                        className="p-3 align-top"
                                    >
                                        {state === 'unavailable' ? (
                                            <span className="text-muted-foreground text-xs">
                                                Not offered
                                            </span>
                                        ) : state === 'not-configured' ? (
                                            <span
                                                className="text-muted-foreground text-xs"
                                                title={
                                                    channel.notConfiguredReason ??
                                                    undefined
                                                }
                                            >
                                                Not configured
                                            </span>
                                        ) : (
                                            <div className="space-y-2">
                                                <Switch
                                                    aria-label={`${event.label} on ${channel.name}`}
                                                    checked={state === 'on'}
                                                    disabled={pending}
                                                    onCheckedChange={(on) => {
                                                        onSave(
                                                            channel.id,
                                                            withEvent(
                                                                channel,
                                                                event.type,
                                                                on
                                                            )
                                                        )
                                                    }}
                                                />
                                                <Select
                                                    aria-label={`Minimum severity for ${event.label} on ${channel.name}`}
                                                    value={
                                                        thresholdFor(
                                                            channel,
                                                            event.type
                                                        ) ?? ''
                                                    }
                                                    disabled={pending}
                                                    onValueChange={(value) => {
                                                        onSave(
                                                            channel.id,
                                                            withThreshold(
                                                                channel,
                                                                event.type,
                                                                parseSeverity(
                                                                    value
                                                                )
                                                            )
                                                        )
                                                    }}
                                                    options={SEVERITY_OPTIONS.map(
                                                        (option) => ({
                                                            value: option.value,
                                                            label: option.label,
                                                        })
                                                    )}
                                                />
                                            </div>
                                        )}
                                    </td>
                                )
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

/** A compact truthful status for one channel, without claiming a delivery worked. */
export function ChannelConfiguredMark({
    channel,
}: {
    channel: IntegrationChannel
}) {
    if (!channel.configured)
        return (
            <span
                className="space-y-0.5"
                title={channel.notConfiguredReason ?? undefined}
            >
                <StatusMark tone="motion" word="Needs setup" />
                {channel.notConfiguredReason === null ? null : (
                    <span className="text-muted-foreground block text-xs">
                        {channel.notConfiguredReason}
                    </span>
                )}
            </span>
        )
    return channel.enabled ? (
        <StatusMark tone="live" word="On" />
    ) : (
        <StatusMark tone="idle" word="Switched off" />
    )
}
