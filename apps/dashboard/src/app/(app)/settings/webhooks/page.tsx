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
    CopyButton,
    DataTable,
    Dialog,
    DialogContent,
    EmptyState,
    Field,
    InlineAlert,
    Num,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SearchInput,
    Select,
    StatusMark,
    TextInput,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import {
    useDeleteWebhook,
    useRedeliverWebhook,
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
    isAccessDenied,
    retrySummary,
    webhookRotationGraceActive,
    webhookRotationGraceLabel,
    webhookScopeLabel,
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

/** One secret, held only while the reveal dialog is open. Never queried again. */
interface RevealedSecret {
    name: string
    secret: string
    previousSecretExpiresAt: string | null
}

export default function WebhooksPage() {
    // Webhook reads are platform-administrator only: the rows carry the full
    // destination URL and the ledger carries payloads. The capability mirrors
    // the two roles the BFF accepts; the server stays the authority.
    const canAdmin = useCan('settings:manage')
    const query = useWebhooks()
    const [subscriptionFilter, setSubscriptionFilter] = useState(ALL)
    const [statusFilter, setStatusFilter] = useState(ALL)
    const [search, setSearch] = useState('')
    const deliveries = useWebhookDeliveries({
        ...(subscriptionFilter === ALL
            ? {}
            : { subscriptionId: subscriptionFilter }),
        ...(statusFilter === ALL
            ? {}
            : { status: statusFilter as WebhookDeliveryStatus }),
        search,
    })
    const test = useTestWebhook()
    const toggle = useToggleWebhook()
    const remove = useDeleteWebhook()
    const [sheet, setSheet] = useState<Webhook | null | undefined>(undefined)
    const [doomed, setDoomed] = useState<Webhook | null>(null)
    const [rotating, setRotating] = useState<Webhook | null>(null)
    const [rotateGrace, setRotateGrace] = useState('')
    const [revealed, setRevealed] = useState<RevealedSecret | null>(null)
    const [detailId, setDetailId] = useState<string | null>(null)
    const detail = useWebhookDelivery(detailId)
    const rotate = useRotateWebhookSecret((result) => {
        setRevealed({
            name: result.webhook.name,
            secret: result.secret,
            previousSecretExpiresAt: result.webhook.previousSecretExpiresAt,
        })
    })
    const redeliver = useRedeliverWebhook((created) => {
        // Follow the NEW delivery; the original row is unchanged.
        setDetailId(created.id)
    })

    const webhooks = query.data?.webhooks ?? []
    const byId = new Map(webhooks.map((webhook) => [webhook.id, webhook]))
    const deliveryRows =
        deliveries.data?.pages.flatMap((page) => page.deliveries) ?? []

    const denied = isAccessDenied(query.error)
    const nonAdminEmpty = !canAdmin && query.data === undefined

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
                        {' · '}
                        {webhookScopeLabel(webhook)}
                    </span>
                    {webhook.previousSecretExpiresAt !== null ? (
                        <span
                            className={
                                webhookRotationGraceActive(webhook)
                                    ? 'text-foreground text-xs font-medium'
                                    : 'text-muted-foreground text-xs'
                            }
                        >
                            {webhookRotationGraceLabel(webhook)}
                        </span>
                    ) : null}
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

    const graceText = rotateGrace.trim()
    const grace = Number(graceText)
    const graceValid =
        graceText === '' ||
        (Number.isInteger(grace) && grace >= 0 && grace <= 604_800)

    if (denied || nonAdminEmpty) {
        return (
            <PageFrame>
                <PageHeader title="Webhooks" />
                <InlineAlert title="Not available to your role">
                    Webhook subscriptions and their delivery ledger are platform
                    configuration: only a platform administrator can read the
                    destination addresses, payloads and response bodies.
                </InlineAlert>
            </PageFrame>
        )
    }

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
                        {canAdmin ? (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setSheet(null)
                                }}
                            >
                                <Plus aria-hidden />
                                Add webhook
                            </Button>
                        ) : null}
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
                            hint={
                                canAdmin
                                    ? 'Add an endpoint to receive signed deployment, fleet and platform events.'
                                    : 'A platform administrator can add an endpoint.'
                            }
                            action={
                                canAdmin ? (
                                    <Button
                                        variant="primary"
                                        onClick={() => {
                                            setSheet(null)
                                        }}
                                    >
                                        Add webhook
                                    </Button>
                                ) : undefined
                            }
                        />
                    }
                    rowActions={(webhook) =>
                        canAdmin
                            ? [
                                  {
                                      label: test.isPending
                                          ? 'Sending test…'
                                          : 'Send test event',
                                      onSelect: () => {
                                          if (!test.isPending)
                                              test.mutate({
                                                  params: { id: webhook.id },
                                              })
                                      },
                                  },
                                  {
                                      label: 'Edit',
                                      onSelect: () => {
                                          setSheet(webhook)
                                      },
                                  },
                                  {
                                      label: webhook.active
                                          ? 'Deactivate'
                                          : 'Activate',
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
                                          setRotateGrace('')
                                          setRotating(webhook)
                                      },
                                  },
                                  {
                                      label: 'Delete',
                                      tone: 'danger' as const,
                                      separatorBefore: true,
                                      onSelect: () => {
                                          setDoomed(webhook)
                                      },
                                  },
                              ]
                            : []
                    }
                    rowActionsLabel={(webhook) => `Actions for ${webhook.name}`}
                />
            </Panel>

            <Panel
                title="Delivery ledger"
                description="One row per event and subscription; the detail shows one row per HTTP attempt, including the redacted request and the bounded response body. Dead-lettered deliveries keep their attempts and are not retried automatically."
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
                            <SearchInput
                                className="max-w-xs"
                                aria-label="Search deliveries"
                                placeholder="Search event or webhook"
                                value={search}
                                onValueChange={setSearch}
                                debounceMs={250}
                            />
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
                    footer={
                        deliveries.hasNextPage ? (
                            <div className="flex justify-center px-4 py-3">
                                <Button
                                    variant="secondary"
                                    loading={deliveries.isFetchingNextPage}
                                    onClick={() => {
                                        void deliveries.fetchNextPage()
                                    }}
                                >
                                    Load older deliveries
                                </Button>
                            </div>
                        ) : undefined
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
                    onSaved={(saved) => {
                        setSheet(undefined)
                        if ('secret' in saved)
                            setRevealed({
                                name: saved.webhook.name,
                                secret: saved.secret,
                                previousSecretExpiresAt:
                                    saved.webhook.previousSecretExpiresAt,
                            })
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

            {(() => {
                return (
                    <Dialog
                        open={rotating !== null}
                        onOpenChange={(open) => {
                            if (!open) setRotating(null)
                        }}
                    >
                        <DialogContent
                            title={`Rotate the signing secret for ${
                                rotating?.name ?? 'this webhook'
                            }?`}
                            description="A new secret is generated (or the one you type is used) and shown once after confirmation. Until you update the receiver with it, every delivery fails verification."
                            footer={
                                <div className="flex flex-wrap justify-end gap-2">
                                    <Button
                                        variant="secondary"
                                        disabled={rotate.pending}
                                        onClick={() => {
                                            setRotating(null)
                                        }}
                                    >
                                        Cancel
                                    </Button>
                                    <Button
                                        variant="primary"
                                        loading={rotate.pending}
                                        disabled={!graceValid}
                                        onClick={() => {
                                            if (rotating === null) return
                                            const input = {
                                                id: rotating.id,
                                                ...(graceText === ''
                                                    ? {}
                                                    : {
                                                          graceSeconds: grace,
                                                      }),
                                            }
                                            void rotate
                                                .mutateAsync(input)
                                                .then(() => {
                                                    setRotating(null)
                                                })
                                                .catch(() => {
                                                    /* toast reports the failure */
                                                })
                                        }}
                                    >
                                        Rotate secret
                                    </Button>
                                </div>
                            }
                        >
                            <Field
                                label="Previous secret grace (seconds)"
                                hint="Optional. The previous secret stays accepted and is also sent as X-Deployer-Signature-Previous for this many seconds (0 disables, maximum 604800). Leave blank for the server default."
                                error={
                                    graceValid
                                        ? undefined
                                        : 'Grace must be a whole number from 0 to 604800 seconds'
                                }
                            >
                                <TextInput
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    max={604800}
                                    value={rotateGrace}
                                    onChange={(event) => {
                                        setRotateGrace(event.target.value)
                                    }}
                                    placeholder="0"
                                    autoComplete="off"
                                />
                            </Field>
                        </DialogContent>
                    </Dialog>
                )
            })()}

            <Dialog
                open={revealed !== null}
                onOpenChange={(open) => {
                    if (open) return
                    setRevealed(null)
                    // The mutation result is the only other place the secret
                    // could linger; drop it when the dialog closes.
                    rotate.reset()
                }}
            >
                <DialogContent
                    title="Copy the signing secret now"
                    description={`The new HMAC secret for ${revealed?.name ?? 'this webhook'}. It is shown once and cannot be recovered; if you lose it, rotate again.`}
                    footer={
                        <Button
                            variant="primary"
                            onClick={() => {
                                setRevealed(null)
                                rotate.reset()
                            }}
                        >
                            I saved it
                        </Button>
                    }
                >
                    <div className="flex flex-col gap-3">
                        <code className="bg-muted rounded-md p-3 font-mono text-sm break-all">
                            {revealed?.secret ?? ''}
                        </code>
                        <CopyButton
                            value={revealed?.secret ?? ''}
                            label="the signing secret"
                        />
                        {revealed?.previousSecretExpiresAt !== null &&
                        revealed?.previousSecretExpiresAt !== undefined ? (
                            <p className="text-muted-foreground text-sm">
                                {webhookRotationGraceLabel({
                                    previousSecretExpiresAt:
                                        revealed.previousSecretExpiresAt,
                                })}
                            </p>
                        ) : null}
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog
                open={detailId !== null}
                onOpenChange={(open) => {
                    if (!open) setDetailId(null)
                }}
            >
                <DialogContent
                    title="Delivery attempts"
                    footer={
                        <div className="flex flex-wrap justify-end gap-2">
                            {detail.data !== undefined &&
                            (detail.data.delivery.status === 'failed' ||
                                detail.data.delivery.status ===
                                    'dead-letter') &&
                            canAdmin ? (
                                <Button
                                    variant="secondary"
                                    loading={redeliver.pending}
                                    onClick={() => {
                                        redeliver.mutate(
                                            detail.data.delivery.id
                                        )
                                    }}
                                >
                                    Redeliver event
                                </Button>
                            ) : null}
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setDetailId(null)
                                }}
                            >
                                Close
                            </Button>
                        </div>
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
                            <p className="text-muted-foreground text-xs">
                                Redelivering creates a new delivery with a new
                                event id from the stored redacted payload. The
                                row below and its attempts stay unchanged.
                            </p>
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
                            {detail.data.attempts.map((attempt) => (
                                <details
                                    key={attempt.id}
                                    className="border-border rounded-md border"
                                >
                                    <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                                        Attempt {attempt.attempt} — request and
                                        response
                                    </summary>
                                    <div className="flex flex-col gap-3 border-t px-3 py-3">
                                        <div>
                                            <p className="text-muted-foreground mb-1 text-xs">
                                                Request body (redacted)
                                            </p>
                                            <pre className="bg-muted max-h-64 overflow-auto rounded-md p-3 text-xs">
                                                {JSON.stringify(
                                                    attempt.requestPayload,
                                                    null,
                                                    2
                                                )}
                                            </pre>
                                        </div>
                                        <div>
                                            <p className="text-muted-foreground mb-1 text-xs">
                                                Response body (bounded)
                                            </p>
                                            {attempt.responseBody === null ? (
                                                <p className="text-muted-foreground text-sm">
                                                    The endpoint did not answer
                                                    with a body.
                                                </p>
                                            ) : (
                                                <pre className="bg-muted max-h-64 overflow-auto rounded-md p-3 text-xs">
                                                    {attempt.responseBody}
                                                </pre>
                                            )}
                                        </div>
                                    </div>
                                </details>
                            ))}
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
