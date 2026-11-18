import { BellRing } from 'lucide-react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { EmptyState, PageErrorState, PageHeader } from '@/components/dashboard'
import { NotificationInbox } from '@/domains/notifications/components/notification-inbox'
import { NOTIFICATION_EVENTS } from '@/domains/notifications/events'
import { useNotificationChannels } from '@/domains/notifications/hooks'
import { useCan } from '@/lib/access/permissions'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { ChannelGrid } from './_components/channel-grid'
import { UseChannelDialog } from './_components/use-channel-dialog'

/**
 * Settings → Notifications (WEB-076).
 *
 * One grid: channels are rows, the events the dispatcher understands are
 * columns. Each cell is a real PATCH; "Send test" calls the API adapter and
 * prints the HTTP answer, so a channel is never reported as healthy because it
 * was saved.
 */
function SettingsNotificationsPage() {
    const canRead = useCan('push:stats')
    const query = useNotificationChannels({ enabled: canRead })
    const channels = query.data?.channels ?? []

    if (!canRead) {
        return (
            <Alert>
                <AlertTitle>Not for this account</AlertTitle>
                <AlertDescription>
                    Delivery configuration needs the <code>push:stats</code>{' '}
                    capability: it decides where the platform makes outbound
                    requests.
                </AlertDescription>
            </Alert>
        )
    }

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings"
                title="Notifications"
                description="Where alerts are delivered and which events each channel receives. A target is write-only: the list shows a mask, never the URL or secret."
                badge={
                    <Badge variant="secondary">
                        {channels.length} channels
                    </Badge>
                }
                actions={
                    <div className="flex items-center gap-2">
                        <NotificationInbox />
                        <UseChannelDialog />
                    </div>
                }
            />

            <Alert>
                <BellRing className="size-4" />
                <AlertTitle>What this page can and cannot do</AlertTitle>
                <AlertDescription className="space-y-1">
                    <p>
                        Channels, event filters, enable/disable and the test
                        send are real. An empty event filter means “every
                        event”, which is why a fully-enabled row writes an empty
                        list.
                    </p>
                    <p>
                        There is no inbox read, no email/Telegram/ntfy
                        transport, no per-channel mute with expiry and no stored
                        last-delivery status — the API records delivery attempts
                        but exposes no procedure for them. Those controls are
                        absent rather than simulated.
                    </p>
                </AlertDescription>
            </Alert>

            {query.isError ? (
                <PageErrorState
                    title="Could not read the notification channels"
                    message={getErrorMessage(query.error)}
                    onRetry={() => void query.refetch()}
                />
            ) : (
                <Card>
                    <CardHeader>
                        <CardTitle>Channel × event</CardTitle>
                        <CardDescription>
                            {NOTIFICATION_EVENTS.length} event types are emitted
                            today. A channel with every switch on receives all
                            of them, including ones added later.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="p-0">
                        {query.isLoading ? (
                            <div className="space-y-2 p-6">
                                {Array.from({ length: 3 }, (_, index) => (
                                    <Skeleton
                                        key={index}
                                        className="h-10 w-full"
                                    />
                                ))}
                            </div>
                        ) : channels.length === 0 ? (
                            <div className="p-6">
                                <EmptyState
                                    icon={BellRing}
                                    title="No channels yet"
                                    description="A channel is one destination: a Slack or Discord webhook, a generic signed webhook, or the devices of named accounts. Add one, then send it a test."
                                />
                            </div>
                        ) : (
                            <ChannelGrid channels={channels} />
                        )}
                    </CardContent>
                </Card>
            )}

            <p className="text-muted-foreground text-xs">
                The header bell lives on this page for now: the global header is
                owned by the shell agent, and there is no inbox procedure to
                count unread alerts from.
            </p>
        </div>
    )
}

export { SettingsNotificationsPage as SettingsNotificationsView }
