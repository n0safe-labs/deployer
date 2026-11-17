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

import {
    EmptyState,
    PageErrorState,
    PageHeader,
} from '@/components/dashboard'
import { useNotificationChannels } from '@/domains/notifications/hooks'
import { useCan } from '@/lib/access/permissions'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { ChannelGrid } from './_components/channel-grid'
import { UseChannelDialog } from './_components/use-channel-dialog'

/**
 * Operations → Delivery (WEB-076).
 *
 * One grid: channels are rows, the events the dispatcher understands are
 * columns. Each cell is a real PATCH; "Send test" calls the API adapter and
 * prints the HTTP answer, so a channel is never reported as healthy because it
 * was saved.
 */
function OperationsDeliveryPage() {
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
                eyebrow="Operations"
                title="Delivery"
                description="Where alerts are delivered and which events each channel receives. A target is write-only: the list shows a mask, never the URL or secret."
                badge={
                    query.data === undefined ? null : (
                        <Badge variant="secondary">
                            {channels.length} channels
                        </Badge>
                    )
                }
                actions={
                    <UseChannelDialog />
                }
            />

            <Alert>
                <BellRing className="size-4" />
                <AlertTitle>What this page can and cannot do</AlertTitle>
                <AlertDescription className="space-y-1">
                    <p>
                        Channels, event filters, enable/disable and the test send
                        are real. An empty event filter means “every event”; the
                        grid writes it only when a row really covers everything.
                    </p>
                    <p>
                        There is no email, Telegram or ntfy transport, no
                        per-channel mute and no digest or escalation rule: no
                        approval-expiry or admission event is emitted, so there
                        is nothing for a schedule or an escalation step to
                        subscribe to yet. Delivery history is recorded but
                        exposed by no procedure, so a channel is never shown as
                        “connected” — only as the API's answer to a test you
                        sent.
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
                            An empty filter means every event, including ones
                            added later. A row with explicit switches off
                            receives only the events it names.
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
                Test results are from this browser session. The API stores no
                “verified” flag, so after a reload every row reads “not tested”
                until you send again.
            </p>
        </div>
    )
}

export { OperationsDeliveryPage as OperationsDeliveryView }
