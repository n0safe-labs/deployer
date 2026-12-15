'use client'

import { ArrowLeft, RefreshCw } from 'lucide-react'

import type { RunbookActionRun } from '@deployer/bff-contracts/modules/runbooks/runbooks'
import {
    Button,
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
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/runbooks/copy'
import { useCancelRunbookRun, useRunbookRun } from '@/domains/runbooks/hooks'
import {
    actionOutcomeView,
    actionKindLabel,
    actorWord,
    eventDetailEntries,
    redactDisplayText,
    runActionsInOrder,
    runIsActive,
    runSummaryCounts,
    triggerLabel,
} from '@/domains/runbooks/model'
import { isForbiddenError, isNotFound } from '@/lib/errors/http-errors'
import { AppLink } from '@/lib/nav/app-link'

import { RunApprovalDecision } from './runbook-approval-decision'
import {
    ActionRunStatusMark,
    ConfigEntries,
    DeniedPanel,
    RunStatusMark,
    StaleNotice,
} from './runbook-bits'

function yesNo(value: boolean): string {
    return value ? copy.run.yes : copy.run.no
}

function countLabel(key: string): string {
    const labels = copy.run.countLabels as Record<string, string | undefined>
    return labels[key] ?? key
}

function outcomeText(actionRun: RunbookActionRun) {
    const view = actionOutcomeView(actionRun)
    return (
        <div className="space-y-1 text-sm">
            {view.summary === null ? null : <p>{view.summary}</p>}
            <div className="flex flex-wrap items-center gap-2">
                {view.timedOut ? (
                    <StatusMark tone="fault" word={copy.model.timedOut} />
                ) : null}
                {view.attemptCount === null ? null : (
                    <span className="text-muted-foreground text-xs">
                        {copy.model.attempts(view.attemptCount)}
                    </span>
                )}
                {view.durationMs === null ? null : (
                    <span className="text-muted-foreground text-xs">
                        {copy.model.duration(view.durationMs)}
                    </span>
                )}
            </div>
            {view.error === null ? null : (
                <p className="text-fault text-xs">{view.error}</p>
            )}
            {view.details.length === 0 ? null : (
                <ConfigEntries entries={view.details} />
            )}
            {view.summary === null &&
            view.error === null &&
            view.details.length === 0 ? (
                <span className="text-muted-foreground">
                    {copy.run.outcome.none}
                </span>
            ) : null}
        </div>
    )
}

export function RunbookRunDetailScreen({
    id,
    runId,
}: {
    id: string
    runId: string
}) {
    const query = useRunbookRun(id, runId)
    const cancel = useCancelRunbookRun()
    const detail = query.data

    if (query.isPending && detail === undefined) {
        return (
            <PageFrame>
                <PageHeader title={copy.run.title} />
                <Panel padded>
                    <SkeletonRows rows={5} />
                </Panel>
            </PageFrame>
        )
    }

    if (query.isError && detail === undefined) {
        if (isNotFound(query.error)) {
            return (
                <PageFrame>
                    <PageHeader title={copy.run.title} />
                    <Panel padded>
                        <Missing
                            what={copy.run.missingWhat}
                            action={{
                                label: copy.run.backLink,
                                href: `/runbooks/${id}`,
                            }}
                        />
                    </Panel>
                </PageFrame>
            )
        }
        if (isForbiddenError(query.error)) {
            return (
                <PageFrame>
                    <PageHeader title={copy.run.title} />
                    <DeniedPanel message={copy.run.deniedMessage} />
                </PageFrame>
            )
        }
        return (
            <PageFrame>
                <PageHeader title={copy.run.title} />
                <Panel padded>
                    <ReadError
                        what={copy.run.what}
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                </Panel>
            </PageFrame>
        )
    }

    if (detail === undefined) return null

    const run = detail.run
    const actionRuns = runActionsInOrder(detail)
    const counts = runSummaryCounts(run.summary)
    const active = runIsActive(run)
    const cancelError = cancel.error

    return (
        <PageFrame>
            <PageHeader
                title={copy.run.title}
                meta={
                    <span className="flex flex-wrap items-center gap-2">
                        <RunStatusMark status={run.status} />
                        <span className="font-mono text-xs">{run.id}</span>
                    </span>
                }
                actions={
                    <>
                        <Button variant="quiet" size="sm" asChild>
                            <AppLink href={`/runbooks/${id}`}>
                                <ArrowLeft aria-hidden />
                                {copy.run.backLink}
                            </AppLink>
                        </Button>
                        <Button
                            variant="secondary"
                            size="sm"
                            loading={query.isFetching}
                            onClick={() => {
                                void query.refetch()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            {copy.run.refreshLabel}
                        </Button>
                        {active ? (
                            <Button
                                variant="danger"
                                size="sm"
                                loading={cancel.isPending}
                                onClick={() => {
                                    cancel.mutate({ id, runId })
                                }}
                            >
                                {cancel.isPending
                                    ? copy.run.cancelling
                                    : copy.run.cancelButton}
                            </Button>
                        ) : null}
                    </>
                }
            />

            {query.isError && query.data !== undefined ? <StaleNotice /> : null}

            {cancelError === null || cancelError === undefined ? null : (
                <InlineAlert tone="danger">
                    <p>
                        {isForbiddenError(cancelError)
                            ? copy.run.deniedMessage
                            : errorMessage(cancelError)}
                    </p>
                </InlineAlert>
            )}

            <Panel title={copy.run.summaryTitle} padded>
                <KeyValueList
                    empty={copy.common.placeholder}
                    items={[
                        {
                            label: copy.run.fields.runbook,
                            value: (
                                <AppLink
                                    href={`/runbooks/${id}`}
                                    className="font-mono text-xs underline-offset-4 hover:underline"
                                >
                                    {run.runbookId}
                                </AppLink>
                            ),
                        },
                        {
                            label: copy.run.fields.status,
                            value: <RunStatusMark status={run.status} />,
                        },
                        {
                            label: copy.run.fields.trigger,
                            value: triggerLabel(run.trigger),
                        },
                        {
                            label: copy.run.fields.dryRun,
                            value: yesNo(run.dryRun),
                        },
                        {
                            label: copy.run.fields.actor,
                            value: actorWord(run.actor),
                        },
                        {
                            label: copy.run.fields.started,
                            value:
                                run.startedAt === null ? (
                                    copy.common.placeholder
                                ) : (
                                    <Time value={run.startedAt} />
                                ),
                        },
                        {
                            label: copy.run.fields.finished,
                            value:
                                run.finishedAt === null ? (
                                    copy.common.placeholder
                                ) : (
                                    <Time value={run.finishedAt} />
                                ),
                        },
                        {
                            label: copy.run.fields.created,
                            value: <Time value={run.createdAt} />,
                        },
                        {
                            label: copy.run.fields.error,
                            value:
                                run.error === null
                                    ? copy.common.placeholder
                                    : redactDisplayText(run.error),
                        },
                        {
                            label: copy.run.fields.approval,
                            value:
                                detail.approval === null
                                    ? copy.approval.noApproval
                                    : copy.status.approval[
                                          detail.approval.status
                                      ],
                        },
                    ]}
                />
                <div className="mt-4 space-y-2">
                    <h3 className="text-muted-foreground text-sm font-medium">
                        {copy.run.summaryCountsTitle}
                    </h3>
                    {counts.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {copy.run.noSummaryCounts}
                        </p>
                    ) : (
                        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                            {counts.map((entry) => (
                                <div
                                    key={entry.key}
                                    className="flex items-center gap-1.5"
                                >
                                    <dt className="text-muted-foreground">
                                        {countLabel(entry.key)}
                                    </dt>
                                    <dd>{String(entry.value)}</dd>
                                </div>
                            ))}
                        </dl>
                    )}
                </div>
            </Panel>

            <Panel
                title={copy.run.approvalTitle}
                description={copy.run.approvalDescription}
                padded
            >
                {detail.approval === null ? (
                    <p className="text-muted-foreground text-sm">
                        {copy.approval.noApproval}
                    </p>
                ) : (
                    <RunApprovalDecision
                        runbookId={id}
                        runId={runId}
                        approval={detail.approval}
                    />
                )}
            </Panel>

            <Panel
                title={copy.run.actionsTitle}
                description={copy.run.actionsDescription}
            >
                {actionRuns.length === 0 ? (
                    <EmptyState title={copy.detail.noActions} />
                ) : (
                    <DataTable
                        caption={copy.run.actionsCaption}
                        rows={actionRuns}
                        getRowId={(actionRun) => actionRun.id}
                        columns={[
                            {
                                id: 'position',
                                header: copy.run.actionColumns.position,
                                cell: (actionRun) =>
                                    String(actionRun.position + 1),
                                width: '4rem',
                            },
                            {
                                id: 'kind',
                                header: copy.run.actionColumns.kind,
                                primary: true,
                                cell: (actionRun) =>
                                    actionKindLabel(actionRun.kind),
                            },
                            {
                                id: 'status',
                                header: copy.run.actionColumns.status,
                                cell: (actionRun) => (
                                    <ActionRunStatusMark
                                        actionRun={actionRun}
                                    />
                                ),
                            },
                            {
                                id: 'attempts',
                                header: copy.run.actionColumns.attempts,
                                hideBelow: 'sm',
                                cell: (actionRun) => String(actionRun.attempts),
                            },
                            {
                                id: 'error',
                                header: copy.run.actionColumns.error,
                                hideBelow: 'md',
                                cell: (actionRun) =>
                                    actionRun.error === null ? (
                                        <span className="text-muted-foreground">
                                            {copy.common.placeholder}
                                        </span>
                                    ) : (
                                        redactDisplayText(actionRun.error)
                                    ),
                            },
                            {
                                id: 'outcome',
                                header: copy.run.actionColumns.outcome,
                                cell: (actionRun) => outcomeText(actionRun),
                            },
                        ]}
                    />
                )}
            </Panel>

            <Panel
                title={copy.run.eventsTitle}
                description={copy.run.eventsDescription}
            >
                {detail.events.length === 0 ? (
                    <EmptyState title={copy.run.noEvents} />
                ) : (
                    <DataTable
                        caption={copy.run.eventsCaption}
                        rows={detail.events}
                        getRowId={(event) => String(event.id)}
                        columns={[
                            {
                                id: 'kind',
                                header: copy.run.eventColumns.kind,
                                primary: true,
                                cell: (event) => event.kind,
                            },
                            {
                                id: 'actor',
                                header: copy.run.eventColumns.actor,
                                hideBelow: 'sm',
                                cell: (event) =>
                                    event.actor === null
                                        ? copy.common.placeholder
                                        : redactDisplayText(event.actor),
                            },
                            {
                                id: 'detail',
                                header: copy.run.eventColumns.detail,
                                cell: (event) => (
                                    <ConfigEntries
                                        entries={eventDetailEntries(
                                            event.detail
                                        )}
                                        empty={copy.common.placeholder}
                                    />
                                ),
                            },
                            {
                                id: 'created',
                                header: copy.run.eventColumns.created,
                                hideBelow: 'md',
                                cell: (event) => (
                                    <Time value={event.createdAt} />
                                ),
                            },
                        ]}
                    />
                )}
            </Panel>
        </PageFrame>
    )
}
