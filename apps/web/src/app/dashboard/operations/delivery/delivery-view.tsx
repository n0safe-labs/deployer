'use client'

import { BellRing, Plus, Send } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageFrame } from '@/components/dashboard/PageFrame'
import { PageError, StaleMarker } from '@/components/dashboard/PageStates'
import { DecisionDialog } from '@/components/forms'
import {
    useDeleteNotificationChannel,
    useNotificationChannels,
} from '@/domains/notifications/hooks'
import { useCan } from '@/lib/access/permissions'
import { formatTime } from '@/lib/format/date'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import {
    AuthDashboardOperations,
    AuthDashboardOperationsDelivery,
} from '@/routes'
import { useSearchParamState } from '@/routes/hooks'

import { ChannelGrid } from './_components/channel-grid'
import { ChannelSheet } from './_components/channel-sheet'
import { useChannelTests } from './_components/use-channel-tests'
import { DELIVERY_FRAME_DESCRIPTION } from './_utils/delivery-copy'

/**
 * Operations → Delivery (WEB-076).
 *
 * One grid: channels are rows, the dispatcher's events are columns. Each cell is
 * a real PATCH; "Send test" calls the channel adapter and prints the HTTP
 * answer, so a channel is never reported healthy because it was saved. Both
 * dialogs are URL-keyed (`?channel=`, `?remove=`) so Back closes them instead of
 * losing the page.
 */
function OperationsDeliveryPage() {
    const canRead = useCan('push:stats')
    const [search, setSearch] = useSearchParamState(
        AuthDashboardOperationsDelivery,
        { history: 'push' }
    )
    const query = useNotificationChannels({ enabled: canRead })
    const remove = useDeleteNotificationChannel()
    const tests = useChannelTests()
    const channels = query.data?.channels ?? []

    const editing = channels.find((channel) => channel.id === search.channel)
    const creating = search.channel === 'new'
    const removing = channels.find((channel) => channel.id === search.remove)
    const enabledCount = channels.filter((channel) => channel.enabled).length

    const testAll = async () => {
        const result = await tests.runAll(channels)
        notify.done(
            `Tested ${String(result.total)} channel${result.total === 1 ? '' : 's'}`,
            `${String(result.delivered)} delivered · ${String(result.total - result.delivered)} failed`
        )
    }

    const description =
        query.data === undefined
            ? DELIVERY_FRAME_DESCRIPTION
            : `${String(channels.length)} channel${channels.length === 1 ? '' : 's'} · ${String(enabledCount)} enabled · test results last for this session`

    if (!canRead) {
        return (
            <PageFrame
                template="list"
                eyebrow="Operations"
                title="Delivery"
                description={DELIVERY_FRAME_DESCRIPTION}
            >
                <EmptyState
                    variant="denied"
                    title="Not for this account"
                    capability="push:stats"
                    reason="Delivery configuration decides where the platform makes outbound requests; ask a platform administrator for a role that grants push:stats."
                    action={{
                        label: 'Back to operations',
                        href: AuthDashboardOperations(),
                    }}
                />
            </PageFrame>
        )
    }

    return (
        <PageFrame
            template="list"
            eyebrow="Operations"
            title="Delivery"
            description={description}
            actions={
                <>
                    <Button
                        onClick={() => {
                            setSearch({ channel: 'new' })
                        }}
                    >
                        <Plus className="mr-2 size-4" aria-hidden />
                        Add channel
                    </Button>
                    <Button
                        variant="outline"
                        disabled={
                            channels.length === 0 ||
                            tests.testingAll ||
                            tests.testingId !== null
                        }
                        onClick={() => void testAll()}
                    >
                        <Send className="mr-2 size-4" aria-hidden />
                        {tests.testingAll ? 'Testing…' : 'Test all'}
                    </Button>
                </>
            }
        >
            {query.isError && channels.length === 0 ? (
                <PageError
                    title="Could not read the notification channels"
                    message={getErrorMessage(query.error)}
                    onRetry={() => void query.refetch()}
                />
            ) : null}

            {query.isError && channels.length > 0 ? (
                <StaleMarker
                    lastLoadedAt={formatTime(query.dataUpdatedAt)}
                    onRetry={() => void query.refetch()}
                />
            ) : null}

            {query.isPending ? (
                <DeferredLoading busy shape="table" rows={5} />
            ) : channels.length === 0 ? (
                query.isError ? null : (
                    <EmptyState
                        title="No channels yet"
                        reason="A channel is one destination: a Slack or Discord webhook, a generic signed webhook, or the devices of named accounts."
                        action={{
                            label: 'Add the first channel',
                            onClick: () => {
                                setSearch({ channel: 'new' })
                            },
                        }}
                    />
                )
            ) : (
                <ChannelGrid
                    channels={channels}
                    results={tests.results}
                    testingId={tests.testingId}
                    testingAll={tests.testingAll}
                    onTest={(channel) => {
                        void tests.run(channel)
                    }}
                    onEdit={(channel) => {
                        setSearch({ channel: channel.id })
                    }}
                    onRemove={(channel) => {
                        setSearch({ remove: channel.id })
                    }}
                />
            )}

            <footer className="border-border/60 text-muted-foreground space-y-1 border-t pt-3 text-xs">
                <p>
                    <BellRing
                        className="mr-1 inline size-3.5 align-[-0.125em]"
                        aria-hidden
                    />
                    Not available yet: an email, Telegram or ntfy transport, a
                    persisted attempt ledger, a stored test result, and digest or
                    escalation rules. A channel is never labelled “connected” —
                    only the answer the last test you sent in this session
                    returned.
                </p>
                <p>
                    The channel list is reached from the{' '}
                    <AuthDashboardOperations.Link className="text-foreground underline underline-offset-4">
                        inbox
                    </AuthDashboardOperations.Link>
                    ; delivery is not a rail row.
                </p>
            </footer>

            {creating ? (
                <ChannelSheet
                    onClose={() => {
                        setSearch({ channel: '' })
                    }}
                />
            ) : editing === undefined ? null : (
                <ChannelSheet
                    channel={editing}
                    onClose={() => {
                        setSearch({ channel: '' })
                    }}
                />
            )}

            <DecisionDialog
                open={removing !== undefined}
                onOpenChange={(open) => {
                    if (!open) setSearch({ remove: '' })
                }}
                level="consequence"
                title={`Delete ${removing?.name ?? 'channel'}?`}
                objectName={removing?.name ?? ''}
                confirmLabel="Delete"
                consequence="Its delivery history goes with it. Events already sent cannot be recalled."
                pending={remove.isPending}
                onConfirm={async () => {
                    if (removing === undefined) return
                    const name = removing.name
                    await remove.mutateAsync({ params: { id: removing.id } })
                    setSearch({ remove: '' })
                    notify.done('Channel deleted', `${name} no longer receives events`)
                }}
            />
        </PageFrame>
    )
}

export { OperationsDeliveryPage as OperationsDeliveryView }
