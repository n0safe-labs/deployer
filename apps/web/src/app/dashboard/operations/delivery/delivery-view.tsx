'use client'

import { useInfiniteQuery } from '@tanstack/react-query'
import { BellRing, Plus, Send } from 'lucide-react'
import { useMemo } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { NotificationDelivery } from '@deployer/identity-contracts'

import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageFrame } from '@/components/dashboard/PageFrame'
import { PageError, StaleMarker } from '@/components/dashboard/PageStates'
import { DecisionDialog } from '@/components/forms'
import { PLANNED_EVENT_TYPES } from '@/domains/notifications/events'
import {
    useDeleteNotificationChannel,
    useNotificationChannels,
} from '@/domains/notifications/hooks'
import { useCan } from '@/lib/access/permissions'
import { formatTime } from '@/lib/format/date'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { cn } from '@/lib/utils'
import {
    AuthDashboardOperations,
    AuthDashboardOperationsDelivery,
} from '@/routes'
import { useSearchParamState } from '@/routes/hooks'

import { ChannelGrid } from './_components/channel-grid'
import { ChannelSheet } from './_components/channel-sheet'
import { DeliveryLedger } from './_components/delivery-ledger'
import { useChannelTests } from './_components/use-channel-tests'
import { DELIVERY_FRAME_DESCRIPTION } from './_utils/delivery-copy'
import {
    DELIVERY_ATTEMPT_WINDOW,
    deliveryInfiniteOptions,
} from './_utils/delivery-query'

const TABS = [
    { id: 'grid', label: 'Channels' },
    { id: 'ledger', label: 'Ledger' },
] as const

/**
 * Operations → Delivery (WEB-076).
 *
 * Two views of one job (`wave-3/27` §4.7). Channels × events are real PATCHes;
 * a test writes a ledger row before it returns, so "last attempt" survives a
 * reload. The ledger lists every stored attempt — delivered, failed, suppressed
 * — with the HTTP answer. A channel is never called "connected": only what an
 * attempt actually answered.
 */
function OperationsDeliveryPage() {
    const canRead = useCan('push:stats')
    const [search, setSearch] = useSearchParamState(
        AuthDashboardOperationsDelivery,
        { history: 'push' }
    )
    const query = useNotificationChannels({ enabled: canRead })
    // The grid's "last attempt" and the ledger read the same procedure. The
    // builder is shared with the loader, so the prefetch hydrates this exact key.
    const attempts = useInfiniteQuery({
        ...deliveryInfiniteOptions({ limit: DELIVERY_ATTEMPT_WINDOW }),
        enabled: canRead,
    })
    // The ledger tab reads the same builder, narrowed by `?attemptChannel=`.
    // Unfiltered it is the SAME key as `attempts`, so nothing is fetched twice.
    const ledger = useInfiniteQuery({
        ...deliveryInfiniteOptions({
            limit: DELIVERY_ATTEMPT_WINDOW,
            ...(search.attemptChannel === ''
                ? {}
                : { channelId: search.attemptChannel }),
        }),
        enabled: canRead,
    })
    const remove = useDeleteNotificationChannel()
    const tests = useChannelTests()
    const channels = query.data?.channels ?? []

    const editing = channels.find((channel) => channel.id === search.channel)
    const creating = search.channel === 'new'
    const removing = channels.find((channel) => channel.id === search.remove)
    const enabledCount = channels.filter((channel) => channel.enabled).length

    const rows = useMemo(
        () => attempts.data?.pages.flatMap((page) => page.deliveries) ?? [],
        [attempts.data]
    )

    /** First row per channel = the newest attempt, because the API sorts descending. */
    const lastAttempts = useMemo(() => {
        const latest: Record<string, NotificationDelivery> = {}
        for (const row of rows) {
            latest[row.channelId] ??= row
        }
        return latest
    }, [rows])

    const ledgerRows = useMemo(
        () => ledger.data?.pages.flatMap((page) => page.deliveries) ?? [],
        [ledger.data]
    )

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
            : `${String(channels.length)} channel${channels.length === 1 ? '' : 's'} · ${String(enabledCount)} enabled · attempts are read from the ledger, not from this session`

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
            <nav aria-label="Delivery views" className="flex items-center gap-1">
                {TABS.map((tab) => {
                    const active = search.tab === tab.id
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            aria-current={active ? 'page' : undefined}
                            onClick={() => {
                                setSearch({ tab: tab.id })
                            }}
                            className={cn(
                                'focus-visible:ring-ring inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none',
                                active
                                    ? 'bg-primary/10 text-primary ring-primary/20 ring-1'
                                    : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                            )}
                        >
                            {tab.label}
                        </button>
                    )
                })}
            </nav>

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

            {search.tab === 'ledger' ? (
                <DeliveryLedger
                    deliveries={ledgerRows}
                    channels={channels}
                    channelId={search.attemptChannel}
                    onChannelChange={(channelId) => {
                        setSearch({ attemptChannel: channelId })
                    }}
                    isLoading={ledger.isPending}
                    isFetching={ledger.isFetching}
                    error={ledger.error}
                    onRetry={() => void ledger.refetch()}
                    hasMore={ledger.hasNextPage}
                    loadingMore={ledger.isFetchingNextPage}
                    onLoadMore={() => {
                        void ledger.fetchNextPage()
                    }}
                />
            ) : query.isPending ? (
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
                    lastAttempts={lastAttempts}
                    attemptsUnavailable={attempts.isError}
                    attemptsTruncated={attempts.hasNextPage}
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
                    Not offered as switches because no producer writes them yet:{' '}
                    {PLANNED_EVENT_TYPES.join(', ')}. A switch that governs nothing
                    is a control whose capability cannot be resolved.
                </p>
                <p>
                    <BellRing
                        className="mr-1 inline size-4 align-[-0.125em]"
                        aria-hidden
                    />
                    Not available yet: an email, Telegram or ntfy transport, and
                    digest or escalation rules. The ledger has no retention
                    policy: an attempt stays until its channel is deleted. A
                    channel is never labelled “connected” or “verified” — the
                    ledger shows what each stored attempt actually answered.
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
