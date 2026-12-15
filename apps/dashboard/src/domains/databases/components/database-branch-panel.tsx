'use client'

import { Copy, Eye, GitBranch, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

import type {
    DatabaseBackupExecutionDetail,
    DatabaseBranch,
    DatabaseBranchMode,
} from '@deployer/bff-contracts'
import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Badge,
    Bytes,
    Banner,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    StatusMark,
    TextInput,
    Time,
    errorMessage,
    rules,
    useFormState,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useBranchBackupChoices,
    useCloneDatabaseBranch,
    useCreateDatabaseBranch,
    useDatabaseBranches,
    useDeleteDatabaseBranch,
    useExpireDatabaseBranches,
} from '../hooks/branch-hooks'
import { databaseCopy } from '../copy'
import { BranchDetailSheet } from './branch-detail-sheet'
import {
    BRANCH_TTL_CHOICES,
    branchCloneDisabledReason,
    branchCreateDisabledReason,
    branchDeleteDisabledReason,
    branchExpiry,
    branchIsPreview,
    branchMode,
    branchSourceLabel,
    branchState,
    branchTtlSeconds,
    defaultBranchSuffix,
    type BranchTtlChoice,
} from '../models/branch-model'
import { useDatabasePitr } from '../hooks'
import { engineLabel } from '../model'

const branchColumns: DataTableColumn<DatabaseBranch>[] = [
    {
        id: 'name',
        header: 'Branch',
        primary: true,
        cell: (branch) => (
            <span className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{branch.name}</span>
                    {branchIsPreview(branch) ? <Badge>Preview</Badge> : null}
                </span>
                <span className="text-muted-foreground font-mono text-xs">
                    {branch.databaseName}
                </span>
            </span>
        ),
    },
    {
        id: 'status',
        header: 'State',
        cell: (branch) => {
            const mark = branchState(branch)
            const expiry = branchExpiry(branch)
            return (
                <span className="flex flex-col gap-1">
                    <StatusMark tone={mark.tone} word={mark.word} />
                    <span className="text-muted-foreground text-xs">
                        {expiry.word}
                    </span>
                    {branch.lastError === null ? null : (
                        <span className="text-fault text-xs">
                            {branch.lastError}
                        </span>
                    )}
                </span>
            )
        },
    },
    {
        id: 'mode',
        header: 'Source',
        hideBelow: 'sm',
        cell: (branch) => branchSourceLabel(branch),
    },
    {
        id: 'size',
        header: 'Size',
        align: 'end',
        hideBelow: 'md',
        cell: (branch) =>
            branch.sizeBytes === null ? (
                <span className="text-muted-foreground">—</span>
            ) : (
                <Bytes value={branch.sizeBytes} />
            ),
    },
    {
        id: 'created',
        header: 'Created',
        hideBelow: 'lg',
        cell: (branch) => <Time value={branch.createdAt} />,
    },
]

function branchableReason(database: ManagedDatabase): string | null {
    if (database.engine !== 'postgres') {
        return `Branching is implemented for Postgres only; ${engineLabel(
            database.engine
        )} needs engine-specific dump/restore tools.`
    }
    if (database.status !== 'running') {
        return `The source database is ${database.status}. Branching dumps or restores inside its container, so it must be running.`
    }
    return null
}

/**
 * The database detail screen's branch panel.
 *
 * It renders the runtime's status verbatim: a restore that failed is a Failed
 * row with its sentence, never a Ready row. Create, clone, delete and the
 * on-demand expiry sweep are mutations over the branch contract; the panel does
 * not poll.
 */
export function DatabaseBranchPanel({
    database,
}: {
    database: ManagedDatabase
}) {
    const branches = useDatabaseBranches(database.id)
    const remove = useDeleteDatabaseBranch()
    const expire = useExpireDatabaseBranches(database.id)
    const [createOpen, setCreateOpen] = useState(false)
    const [cloneTarget, setCloneTarget] = useState<DatabaseBranch | null>(null)
    const [deleteTarget, setDeleteTarget] = useState<DatabaseBranch | null>(
        null
    )
    const [expireOpen, setExpireOpen] = useState(false)
    const [detailBranchId, setDetailBranchId] = useState<string | null>(null)

    const rows = branches.data?.data ?? []
    const disabled = branchableReason(database)

    return (
        <div className="space-y-6">
            {disabled === null ? null : (
                <Banner tone="warn">
                    <strong>Branching unavailable.</strong> {disabled}
                </Banner>
            )}

            <Panel
                title="Branches"
                meta={`${String(rows.length)} ${
                    rows.length === 1 ? 'branch' : 'branches'
                }`}
                description="A branch is a real logical database on this source's instance. Live branches dump the source; backup branches restore one completed artifact. Branch rows and cleanup belong to the runtime."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            size="sm"
                            loading={expire.pending}
                            disabled={disabled !== null}
                            onClick={() => {
                                setExpireOpen(true)
                            }}
                        >
                            <GitBranch aria-hidden />
                            Expire due
                        </Button>
                        <Button
                            variant="primary"
                            size="sm"
                            disabled={disabled !== null}
                            onClick={() => {
                                setCreateOpen(true)
                            }}
                        >
                            <Plus aria-hidden />
                            New branch
                        </Button>
                    </>
                }
            >
                {branches.isError && branches.data === undefined ? (
                    <ReadError
                        what="the database branches"
                        onRetry={() => {
                            void branches.refetch()
                        }}
                    />
                ) : (
                    <DataTable
                        caption="Database branches"
                        rows={rows}
                        getRowId={(branch) => branch.id}
                        columns={branchColumns}
                        loading={branches.isLoading}
                        maxHeight="none"
                        empty={
                            <EmptyState
                                title="No branch yet"
                                hint="Create a live copy or restore a completed backup into a new database on this instance. Every branch carries its own status and, optionally, a TTL."
                            />
                        }
                        rowActions={(branch) => {
                            const cloneReason =
                                branchCloneDisabledReason(branch)
                            const deleteReason =
                                branchDeleteDisabledReason(branch)
                            return [
                                {
                                    label: databaseCopy.branch.viewDetails,
                                    icon: <Eye aria-hidden />,
                                    onSelect: () => {
                                        setDetailBranchId(branch.id)
                                    },
                                },
                                {
                                    label: 'Clone branch…',
                                    icon: <Copy aria-hidden />,
                                    disabled:
                                        cloneReason !== null || remove.pending,
                                    onSelect: () => {
                                        setCloneTarget(branch)
                                    },
                                },
                                {
                                    label: 'Delete branch…',
                                    tone: 'danger' as const,
                                    separatorBefore: true,
                                    icon: <Trash2 aria-hidden />,
                                    disabled:
                                        deleteReason !== null || remove.pending,
                                    onSelect: () => {
                                        setDeleteTarget(branch)
                                    },
                                },
                            ]
                        }}
                        rowActionsLabel={(branch) =>
                            `Actions for branch ${branch.name}`
                        }
                    />
                )}
            </Panel>

            {detailBranchId === null ? null : (
                <BranchDetailSheet
                    key={detailBranchId}
                    branchId={detailBranchId}
                    onClose={() => {
                        setDetailBranchId(null)
                    }}
                />
            )}

            {createOpen ? (
                <DatabaseBranchCreateSheet
                    database={database}
                    open={createOpen}
                    onOpenChange={setCreateOpen}
                />
            ) : null}

            {cloneTarget === null ? null : (
                <DatabaseBranchCloneSheet
                    key={cloneTarget.id}
                    branch={cloneTarget}
                    open
                    onOpenChange={(open) => {
                        if (!open) setCloneTarget(null)
                    }}
                />
            )}

            <ConfirmDialog
                open={deleteTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleteTarget(null)
                }}
                title={
                    deleteTarget === null
                        ? 'Delete branch?'
                        : `Delete ${deleteTarget.name}?`
                }
                consequence={
                    deleteTarget === null ? (
                        ''
                    ) : (
                        <>
                            The runtime drops the database{' '}
                            {deleteTarget.databaseName} on its source instance.
                            Only this branch&apos;s own database is dropped; the
                            source is not touched.
                            {branchIsPreview(deleteTarget)
                                ? ' This branch belongs to a preview; deleting it can break that preview.'
                                : null}
                        </>
                    )
                }
                confirmLabel="Delete branch"
                confirmPhrase={deleteTarget?.name}
                pending={remove.pending}
                onConfirm={async () => {
                    if (deleteTarget === null) return
                    await remove.mutateAsync(deleteTarget.id)
                    setDeleteTarget(null)
                }}
            />

            <ConfirmDialog
                open={expireOpen}
                onOpenChange={setExpireOpen}
                title="Expire branches now?"
                consequence="The runtime drops every ready branch of this source whose TTL has passed and records the result. Branches with no expiry are untouched. The periodic sweeper does the same work."
                confirmLabel="Expire due branches"
                pending={expire.pending}
                onConfirm={async () => {
                    await expire.mutateAsync()
                    setExpireOpen(false)
                }}
            />
        </div>
    )
}

function DatabaseBranchCreateSheet({
    database,
    open,
    onOpenChange,
}: {
    database: ManagedDatabase
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const create = useCreateDatabaseBranch(database.id)
    const backups = useBranchBackupChoices(database.id)
    const pitr = useDatabasePitr(database.id, database.engine === 'postgres')
    const [mode, setMode] = useState<DatabaseBranchMode>('live')
    const [ttl, setTtl] = useState<BranchTtlChoice>('none')
    const [backupId, setBackupId] = useState('latest')
    const form = useFormState({
        initial: { name: defaultBranchSuffix() },
        rules: {
            name: [
                rules.required('Enter a name for this branch'),
                rules.maxLength(40, 'Use at most 40 characters'),
            ],
        },
    })

    const succeeded = (backups.data?.data ?? []).filter(
        (execution: DatabaseBackupExecutionDetail) =>
            execution.status === 'succeeded' &&
            execution.storageKey !== null &&
            execution.checksum !== null
    )
    const pitrEnabled = pitr.data?.enabled === true
    const pitrReason = branchCreateDisabledReason({
        engine: database.engine,
        sourceStatus: database.status,
        mode: 'pitr',
        backupCount: succeeded.length,
        pitrEnabled,
    })
    const backupReason = branchCreateDisabledReason({
        engine: database.engine,
        sourceStatus: database.status,
        mode: 'backup',
        backupCount: succeeded.length,
        pitrEnabled,
    })
    const blocked = branchCreateDisabledReason({
        engine: database.engine,
        sourceStatus: database.status,
        mode,
        backupCount: succeeded.length,
        pitrEnabled,
    })
    const ttlSeconds = branchTtlSeconds(ttl)

    function close(): void {
        form.reset()
        onOpenChange(false)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
            title="New database branch"
            description={`The runtime creates a real database on ${database.name}'s instance. It is a full dump/restore, not a template or copy-on-write shortcut. If this screen reports a timeout, the runtime may still be working; refresh the branch list before retrying.`}
            submitLabel="Create branch"
            pending={create.pending}
            submitDisabled={blocked !== null || mode === 'pitr'}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit((values) => {
                create.mutate(
                    {
                        name: values.name.trim(),
                        mode,
                        ...(ttlSeconds === undefined ? {} : { ttlSeconds }),
                        ...(mode === 'backup' && backupId !== 'latest'
                            ? { backupExecutionId: backupId }
                            : {}),
                    },
                    { onSuccess: close }
                )
            })}
        >
            <Field
                label="Name"
                hint={`Stored as ${database.name}-<name>. Lowercase letters, digits and dashes; at most 40 characters.`}
                error={form.error('name')}
                required
            >
                <TextInput
                    {...form.bind('name')}
                    autoComplete="off"
                    placeholder="pr-42"
                />
            </Field>

            <Field
                label="Source"
                hint="A live copy dumps the source now. A backup branch restores one completed artifact without reading the live source."
                required
            >
                <Select
                    value={mode}
                    onValueChange={(value) => {
                        setMode(value as DatabaseBranchMode)
                    }}
                    options={[
                        {
                            value: 'live',
                            label: branchMode('live').label,
                            description: branchMode('live').phrase,
                        },
                        {
                            value: 'backup',
                            label: branchMode('backup').label,
                            description:
                                backupReason ?? branchMode('backup').phrase,
                            disabled: backupReason !== null,
                        },
                        {
                            value: 'pitr',
                            label: branchMode('pitr').label,
                            description:
                                pitrReason ?? branchMode('pitr').phrase,
                            disabled: pitrReason !== null,
                        },
                    ]}
                />
            </Field>

            {mode === 'backup' ? (
                <Field
                    label="Backup artifact"
                    hint="Only a succeeded artifact with a stored file and checksum can be restored."
                    required
                >
                    <Select
                        value={backupId}
                        onValueChange={setBackupId}
                        options={[
                            {
                                value: 'latest',
                                label: 'Newest completed backup',
                            },
                            ...succeeded.map((execution) => ({
                                value: execution.id,
                                label: `${execution.startedAt
                                    .toISOString()
                                    .slice(0, 16)
                                    .replace('T', ' ')} · ${String(
                                    execution.sizeBytes
                                )} bytes`,
                            })),
                        ]}
                    />
                </Field>
            ) : null}

            {mode === 'pitr' ? (
                <InlineAlert tone="danger" title="PITR branch unavailable">
                    {pitrReason ??
                        'The runtime refuses a logical PITR branch; use a live or backup branch.'}
                </InlineAlert>
            ) : null}

            <Field
                label="Expiry"
                hint="Optional. An expired branch is dropped by the runtime's sweeper and is never reported as usable."
            >
                <Select
                    value={ttl}
                    onValueChange={(value) => {
                        setTtl(value as BranchTtlChoice)
                    }}
                    options={BRANCH_TTL_CHOICES.map((choice) => ({
                        value: choice.value,
                        label: choice.label,
                    }))}
                />
            </Field>

            {blocked === null ? null : (
                <InlineAlert tone="warn" title="Cannot create">
                    {blocked}
                </InlineAlert>
            )}
        </FormSheet>
    )
}

function DatabaseBranchCloneSheet({
    branch,
    open,
    onOpenChange,
}: {
    branch: DatabaseBranch
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const clone = useCloneDatabaseBranch()
    const [ttl, setTtl] = useState<BranchTtlChoice>('none')
    const form = useFormState({
        initial: { name: defaultBranchSuffix() },
        rules: {
            name: [
                rules.required('Enter a name for the clone'),
                rules.maxLength(40, 'Use at most 40 characters'),
            ],
        },
    })
    const ttlSeconds = branchTtlSeconds(ttl)

    function close(): void {
        form.reset()
        onOpenChange(false)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
            title={`Clone ${branch.name}`}
            description="The runtime takes a fresh live dump of this branch and restores it into a new database on the same source instance."
            submitLabel="Clone branch"
            pending={clone.pending}
            error={clone.error ? errorMessage(clone.error) : undefined}
            onSubmit={form.submit((values) => {
                clone.mutate(
                    {
                        branchId: branch.id,
                        name: values.name.trim(),
                        ...(ttlSeconds === undefined ? {} : { ttlSeconds }),
                    },
                    { onSuccess: close }
                )
            })}
        >
            <Field
                label="Name"
                hint="Lowercase letters, digits and dashes; stored as <source>-<name>, at most 40 characters."
                error={form.error('name')}
                required
            >
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>

            <Field
                label="Expiry"
                hint="Optional; the same bounded TTL as a new branch."
            >
                <Select
                    value={ttl}
                    onValueChange={(value) => {
                        setTtl(value as BranchTtlChoice)
                    }}
                    options={BRANCH_TTL_CHOICES.map((choice) => ({
                        value: choice.value,
                        label: choice.label,
                    }))}
                />
            </Field>
        </FormSheet>
    )
}
