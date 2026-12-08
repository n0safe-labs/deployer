'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    Webhook,
    WebhookDelivery,
    WebhookDeliveryAttempt,
    WebhookDeliveryStatus,
} from '@deployer/bff-contracts/modules/webhooks'
import {
    Button,
    ConfirmDialog,
    DataTable,
    Dialog,
    DialogContent,
    EmptyState,
    Num,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useDeleteWebhook,
    useRotateWebhookSecret,
    useTestWebhook,
    useToggleWebhook,
    useWebhookDeliveries,
    useWebhookDelivery,
    useWebhooks,
} from '@/domains/webhooks/hooks'
import {
    DELIVERY_STATUS,
    eventLabel,
    eventSummary,
    hostOfUrl,
    retrySummary,
} from '@/domains/webhooks/model'

import { WebhookSheet } from './_components/webhook-sheet'

const ALL = '__all__'

const STATUSES: readonly {
    value: WebhookDeliveryStatus
    label: string
}[] = [
    { value: 'pending', label: 'Pending' },
    { value: 'delivering', label: 'Sending' },
    { value: 'retrying', label: 'Retrying' },
    { value: 'delivered', label: 'Delivered' },
    { value: 'failed', label: 'Failed' },
    { value: 'dead-letter', label: 'Dead-lettered' },
]

export default function WebhooksPage() {
    const query = useWebhooks()
    const [subscriptionFilter, setSubscriptionFilter] = useState(ALL)
    const [statusFilter, setStatusFilter] = useState(ALL)
    const deliveries = useWebhookDeliveries({
        ...(subscriptionFilter === ALL
            ? {}
            : { subscriptionId: subscriptionFilter }),
        ...(statusFilter === ALL
            ? {}
            : { status: statusFilter as WebhookDeliveryStatus }),
    })
    const test = useTestWebhook()
    const toggle = useToggleWebhook()
    const remove = useDeleteWebhook()
    const rotate = useRotateWebhookSecret()
    const [sheet, setSheet] = useState<Webhook | null | undefined>(undefined)
    const [doomed, setDoomed] = useState<Webhook | null>(null)
    const [rotating, setRotating] = useState<Webhook | null>(null)
    const [detailId, setDetailId] = useState<string | null>(null)
    const detail = useWebhookDelivery(detailId)

    const webhooks = query.data?.webhooks ?? []
    const byId = new Map(webhooks.map((webhook) => [webhook.id, webhook]))
    const deliveryRows = deliveries.data?.deliveries ?? []

    const columns: DataTableColumn<Webhook>[] = [
        {
            id: 'name',
            header: 'Webhook',
            primary: true,
            cell: (webhook) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{webhook.name}</span>
                    <span className="text-muted-foreground text-xs">
                        <span className="font-mono">
                            {hostOfUrl(webhook.url)}
                        </span>
                    </span>
                </span>
            ),
        },
        {
            id: 'events',
            header: 'Events',
            cell: (webhook) => (
                <span className="text-muted-foreground text-sm">
                    {eventSummary(webhook.eventTypes)}
                </span>
            ),
        },
        {
            id: 'state',
            header: 'State',
            hideBelow: 'md',
            cell: (webhook) =>
                webhook.enabled && webhook.active ? (
                    <StatusMark tone="live" word="Active" />
                ) : (
                    <StatusMark
                        tone="motion"
                        word={webhook.enabled ? 'Inactive' : 'Disabled'}
                    />
                ),
        },
        {
            id: 'retry',
            header: 'Retry',
            hideBelow: 'lg',
            cell: (webhook) => (
                <span className="text-muted-foreground text-sm">
                    {retrySummary(webhook.retry)}
                </span>
            ),
        },
        {
            id: 'last',
            header: 'Last delivery',
            cell: (webhook) =>
                webhook.lastDelivery === null ? (
                    <span className="text-muted-foreground text-sm">
                        No delivery yet
                    </span>
                ) : (
                    <span className="flex flex-col gap-0.5">
                        <StatusMark
                            {...DELIVERY_STATUS[webhook.lastDelivery.status]}
                        />
                        <span className="text-muted-foreground text-xs">
                            <Time value={webhook.lastDelivery.createdAt} />
                            {webhook.lastDelivery.lastStatusCode === null
                                ? ''
                                : ` · HTTP ${String(
                                      webhook.lastDelivery.lastStatusCode
                                  )}`}
                        </span>
                    </span>
                ),
        },
    ]

    const deliveryColumns: DataTableColumn<WebhookDelivery>[] = [
        {
            id: 'event',
            header: 'Event',
            primary: true,
            cell: (delivery) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-medium">
                        {eventLabel(delivery.eventType)}
                    </span>
                    <span className="text-muted-foreground font-mono text-xs">
                        {delivery.eventId.slice(0, 8)}
                    </span>
                </span>
            ),
        },
        {
            id: 'subscription',
            header: 'Webhook',
            hideBelow: 'md',
            cell: (delivery) =>
                byId.get(delivery.subscriptionId)?.name ??
                delivery.subscriptionName ??
                'Deleted webhook',
        },
        {
            id: 'status',
            header: 'Result',
            cell: (delivery) => (
                <StatusMark {...DELIVERY_STATUS[delivery.status]} />
            ),
        },
        {
            id: 'attempts',
            header: 'Attempts',
            align: 'end',
            cell: (delivery) => (
                <span className="text-sm">
                    <Num value={delivery.attempts} /> /{' '}
                    <Num value={delivery.maxAttempts} />
                </span>
            ),
        },
        {
            id: 'http',
            header: 'HTTP',
            align: 'end',
            hideBelow: 'md',
            cell: (delivery) =>
                delivery.lastStatusCode === null ? (
                    <span className="text-muted-foreground">No answer</span>
                ) : (
                    <Num value={delivery.lastStatusCode} />
                ),
        },
        {
            id: 'error',
            header: 'Detail',
            hideBelow: 'lg',
            cell: (delivery) =>
                delivery.lastError === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span
                        className="block max-w-80 truncate"
                        title={delivery.lastError}
                    >
                        {delivery.lastError}
                    </span>
                ),
        },
        {
            id: 'when',
            header: 'When',
            align: 'end',
            cell: (delivery) => <Time value={delivery.createdAt} />,
        },
    ]

    const attemptColumns: DataTableColumn<WebhookDeliveryAttempt>[] = [
        {
            id: 'attempt',
            header: 'Attempt',
            primary: true,
            cell: (attempt) => <Num value={attempt.attempt} />,
        },
        {
            id: 'status',
            header: 'Result',
            cell: (attempt) => (
                <StatusMark
                    tone={attempt.status === 'delivered' ? 'live' : 'fault'}
                    word={
                        attempt.status === 'delivered' ? 'Delivered' : 'Failed'
                    }
                />
            ),
        },
        {
            id: 'http',
            header: 'HTTP',
            align: 'end',
            cell: (attempt) =>
                attempt.statusCode === null ? (
                    <span className="text-muted-foreground">No answer</span>
                ) : (
                    <Num value={attempt.statusCode} />
                ),
        },
        {
            id: 'error',
            header: 'Detail',
            cell: (attempt) =>
                attempt.error === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span
                        className="block max-w-96 truncate"
                        title={attempt.error}
                    >
                        {attempt.error}
                    </span>
                ),
        },
        {
            id: 'when',
            header: 'Finished',
            align: 'end',
            cell: (attempt) => <Time value={attempt.finishedAt} />,
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Webhooks"
                description="Send selected platform events to your own HTTP endpoint. Every request is signed with a per-subscription HMAC secret; failed deliveries retry with bounded backoff and end in the dead-letter ledger."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => {
                                void query.refetch()
                                void deliveries.refetch()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setSheet(null)
                            }}
                        >
                            <Plus aria-hidden />
                            Add webhook
                        </Button>
                    </>
                }
            />

            <Panel
                title="Subscriptions"
                description="Each enabled and active subscription receives only the events it selects. A disabled or inactive hook keeps its configuration and history."
            >
                <DataTable<Webhook>
                    caption="Outbound webhook subscriptions"
                    rows={webhooks}
                    getRowId={(webhook) => webhook.id}
                    columns={columns}
                    loading={query.isPending}
                    error={
                        query.isError && !query.data ? (
                            <ReadError
                                what="the webhook subscriptions"
                                onRetry={() => void query.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No webhook yet"
                            hint="Add an endpoint to receive signed deployment, fleet and platform events."
                            action={
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        setSheet(null)
                                    }}
                                >
                                    Add webhook
                                </Button>
                            }
                        />
                    }
                    rowActions={(webhook) => [
                        {
                            label: test.isPending
                                ? 'Sending test…'
                                : 'Send test event',
                            onSelect: () => {
                                if (!test.isPending)
                                    test.mutate({ params: { id: webhook.id } })
                            },
                        },
                        {
                            label: 'Edit',
                            onSelect: () => {
                                setSheet(webhook)
                            },
                        },
                        {
                            label: webhook.active ? 'Deactivate' : 'Activate',
                            onSelect: () => {
                                toggle.mutate({
                                    id: webhook.id,
                                    active: !webhook.active,
                                })
                            },
                        },
                        {
                            label: 'Rotate signing secret',
                            onSelect: () => {
                                setRotating(webhook)
                            },
                        },
                        {
                            label: 'Delete',
                            tone: 'danger',
                            separatorBefore: true,
                            onSelect: () => {
                                setDoomed(webhook)
                            },
                        },
                    ]}
                    rowActionsLabel={(webhook) => `Actions for ${webhook.name}`}
                />
            </Panel>

            <Panel
                title="Delivery ledger"
                description="One row per event and subscription; the detail shows one row per HTTP attempt. Dead-lettered deliveries keep their attempts and are not retried."
                meta={`${String(deliveryRows.length)} loaded`}
            >
                <DataTable<WebhookDelivery>
                    caption="Outbound webhook deliveries"
                    rows={deliveryRows}
                    getRowId={(delivery) => delivery.id}
                    columns={deliveryColumns}
                    loading={deliveries.isPending}
                    error={
                        deliveries.isError && !deliveries.data ? (
                            <ReadError
                                what="the delivery ledger"
                                onRetry={() => void deliveries.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No delivery recorded"
                            hint="A row appears when an enabled subscription matches an event or you send a test."
                        />
                    }
                    toolbar={
                        <>
                            <Select
                                aria-label="Webhook"
                                value={subscriptionFilter}
                                onValueChange={setSubscriptionFilter}
                                options={[
                                    { value: ALL, label: 'All webhooks' },
                                    ...webhooks.map((webhook) => ({
                                        value: webhook.id,
                                        label: webhook.name,
                                    })),
                                ]}
                                className="w-56"
                            />
                            <Select
                                aria-label="Status"
                                value={statusFilter}
                                onValueChange={setStatusFilter}
                                options={[
                                    { value: ALL, label: 'Every status' },
                                    ...STATUSES,
                                ]}
                                className="w-44"
                            />
                        </>
                    }
                    rowActions={(delivery) => [
                        {
                            label: 'View attempts',
                            onSelect: () => {
                                setDetailId(delivery.id)
                            },
                        },
                    ]}
                    rowActionsLabel={(delivery) =>
                        `Attempts for ${delivery.eventId}`
                    }
                />
            </Panel>

            {sheet !== undefined ? (
                <WebhookSheet
                    key={sheet?.id ?? 'new'}
                    webhook={sheet}
                    onClose={() => {
                        setSheet(undefined)
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={`Delete ${doomed?.name ?? 'webhook'}?`}
                consequence="The subscription, its sealed secret and its entire delivery ledger are removed. The endpoint stops receiving events."
                confirmLabel="Delete webhook"
                destructive
                pending={remove.pending}
                onConfirm={async () => {
                    if (doomed === null) return
                    await remove.mutateAsync(doomed.id)
                    setDoomed(null)
                }}
            />

            <ConfirmDialog
                open={rotating !== null}
                onOpenChange={(open) => {
                    if (!open) setRotating(null)
                }}
                title={`Rotate the signing secret for ${
                    rotating?.name ?? 'this webhook'
                }?`}
                consequence="The new secret is generated by the runtime and never shown. The receiver must be updated from the runtime secret store before the next delivery verifies."
                confirmLabel="Rotate secret"
                pending={rotate.pending}
                onConfirm={async () => {
                    if (rotating === null) return
                    await rotate.mutateAsync({ id: rotating.id })
                    setRotating(null)
                }}
            />

            <Dialog
                open={detailId !== null}
                onOpenChange={(open) => {
                    if (!open) setDetailId(null)
                }}
            >
                <DialogContent
                    title="Delivery attempts"
                    footer={
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setDetailId(null)
                            }}
                        >
                            Close
                        </Button>
                    }
                >
                    {detail.data === undefined ? (
                        detail.isError ? (
                            <ReadError
                                what="the delivery detail"
                                onRetry={() => void detail.refetch()}
                            />
                        ) : (
                            <p className="text-muted-foreground text-sm">
                                Loading the attempt ledger…
                            </p>
                        )
                    ) : (
                        <div className="flex flex-col gap-4">
                            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                                <dt className="text-muted-foreground">Event</dt>
                                <dd className="font-mono text-xs">
                                    {detail.data.delivery.eventType}
                                </dd>
                                <dt className="text-muted-foreground">
                                    Delivery id
                                </dt>
                                <dd className="font-mono text-xs">
                                    {detail.data.delivery.id}
                                </dd>
                                <dt className="text-muted-foreground">
                                    Status
                                </dt>
                                <dd>
                                    <StatusMark
                                        {...DELIVERY_STATUS[
                                            detail.data.delivery.status
                                        ]}
                                    />
                                </dd>
                                <dt className="text-muted-foreground">
                                    Occurred
                                </dt>
                                <dd>
                                    <Time
                                        value={detail.data.delivery.occurredAt}
                                    />
                                </dd>
                            </dl>
                            <DataTable<WebhookDeliveryAttempt>
                                caption="Delivery attempts"
                                rows={detail.data.attempts}
                                getRowId={(attempt) => attempt.id}
                                columns={attemptColumns}
                                empty={
                                    <p className="text-muted-foreground text-sm">
                                        No HTTP attempt was made (the
                                        subscription was disabled before it
                                        fired).
                                    </p>
                                }
                            />
                            <details>
                                <summary className="cursor-pointer text-sm font-medium">
                                    Redacted payload snapshot
                                </summary>
                                <pre className="bg-muted mt-2 max-h-64 overflow-auto rounded-md p-3 text-xs">
                                    {JSON.stringify(
                                        detail.data.payload,
                                        null,
                                        2
                                    )}
                                </pre>
                            </details>
                        </div>
                    )}
                </DialogContent>
            </Dialog>
        </PageFrame>
    )
}
