'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    InboundWebhookEndpoint,
    InboundWebhookEndpointCreate,
    InboundWebhookEndpointUpdate,
    InboundWebhookEvent,
    InboundWebhookEventStatus,
    InboundWebhookRotateSecretResult,
    InboundWebhookSecretReveal,
} from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'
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
    Select,
    StatusMark,
    TextInput,
    Time,
    errorMessage,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { inboundWebhooksCopy as copy } from '@/domains/inbound-webhooks/copy'
import {
    useCreateInboundWebhook,
    useDeleteInboundWebhook,
    useInboundWebhookEvent,
    useInboundWebhookEvents,
    useInboundWebhooks,
    useRotateInboundWebhookSecret,
    useTestInboundWebhook,
    useToggleInboundWebhook,
    useUpdateInboundWebhook,
} from '@/domains/inbound-webhooks/hooks'
import {
    authModeLabel,
    endpointStateModel,
    endpointUrlPath,
    eventPatternSummary,
    eventRunbookColumn,
    eventStatusHint,
    eventStatusModel,
    INBOUND_EVENT_STATUS_OPTIONS,
    isInboundAccessDenied,
    redactedPayloadText,
    rotateSecretIssues,
    rotationGraceActive,
    rotationGraceLabel,
    runbookBindingLabel,
    testResultSummary,
    toRotateInput,
} from '@/domains/inbound-webhooks/model'

import { EndpointSheet } from './_components/endpoint-sheet'

const ALL = '__all__'

interface RevealedSecret {
    readonly name: string
    readonly secret: string
    readonly previousSecretExpiresAt: string | null
    readonly rotated: boolean
}

export default function InboundWebhooksPage() {
    const canAdmin = useCan('settings:manage')
    const query = useInboundWebhooks()
    const [endpointFilter, setEndpointFilter] = useState(ALL)
    const [statusFilter, setStatusFilter] = useState(ALL)
    const events = useInboundWebhookEvents({
        ...(endpointFilter === ALL ? {} : { endpointId: endpointFilter }),
        ...(statusFilter === ALL
            ? {}
            : { status: statusFilter as InboundWebhookEventStatus }),
    })
    const [sheet, setSheet] = useState<
        InboundWebhookEndpoint | null | undefined
    >(undefined)
    const [doomed, setDoomed] = useState<InboundWebhookEndpoint | null>(null)
    const [rotating, setRotating] = useState<InboundWebhookEndpoint | null>(
        null
    )
    const [rotateSecretText, setRotateSecretText] = useState('')
    const [rotateGrace, setRotateGrace] = useState('3600')
    const [rotateIssues, setRotateIssues] = useState<string[]>([])
    const [revealed, setRevealed] = useState<RevealedSecret | null>(null)
    const [eventDetailId, setEventDetailId] = useState<string | null>(null)
    const [testMessage, setTestMessage] = useState<string | null>(null)
    const detail = useInboundWebhookEvent(eventDetailId)
    const toggle = useToggleInboundWebhook()
    const remove = useDeleteInboundWebhook(() => {
        setDoomed(null)
    })
    const test = useTestInboundWebhook((result) => {
        setTestMessage(testResultSummary(result))
    })
    const create = useCreateInboundWebhook(
        (result: InboundWebhookSecretReveal) => {
            setSheet(undefined)
            setRevealed({
                name: result.endpoint.name,
                secret: result.secret,
                previousSecretExpiresAt:
                    result.endpoint.previousSecretExpiresAt,
                rotated: false,
            })
        }
    )
    const update = useUpdateInboundWebhook(() => {
        setSheet(undefined)
    })
    const rotate = useRotateInboundWebhookSecret(
        (result: InboundWebhookRotateSecretResult) => {
            setRotating(null)
            setRevealed({
                name: result.endpoint.name,
                secret: result.secret,
                previousSecretExpiresAt: result.previousSecretExpiresAt,
                rotated: true,
            })
        }
    )

    const endpoints = query.data?.items ?? []
    const byId = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint]))
    const eventRows = events.data?.items ?? []

    if (isInboundAccessDenied(query.error)) {
        return (
            <PageFrame>
                <PageHeader title={copy.catalogue.title} />
                <InlineAlert title={copy.catalogue.deniedTitle}>
                    {copy.catalogue.deniedMessage}
                </InlineAlert>
            </PageFrame>
        )
    }

    const endpointColumns: DataTableColumn<InboundWebhookEndpoint>[] = [
        {
            id: 'name',
            header: copy.catalogue.columns.name,
            primary: true,
            cell: (endpoint) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{endpoint.name}</span>
                    <span className="text-muted-foreground font-mono text-xs">
                        {copy.catalogue.endpointPath(
                            endpointUrlPath(endpoint.id)
                        )}
                    </span>
                </span>
            ),
        },
        {
            id: 'auth',
            header: copy.catalogue.columns.auth,
            hideBelow: 'md',
            cell: (endpoint) => (
                <span className="text-sm">
                    {authModeLabel(endpoint.authMode)}
                </span>
            ),
        },
        {
            id: 'events',
            header: copy.catalogue.columns.events,
            hideBelow: 'lg',
            cell: (endpoint) => (
                <span className="text-muted-foreground text-sm">
                    {eventPatternSummary(endpoint.eventTypes)}
                </span>
            ),
        },
        {
            id: 'runbook',
            header: copy.catalogue.columns.runbook,
            hideBelow: 'lg',
            cell: (endpoint) => (
                <span className="text-muted-foreground font-mono text-xs">
                    {runbookBindingLabel(endpoint)}
                </span>
            ),
        },
        {
            id: 'state',
            header: copy.catalogue.columns.state,
            cell: (endpoint) => (
                <StatusMark {...endpointStateModel(endpoint)} />
            ),
        },
        {
            id: 'grace',
            header: copy.catalogue.columns.grace,
            hideBelow: 'lg',
            cell: (endpoint) => (
                <span
                    className={
                        rotationGraceActive(endpoint)
                            ? 'text-foreground text-xs font-medium'
                            : 'text-muted-foreground text-xs'
                    }
                >
                    {rotationGraceLabel(endpoint)}
                </span>
            ),
        },
    ]

    const eventColumns: DataTableColumn<InboundWebhookEvent>[] = [
        {
            id: 'event',
            header: copy.events.columns.event,
            primary: true,
            cell: (event) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{event.eventType}</span>
                    <span className="text-muted-foreground font-mono text-xs">
                        {event.id.slice(0, 8)}
                    </span>
                </span>
            ),
        },
        {
            id: 'endpoint',
            header: copy.events.columns.endpoint,
            hideBelow: 'md',
            cell: (event) =>
                byId.get(event.endpointId)?.name ?? event.endpointId,
        },
        {
            id: 'status',
            header: copy.events.columns.status,
            cell: (event) => <StatusMark {...eventStatusModel(event.status)} />,
        },
        {
            id: 'idempotency',
            header: copy.events.columns.idempotency,
            hideBelow: 'lg',
            cell: (event) => (
                <span className="font-mono text-xs">
                    {event.idempotencyKey ?? copy.events.noIdempotency}
                </span>
            ),
        },
        {
            id: 'runbook',
            header: copy.events.columns.runbook,
            hideBelow: 'lg',
            cell: (event) => (
                <span className="font-mono text-xs">
                    {eventRunbookColumn(event)}
                </span>
            ),
        },
        {
            id: 'attempts',
            header: copy.events.columns.attempts,
            align: 'end',
            hideBelow: 'md',
            cell: (event) => <Num value={event.attempts} />,
        },
        {
            id: 'received',
            header: copy.events.columns.received,
            align: 'end',
            cell: (event) => <Time value={event.receivedAt} />,
        },
    ]

    const openSheet = (endpoint: InboundWebhookEndpoint | null) => {
        setSheet(endpoint)
    }

    const rotateIssuesNow = rotateSecretIssues(rotateSecretText, rotateGrace)

    return (
        <PageFrame>
            <PageHeader
                title={copy.catalogue.title}
                description={copy.catalogue.description}
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => {
                                void query.refetch()
                                void events.refetch()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            {copy.common.refresh}
                        </Button>
                        {canAdmin ? (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    openSheet(null)
                                }}
                            >
                                <Plus aria-hidden />
                                {copy.catalogue.create}
                            </Button>
                        ) : null}
                    </>
                }
            />

            <Panel
                title={copy.catalogue.caption}
                description={copy.catalogue.description}
                meta={copy.catalogue.caption}
            >
                <DataTable
                    caption={copy.catalogue.caption}
                    rows={endpoints}
                    getRowId={(endpoint) => endpoint.id}
                    columns={endpointColumns}
                    loading={query.isPending}
                    error={
                        query.isError && !query.data ? (
                            <ReadError
                                what={copy.catalogue.caption}
                                onRetry={() => void query.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={copy.catalogue.emptyTitle}
                            hint={copy.catalogue.emptyHint}
                            action={
                                canAdmin ? (
                                    <Button
                                        variant="primary"
                                        onClick={() => {
                                            openSheet(null)
                                        }}
                                    >
                                        {copy.catalogue.create}
                                    </Button>
                                ) : undefined
                            }
                        />
                    }
                    rowActions={(endpoint) =>
                        canAdmin
                            ? [
                                  {
                                      label: copy.catalogue.actionEdit(
                                          endpoint.name
                                      ),
                                      onSelect: () => {
                                          openSheet(endpoint)
                                      },
                                  },
                                  {
                                      label: endpoint.enabled
                                          ? copy.catalogue.actionDisable(
                                                endpoint.name
                                            )
                                          : copy.catalogue.actionEnable(
                                                endpoint.name
                                            ),
                                      onSelect: () => {
                                          toggle.mutate({
                                              id: endpoint.id,
                                              enabled: !endpoint.enabled,
                                              expectedRowVersion:
                                                  endpoint.rowVersion,
                                          })
                                      },
                                  },
                                  {
                                      label: copy.catalogue.actionRotate(
                                          endpoint.name
                                      ),
                                      onSelect: () => {
                                          setRotateSecretText('')
                                          setRotateGrace('3600')
                                          setRotateIssues([])
                                          setRotating(endpoint)
                                      },
                                  },
                                  {
                                      label: copy.test.button,
                                      onSelect: () => {
                                          test.mutate(endpoint.id)
                                      },
                                  },
                                  {
                                      label: copy.catalogue.actionEvents(
                                          endpoint.name
                                      ),
                                      onSelect: () => {
                                          setEndpointFilter(endpoint.id)
                                      },
                                  },
                                  {
                                      label: copy.catalogue.actionDelete(
                                          endpoint.name
                                      ),
                                      tone: 'danger' as const,
                                      separatorBefore: true,
                                      onSelect: () => {
                                          setDoomed(endpoint)
                                      },
                                  },
                              ]
                            : []
                    }
                    rowActionsLabel={(endpoint) =>
                        copy.catalogue.actionEdit(endpoint.name)
                    }
                />
            </Panel>

            {testMessage !== null ? (
                <InlineAlert title={copy.test.label}>{testMessage}</InlineAlert>
            ) : null}

            <Panel
                title={copy.events.title}
                description={copy.events.description}
            >
                <DataTable
                    caption={copy.events.title}
                    rows={eventRows}
                    getRowId={(event) => event.id}
                    columns={eventColumns}
                    loading={events.isPending}
                    error={
                        events.isError && !events.data ? (
                            <ReadError
                                what={copy.events.title}
                                onRetry={() => void events.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={copy.events.emptyTitle}
                            hint={copy.events.emptyHint}
                        />
                    }
                    toolbar={
                        <>
                            <Select
                                aria-label={copy.events.filterEndpoint}
                                value={endpointFilter}
                                onValueChange={setEndpointFilter}
                                options={[
                                    {
                                        value: ALL,
                                        label: copy.events.filterAll,
                                    },
                                    ...endpoints.map((endpoint) => ({
                                        value: endpoint.id,
                                        label: endpoint.name,
                                    })),
                                ]}
                                className="w-56"
                            />
                            <Select
                                aria-label={copy.events.filterStatus}
                                value={statusFilter}
                                onValueChange={setStatusFilter}
                                options={[
                                    {
                                        value: ALL,
                                        label: copy.events.filterStatusAll,
                                    },
                                    ...INBOUND_EVENT_STATUS_OPTIONS,
                                ]}
                                className="w-44"
                            />
                            <Button
                                variant="secondary"
                                loading={events.isFetching}
                                onClick={() => void events.refetch()}
                            >
                                {copy.events.refresh}
                            </Button>
                        </>
                    }
                    rowActions={(event) => [
                        {
                            label: copy.events.view(event.eventType),
                            onSelect: () => {
                                setEventDetailId(event.id)
                            },
                        },
                    ]}
                    rowActionsLabel={(event) =>
                        copy.events.view(event.eventType)
                    }
                />
            </Panel>

            <Panel
                title={copy.auditNote.title}
                description={copy.auditNote.body}
            >
                <p className="text-muted-foreground text-sm">
                    {copy.auditNote.headerTitle}
                </p>
                <p className="font-mono text-xs">
                    {copy.auditNote.hmacHeaders}
                </p>
                <p className="font-mono text-xs">
                    {copy.auditNote.bearerHeaders}
                </p>
            </Panel>

            {sheet !== undefined ? (
                <EndpointSheet
                    key={sheet?.id ?? 'new'}
                    endpoint={sheet}
                    pending={create.isPending || update.isPending}
                    onClose={() => {
                        setSheet(undefined)
                    }}
                    onCreate={(input: InboundWebhookEndpointCreate) => {
                        create.mutate(input)
                    }}
                    onUpdate={(
                        id: string,
                        input: InboundWebhookEndpointUpdate
                    ) => {
                        update.mutate({ id, body: input })
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={copy.delete.title(doomed?.name ?? copy.catalogue.title)}
                consequence={copy.delete.description}
                confirmLabel={copy.delete.confirm}
                destructive
                pending={remove.pending}
                onConfirm={async () => {
                    if (doomed === null) return
                    try {
                        await remove.mutateAsync(doomed.id)
                    } catch {
                        /* toast reports the failure */
                    }
                }}
            />

            <Dialog
                open={rotating !== null}
                onOpenChange={(open) => {
                    if (!open) setRotating(null)
                }}
            >
                <DialogContent
                    title={copy.rotate.title(
                        rotating?.name ?? copy.catalogue.title
                    )}
                    description={copy.rotate.description}
                    footer={
                        <div className="flex flex-wrap justify-end gap-2">
                            <Button
                                variant="secondary"
                                disabled={rotate.pending}
                                onClick={() => {
                                    setRotating(null)
                                }}
                            >
                                {copy.common.cancel}
                            </Button>
                            <Button
                                variant="primary"
                                loading={rotate.pending}
                                disabled={rotateIssuesNow.length > 0}
                                onClick={() => {
                                    if (rotating === null) return
                                    const issues = rotateSecretIssues(
                                        rotateSecretText,
                                        rotateGrace
                                    )
                                    setRotateIssues(issues)
                                    if (issues.length > 0) return
                                    rotate.mutate({
                                        id: rotating.id,
                                        ...toRotateInput(
                                            rotateSecretText,
                                            rotateGrace,
                                            rotating.rowVersion
                                        ),
                                    })
                                }}
                            >
                                {copy.rotate.submit}
                            </Button>
                        </div>
                    }
                >
                    <div className="flex flex-col gap-4">
                        <Field
                            label={copy.rotate.secretLabel}
                            hint={copy.rotate.secretHint}
                            optional
                        >
                            <TextInput
                                value={rotateSecretText}
                                onChange={(event) => {
                                    setRotateSecretText(event.target.value)
                                }}
                                mono
                                autoComplete="new-password"
                            />
                        </Field>
                        <Field
                            label={copy.rotate.graceLabel}
                            hint={copy.rotate.graceHint}
                            error={rotateIssues[0]}
                        >
                            <TextInput
                                value={rotateGrace}
                                onChange={(event) => {
                                    setRotateGrace(event.target.value)
                                }}
                                inputMode="numeric"
                                autoComplete="off"
                            />
                        </Field>
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog
                open={revealed !== null}
                onOpenChange={(open) => {
                    if (!open) setRevealed(null)
                }}
            >
                <DialogContent
                    title={copy.reveal.title}
                    description={copy.reveal.description}
                    footer={
                        <Button
                            variant="primary"
                            onClick={() => {
                                setRevealed(null)
                            }}
                        >
                            {copy.reveal.done}
                        </Button>
                    }
                >
                    <div className="flex flex-col gap-3">
                        <p className="text-sm font-medium">
                            {revealed?.rotated
                                ? copy.reveal.rotateTitle
                                : copy.reveal.createTitle}
                        </p>
                        <code className="bg-muted rounded-md p-3 font-mono text-sm break-all">
                            {revealed?.secret ?? ''}
                        </code>
                        <CopyButton
                            value={revealed?.secret ?? ''}
                            label={copy.sheet.fields.secret}
                        />
                        <p className="text-muted-foreground text-sm">
                            {revealed?.previousSecretExpiresAt !== null &&
                            revealed?.previousSecretExpiresAt !== undefined
                                ? copy.reveal.previousGrace(
                                      revealed.previousSecretExpiresAt
                                  )
                                : copy.reveal.noGrace}
                        </p>
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog
                open={eventDetailId !== null}
                onOpenChange={(open) => {
                    if (!open) setEventDetailId(null)
                }}
            >
                <DialogContent
                    title={copy.events.detailTitle}
                    description={copy.events.detailDescription}
                    size="lg"
                    footer={
                        <Button
                            variant="primary"
                            onClick={() => {
                                setEventDetailId(null)
                            }}
                        >
                            {copy.common.close}
                        </Button>
                    }
                >
                    {detail.data === undefined ? (
                        detail.isError ? (
                            <p className="text-fault text-sm">
                                {errorMessage(detail.error)}
                            </p>
                        ) : (
                            <p className="text-muted-foreground text-sm">
                                {copy.common.loading}
                            </p>
                        )
                    ) : (
                        <div className="flex flex-col gap-3">
                            <StatusMark
                                {...eventStatusModel(detail.data.status)}
                            />
                            <p className="text-muted-foreground text-sm">
                                {eventStatusHint(detail.data.status)}
                            </p>
                            <dl className="grid gap-2 text-sm">
                                <div className="flex justify-between gap-4">
                                    <dt>{copy.events.detailFields.eventId}</dt>
                                    <dd className="font-mono">
                                        {detail.data.id}
                                    </dd>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <dt>
                                        {copy.events.detailFields.endpointId}
                                    </dt>
                                    <dd className="font-mono">
                                        {detail.data.endpointId}
                                    </dd>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <dt>
                                        {copy.events.detailFields.eventType}
                                    </dt>
                                    <dd>{detail.data.eventType}</dd>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <dt>
                                        {
                                            copy.events.detailFields
                                                .idempotencyKey
                                        }
                                    </dt>
                                    <dd className="font-mono">
                                        {detail.data.idempotencyKey ??
                                            copy.events.noIdempotency}
                                    </dd>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <dt>
                                        {
                                            copy.events.detailFields
                                                .matchedRunbook
                                        }
                                    </dt>
                                    <dd className="font-mono">
                                        {detail.data.matchedRunbookId ??
                                            copy.catalogue.noRunbook}
                                    </dd>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <dt>
                                        {copy.events.detailFields.runbookRun}
                                    </dt>
                                    <dd className="font-mono">
                                        {detail.data.runbookRunId ??
                                            copy.events.noRunbookRun}
                                    </dd>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <dt>{copy.events.detailFields.attempts}</dt>
                                    <dd>
                                        <Num value={detail.data.attempts} />
                                    </dd>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <dt>{copy.events.detailFields.sourceIp}</dt>
                                    <dd className="font-mono">
                                        {detail.data.sourceIp ??
                                            copy.common.placeholder}
                                    </dd>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <dt>
                                        {copy.events.detailFields.receivedAt}
                                    </dt>
                                    <dd>
                                        <Time value={detail.data.receivedAt} />
                                    </dd>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <dt>
                                        {copy.events.detailFields.processedAt}
                                    </dt>
                                    <dd>
                                        {detail.data.processedAt === null ? (
                                            copy.common.placeholder
                                        ) : (
                                            <Time
                                                value={detail.data.processedAt}
                                            />
                                        )}
                                    </dd>
                                </div>
                            </dl>
                            <div>
                                <p className="text-sm font-medium">
                                    {copy.events.detailFields.error}
                                </p>
                                <p className="text-muted-foreground text-sm">
                                    {detail.data.error ?? copy.events.noError}
                                </p>
                            </div>
                            <div>
                                <p className="text-sm font-medium">
                                    {copy.events.payloadHeading}
                                </p>
                                <pre className="bg-muted max-h-80 overflow-auto rounded-md p-3 font-mono text-xs">
                                    {redactedPayloadText(detail.data.payload)}
                                </pre>
                            </div>
                        </div>
                    )}
                </DialogContent>
            </Dialog>
        </PageFrame>
    )
}
