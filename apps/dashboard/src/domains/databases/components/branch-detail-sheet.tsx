'use client'

import type { DatabaseBranch } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Bytes,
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
import { useDatabaseBranch } from '../hooks/branch-hooks'
import { engineLabel } from '../model'
import {
    branchConnectionRows,
    branchExpiry,
    branchIsPreview,
    branchMetadataRows,
    branchSourceDetail,
    branchSourceLabel,
    branchStatus,
    branchUsableMark,
    branchUsableSentence,
    type BranchDetailRow,
} from '../models/branch-model'

function detailItems(rows: readonly BranchDetailRow[]): KeyValueItem[] {
    return rows.map((row) => ({
        label: row.label,
        value: row.value,
        mono: row.mono,
    }))
}

function BranchDetailBody({ branch }: { branch: DatabaseBranch }) {
    const copy = databaseCopy.branch
    const state = branchStatus(branch.status)
    const expiry = branchExpiry(branch)
    const usable = branchUsableMark(branch)
    const usableSentence = branchUsableSentence(branch)
    const connectionRows = branchConnectionRows(branch.connection)
    const metadataRows = branchMetadataRows(branch.metadata)
    const items: KeyValueItem[] = [
        { label: copy.fields.id, value: branch.id, mono: true },
        { label: copy.fields.name, value: branch.name },
        {
            label: copy.fields.databaseName,
            value: branch.databaseName,
            mono: true,
        },
        {
            label: copy.fields.engine,
            value: engineLabel(branch.engine),
        },
        {
            label: copy.fields.source,
            value: (
                <span className="flex flex-col gap-1">
                    <span className="font-medium">
                        {branchSourceLabel(branch)}
                    </span>
                    <span className="text-muted-foreground text-xs">
                        {branchSourceDetail(branch)}
                    </span>
                </span>
            ),
        },
        {
            label: copy.fields.status,
            value: <StatusMark tone={state.tone} word={state.word} />,
        },
        {
            label: copy.fields.expiry,
            value: <StatusMark tone={expiry.tone} word={expiry.word} />,
        },
        {
            label: copy.fields.usable,
            value: (
                <span className="flex flex-col gap-1">
                    <StatusMark tone={usable.tone} word={usable.word} />
                    <span className="text-muted-foreground text-xs">
                        {usableSentence}
                    </span>
                </span>
            ),
        },
        {
            label: copy.fields.size,
            value: <Bytes value={branch.sizeBytes} />,
        },
        {
            label: copy.fields.sourceBackupExecutionId,
            value:
                branch.sourceBackupExecutionId ??
                databaseCopy.common.notRecorded,
            mono: branch.sourceBackupExecutionId !== null,
        },
        {
            label: copy.fields.pitrTargetAt,
            value: <Time value={branch.pitrTargetAt} mode="absolute" />,
        },
        {
            label: copy.fields.expiresAt,
            value: <Time value={branch.expiresAt} mode="absolute" />,
        },
        {
            label: copy.fields.createdBy,
            value: branch.createdBy ?? databaseCopy.common.notRecorded,
        },
        {
            label: copy.fields.lastError,
            value:
                branch.lastError === null ? (
                    databaseCopy.common.notRecorded
                ) : (
                    <span className="text-fault break-words">
                        {branch.lastError}
                    </span>
                ),
        },
        {
            label: copy.fields.createdAt,
            value: <Time value={branch.createdAt} mode="absolute" />,
        },
        {
            label: copy.fields.updatedAt,
            value: <Time value={branch.updatedAt} mode="absolute" />,
        },
        {
            label: copy.fields.deletedAt,
            value: <Time value={branch.deletedAt} mode="absolute" />,
        },
    ]

    return (
        <div className="space-y-4">
            {branchIsPreview(branch) ? <Badge>{copy.preview}</Badge> : null}
            <KeyValueList items={items} />
            <section className="space-y-2">
                <h3 className="text-sm font-medium">
                    {copy.sections.connection}
                </h3>
                {connectionRows.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        {copy.noConnection}
                    </p>
                ) : (
                    <KeyValueList items={detailItems(connectionRows)} />
                )}
            </section>
            <section className="space-y-2">
                <h3 className="text-sm font-medium">
                    {copy.sections.metadata}
                </h3>
                {metadataRows.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        {copy.noMetadata}
                    </p>
                ) : (
                    <KeyValueList items={detailItems(metadataRows)} />
                )}
            </section>
        </div>
    )
}

/**
 * One branch's detail, read fresh from `GET /databases/branches/:branchId`.
 * The list row is only the opener; the sheet renders the stored detail read,
 * including the honest `usable` flag and a connection ref with no password.
 */
export function BranchDetailSheet({
    branchId,
    onClose,
}: {
    branchId: string
    onClose: () => void
}) {
    const query = useDatabaseBranch(branchId)
    const branch = query.data
    const copy = databaseCopy.branch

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
                {query.isError && branch === undefined ? (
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
                ) : branch === undefined ? (
                    <SkeletonCard lines={5} />
                ) : (
                    <BranchDetailBody branch={branch} />
                )}
            </SheetContent>
        </Sheet>
    )
}
