'use client'

import { useState } from 'react'

import type { FailoverExecution } from '@deployer/bff-contracts/modules/failover-execution/schemas'
import {
    Button,
    CodeBlock,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Missing,
    MonoId,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/dr/copy'
import {
    failoverExecutionView,
    type FailoverExecutionView,
} from '@/domains/dr/failover-execution-model'
import {
    useFailoverExecution,
    useResumeFailoverExecution,
    useRollbackFailoverExecution,
    useStartFailoverExecution,
} from '@/domains/dr/hooks'
import {
    allowedExecutionActions,
    executionActionLabel,
    newIdempotencyKey,
    type FailoverExecutionAction,
} from '@/domains/dr/models/form-model'
import { formatJsonRecord } from '@/domains/dr/models/screen-model'
import { isForbiddenError, isNotFound } from '@/lib/errors/http-errors'

import {
    MutationErrorAlert,
    RefusalGuidance,
    StepRefusalBlock,
} from './error-alert'

function executionFacts(
    execution: FailoverExecution,
    view: FailoverExecutionView
): KeyValueItem[] {
    return [
        {
            label: copy.executionDetail.fields.id,
            value: (
                <MonoId
                    value={execution.id}
                    label={copy.executionDetail.fields.id}
                />
            ),
        },
        {
            label: copy.executionDetail.fields.mode,
            value: view.modeLabel,
        },
        {
            label: copy.executionDetail.fields.status,
            value: <StatusMark tone={view.tone} word={view.statusLabel} />,
        },
        {
            label: copy.executionDetail.fields.environment,
            value:
                execution.environmentId === null ? null : (
                    <MonoId
                        value={execution.environmentId}
                        label={copy.executionDetail.fields.environment}
                    />
                ),
        },
        {
            label: copy.executionDetail.fields.project,
            value:
                execution.projectId === null ? null : (
                    <MonoId
                        value={execution.projectId}
                        label={copy.executionDetail.fields.project}
                    />
                ),
        },
        {
            label: copy.executionDetail.fields.preflight,
            value: view.preflight?.statusLabel ?? copy.common.unknown,
        },
        {
            label: copy.executionDetail.fields.createdBy,
            value: (
                <MonoId
                    value={execution.createdBy}
                    label={copy.executionDetail.fields.createdBy}
                />
            ),
        },
        {
            label: copy.executionDetail.fields.created,
            value: <Time value={execution.createdAt} />,
        },
        {
            label: copy.executionDetail.fields.started,
            value: <Time value={execution.startedAt} />,
        },
        {
            label: copy.executionDetail.fields.finished,
            value: <Time value={execution.finishedAt} />,
        },
        {
            label: copy.executionDetail.fields.updated,
            value: <Time value={execution.updatedAt} />,
        },
        {
            label: copy.executionDetail.fields.rowVersion,
            value: String(execution.rowVersion),
        },
    ]
}

export function ExecutionDetail({
    executionId,
    canOperate,
    onClose,
}: {
    readonly executionId: string
    readonly canOperate: boolean
    readonly onClose: () => void
}) {
    const query = useFailoverExecution(executionId)
    const start = useStartFailoverExecution()
    const resume = useResumeFailoverExecution()
    const rollback = useRollbackFailoverExecution()
    const [confirmAction, setConfirmAction] =
        useState<FailoverExecutionAction | null>(null)

    if (query.data === undefined) {
        if (isForbiddenError(query.error)) {
            return (
                <Panel title={copy.executionDetail.title} padded>
                    <InlineAlert title={copy.page.deniedTitle}>
                        {copy.page.deniedMessage(copy.executions.readWhat)}
                    </InlineAlert>
                </Panel>
            )
        }
        if (isNotFound(query.error)) {
            return (
                <Panel title={copy.executionDetail.title} padded>
                    <Missing
                        what={copy.executionDetail.missingWhat}
                        hint={copy.executionDetail.missingHint}
                        action={{
                            label: copy.executionDetail.close,
                            onClick: onClose,
                        }}
                    />
                </Panel>
            )
        }
        return (
            <Panel title={copy.executionDetail.title} padded>
                {query.isError ? (
                    <ReadError
                        what={copy.executionDetail.missingWhat}
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                ) : (
                    <SkeletonRows rows={5} />
                )}
            </Panel>
        )
    }

    const execution = query.data
    const view = failoverExecutionView(execution, { now: Date.now() })
    const actions = allowedExecutionActions(view, canOperate)
    const actionPending = start.pending || resume.pending || rollback.pending
    const actionError = start.error ?? resume.error ?? rollback.error
    const activeError =
        confirmAction === 'start'
            ? start.error
            : confirmAction === 'resume'
              ? resume.error
              : confirmAction === 'rollback'
                ? rollback.error
                : null
    const refusal = view.refusal ?? view.preflight?.refusal ?? null
    const checkpointText = formatJsonRecord(view.checkpoint)

    function resetActionErrors() {
        start.reset()
        resume.reset()
        rollback.reset()
    }

    function openConfirm(action: FailoverExecutionAction) {
        resetActionErrors()
        setConfirmAction(action)
    }

    function confirmNow(): unknown {
        if (confirmAction === null) return undefined
        const input = {
            executionId: execution.id,
            idempotencyKey: newIdempotencyKey(),
        }
        if (confirmAction === 'start') {
            return start.mutateAsync(input).then(() => undefined)
        }
        if (confirmAction === 'resume') {
            return resume.mutateAsync(input).then(() => undefined)
        }
        return rollback.mutateAsync(input).then(() => undefined)
    }

    function resumeNow() {
        resetActionErrors()
        resume.mutate({
            executionId: execution.id,
            idempotencyKey: newIdempotencyKey(),
        })
    }

    const confirmTitle =
        confirmAction === 'rollback'
            ? execution.simulation
                ? copy.executionDetail.confirm.rollbackTitleDrill
                : copy.executionDetail.confirm.rollbackTitle
            : confirmAction === 'resume'
              ? execution.simulation
                  ? copy.executionDetail.confirm.resumeTitleDrill
                  : copy.executionDetail.confirm.resumeTitle
              : execution.simulation
                ? copy.executionDetail.confirm.startTitleDrill
                : copy.executionDetail.confirm.startTitle
    const confirmConsequence =
        confirmAction === 'rollback'
            ? copy.executionDetail.confirm.rollbackConsequence
            : confirmAction === 'resume'
              ? copy.executionDetail.confirm.resumeConsequence
              : execution.simulation
                ? copy.executionDetail.confirm.startConsequenceDrill
                : copy.executionDetail.confirm.startConsequenceLive

    return (
        <>
            <div className="space-y-4">
                <Panel
                    title={view.title}
                    meta={
                        <StatusMark tone={view.tone} word={view.statusLabel} />
                    }
                    description={view.subtitle}
                    actions={
                        <>
                            <Button
                                size="sm"
                                variant="secondary"
                                loading={query.isFetching}
                                onClick={() => {
                                    void query.refetch()
                                }}
                            >
                                {copy.executionDetail.refresh}
                            </Button>
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={onClose}
                            >
                                {copy.executionDetail.close}
                            </Button>
                            {actions.includes('start') ? (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={start.pending}
                                    disabled={actionPending}
                                    onClick={() => {
                                        openConfirm('start')
                                    }}
                                >
                                    {executionActionLabel(
                                        'start',
                                        execution.simulation
                                    )}
                                </Button>
                            ) : null}
                            {actions.includes('resume') ? (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={resume.pending}
                                    disabled={actionPending}
                                    onClick={resumeNow}
                                >
                                    {executionActionLabel(
                                        'resume',
                                        execution.simulation
                                    )}
                                </Button>
                            ) : null}
                            {actions.includes('rollback') ? (
                                <Button
                                    size="sm"
                                    variant="danger"
                                    loading={rollback.pending}
                                    disabled={actionPending}
                                    onClick={() => {
                                        openConfirm('rollback')
                                    }}
                                >
                                    {executionActionLabel(
                                        'rollback',
                                        execution.simulation
                                    )}
                                </Button>
                            ) : null}
                        </>
                    }
                    padded
                >
                    <div className="space-y-4">
                        {view.simulationLabel === null ? null : (
                            <InlineAlert
                                tone="info"
                                title={copy.executionDetail.simulationTitle}
                            >
                                {view.simulationLabel}
                            </InlineAlert>
                        )}
                        {view.stale && view.staleLabel !== null ? (
                            <InlineAlert
                                tone="warn"
                                title={copy.executionDetail.staleTitle}
                            >
                                {view.staleLabel}
                            </InlineAlert>
                        ) : null}
                        {query.isError ? (
                            <InlineAlert
                                tone="warn"
                                title={copy.page.staleTitle}
                            >
                                {copy.page.staleMessage}
                            </InlineAlert>
                        ) : null}
                        {view.rollbackIncomplete ? (
                            <InlineAlert
                                tone="danger"
                                title={
                                    copy.executionDetail.rollbackIncompleteTitle
                                }
                            >
                                {copy.executionDetail.rollbackIncompleteMessage}
                            </InlineAlert>
                        ) : null}
                        {refusal === null ? null : (
                            <RefusalGuidance refusal={refusal} />
                        )}
                        <MutationErrorAlert error={actionError} />
                        <KeyValueList items={executionFacts(execution, view)} />
                    </div>
                </Panel>

                {view.preflight === null ? null : (
                    <Panel
                        title={copy.preflight.title}
                        meta={
                            <StatusMark
                                tone={view.preflight.tone}
                                word={view.preflight.statusLabel}
                            />
                        }
                    >
                        <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm">
                            <span className="text-muted-foreground">
                                {`${copy.preflight.checkedAt}:`}
                            </span>
                            <Time
                                value={view.preflight.checkedAt}
                                mode="absolute"
                            />
                        </div>
                        {view.preflight.refusal === null ? null : (
                            <div className="p-4">
                                <RefusalGuidance
                                    refusal={view.preflight.refusal}
                                />
                            </div>
                        )}
                        <DataTable
                            caption={copy.preflight.caption}
                            rows={view.preflight.steps}
                            getRowId={(step) => step.key}
                            maxHeight="none"
                            columns={[
                                {
                                    id: 'step',
                                    header: copy.preflight.columns.step,
                                    primary: true,
                                    cell: (step) => step.label,
                                },
                                {
                                    id: 'status',
                                    header: copy.preflight.columns.status,
                                    cell: (step) => (
                                        <StatusMark
                                            tone={step.tone}
                                            word={step.statusLabel}
                                        />
                                    ),
                                },
                                {
                                    id: 'detail',
                                    header: copy.preflight.columns.detail,
                                    cell: (step) => (
                                        <div className="space-y-1">
                                            <p>
                                                {step.detail === ''
                                                    ? copy.common.placeholder
                                                    : step.detail}
                                            </p>
                                            {step.refusal === null ? null : (
                                                <StepRefusalBlock
                                                    refusal={step.refusal}
                                                />
                                            )}
                                        </div>
                                    ),
                                },
                            ]}
                            empty={
                                <EmptyState title={copy.preflight.noSteps} />
                            }
                        />
                    </Panel>
                )}

                <Panel title={copy.steps.title}>
                    <DataTable
                        caption={copy.steps.caption}
                        rows={view.steps}
                        getRowId={(step) => `${step.kind}:${step.key}`}
                        maxHeight="none"
                        columns={[
                            {
                                id: 'step',
                                header: copy.steps.columns.step,
                                primary: true,
                                cell: (step) => (
                                    <div className="space-y-0.5">
                                        <span>{step.label}</span>
                                        {step.simulation ? (
                                            <span className="text-muted-foreground block text-xs">
                                                {copy.steps.simulationWord}
                                            </span>
                                        ) : null}
                                    </div>
                                ),
                            },
                            {
                                id: 'kind',
                                header: copy.steps.columns.kind,
                                cell: (step) => copy.steps.kinds[step.kind],
                            },
                            {
                                id: 'status',
                                header: copy.steps.columns.status,
                                cell: (step) => (
                                    <StatusMark
                                        tone={step.tone}
                                        word={step.statusLabel}
                                    />
                                ),
                            },
                            {
                                id: 'detail',
                                header: copy.steps.columns.detail,
                                cell: (step) => (
                                    <div className="space-y-1">
                                        <p>
                                            {step.detail === ''
                                                ? copy.common.placeholder
                                                : step.detail}
                                        </p>
                                        {step.refusal === null ? null : (
                                            <StepRefusalBlock
                                                refusal={step.refusal}
                                            />
                                        )}
                                    </div>
                                ),
                            },
                            {
                                id: 'attempts',
                                header: copy.steps.columns.attempts,
                                align: 'end',
                                cell: (step) => String(step.attempts),
                            },
                        ]}
                        empty={<EmptyState title={copy.steps.empty} />}
                    />
                </Panel>

                <Panel title={copy.checkpoint.title} padded>
                    {checkpointText === null ? (
                        <p className="text-muted-foreground">
                            {copy.checkpoint.empty}
                        </p>
                    ) : (
                        <CodeBlock
                            code={checkpointText}
                            label={copy.checkpoint.codeLabel}
                            lang="json"
                            wrap
                            maxHeight="20rem"
                        />
                    )}
                </Panel>
            </div>

            {confirmAction === null ? null : (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setConfirmAction(null)
                    }}
                    title={confirmTitle}
                    consequence={confirmConsequence}
                    confirmLabel={executionActionLabel(
                        confirmAction,
                        execution.simulation
                    )}
                    onConfirm={confirmNow}
                    destructive={confirmAction === 'rollback'}
                    pending={actionPending}
                >
                    <MutationErrorAlert error={activeError} />
                </ConfirmDialog>
            )}
        </>
    )
}
