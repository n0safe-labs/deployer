'use client'

import {
    Activity,
    Eye,
    KeyRound,
    RefreshCw,
    Trash2,
    Upload,
} from 'lucide-react'
import { useState } from 'react'

import type {
    DatabaseDeletePlan,
    DatabaseOperation,
} from '@deployer/bff-contracts'
import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    formatBytes,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    Select,
    SkeletonCard,
    StatusMark,
    Switch,
    TextInput,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { OperationDetailSheet } from '@/domains/databases/components/operation-detail-sheet'
import { databaseCopy } from '@/domains/databases/copy'
import {
    useDatabaseBackupExecutions,
    useDatabaseDeletePlan,
    useDatabaseHealth,
    useDatabaseOperations,
    useDeleteDatabase,
    useResizeDatabase,
    useRestoreDatabaseBackup,
    useRotateDatabaseCredentials,
    useUpgradeDatabaseEngine,
} from '@/domains/databases/hooks'
import {
    databaseHealthStatus,
    databaseImageMajor,
    databaseOperationErrorSentence,
    databaseOperationKindLabel,
    databaseOperationStatus,
    databaseOperationSummary,
    databaseReplicaSummary,
    databaseStatus,
} from '@/domains/databases/model'
import { Databases } from '@/routes'
import { usePush } from '@/routes/hooks'

function HealthSection({ databaseId }: { databaseId: string }) {
    const health = useDatabaseHealth(databaseId)
    const data = health.data

    return (
        <Panel
            title="Health"
            padded
            description="The row's recorded status is a hint. Ready means the engine's own probe answered inside the container."
            actions={
                <Button
                    variant="secondary"
                    size="sm"
                    loading={health.isFetching}
                    onClick={() => {
                        void health.refetch()
                    }}
                >
                    <RefreshCw aria-hidden />
                    Check again
                </Button>
            }
        >
            {health.isError && data === undefined ? (
                <ReadError
                    what="the database health"
                    onRetry={() => {
                        void health.refetch()
                    }}
                />
            ) : data === undefined ? (
                <SkeletonCard lines={2} />
            ) : (
                <KeyValueList
                    items={[
                        {
                            label: 'Status',
                            value: (
                                <StatusMark
                                    {...databaseHealthStatus(data.status)}
                                />
                            ),
                        },
                        {
                            label: 'Recorded',
                            value: (
                                <StatusMark
                                    {...databaseStatus(data.recordedStatus)}
                                />
                            ),
                        },
                        {
                            label: 'Replicas',
                            value: databaseReplicaSummary(data.replicas),
                        },
                        {
                            label: 'Probe',
                            value:
                                data.probe === null
                                    ? 'No running container to probe'
                                    : `${data.probe.ok ? 'Answered' : 'No answer'} after ${String(data.probe.latencyMs)} ms — ${data.probe.detail}`,
                        },
                        {
                            label: 'Connections',
                            value:
                                data.connections === null
                                    ? 'The engine did not report them'
                                    : `${String(data.connections.active)} of ${String(data.connections.max)} in use`,
                        },
                        {
                            label: 'Checked',
                            value: (
                                <Time value={data.checkedAt} mode="absolute" />
                            ),
                        },
                    ]}
                />
            )}
        </Panel>
    )
}

function ResizeSection({ databaseId }: { databaseId: string }) {
    const resize = useResizeDatabase(databaseId)
    const [cpu, setCpu] = useState('')
    const [memory, setMemory] = useState('')

    const cpuValue = Number(cpu)
    const memoryValue = Number(memory)
    const valid =
        Number.isInteger(cpuValue) &&
        cpuValue >= 100 &&
        cpuValue <= 8_000 &&
        Number.isInteger(memoryValue) &&
        memoryValue >= 128 &&
        memoryValue <= 65_536

    return (
        <Panel
            title="Resize"
            padded
            description="Sets the task's CPU and memory limits and reservations, then records the applied values. A stopped database is resized for its next start."
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="CPU (millicores)"
                    hint="100 to 8000. 1000 is one CPU."
                    required
                >
                    <TextInput
                        inputMode="numeric"
                        value={cpu}
                        onChange={(event) => {
                            setCpu(event.target.value)
                        }}
                        placeholder="1000"
                    />
                </Field>
                <Field label="Memory (MiB)" hint="128 to 65536." required>
                    <TextInput
                        inputMode="numeric"
                        value={memory}
                        onChange={(event) => {
                            setMemory(event.target.value)
                        }}
                        placeholder="512"
                    />
                </Field>
            </div>
            {resize.error !== null ? (
                <InlineAlert
                    tone="danger"
                    title="The runtime refused the resize"
                >
                    {errorMessage(resize.error)}
                </InlineAlert>
            ) : null}
            <div className="flex justify-end">
                <Button
                    loading={resize.pending}
                    disabled={!valid}
                    onClick={() => {
                        resize.mutate(
                            { cpuMillicores: cpuValue, memoryMb: memoryValue },
                            {
                                onSuccess: () => {
                                    setCpu('')
                                    setMemory('')
                                },
                            }
                        )
                    }}
                >
                    Apply resize
                </Button>
            </div>
        </Panel>
    )
}

function UpgradeSection({ database }: { database: ManagedDatabase }) {
    const upgrade = useUpgradeDatabaseEngine(database.id)
    const [image, setImage] = useState(database.image)
    const requestedMajor = databaseImageMajor(image)
    const currentMajor = databaseImageMajor(database.image)
    const majorChange =
        requestedMajor !== null &&
        currentMajor !== null &&
        requestedMajor !== currentMajor
    const unreadable = requestedMajor === null || currentMajor === null

    return (
        <Panel
            title="Engine image"
            padded
            description="An in-place update must stay on the same engine and major version. The runtime reconciles the service and records the applied image."
        >
            <Field label="Image" hint={`Current: ${database.image}`} required>
                <TextInput
                    mono
                    value={image}
                    onChange={(event) => {
                        setImage(event.target.value)
                    }}
                />
            </Field>
            {majorChange ? (
                <InlineAlert
                    tone="warn"
                    title="A major change needs a new database"
                >
                    The runtime refuses an in-place major upgrade. Take a
                    backup, create a new managed database on the target version,
                    restore the backup into it, then switch the connection
                    string.
                </InlineAlert>
            ) : unreadable ? (
                <InlineAlert tone="warn" title="Tag the major version">
                    Both the current and the requested image need a leading
                    major number in the tag (for example{' '}
                    <span className="font-mono">postgres:16-alpine</span>) so
                    the runtime can prove the update stays on the same major.
                </InlineAlert>
            ) : null}
            {upgrade.error !== null ? (
                <InlineAlert
                    tone="danger"
                    title="The engine update was refused"
                >
                    {errorMessage(upgrade.error)}
                </InlineAlert>
            ) : null}
            <div className="flex justify-end">
                <Button
                    loading={upgrade.pending}
                    disabled={
                        image.trim() === '' ||
                        image === database.image ||
                        majorChange
                    }
                    onClick={() => {
                        upgrade.mutate(image.trim())
                    }}
                >
                    Update image
                </Button>
            </div>
        </Panel>
    )
}

function RotationSection({ database }: { database: ManagedDatabase }) {
    const rotate = useRotateDatabaseCredentials(database.id)
    const [open, setOpen] = useState(false)
    const unsupported = database.engine === 'redis'

    return (
        <Panel
            title="Credentials"
            padded
            description="Generates a new password, changes it inside the engine, and seals it on the database row. Running services keep the old password until their next redeploy."
            actions={
                <Button
                    variant="danger"
                    size="sm"
                    disabled={unsupported}
                    onClick={() => {
                        rotate.reset()
                        setOpen(true)
                    }}
                >
                    <KeyRound aria-hidden />
                    Rotate credentials
                </Button>
            }
        >
            {unsupported ? (
                <InlineAlert tone="warn" title="Not available for Redis">
                    Redis has no per-user password rotation on this platform. A
                    manual rotation is refused with a typed error instead of
                    pretending it succeeded.
                </InlineAlert>
            ) : null}
            {rotate.error !== null ? (
                <InlineAlert
                    tone="danger"
                    title="The runtime refused the rotation"
                >
                    {errorMessage(rotate.error)}
                </InlineAlert>
            ) : null}
            {rotate.data === undefined ? null : (
                <InlineAlert tone="info" title="Credentials rotated">
                    The new password is stored; redeploy services that use this
                    database to pick it up.
                </InlineAlert>
            )}
            <ConfirmDialog
                open={open}
                onOpenChange={setOpen}
                title={`Rotate the credentials of ${database.name}?`}
                consequence="The engine password changes immediately. Running services keep the old password until their next redeploy, so plan the switch."
                confirmLabel="Rotate credentials"
                pending={rotate.pending}
                onConfirm={async () => {
                    await rotate.mutateAsync()
                }}
            />
        </Panel>
    )
}

function RestoreSection({ database }: { database: ManagedDatabase }) {
    const executions = useDatabaseBackupExecutions(database.id)
    const restore = useRestoreDatabaseBackup(database.id)
    const [executionId, setExecutionId] = useState('')
    const [open, setOpen] = useState(false)
    const succeeded = (executions.data?.data ?? []).filter(
        (execution) => execution.status === 'succeeded'
    )
    const options = succeeded.map((execution) => ({
        value: execution.id,
        label: `Backup ${execution.id.slice(0, 8)}`,
        description: `${formatBytes(execution.sizeBytes)} · ${new Date(execution.startedAt).toISOString()}`,
    }))
    const unsupported = database.engine === 'redis'

    return (
        <Panel
            title="Restore a backup"
            padded
            description="Restores a verified, succeeded artifact into the live database and probes the result. The runtime fails the operation when the probe does not answer."
            actions={
                <Button
                    variant="secondary"
                    size="sm"
                    disabled={unsupported || succeeded.length === 0}
                    onClick={() => {
                        restore.reset()
                        setOpen(true)
                    }}
                >
                    <Upload aria-hidden />
                    Restore…
                </Button>
            }
        >
            {unsupported ? (
                <InlineAlert tone="warn" title="Not available for Redis">
                    A Redis RDB snapshot has no logical restore path; the
                    runtime refuses it with a typed error.
                </InlineAlert>
            ) : null}
            {!unsupported && succeeded.length === 0 ? (
                <InlineAlert tone="info" title="No restorable backup yet">
                    Only a succeeded execution with a checksum can be restored.
                    Run a backup first.
                </InlineAlert>
            ) : null}
            {restore.error !== null ? (
                <InlineAlert tone="danger" title="The restore failed">
                    {errorMessage(restore.error)}
                </InlineAlert>
            ) : null}
            {restore.data === undefined ? null : (
                <InlineAlert tone="info" title="Restore finished">
                    The artifact was applied and the engine probe answered.
                </InlineAlert>
            )}
            <Field
                label="Backup execution"
                hint="Only succeeded executions are listed."
            >
                <Select
                    value={executionId}
                    onValueChange={setExecutionId}
                    options={options}
                    disabled={options.length === 0}
                    placeholder="Choose a backup"
                />
            </Field>
            <ConfirmDialog
                open={open}
                onOpenChange={setOpen}
                title={`Restore a backup into ${database.name}?`}
                consequence="The restore replaces the live schema with the artifact's contents. Unrelated data written after that backup is lost."
                confirmLabel="Restore backup"
                confirmPhrase={database.name}
                pending={restore.pending}
                onConfirm={async () => {
                    await restore.mutateAsync(executionId)
                }}
            />
        </Panel>
    )
}

function DeleteSection({ database }: { database: ManagedDatabase }) {
    const pushDatabases = usePush(Databases)
    const plan = useDatabaseDeletePlan(database.id)
    const remove = useDeleteDatabase(() => {
        pushDatabases({})
    })
    const [prepared, setPrepared] = useState<DatabaseDeletePlan | null>(null)
    const [keepVolume, setKeepVolume] = useState(true)
    const [open, setOpen] = useState(false)

    return (
        <Panel
            title="Delete"
            padded
            description="A delete needs a plan and its one-shot confirmation token. Active branches and running backups block it instead of being dropped silently."
            actions={
                <Button
                    variant="danger"
                    size="sm"
                    loading={plan.pending}
                    onClick={() => {
                        plan.mutate(undefined, {
                            onSuccess: (result) => {
                                setPrepared(result)
                            },
                        })
                    }}
                >
                    <Trash2 aria-hidden />
                    Prepare deletion
                </Button>
            }
        >
            {plan.error !== null ? (
                <InlineAlert tone="danger" title="No delete plan">
                    {errorMessage(plan.error)}
                </InlineAlert>
            ) : null}
            {prepared === null ? (
                <p className="text-muted-foreground">
                    Preparing a plan reads the dependents and returns a token
                    valid for ten minutes. Nothing is removed yet.
                </p>
            ) : (
                <div className="space-y-4">
                    <KeyValueList
                        items={[
                            {
                                label: 'Token expires',
                                value: (
                                    <Time
                                        value={prepared.expiresAt}
                                        mode="absolute"
                                    />
                                ),
                            },
                            {
                                label: 'Volume',
                                value: prepared.volumeName,
                                mono: true,
                            },
                            {
                                label: 'Branches',
                                value: String(prepared.dependents.branches),
                            },
                            {
                                label: 'Schedules',
                                value: String(
                                    prepared.dependents.backupSchedules
                                ),
                            },
                            {
                                label: 'Running backups',
                                value: String(
                                    prepared.dependents.runningBackups
                                ),
                            },
                            {
                                label: 'PITR',
                                value: prepared.dependents.pitrEnabled
                                    ? 'Enabled'
                                    : 'Disabled',
                            },
                            {
                                label: 'HA',
                                value: prepared.dependents.haEnabled
                                    ? 'Enabled'
                                    : 'Disabled',
                            },
                        ]}
                    />
                    <div className="space-y-2">
                        {prepared.warnings.map((warning) => (
                            <InlineAlert key={warning} tone="warn">
                                {warning}
                            </InlineAlert>
                        ))}
                    </div>
                    <Switch
                        checked={keepVolume}
                        onCheckedChange={setKeepVolume}
                        label="Keep the data volume"
                        description="A delete is not data destruction. Turn this off only when the volume's data is expendable."
                    />
                    <div className="space-y-2">
                        <p className="text-sm font-medium">
                            Confirmation token
                        </p>
                        <p className="text-muted-foreground text-sm">
                            The token is shown once. Type it into the dialog to
                            confirm; it is not stored.
                        </p>
                        <code className="bg-muted block overflow-x-auto rounded-md px-3 py-2 font-mono text-xs">
                            {prepared.confirmationToken}
                        </code>
                    </div>
                    {remove.error !== null ? (
                        <InlineAlert
                            tone="danger"
                            title="The database was not removed"
                        >
                            {errorMessage(remove.error)}
                        </InlineAlert>
                    ) : null}
                    <div className="flex justify-end">
                        <Button
                            variant="danger"
                            loading={remove.pending}
                            onClick={() => {
                                remove.reset()
                                setOpen(true)
                            }}
                        >
                            Delete database
                        </Button>
                    </div>
                </div>
            )}
            <ConfirmDialog
                open={open}
                onOpenChange={setOpen}
                title={`Delete ${database.name}?`}
                consequence={`The service is removed and the row is deleted. The data volume is ${keepVolume ? 'kept' : 'removed with the database'}. Backup artifacts stay on disk.`}
                confirmLabel="Delete database"
                confirmPhrase={prepared?.confirmationToken ?? database.name}
                pending={remove.pending}
                onConfirm={async () => {
                    if (prepared === null) return
                    await remove.mutateAsync({
                        id: database.id,
                        confirmationToken: prepared.confirmationToken,
                        keepVolume,
                    })
                }}
            />
        </Panel>
    )
}

const operationColumns: DataTableColumn<DatabaseOperation>[] = [
    {
        id: 'kind',
        header: 'Kind',
        primary: true,
        cell: (operation) => databaseOperationKindLabel(operation.kind),
    },
    {
        id: 'status',
        header: 'Status',
        cell: (operation) => (
            <StatusMark {...databaseOperationStatus(operation.status)} />
        ),
    },
    {
        id: 'actor',
        header: 'Actor',
        hideBelow: 'md',
        cell: (operation) => operation.actor ?? 'System',
    },
    {
        id: 'when',
        header: 'When',
        hideBelow: 'sm',
        cell: (operation) => (
            <Time
                value={
                    operation.finishedAt ??
                    operation.startedAt ??
                    operation.createdAt
                }
            />
        ),
    },
    {
        id: 'reason',
        header: 'Reason',
        hideBelow: 'lg',
        cell: (operation) =>
            databaseOperationErrorSentence(operation.errorCode) ?? '—',
    },
    {
        id: 'message',
        header: 'Message',
        cell: (operation) => databaseOperationSummary(operation),
    },
]

function OperationsSection({ databaseId }: { databaseId: string }) {
    const operations = useDatabaseOperations(databaseId)
    const [selectedOperationId, setSelectedOperationId] = useState<
        string | null
    >(null)
    const rows = operations.data?.data ?? []

    return (
        <Panel
            title="Operation history"
            description="Newest first. Every action writes its row before the side effect and closes it after the provider answered."
        >
            <DataTable
                caption="Database operations"
                columns={operationColumns}
                rows={rows}
                getRowId={(operation) => operation.id}
                pending={operations.isFetching && rows.length > 0}
                error={
                    operations.isError && operations.data === undefined ? (
                        <ReadError
                            what="the operation history"
                            onRetry={() => {
                                void operations.refetch()
                            }}
                        />
                    ) : undefined
                }
                rowActions={(operation) => [
                    {
                        label: databaseCopy.operation.viewDetails,
                        icon: <Eye aria-hidden />,
                        onSelect: () => {
                            setSelectedOperationId(operation.id)
                        },
                    },
                ]}
                rowActionsLabel={(operation) =>
                    databaseCopy.operation.rowActionsLabel(
                        databaseOperationKindLabel(operation.kind)
                    )
                }
                empty={
                    <EmptyState
                        icon={Activity}
                        title="No operations recorded yet"
                        hint="Resizing, updating, rotating, restoring or deleting this database records a row here."
                    />
                }
            />
            {selectedOperationId === null ? null : (
                <OperationDetailSheet
                    key={selectedOperationId}
                    databaseId={databaseId}
                    operationId={selectedOperationId}
                    onClose={() => {
                        setSelectedOperationId(null)
                    }}
                />
            )}
        </Panel>
    )
}

/**
 * The lifecycle tab: real health, resize, same-major engine update, manual
 * credential rotation, restore and the plan-gated delete, plus the operation
 * history that ties them together.
 *
 * Nothing here polls. Each write invalidates the databases scope; the health
 * panel has an explicit "check again" button because a probe is a read of the
 * engine, not the row.
 */
export function LifecycleTab({ database }: { database: ManagedDatabase }) {
    return (
        <div className="space-y-6">
            <HealthSection databaseId={database.id} />
            <div className="grid gap-6 lg:grid-cols-2">
                <ResizeSection databaseId={database.id} />
                <UpgradeSection database={database} />
            </div>
            <RotationSection database={database} />
            <RestoreSection database={database} />
            <DeleteSection database={database} />
            <OperationsSection databaseId={database.id} />
        </div>
    )
}
