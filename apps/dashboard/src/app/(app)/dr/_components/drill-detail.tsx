'use client'

import { useState } from 'react'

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
import { failoverDrillView } from '@/domains/dr/failover-execution-model'
import { useFailoverDrill, useRunFailoverDrill } from '@/domains/dr/hooks'
import { canRunDrill, newIdempotencyKey } from '@/domains/dr/models/form-model'
import { formatJsonRecord } from '@/domains/dr/models/screen-model'
import { isForbiddenError, isNotFound } from '@/lib/errors/http-errors'

import { MutationErrorAlert, RefusalGuidance } from './error-alert'

export function DrillDetail({
    drillId,
    canOperate,
    onClose,
    onOpenExecution,
}: {
    readonly drillId: string
    readonly canOperate: boolean
    readonly onClose: () => void
    readonly onOpenExecution: (executionId: string) => void
}) {
    const query = useFailoverDrill(drillId)
    const run = useRunFailoverDrill()
    const [confirmRun, setConfirmRun] = useState(false)

    if (query.data === undefined) {
        if (isForbiddenError(query.error)) {
            return (
                <Panel title={copy.drillDetail.title} padded>
                    <InlineAlert title={copy.page.deniedTitle}>
                        {copy.page.deniedMessage(copy.drills.readWhat)}
                    </InlineAlert>
                </Panel>
            )
        }
        if (isNotFound(query.error)) {
            return (
                <Panel title={copy.drillDetail.title} padded>
                    <Missing
                        what={copy.drillDetail.missingWhat}
                        hint={copy.drillDetail.missingHint}
                        action={{
                            label: copy.drillDetail.close,
                            onClick: onClose,
                        }}
                    />
                </Panel>
            )
        }
        return (
            <Panel title={copy.drillDetail.title} padded>
                {query.isError ? (
                    <ReadError
                        what={copy.drillDetail.missingWhat}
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

    const drill = query.data
    const view = failoverDrillView(drill, { now: Date.now() })
    const canRun = canRunDrill(drill, canOperate)
    const resultsText = formatJsonRecord(drill.results)
    const checklistRows = view.checklist.map((item, index) => ({
        ...item,
        rowKey: String(index),
    }))

    const facts: KeyValueItem[] = [
        {
            label: copy.drillDetail.fields.id,
            value: (
                <MonoId value={drill.id} label={copy.drillDetail.fields.id} />
            ),
        },
        {
            label: copy.drillDetail.fields.status,
            value: <StatusMark tone={view.tone} word={view.statusLabel} />,
        },
        {
            label: copy.drillDetail.fields.environment,
            value:
                drill.environmentId === null ? null : (
                    <MonoId
                        value={drill.environmentId}
                        label={copy.drillDetail.fields.environment}
                    />
                ),
        },
        {
            label: copy.drillDetail.fields.project,
            value:
                drill.projectId === null ? null : (
                    <MonoId
                        value={drill.projectId}
                        label={copy.drillDetail.fields.project}
                    />
                ),
        },
        {
            label: copy.drillDetail.fields.execution,
            value:
                view.executionId === null ? (
                    copy.drillDetail.noExecution
                ) : (
                    <MonoId
                        value={view.executionId}
                        label={copy.drillDetail.fields.execution}
                    />
                ),
        },
        {
            label: copy.drillDetail.fields.createdBy,
            value: (
                <MonoId
                    value={drill.createdBy}
                    label={copy.drillDetail.fields.createdBy}
                />
            ),
        },
        {
            label: copy.drillDetail.fields.created,
            value: <Time value={drill.createdAt} />,
        },
        {
            label: copy.drillDetail.fields.updated,
            value: <Time value={drill.updatedAt} />,
        },
        {
            label: copy.drillDetail.fields.notes,
            value: view.notes.trim() === '' ? null : view.notes,
        },
    ]

    function openRunConfirm() {
        run.reset()
        setConfirmRun(true)
    }

    function runNow(): unknown {
        return run
            .mutateAsync({
                drillId: drill.id,
                idempotencyKey: newIdempotencyKey(),
            })
            .then(() => undefined)
    }

    return (
        <>
            <div className="space-y-4">
                <Panel
                    title={view.title}
                    meta={
                        <StatusMark tone={view.tone} word={view.statusLabel} />
                    }
                    description={view.scenario}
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
                                {copy.drillDetail.refresh}
                            </Button>
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={onClose}
                            >
                                {copy.drillDetail.close}
                            </Button>
                            {view.executionId === null ? null : (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                        onOpenExecution(view.executionId ?? '')
                                    }}
                                >
                                    {copy.drillDetail.openExecution}
                                </Button>
                            )}
                            {canRun ? (
                                <Button
                                    size="sm"
                                    variant="primary"
                                    loading={run.pending}
                                    onClick={openRunConfirm}
                                >
                                    {copy.drillDetail.run}
                                </Button>
                            ) : null}
                        </>
                    }
                    padded
                >
                    <div className="space-y-4">
                        <InlineAlert
                            tone="info"
                            title={copy.drillDetail.simulationTitle}
                        >
                            <div className="space-y-1">
                                <p>{view.simulationLabel}</p>
                                <p>{copy.drillDetail.simulationMessage}</p>
                            </div>
                        </InlineAlert>
                        {view.stale && view.staleLabel !== null ? (
                            <InlineAlert
                                tone="warn"
                                title={copy.drillDetail.staleTitle}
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
                        {view.refusal === null ? null : (
                            <RefusalGuidance refusal={view.refusal} />
                        )}
                        <MutationErrorAlert error={run.error} />
                        <KeyValueList items={facts} />
                    </div>
                </Panel>

                <Panel title={copy.drillDetail.checklistTitle}>
                    <DataTable
                        caption={copy.drillDetail.checklistCaption}
                        rows={checklistRows}
                        getRowId={(item) => item.rowKey}
                        maxHeight="none"
                        columns={[
                            {
                                id: 'item',
                                header: copy.drillDetail.checklistColumnItem,
                                primary: true,
                                cell: (item) => item.label,
                            },
                            {
                                id: 'state',
                                header: copy.drillDetail.checklistColumnState,
                                cell: (item) => (
                                    <StatusMark
                                        tone={item.checked ? 'live' : 'idle'}
                                        word={
                                            item.checked
                                                ? copy.drillDetail.checklistDone
                                                : copy.drillDetail
                                                      .checklistPending
                                        }
                                    />
                                ),
                            },
                            {
                                id: 'detail',
                                header: copy.drillDetail.checklistColumnDetail,
                                cell: (item) =>
                                    item.detail === null
                                        ? copy.common.placeholder
                                        : item.detail,
                            },
                        ]}
                        empty={
                            <EmptyState
                                title={copy.drillDetail.checklistEmpty}
                            />
                        }
                    />
                </Panel>

                <Panel title={copy.drillDetail.resultsTitle} padded>
                    {resultsText === null ? (
                        <p className="text-muted-foreground">
                            {copy.drillDetail.resultsEmpty}
                        </p>
                    ) : (
                        <CodeBlock
                            code={resultsText}
                            label={copy.drillDetail.resultsLabel}
                            lang="json"
                            wrap
                            maxHeight="20rem"
                        />
                    )}
                </Panel>
            </div>

            {confirmRun ? (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setConfirmRun(false)
                    }}
                    title={copy.drillDetail.confirmRunTitle}
                    consequence={copy.drillDetail.confirmRunConsequence}
                    confirmLabel={copy.drillDetail.confirmRunConfirm}
                    onConfirm={runNow}
                    destructive={false}
                    pending={run.pending}
                >
                    <MutationErrorAlert error={run.error} />
                </ConfirmDialog>
            ) : null}
        </>
    )
}
