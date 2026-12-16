'use client'

import { ArrowLeft, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import type {
    Runbook,
    RunbookRun,
} from '@deployer/bff-contracts/modules/runbooks/runbooks'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Missing,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Switch,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/runbooks/copy'
import {
    useCancelRunbookRun,
    useDeleteRunbook,
    useRunbook,
    useRunbookRuns,
    useTriggerRunbook,
} from '@/domains/runbooks/hooks'
import {
    actorWord,
    actionKindLabel,
    redactDisplayText,
    runbookActionsInOrder,
    runbookState,
    runbookTriggerSummary,
    runIsActive,
    triggerLabel,
} from '@/domains/runbooks/model'
import { isForbiddenError, isNotFound } from '@/lib/errors/http-errors'
import { AppLink } from '@/lib/nav/app-link'

import { RunApprovalDecision } from './runbook-approval-decision'
import {
    DeniedPanel,
    RunStatusMark,
    SafeConfig,
    StaleNotice,
} from './runbook-bits'
import { RunbookEditor } from './runbook-editor'

function yesNo(value: boolean): string {
    return value ? copy.detail.yes : copy.detail.no
}

function RunbookFacts({ runbook }: { runbook: Runbook }) {
    return (
        <KeyValueList
            empty={copy.common.placeholder}
            items={[
                { label: copy.detail.fields.name, value: runbook.name },
                {
                    label: copy.detail.fields.description,
                    value: runbook.description,
                },
                {
                    label: copy.detail.fields.state,
                    value: (
                        <span className="flex items-center gap-2">
                            <StatusMark
                                tone={runbookState(runbook).tone}
                                word={runbookState(runbook).word}
                            />
                        </span>
                    ),
                },
                {
                    label: copy.detail.fields.trigger,
                    value: triggerLabel(runbook.triggerKind),
                },
                {
                    label: copy.detail.fields.triggerConfig,
                    value: runbookTriggerSummary(runbook),
                },
                {
                    label: copy.detail.fields.project,
                    value: runbook.projectId,
                },
                {
                    label: copy.detail.fields.service,
                    value: runbook.serviceId,
                },
                {
                    label: copy.detail.fields.approval,
                    value: yesNo(runbook.approvalRequired),
                },
                {
                    label: copy.detail.fields.approvers,
                    value:
                        runbook.approverUserIds.length === 0
                            ? copy.detail.fields.approversNone
                            : runbook.approverUserIds.join(
                                  copy.common.separator
                              ),
                },
                {
                    label: copy.detail.fields.dryRunDefault,
                    value: yesNo(runbook.dryRunDefault),
                },
                {
                    label: copy.detail.fields.retries,
                    value: copy.detail.retriesValue(runbook.retryLimit),
                },
                {
                    label: copy.detail.fields.timeout,
                    value: copy.detail.timeoutValue(runbook.timeoutSeconds),
                },
                {
                    label: copy.detail.fields.nextRun,
                    value:
                        runbook.nextRunAt === null ? (
                            copy.common.placeholder
                        ) : (
                            <Time value={runbook.nextRunAt} />
                        ),
                },
                {
                    label: copy.detail.fields.rowVersion,
                    value: String(runbook.rowVersion),
                },
                {
                    label: copy.detail.fields.updated,
                    value: <Time value={runbook.updatedAt} />,
                },
                {
                    label: copy.detail.fields.createdBy,
                    value: runbook.createdBy,
                },
            ]}
        />
    )
}

function RunbookActions({ runbook }: { runbook: Runbook }) {
    const actions = runbookActionsInOrder(runbook.actions)
    return (
        <Panel
            title={copy.detail.actionsTitle}
            description={copy.detail.actionsDescription}
            padded
        >
            {actions.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    {copy.detail.noActions}
                </p>
            ) : (
                <RunbookActionsTable actions={actions} />
            )}
            <p className="text-muted-foreground mt-3 text-xs">
                {copy.detail.redactionNote}
            </p>
        </Panel>
    )
}

function RunbookActionsTable({
    actions,
}: {
    actions: ReturnType<typeof runbookActionsInOrder>
}) {
    return (
        <DataTable
            caption={copy.detail.actionsCaption}
            rows={actions}
            getRowId={(action) => action.id}
            maxHeight="none"
            columns={[
                {
                    id: 'position',
                    header: copy.detail.actionColumns.position,
                    cell: (action) => String(action.position + 1),
                    width: '4rem',
                },
                {
                    id: 'kind',
                    header: copy.detail.actionColumns.kind,
                    primary: true,
                    cell: (action) => actionKindLabel(action.kind),
                },
                {
                    id: 'config',
                    header: copy.detail.actionColumns.config,
                    cell: (action) => <SafeConfig config={action.config} />,
                },
                {
                    id: 'continue',
                    header: copy.detail.actionColumns.continue,
                    hideBelow: 'md',
                    cell: (action) => yesNo(action.continueOnFailure),
                },
                {
                    id: 'retries',
                    header: copy.detail.actionColumns.retries,
                    hideBelow: 'lg',
                    cell: (action) => String(action.retries),
                },
                {
                    id: 'timeout',
                    header: copy.detail.actionColumns.timeout,
                    hideBelow: 'lg',
                    cell: (action) =>
                        action.timeoutSeconds === null
                            ? copy.common.placeholder
                            : copy.detail.timeoutValue(action.timeoutSeconds),
                },
            ]}
        />
    )
}

export function RunbookDetailScreen({ id }: { id: string }) {
    const router = useRouter()
    const query = useRunbook(id)
    const runs = useRunbookRuns(id, 50)
    const [editing, setEditing] = useState(false)
    const [dryRun, setDryRun] = useState<boolean | null>(null)
    const [lastRun, setLastRun] = useState<RunbookRun | null>(null)
    const [confirmingDelete, setConfirmingDelete] = useState(false)
    const trigger = useTriggerRunbook({
        onDone: (run) => {
            setLastRun(run)
        },
    })
    const remove = useDeleteRunbook({
        onDone: () => {
            setConfirmingDelete(false)
            router.push('/runbooks')
        },
    })
    const cancel = useCancelRunbookRun()
    const runbook = query.data

    if (query.isPending && runbook === undefined) {
        return (
            <PageFrame>
                <PageHeader title={copy.detail.titleFallback} />
                <Panel padded>
                    <SkeletonRows rows={5} />
                </Panel>
            </PageFrame>
        )
    }

    if (query.isError && runbook === undefined) {
        if (isNotFound(query.error)) {
            return (
                <PageFrame>
                    <PageHeader title={copy.detail.titleFallback} />
                    <Panel padded>
                        <Missing
                            what={copy.detail.missingWhat}
                            action={{
                                label: copy.common.backToRunbooks,
                                href: '/runbooks',
                            }}
                        />
                    </Panel>
                </PageFrame>
            )
        }
        if (isForbiddenError(query.error)) {
            return (
                <PageFrame>
                    <PageHeader title={copy.detail.titleFallback} />
                    <DeniedPanel message={copy.detail.deniedMessage} />
                </PageFrame>
            )
        }
        return (
            <PageFrame>
                <PageHeader title={copy.detail.titleFallback} />
                <Panel padded>
                    <ReadError
                        what={copy.detail.what}
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                </Panel>
            </PageFrame>
        )
    }

    if (runbook === undefined) return null

    if (editing) {
        return (
            <PageFrame>
                <PageHeader
                    title={runbook.name}
                    description={runbook.description}
                    actions={
                        <Button variant="quiet" size="sm" asChild>
                            <AppLink href="/runbooks">
                                <ArrowLeft aria-hidden />
                                {copy.common.backToRunbooks}
                            </AppLink>
                        </Button>
                    }
                />
                <RunbookEditor
                    runbook={runbook}
                    onDone={() => {
                        setEditing(false)
                    }}
                    onCancel={() => {
                        setEditing(false)
                    }}
                />
            </PageFrame>
        )
    }

    const runRows = runs.data?.data ?? []
    const pendingApprovals = runRows.filter(
        (run) => run.status === 'pending_approval' && runIsActive(run)
    )
    const triggerError = trigger.error
    const cancelError = cancel.error
    const dryRunValue = dryRun ?? runbook.dryRunDefault

    return (
        <PageFrame>
            <PageHeader
                title={runbook.name}
                description={runbook.description}
                meta={
                    <span className="flex flex-wrap items-center gap-2">
                        <RunbookStateBadge runbook={runbook} />
                        <span>
                            {copy.detail.triggerValue(
                                triggerLabel(runbook.triggerKind)
                            )}
                        </span>
                    </span>
                }
                actions={
                    <>
                        <Button variant="quiet" size="sm" asChild>
                            <AppLink href="/runbooks">
                                <ArrowLeft aria-hidden />
                                {copy.common.backToRunbooks}
                            </AppLink>
                        </Button>
                        <Button
                            variant="secondary"
                            size="sm"
                            loading={query.isFetching || runs.isFetching}
                            onClick={() => {
                                void query.refetch()
                                void runs.refetch()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            {copy.common.refresh}
                        </Button>
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                                setEditing(true)
                            }}
                        >
                            <Pencil aria-hidden />
                            {copy.common.edit}
                        </Button>
                        <Button
                            variant="danger"
                            size="sm"
                            loading={remove.isPending}
                            onClick={() => {
                                setConfirmingDelete(true)
                            }}
                        >
                            <Trash2 aria-hidden />
                            {copy.detail.deleteButton}
                        </Button>
                    </>
                }
            />

            {remove.error !== null && remove.error !== undefined ? (
                <InlineAlert tone="danger">
                    <p>
                        {isForbiddenError(remove.error)
                            ? copy.detail.deniedMessage
                            : errorMessage(remove.error)}
                    </p>
                </InlineAlert>
            ) : null}

            <ConfirmDialog
                open={confirmingDelete}
                onOpenChange={setConfirmingDelete}
                title={copy.detail.deleteConfirmTitle(runbook.name)}
                consequence={copy.detail.deleteConfirmDescription}
                confirmLabel={copy.detail.deleteButton}
                destructive
                pending={remove.isPending}
                onConfirm={async () => {
                    await remove.mutateAsync(id)
                }}
            />

            {query.isError && query.data !== undefined ? <StaleNotice /> : null}

            {runbook.warning === null ? null : (
                <InlineAlert tone="warn" title={copy.detail.warningTitle}>
                    <p>{runbook.warning}</p>
                </InlineAlert>
            )}

            <Panel title={copy.detail.factsTitle} padded>
                <RunbookFacts runbook={runbook} />
            </Panel>

            <RunbookActions runbook={runbook} />

            <Panel
                title={copy.detail.triggerTitle}
                description={copy.detail.triggerDescription}
                padded
            >
                <div className="space-y-4">
                    <Switch
                        checked={dryRunValue}
                        onCheckedChange={(checked) => {
                            setDryRun(checked)
                        }}
                        label={copy.detail.dryRunToggle}
                    />
                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            variant="primary"
                            loading={trigger.isPending}
                            onClick={() => {
                                trigger.mutate({
                                    id,
                                    dryRun: dryRunValue,
                                })
                            }}
                        >
                            {trigger.isPending
                                ? copy.detail.triggering
                                : copy.detail.triggerButton}
                        </Button>
                        {lastRun === null ? null : (
                            <AppLink
                                href={`/runbooks/${id}/runs/${lastRun.id}`}
                                className="text-sm font-medium underline-offset-4 hover:underline"
                            >
                                {copy.detail.runStartedLink}
                            </AppLink>
                        )}
                    </div>
                    {triggerError === null ||
                    triggerError === undefined ? null : (
                        <InlineAlert tone="danger">
                            <p>
                                {isForbiddenError(triggerError)
                                    ? copy.detail.deniedMessage
                                    : errorMessage(triggerError)}
                            </p>
                        </InlineAlert>
                    )}
                    {lastRun === null ? null : (
                        <InlineAlert
                            tone="info"
                            title={copy.detail.triggerTitle}
                        >
                            <div className="space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    <RunStatusMark status={lastRun.status} />
                                    <span className="font-mono text-xs">
                                        {lastRun.id}
                                    </span>
                                </div>
                                {lastRun.status === 'pending_approval' ? (
                                    <p>{copy.detail.pendingApprovalNotice}</p>
                                ) : null}
                            </div>
                        </InlineAlert>
                    )}
                </div>
            </Panel>

            {pendingApprovals.length === 0 ? null : (
                <Panel
                    title={copy.detail.pendingTitle}
                    description={copy.detail.pendingHint}
                    padded
                >
                    <div className="divide-border divide-y">
                        {pendingApprovals.map((run) => (
                            <div
                                key={run.id}
                                className="space-y-3 py-3 first:pt-0 last:pb-0"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <RunStatusMark status={run.status} />
                                        <span className="font-mono text-xs">
                                            {run.id}
                                        </span>
                                    </div>
                                    <AppLink
                                        href={`/runbooks/${id}/runs/${run.id}`}
                                        className="text-sm font-medium underline-offset-4 hover:underline"
                                        aria-label={copy.detail.runLinkLabel(
                                            run.id
                                        )}
                                    >
                                        {copy.detail.runLink}
                                    </AppLink>
                                </div>
                                <RunApprovalDecision
                                    runbookId={id}
                                    runId={run.id}
                                />
                            </div>
                        ))}
                    </div>
                </Panel>
            )}

            <Panel
                title={copy.detail.runsTitle}
                description={copy.detail.runsDescription}
                meta={copy.detail.count(runRows.length)}
                actions={
                    <Button
                        variant="secondary"
                        size="sm"
                        loading={runs.isFetching}
                        onClick={() => {
                            void runs.refetch()
                        }}
                    >
                        <RefreshCw aria-hidden />
                        {copy.common.refresh}
                    </Button>
                }
            >
                {runs.isError && runs.data === undefined ? (
                    isForbiddenError(runs.error) ? (
                        <div className="p-4">
                            <DeniedPanel message={copy.detail.deniedMessage} />
                        </div>
                    ) : (
                        <div className="p-4">
                            <ReadError
                                what={copy.detail.runsTitle}
                                onRetry={() => {
                                    void runs.refetch()
                                }}
                            />
                        </div>
                    )
                ) : runs.isPending && runs.data === undefined ? (
                    <div className="p-4">
                        <SkeletonRows rows={3} />
                    </div>
                ) : (
                    <>
                        {runs.isError && runs.data !== undefined ? (
                            <div className="p-4">
                                <StaleNotice />
                            </div>
                        ) : null}
                        {cancelError === null ||
                        cancelError === undefined ? null : (
                            <div className="p-4">
                                <InlineAlert tone="danger">
                                    <p>
                                        {isForbiddenError(cancelError)
                                            ? copy.detail.deniedMessage
                                            : errorMessage(cancelError)}
                                    </p>
                                </InlineAlert>
                            </div>
                        )}
                        <DataTable
                            caption={copy.detail.runsCaption}
                            rows={runRows}
                            getRowId={(run) => run.id}
                            pending={runs.isFetching}
                            columns={[
                                {
                                    id: 'status',
                                    header: copy.detail.runColumns.status,
                                    primary: true,
                                    cell: (run) => (
                                        <span className="flex flex-col gap-1">
                                            <AppLink
                                                href={`/runbooks/${id}/runs/${run.id}`}
                                                aria-label={copy.detail.runLinkLabel(
                                                    run.id
                                                )}
                                            >
                                                <RunStatusMark
                                                    status={run.status}
                                                />
                                            </AppLink>
                                            <span className="text-muted-foreground font-mono text-xs">
                                                {run.id}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'trigger',
                                    header: copy.detail.runColumns.trigger,
                                    hideBelow: 'sm',
                                    cell: (run) => triggerLabel(run.trigger),
                                },
                                {
                                    id: 'dryRun',
                                    header: copy.detail.runColumns.dryRun,
                                    hideBelow: 'md',
                                    cell: (run) => yesNo(run.dryRun),
                                },
                                {
                                    id: 'actor',
                                    header: copy.detail.runColumns.actor,
                                    hideBelow: 'lg',
                                    cell: (run) => actorWord(run.actor),
                                },
                                {
                                    id: 'started',
                                    header: copy.detail.runColumns.started,
                                    hideBelow: 'lg',
                                    cell: (run) =>
                                        run.startedAt === null ? (
                                            <span className="text-muted-foreground">
                                                {copy.common.placeholder}
                                            </span>
                                        ) : (
                                            <Time value={run.startedAt} />
                                        ),
                                },
                                {
                                    id: 'created',
                                    header: copy.detail.runColumns.created,
                                    hideBelow: 'lg',
                                    cell: (run) => (
                                        <Time value={run.createdAt} />
                                    ),
                                },
                                {
                                    id: 'error',
                                    header: copy.detail.runColumns.error,
                                    hideBelow: 'md',
                                    cell: (run) =>
                                        run.error === null ? (
                                            <span className="text-muted-foreground">
                                                {copy.common.placeholder}
                                            </span>
                                        ) : (
                                            redactDisplayText(run.error)
                                        ),
                                },
                                {
                                    id: 'actions',
                                    header: copy.detail.runColumns.actions,
                                    cell: (run) =>
                                        runIsActive(run) ? (
                                            <Button
                                                variant="quiet"
                                                size="sm"
                                                loading={
                                                    cancel.isPending &&
                                                    cancel.variables?.runId ===
                                                        run.id
                                                }
                                                onClick={() => {
                                                    cancel.mutate({
                                                        id,
                                                        runId: run.id,
                                                    })
                                                }}
                                            >
                                                {copy.run.cancelButton}
                                            </Button>
                                        ) : (
                                            <span className="text-muted-foreground">
                                                {copy.common.placeholder}
                                            </span>
                                        ),
                                },
                            ]}
                            empty={<EmptyState title={copy.detail.noRuns} />}
                        />
                    </>
                )}
            </Panel>
        </PageFrame>
    )
}

function RunbookStateBadge({ runbook }: { runbook: Runbook }) {
    const state = runbookState(runbook)
    return <StatusMark tone={state.tone} word={state.word} />
}
