'use client'

import { GitBranch, ShieldCheck, ShieldOff } from 'lucide-react'
import { useState } from 'react'

import type { DatabaseHaMember } from '@deployer/bff-contracts'
import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Badge,
    Button,
    Bytes,
    ConfirmDialog,
    DataTable,
    errorMessage,
    Field,
    InlineAlert,
    KeyValueList,
    MonoId,
    Panel,
    ReadError,
    Select,
    StatusMark,
    Switch,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { databaseCopy } from '@/domains/databases/copy'
import {
    useDatabaseHa,
    useDisableDatabaseHa,
    useEnableDatabaseHa,
    useFailoverDatabase,
    useUpdateDatabaseHa,
} from '@/domains/databases/hooks'
import {
    haFailoverUnavailableReason,
    haMemberStatus,
    haStatus,
    haTopologyLabel,
    haUpdateUnavailableReason,
} from '@/domains/databases/model'

const memberColumns: DataTableColumn<DatabaseHaMember>[] = [
    {
        id: 'service',
        header: 'Member',
        primary: true,
        cell: (member) => (
            <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs break-all">
                    {member.serviceName}
                </span>
                <Badge>
                    {member.role === 'primary' ? 'Primary' : 'Standby'}
                </Badge>
            </span>
        ),
    },
    {
        id: 'status',
        header: 'Status',
        cell: (member) => <StatusMark {...haMemberStatus(member.status)} />,
    },
    {
        id: 'endpoint',
        header: 'Endpoint',
        hideBelow: 'md',
        cell: (member) => (
            <span className="font-mono text-xs break-all">
                {member.endpoint}
            </span>
        ),
    },
    {
        id: 'lag',
        header: 'Lag',
        align: 'end',
        cell: (member) => (
            <span className="flex flex-col items-end gap-0.5">
                <Bytes value={member.lagBytes} />
                <span className="text-muted-foreground text-xs">
                    {String(member.lagSeconds)} seconds
                </span>
            </span>
        ),
    },
    {
        id: 'healthy',
        header: 'Health',
        cell: (member) =>
            member.healthy ? (
                <StatusMark tone="live" word="Healthy" />
            ) : (
                <StatusMark tone="fault" word="Unhealthy" />
            ),
    },
    {
        id: 'node',
        header: 'Node',
        hideBelow: 'lg',
        cell: (member) =>
            member.nodeId === null ? (
                <span className="text-muted-foreground">Not pinned</span>
            ) : (
                <MonoId value={member.nodeId} short label="node id" />
            ),
    },
    {
        id: 'lastSeenAt',
        header: 'Last seen',
        align: 'end',
        hideBelow: 'sm',
        cell: (member) =>
            member.lastSeenAt === null ? (
                <span className="text-muted-foreground">—</span>
            ) : (
                <Time value={member.lastSeenAt} />
            ),
    },
]

/**
 * Streaming-replication HA for a managed Postgres database.
 *
 * `single-node` is a first-class answer, not a broken replica set: the runtime says so
 * and this screen repeats its reason. Auto-failover is read-only here; only the server
 * configuration changes it. A manual failover is offered only with a healthy standby and
 * requires typing the database name.
 */
export function HaTab({ database }: { database: ManagedDatabase }) {
    const ha = useDatabaseHa(database.id)
    const enable = useEnableDatabaseHa(database.id)
    const disable = useDisableDatabaseHa(database.id)
    const failover = useFailoverDatabase(database.id)
    const update = useUpdateDatabaseHa(database.id)
    const [enableOpen, setEnableOpen] = useState(false)
    const [disableOpen, setDisableOpen] = useState(false)
    const [failoverOpen, setFailoverOpen] = useState(false)
    const [standbyCount, setStandbyCount] = useState('1')
    const [standbyDraft, setStandbyDraft] = useState<string | null>(null)
    const [autoFailoverDraft, setAutoFailoverDraft] = useState<boolean | null>(
        null
    )

    if (ha.isError && ha.data === undefined) {
        return (
            <Panel title="High availability">
                <ReadError
                    what="the high-availability status"
                    onRetry={() => {
                        void ha.refetch()
                    }}
                />
            </Panel>
        )
    }

    if (ha.data === undefined) {
        return (
            <Panel title="High availability" padded>
                <p className="text-muted-foreground text-sm">
                    Reading the replica set…
                </p>
            </Panel>
        )
    }

    const data = ha.data
    const members =
        data.primary === null ? data.standbys : [data.primary, ...data.standbys]
    const failoverReason = haFailoverUnavailableReason(data)
    const canFailover = failoverReason === null
    const enableOffered =
        data.engine === 'postgres' &&
        !data.enabled &&
        data.status !== 'single-node' &&
        data.status !== 'enabling'
    const enableDisabledReason =
        database.status === 'running'
            ? null
            : `Enable HA needs the database to be running; the runtime reports it as ${database.status}.`
    const singleNodeNotice =
        data.engine !== 'postgres' || data.status === 'single-node'
    const showMembers = !singleNodeNotice && members.length > 0
    const lastError =
        (enable.error !== null ? errorMessage(enable.error) : null) ??
        (disable.error !== null ? errorMessage(disable.error) : null) ??
        (failover.error !== null ? errorMessage(failover.error) : null) ??
        (update.error !== null ? errorMessage(update.error) : null)
    const failoverResult = failover.data ?? null
    const updateCopy = databaseCopy.ha
    const updateReason = haUpdateUnavailableReason(data)
    const effectiveStandby = standbyDraft ?? String(data.standbyCount)
    const effectiveAutoFailover = autoFailoverDraft ?? data.autoFailover

    return (
        <div className="space-y-6">
            {singleNodeNotice ? (
                <InlineAlert tone="warn" title="This database is single-node">
                    {data.lastError === null
                        ? data.message
                        : `${data.message}. ${data.lastError}`}
                </InlineAlert>
            ) : null}

            {lastError === null ? null : (
                <InlineAlert
                    tone="danger"
                    title="The runtime refused the change"
                >
                    {lastError}
                </InlineAlert>
            )}

            {!singleNodeNotice && data.lastError !== null ? (
                <InlineAlert tone="danger" title="The last convergence failed">
                    {data.lastError}
                </InlineAlert>
            ) : null}

            {failoverResult === null ? null : (
                <InlineAlert tone="info" title="Failover completed">
                    {failoverResult.message} The promoted primary is{' '}
                    <span className="font-mono">
                        {failoverResult.promoted.serviceName}
                    </span>
                    ; lease epoch {String(failoverResult.leaseEpoch)}, data-loss
                    window {String(failoverResult.dataLossBytes)} bytes.
                </InlineAlert>
            )}

            <Panel
                title="High availability"
                padded
                description="A primary plus streaming standbys. The stable endpoint follows the writable member; application connections use it instead of a member name."
                actions={
                    <span className="flex flex-wrap gap-2">
                        {enableOffered ? (
                            <Button
                                variant="primary"
                                size="sm"
                                disabled={enableDisabledReason !== null}
                                onClick={() => {
                                    setEnableOpen(true)
                                }}
                            >
                                <ShieldCheck aria-hidden />
                                Enable HA
                            </Button>
                        ) : null}
                        {data.enabled ? (
                            <Button
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                    setDisableOpen(true)
                                }}
                            >
                                <ShieldOff aria-hidden />
                                Disable
                            </Button>
                        ) : null}
                        {data.topology === 'replica-set' ? (
                            <Button
                                variant="secondary"
                                size="sm"
                                disabled={!canFailover}
                                onClick={() => {
                                    setFailoverOpen(true)
                                }}
                            >
                                <GitBranch aria-hidden />
                                Fail over
                            </Button>
                        ) : null}
                    </span>
                }
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Status',
                            value: <StatusMark {...haStatus(data.status)} />,
                        },
                        {
                            label: 'Topology',
                            value: haTopologyLabel(data.topology),
                        },
                        {
                            label: 'Endpoint',
                            value: (
                                <MonoId
                                    value={data.endpoint}
                                    label="endpoint"
                                />
                            ),
                        },
                        {
                            label: 'Desired standbys',
                            value: String(data.standbyCount),
                        },
                        {
                            label: 'Observed standbys',
                            value: String(data.standbys.length),
                        },
                        {
                            label: 'Auto-failover',
                            value: (
                                <span className="flex flex-wrap items-center gap-2">
                                    <StatusMark
                                        tone={
                                            data.autoFailover ? 'live' : 'idle'
                                        }
                                        word={data.autoFailover ? 'On' : 'Off'}
                                    />
                                    <span className="text-muted-foreground text-xs">
                                        {databaseCopy.ha.editableHint}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            label: 'Max lag',
                            value: (
                                <span className="flex flex-wrap items-center gap-1">
                                    <Bytes value={data.maxLagBytes} />
                                    <span className="text-muted-foreground">
                                        ·{' '}
                                    </span>
                                    {String(data.maxLagSeconds)} seconds
                                </span>
                            ),
                        },
                        {
                            label: 'Last failover',
                            value:
                                data.lastFailoverAt === null ? (
                                    'Never'
                                ) : (
                                    <Time value={data.lastFailoverAt} />
                                ),
                        },
                        {
                            label: 'Message',
                            value: data.message,
                        },
                    ]}
                />
                {!enableOffered || enableDisabledReason === null ? null : (
                    <p className="text-muted-foreground mt-3 text-sm">
                        {enableDisabledReason}
                    </p>
                )}
                {failoverReason === null ? null : (
                    <p className="text-muted-foreground mt-3 text-sm">
                        Manual failover is closed: {failoverReason}
                    </p>
                )}
                {updateReason === null ? null : (
                    <p className="text-muted-foreground mt-3 text-sm">
                        {updateCopy.unavailableTitle}: {updateReason}
                    </p>
                )}
            </Panel>

            {updateReason === null ? (
                <Panel
                    title={updateCopy.policyTitle}
                    padded
                    description={updateCopy.policyDescription}
                    actions={
                        <Button
                            variant="primary"
                            size="sm"
                            loading={update.pending}
                            disabled={
                                effectiveStandby ===
                                    String(data.standbyCount) &&
                                effectiveAutoFailover === data.autoFailover
                            }
                            onClick={() => {
                                update.mutate({
                                    standbyCount: Number(effectiveStandby),
                                    autoFailover: effectiveAutoFailover,
                                })
                            }}
                        >
                            {updateCopy.saveAction}
                        </Button>
                    }
                >
                    <div className="space-y-4">
                        <Field
                            label={updateCopy.autoFailoverLabel}
                            hint={updateCopy.autoFailoverHint}
                        >
                            <Switch
                                checked={effectiveAutoFailover}
                                onCheckedChange={(checked) => {
                                    setAutoFailoverDraft(checked)
                                }}
                            />
                        </Field>
                        <Field
                            label={updateCopy.standbyCountLabel}
                            hint={updateCopy.standbyCountHint}
                        >
                            <Select
                                value={effectiveStandby}
                                onValueChange={setStandbyDraft}
                                options={[
                                    { value: '1', label: '1' },
                                    { value: '2', label: '2' },
                                    { value: '3', label: '3' },
                                ]}
                            />
                        </Field>
                    </div>
                </Panel>
            ) : null}

            {showMembers ? (
                <Panel
                    title="Members"
                    meta={`${String(members.length)} ${
                        members.length === 1 ? 'member' : 'members'
                    }`}
                    description="Each member has its own service and volume. A standby is healthy only when the runtime reports it streaming."
                >
                    <DataTable
                        caption="High-availability members"
                        rows={members}
                        getRowId={(member) => member.id}
                        columns={memberColumns}
                        maxHeight="none"
                    />
                </Panel>
            ) : null}

            {showMembers ? (
                <Panel
                    title="Lease and last event"
                    padded
                    description="A promotion must hold the writable-primary lease at the epoch it presents. The last event is the runtime's own audit sentence."
                >
                    <KeyValueList
                        items={[
                            {
                                label: 'Lease held',
                                value: data.lease.held ? 'Yes' : 'No',
                            },
                            {
                                label: 'Lease holder',
                                value:
                                    data.lease.holderMemberId === null ? (
                                        'None'
                                    ) : (
                                        <MonoId
                                            value={data.lease.holderMemberId}
                                            label="lease holder member id"
                                        />
                                    ),
                            },
                            {
                                label: 'Lease epoch',
                                value: String(data.lease.epoch),
                            },
                            {
                                label: 'Lease expires',
                                value:
                                    data.lease.expiresAt === null ? (
                                        '—'
                                    ) : (
                                        <Time
                                            value={data.lease.expiresAt}
                                            mode="absolute"
                                        />
                                    ),
                            },
                            {
                                label: 'Last event',
                                value:
                                    data.lastEvent === null
                                        ? 'No event recorded'
                                        : `${data.lastEvent.kind} · ${data.lastEvent.outcome}`,
                            },
                            {
                                label: 'Event message',
                                value:
                                    data.lastEvent === null
                                        ? null
                                        : data.lastEvent.message,
                            },
                            {
                                label: 'Event time',
                                value:
                                    data.lastEvent === null ? null : (
                                        <Time
                                            value={data.lastEvent.createdAt}
                                            mode="absolute"
                                        />
                                    ),
                            },
                        ]}
                    />
                </Panel>
            ) : null}

            <ConfirmDialog
                open={enableOpen}
                onOpenChange={setEnableOpen}
                title="Enable high availability?"
                consequence={databaseCopy.ha.enableConsequence}
                confirmLabel="Enable HA"
                pending={enable.pending}
                onConfirm={async () => {
                    disable.reset()
                    failover.reset()
                    await enable.mutateAsync({
                        standbyCount: Number(standbyCount),
                    })
                    setEnableOpen(false)
                }}
            >
                <Field label="Standbys" hint={updateCopy.standbyCountHint}>
                    <Select
                        value={standbyCount}
                        onValueChange={setStandbyCount}
                        options={[
                            { value: '1', label: '1 standby' },
                            { value: '2', label: '2 standbys' },
                            { value: '3', label: '3 standbys' },
                        ]}
                    />
                </Field>
            </ConfirmDialog>

            <ConfirmDialog
                open={disableOpen}
                onOpenChange={setDisableOpen}
                title="Disable high availability?"
                consequence="The runtime stops the standby services; the primary keeps running and its data volume is untouched."
                confirmLabel="Disable HA"
                destructive={false}
                pending={disable.pending}
                onConfirm={async () => {
                    enable.reset()
                    failover.reset()
                    await disable.mutateAsync()
                    setDisableOpen(false)
                }}
            />

            <ConfirmDialog
                open={failoverOpen}
                onOpenChange={setFailoverOpen}
                title={`Fail over ${database.name}?`}
                consequence={
                    <>
                        The runtime fences the old primary, promotes the most
                        advanced healthy standby, and verifies the new primary
                        accepts writes. Applications see a short interruption;
                        the old data volume is kept. Streaming replication is
                        asynchronous: the promoted standby may be missing up to{' '}
                        <Bytes value={data.maxLagBytes} /> (
                        {String(data.maxLagSeconds)} seconds) of writes, and
                        those writes are lost. The runtime reports the exact
                        loss after promotion. If this screen reports a timeout,
                        the runtime may still be working; refresh the status
                        before retrying.
                    </>
                }
                confirmLabel="Fail over"
                confirmPhrase={database.name}
                pending={failover.pending}
                onConfirm={async () => {
                    enable.reset()
                    disable.reset()
                    await failover.mutateAsync()
                    setFailoverOpen(false)
                }}
            />
        </div>
    )
}
