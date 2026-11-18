'use client'

import { Check, Pencil, Send, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@n0safe-labs/ui/components/shadcn/alert-dialog'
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
    toggleEvent,
} from '@/domains/notifications/events'
import {
    useDeleteNotificationChannel,
    useTestNotificationChannel,
    useUpdateNotificationChannel,
    type NotificationChannel,
} from '@/domains/notifications/hooks'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { ChannelDialog } from './channel-dialog'

interface TestResult {
    delivered: boolean
    statusCode?: number
    error?: string
}

/**
 * Channels × events, one grid (WEB-076).
 *
 * A cell is a real `PATCH`: the API stores the event allow-list per channel and
 * an EMPTY list means "every event", so a fully-enabled row writes `[]`.
 */
export function ChannelGrid({ channels }: { channels: NotificationChannel[] }) {
    const update = useUpdateNotificationChannel()
    const remove = useDeleteNotificationChannel()
    const test = useTestNotificationChannel()
    const [results, setResults] = useState<Record<string, TestResult>>({})
    const [editing, setEditing] = useState<NotificationChannel>()
    const [deleting, setDeleting] = useState<NotificationChannel>()

    const setEvent = (channel: NotificationChannel, event: string) => {
        update.mutate(
            {
                params: { id: channel.id },
                body: { eventTypes: toggleEvent(channel.eventTypes, event) },
            },
            {
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    const sendTest = async (channel: NotificationChannel) => {
        try {
            // The contract builds the test procedure from `create()`, so its input
            // type still carries an entity body the handler ignores. Sending the
            // channel itself is the typed way to call it; see WEB-076's contract gap.
            const result = await test.mutateAsync({
                params: { id: channel.id },
                body: channel,
            })
            setResults((current) => ({ ...current, [channel.id]: result }))
            if (result.delivered) {
                toast.success(
                    `Test delivered to ${channel.name}${
                        result.statusCode === undefined
                            ? ''
                            : ` (HTTP ${String(result.statusCode)})`
                    }`
                )
            } else {
                toast.error(
                    `Test not delivered: ${result.error ?? 'the target refused it'}`
                )
            }
        } catch (error) {
            toast.error(getErrorMessage(error))
        }
    }

    return (
        <>
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>Channel</TableHead>
                        <TableHead>Kind</TableHead>
                        <TableHead>Last test</TableHead>
                        {NOTIFICATION_EVENTS.map((event) => (
                            <TableHead
                                key={event.type}
                                title={event.description}
                                className="text-center"
                            >
                                {event.label}
                            </TableHead>
                        ))}
                        <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {channels.map((channel) => {
                        const result = results[channel.id]
                        return (
                            <TableRow key={channel.id}>
                                <TableCell>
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
                                    </div>
                                </TableCell>
                                <TableCell>
                                    <Badge variant="outline">
                                        {channel.kind}
                                    </Badge>
                                </TableCell>
                                <TableCell className="text-xs">
                                    {result === undefined ? (
                                        <span className="text-muted-foreground">
                                            not tested
                                        </span>
                                    ) : result.delivered ? (
                                        <span className="flex items-center gap-1 text-emerald-600">
                                            <Check className="size-3.5" />
                                            delivered
                                            {result.statusCode === undefined
                                                ? ''
                                                : ` (${String(result.statusCode)})`}
                                        </span>
                                    ) : (
                                        <span
                                            className="flex items-center gap-1 text-red-600"
                                            title={result.error}
                                        >
                                            <X className="size-3.5" />
                                            {result.error ?? 'failed'}
                                        </span>
                                    )}
                                </TableCell>
                                {NOTIFICATION_EVENTS.map((event) => {
                                    const enabled =
                                        channel.eventTypes.length === 0 ||
                                        channel.eventTypes.includes(event.type)
                                    return (
                                        <TableCell
                                            key={event.type}
                                            className="text-center"
                                        >
                                            <Switch
                                                aria-label={`${event.label} to ${channel.name}`}
                                                checked={enabled}
                                                disabled={update.isPending}
                                                onCheckedChange={() => {
                                                    setEvent(
                                                        channel,
                                                        event.type
                                                    )
                                                }}
                                            />
                                        </TableCell>
                                    )
                                })}
                                <TableCell className="text-right">
                                    <div className="flex justify-end gap-1">
                                        <Button
                                            size="icon"
                                            variant="outline"
                                            aria-label={`Send test to ${channel.name}`}
                                            disabled={test.isPending}
                                            onClick={() =>
                                                void sendTest(channel)
                                            }
                                        >
                                            <Send className="size-4" />
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="outline"
                                            aria-label={`Edit ${channel.name}`}
                                            onClick={() => {
                                                setEditing(channel)
                                            }}
                                        >
                                            <Pencil className="size-4" />
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="outline"
                                            aria-label={`Delete ${channel.name}`}
                                            onClick={() => {
                                                setDeleting(channel)
                                            }}
                                        >
                                            <Trash2 className="size-4" />
                                        </Button>
                                    </div>
                                </TableCell>
                            </TableRow>
                        )
                    })}
                </TableBody>
            </Table>

            {editing === undefined ? null : (
                <ChannelDialog
                    channel={editing}
                    onClose={() => {
                        setEditing(undefined)
                    }}
                />
            )}

            <AlertDialog
                open={deleting !== undefined}
                onOpenChange={(open) => {
                    if (!open) setDeleting(undefined)
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            Delete {deleting?.name}?
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            Its delivery history goes with it. Events already
                            sent cannot be recalled.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                if (deleting === undefined) return
                                remove.mutate(
                                    { params: { id: deleting.id } },
                                    {
                                        onSuccess: () => {
                                            toast.success('Channel deleted')
                                            setDeleting(undefined)
                                        },
                                        onError: (error) => {
                                            toast.error(getErrorMessage(error))
                                        },
                                    }
                                )
                            }}
                        >
                            Delete
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
