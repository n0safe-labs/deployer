'use client'

import { AlertTriangle, Check, Pencil, Send, Trash2, X } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import {
    NOTIFICATION_EVENTS,
    NOTIFIABLE_EVENT_TYPES,
    isEventEnabled,
    toggleEvent,
    type NotificationEvent,
} from '@/domains/notifications/events'
import {
    useUpdateNotificationChannel,
    type NotificationChannel,
} from '@/domains/notifications/hooks'
import { formatTime } from '@/lib/format/date'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import type { ChannelTestResult } from './use-channel-tests'

/**
 * One cell = one PATCH, with its own mutation instance.
 *
 * A missing `useUpdateNotificationChannel` per cell would make one slow request
 * disable every switch on the page (wave-4 03 D11); here only the cell being
 * written is busy.
 */
function EventCell({
    channel,
    event,
}: {
    channel: NotificationChannel
    event: NotificationEvent
}) {
    const update = useUpdateNotificationChannel()
    const enabled = isEventEnabled(channel.eventTypes, event.type)

    return (
        <TableCell className="text-center">
            <Switch
                aria-label={`${event.label} to ${channel.name}: ${event.description}`}
                checked={enabled}
                disabled={update.isPending}
                onCheckedChange={() => {
                    update.mutate(
                        {
                            params: { id: channel.id },
                            body: {
                                eventTypes: toggleEvent(
                                    channel.eventTypes,
                                    event.type
                                ),
                            },
                        },
                        {
                            onError: (error) => {
                                notify.failed(
                                    `Could not change ${channel.name}`,
                                    getErrorMessage(error)
                                )
                            },
                        }
                    )
                }}
            />
        </TableCell>
    )
}

/**
 * What the last test proved, and nothing more.
 *
 * A result older than the channel's `updatedAt` describes a target that has
 * been edited since, so it renders "changed since the test" instead of delivery.
 */
function TestOutcome({
    channel,
    result,
}: {
    channel: NotificationChannel
    result: ChannelTestResult
}) {
    const changedSince =
        new Date(channel.updatedAt).getTime() >
        new Date(result.testedAt).getTime()
    const at = formatTime(result.testedAt)

    if (changedSince) {
        return (
            <div className="space-y-0.5 text-xs">
                <span className="text-status-pending flex items-center gap-1">
                    <AlertTriangle className="size-3.5" aria-hidden />
                    changed since the test — retest
                </span>
                <span className="text-muted-foreground block">tested {at}</span>
            </div>
        )
    }

    const status =
        result.statusCode === undefined ? '' : ` · HTTP ${String(result.statusCode)}`

    return (
        <div className="space-y-0.5 text-xs">
            {result.delivered ? (
                <span className="flex items-center gap-1">
                    <Check className="size-3.5" aria-hidden />
                    delivered{status}
                </span>
            ) : (
                <span className="flex items-center gap-1" title={result.error}>
                    <X className="size-3.5" aria-hidden />
                    <span className="max-w-48 truncate">
                        failed{status}
                        {result.error === undefined ? '' : ` · ${result.error}`}
                    </span>
                </span>
            )}
            <span className="text-muted-foreground block">{at}</span>
        </div>
    )
}

/**
 * Channels × events, one grid.
 *
 * A cell is a real `PATCH`: the API stores the event allow-list per channel and
 * an EMPTY list means "every event", so a fully-enabled row writes `[]`. The
 * grid is the delivery surface's whole job, which is why it is not a
 * `DataTableShell` (13 columns would breach the 7-column budget); it scrolls in
 * one labelled region and refuses below 1024 px instead of degrading into an
 * unreadable column soup.
 */
export function ChannelGrid({
    channels,
    results,
    testingId,
    testingAll,
    onTest,
    onEdit,
    onRemove,
}: {
    channels: readonly NotificationChannel[]
    results: Record<string, ChannelTestResult>
    testingId: string | null
    testingAll: boolean
    onTest: (channel: NotificationChannel) => void
    onEdit: (channel: NotificationChannel) => void
    onRemove: (channel: NotificationChannel) => void
}) {
    return (
        <>
            <p className="text-muted-foreground text-sm lg:hidden">
                Delivery is a desktop configuration surface: the channel × event
                grid needs 1024 px. Use a wider window to add, test or edit a
                channel.
            </p>

            <div
                role="region"
                aria-label="Channels and events (scrolls horizontally)"
                tabIndex={0}
                className="focus-visible:outline-ring hidden max-w-full overflow-auto rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 lg:block"
            >
                <Table containerClassName="max-h-none overflow-visible">
                    <caption className="sr-only">
                        Channels and the events each receives
                    </caption>
                    <TableHeader>
                        <TableRow>
                            <TableHead scope="col">Channel</TableHead>
                            <TableHead scope="col">Kind</TableHead>
                            <TableHead scope="col">Last attempt</TableHead>
                            {NOTIFICATION_EVENTS.map((event) => (
                                <TableHead
                                    key={event.type}
                                    scope="col"
                                    title={event.description}
                                    className="text-center text-xs whitespace-normal"
                                >
                                    {event.label}
                                </TableHead>
                            ))}
                            <TableHead scope="col" className="text-right">
                                Actions
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {channels.map((channel) => {
                            const result = results[channel.id]
                            const unknownEvents = channel.eventTypes.filter(
                                (type) => !NOTIFIABLE_EVENT_TYPES.includes(type)
                            )
                            const busy = testingAll || testingId !== null
                            return (
                                <TableRow key={channel.id}>
                                    <TableCell className="min-w-48">
                                        <div className="space-y-0.5">
                                            <p className="font-medium">
                                                {channel.name}
                                            </p>
                                            <p className="text-muted-foreground font-mono text-xs">
                                                {channel.maskedTarget ??
                                                    (channel.kind === 'push'
                                                        ? 'devices of the named accounts'
                                                        : 'no target')}
                                            </p>
                                            {unknownEvents.length === 0 ? null : (
                                                <p className="text-status-pending text-xs">
                                                    Stored filter names{' '}
                                                    {unknownEvents.join(', ')},
                                                    which the dispatcher never
                                                    emits. Any toggle here drops{' '}
                                                    {unknownEvents.length === 1
                                                        ? 'it'
                                                        : 'them'}
                                                    .
                                                </p>
                                            )}
                                        </div>
                                    </TableCell>
                                    <TableCell>
                                        <Badge variant="outline">
                                            {channel.kind}
                                        </Badge>
                                    </TableCell>
                                    <TableCell>
                                        {result === undefined ? (
                                            <span className="text-muted-foreground text-xs">
                                                never tested
                                            </span>
                                        ) : (
                                            <TestOutcome
                                                channel={channel}
                                                result={result}
                                            />
                                        )}
                                    </TableCell>
                                    {NOTIFICATION_EVENTS.map((event) => (
                                        <EventCell
                                            key={event.type}
                                            channel={channel}
                                            event={event}
                                        />
                                    ))}
                                    <TableCell className="text-right">
                                        <div className="flex justify-end gap-1">
                                            <Button
                                                size="icon"
                                                variant="outline"
                                                aria-label={`Send test to ${channel.name}`}
                                                disabled={busy}
                                                onClick={() => {
                                                    onTest(channel)
                                                }}
                                            >
                                                <Send
                                                    className="size-4"
                                                    aria-hidden
                                                />
                                            </Button>
                                            <Button
                                                size="icon"
                                                variant="outline"
                                                aria-label={`Edit ${channel.name}`}
                                                onClick={() => {
                                                    onEdit(channel)
                                                }}
                                            >
                                                <Pencil
                                                    className="size-4"
                                                    aria-hidden
                                                />
                                            </Button>
                                            <Button
                                                size="icon"
                                                variant="outline"
                                                aria-label={`Delete ${channel.name}`}
                                                onClick={() => {
                                                    onRemove(channel)
                                                }}
                                            >
                                                <Trash2
                                                    className="size-4"
                                                    aria-hidden
                                                />
                                            </Button>
                                        </div>
                                    </TableCell>
                                </TableRow>
                            )
                        })}
                    </TableBody>
                </Table>
            </div>
        </>
    )
}
