'use client'

import type { DatabaseOperation } from '@deployer/bff-contracts'
import {
    Button,
    errorMessage,
    InlineAlert,
    KeyValueList,
    ReadError,
    Sheet,
    SheetContent,
    SkeletonCard,
    StatusMark,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import { databaseCopy } from '../copy'
import { useDatabaseOperation } from '../hooks'
import {
    databaseOperationErrorSentence,
    databaseOperationKindLabel,
    databaseOperationStatus,
    formatOperationPayload,
} from '../model'

function OperationPayload({
    title,
    payload,
    emptyText,
}: {
    title: string
    payload: Record<string, unknown> | null
    emptyText: string
}) {
    const view = formatOperationPayload(payload)
    return (
        <section className="space-y-2">
            <h3 className="text-sm font-medium">{title}</h3>
            {view === null ? (
                <p className="text-muted-foreground text-sm">{emptyText}</p>
            ) : (
                <>
                    <pre className="bg-muted overflow-x-auto rounded-md px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap">
                        {view.text}
                    </pre>
                    {view.truncated ? (
                        <p className="text-muted-foreground text-xs">
                            {databaseCopy.operation.truncated}
                        </p>
                    ) : null}
                </>
            )}
        </section>
    )
}

function OperationDetailBody({ operation }: { operation: DatabaseOperation }) {
    const copy = databaseCopy.operation
    const status = databaseOperationStatus(operation.status)
    const errorSentence = databaseOperationErrorSentence(operation.errorCode)
    const items: KeyValueItem[] = [
        {
            label: copy.fields.database,
            value: operation.databaseName,
        },
        {
            label: copy.fields.operationId,
            value: operation.id,
            mono: true,
        },
        {
            label: copy.fields.kind,
            value: databaseOperationKindLabel(operation.kind),
        },
        {
            label: copy.fields.status,
            value: <StatusMark tone={status.tone} word={status.word} />,
        },
        {
            label: copy.fields.actor,
            value: operation.actor ?? databaseCopy.common.systemActor,
        },
        {
            label: copy.fields.attempt,
            value: String(operation.attempt),
        },
        {
            label: copy.fields.created,
            value: <Time value={operation.createdAt} mode="absolute" />,
        },
        {
            label: copy.fields.started,
            value: <Time value={operation.startedAt} mode="absolute" />,
        },
        {
            label: copy.fields.finished,
            value: <Time value={operation.finishedAt} mode="absolute" />,
        },
    ]

    return (
        <div className="space-y-4">
            <KeyValueList items={items} />
            {errorSentence === null && operation.error === null ? null : (
                <InlineAlert
                    tone={operation.status === 'refused' ? 'warn' : 'danger'}
                    title={copy.failureTitle}
                >
                    {errorSentence === null ? null : <p>{errorSentence}</p>}
                    {operation.error === null ? null : (
                        <p className="font-mono text-xs break-words">
                            {operation.error}
                        </p>
                    )}
                </InlineAlert>
            )}
            <OperationPayload
                title={copy.fields.params}
                payload={operation.params}
                emptyText={copy.noParams}
            />
            <OperationPayload
                title={copy.fields.result}
                payload={operation.result}
                emptyText={copy.noResult}
            />
        </div>
    )
}

/**
 * One lifecycle operation's detail, read fresh from
 * `GET /databases/:id/operations/:operationId`. The list row is only the
 * opener; the sheet never renders stale list data in place of the detail read.
 */
export function OperationDetailSheet({
    databaseId,
    operationId,
    onClose,
}: {
    databaseId: string
    operationId: string
    onClose: () => void
}) {
    const query = useDatabaseOperation(databaseId, operationId)
    const operation = query.data
    const copy = databaseCopy.operation

    return (
        <Sheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <SheetContent
                title={copy.sheetTitle}
                description={copy.sheetDescription}
                size="lg"
                footer={
                    <Button onClick={onClose}>
                        {databaseCopy.common.close}
                    </Button>
                }
            >
                {query.isError && operation === undefined ? (
                    <div className="space-y-4">
                        <ReadError
                            what={copy.readWhat}
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                        <InlineAlert tone="danger" title={copy.loadFailedTitle}>
                            {errorMessage(query.error)}
                        </InlineAlert>
                    </div>
                ) : operation === undefined ? (
                    <SkeletonCard lines={5} />
                ) : (
                    <OperationDetailBody operation={operation} />
                )}
            </SheetContent>
        </Sheet>
    )
}
