'use client'

import { useState } from 'react'

import type {
    ServiceHistoryDriftItem,
    ServiceRuntimeDriftItem,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    NotChecked,
    Panel,
    ReadError,
    SegmentedControl,
    Select,
    SkeletonCard,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useDrift } from '@/domains/service-config/hooks'
import {
    RUNTIME_DRIFT_KIND_LABEL,
    groupRuntimeDriftKeys,
    runtimeEnvironmentKeys,
} from '@/domains/service-config/model'
import { useApplyEnvironmentChanges } from '@/domains/service-runtime/hooks'
import { useServiceEnvironments } from '@/domains/services/hooks'

const repositoryColumns: DataTableColumn<ServiceHistoryDriftItem>[] = [
    {
        id: 'setting',
        header: 'Setting',
        primary: true,
        cell: (item) => (
            <div className="min-w-0">
                <span>{item.setting}</span>
                <p className="text-muted-foreground max-w-[40ch] text-sm md:hidden">
                    {item.note}
                </p>
            </div>
        ),
    },
    {
        id: 'declared',
        header: 'Declared',
        cell: (item) => (
            <span className="font-mono text-sm">{item.declared}</span>
        ),
    },
    {
        id: 'running',
        header: 'Running',
        cell: (item) => (
            <span className="font-mono text-sm">{item.running}</span>
        ),
    },
    {
        id: 'note',
        header: 'Why it differs',
        hideBelow: 'md',
        cell: (item) => (
            <span className="text-muted-foreground text-sm">{item.note}</span>
        ),
    },
    {
        id: 'detected',
        header: 'Detected',
        align: 'end',
        hideBelow: 'sm',
        cell: (item) => <Time value={item.detectedAt} />,
    },
]

const runtimeColumns: DataTableColumn<ServiceRuntimeDriftItem>[] = [
    {
        id: 'setting',
        header: 'Setting',
        primary: true,
        cell: (item) => (
            <div className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm">{item.setting}</span>
                    <Badge>{RUNTIME_DRIFT_KIND_LABEL[item.kind]}</Badge>
                </span>
                <p className="text-muted-foreground max-w-[40ch] text-sm md:hidden">
                    {item.note}
                </p>
            </div>
        ),
    },
    {
        id: 'declared',
        header: 'Declared',
        cell: (item) => (
            <span className="font-mono text-sm">{item.declared}</span>
        ),
    },
    {
        id: 'running',
        header: 'Running',
        cell: (item) => (
            <span className="font-mono text-sm">{item.running}</span>
        ),
    },
    {
        id: 'note',
        header: 'Why it differs',
        hideBelow: 'md',
        cell: (item) => (
            <span className="text-muted-foreground text-sm">{item.note}</span>
        ),
    },
    {
        id: 'detected',
        header: 'Detected',
        align: 'end',
        hideBelow: 'sm',
        cell: (item) => <Time value={item.detectedAt} />,
    },
]

export function DriftTab({ serviceId }: { serviceId: string }) {
    const project = useServiceEnvironments(serviceId)
    const environments = project.data?.environments ?? []
    const [chosen, setChosen] = useState<string | null>(null)
    const environment =
        environments.find((entry) => entry.id === chosen) ?? environments[0]
    const environmentId = environment?.id

    const drift = useDrift(serviceId, environmentId)
    const repository = drift.data?.repository ?? []
    const runtime = drift.data?.runtime
    const keyGroups = groupRuntimeDriftKeys(runtime?.keys)
    const affectedKeys = runtimeEnvironmentKeys(runtime?.items ?? [])
    const apply = useApplyEnvironmentChanges(serviceId)
    const [applying, setApplying] = useState(false)

    const deniedRuntime = drift.data?.denied.includes('runtime') ?? false
    const deniedRepository = drift.data?.denied.includes('repository') ?? false
    const notCheckedRuntime =
        drift.data?.notChecked.includes('runtime') ?? false
    const notCheckedRepository =
        drift.data?.notChecked.includes('repository') ?? false

    // The contract echoes the environment the runtime leg compared; while a new
    // environment loads, that is still the previous one, so name what the rows
    // actually describe rather than what the picker now shows.
    const comparedEnvironment = runtime?.environment?.name ?? environment?.name

    if (drift.isError && !drift.data) {
        return (
            <Panel title="Drift">
                <ReadError
                    what="the drift"
                    onRetry={() => void drift.refetch()}
                />
            </Panel>
        )
    }

    return (
        <div className="space-y-6">
            {environments.length > 0 ? (
                <div className="flex flex-wrap items-center gap-3">
                    {environments.length <= 4 ? (
                        <SegmentedControl
                            aria-label="Environment to compare"
                            size="sm"
                            value={environmentId ?? ''}
                            onValueChange={setChosen}
                            options={environments.map((entry) => ({
                                value: entry.id,
                                label: entry.name,
                            }))}
                        />
                    ) : (
                        <Select
                            aria-label="Environment to compare"
                            className="w-48"
                            value={environmentId}
                            onValueChange={setChosen}
                            options={environments.map((entry) => ({
                                value: entry.id,
                                label: entry.name,
                            }))}
                        />
                    )}
                </div>
            ) : null}

            <Panel
                title="Runtime drift"
                description={
                    comparedEnvironment
                        ? `The running release in ${comparedEnvironment} versus the saved configuration.`
                        : 'The running release versus the saved configuration.'
                }
                meta={
                    runtime && !deniedRuntime
                        ? String(runtime.items.length)
                        : undefined
                }
                actions={
                    affectedKeys.length > 0 ? (
                        <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                                setApplying(true)
                            }}
                        >
                            Apply now
                        </Button>
                    ) : undefined
                }
                footer={
                    runtime?.truncated ? (
                        <p className="text-muted-foreground text-sm">
                            Only the first batch of differences is shown. Keys
                            the runtime does not report are shown as Unknown
                            below, never as unchanged.
                        </p>
                    ) : undefined
                }
            >
                {drift.data && notCheckedRuntime ? (
                    <div className="p-4">
                        <NotChecked
                            sources={['runtime']}
                            onRetry={() => void drift.refetch()}
                        >
                            The running release could not be read, so runtime
                            drift is unknown — not empty.
                        </NotChecked>
                    </div>
                ) : null}
                <DataTable
                    caption="Runtime settings that differ from the saved configuration"
                    rows={runtime?.items ?? []}
                    getRowId={(item) => item.id}
                    columns={runtimeColumns}
                    maxHeight="none"
                    loading={drift.isPending}
                    empty={
                        deniedRuntime ? (
                            <EmptyState
                                title="You may not read the running release"
                                hint="This caller was refused the running release. Ask an administrator for access."
                            />
                        ) : notCheckedRuntime ? (
                            false
                        ) : runtime?.needed === null ? (
                            <EmptyState
                                title="Runtime drift unknown"
                                hint={
                                    runtime.reason ??
                                    'The running release could not be compared with the saved configuration.'
                                }
                            />
                        ) : (
                            <EmptyState
                                title="No runtime drift"
                                hint="The running release has the saved configuration and environment."
                            />
                        )
                    }
                />
            </Panel>

            <Panel
                title="Environment keys: saved vs running"
                description="Keys stored on this service, compared with the sealed release in force. Keys only the running release has are excluded unless the runtime reports them changed — those belong to the environment layer."
                meta={
                    runtime && !deniedRuntime
                        ? String(runtime.keys.length)
                        : undefined
                }
            >
                {runtime?.unknownReason ? (
                    <p className="text-muted-foreground border-border border-b px-4 py-3 text-sm">
                        {runtime.unknownReason}
                    </p>
                ) : null}
                {drift.isPending ? (
                    <div className="p-4">
                        <SkeletonCard lines={4} />
                    </div>
                ) : keyGroups.length === 0 ? (
                    <EmptyState
                        title="No stored environment keys"
                        hint="This service stores no environment keys to compare with the running release."
                    />
                ) : (
                    <div className="divide-border divide-y">
                        {keyGroups.map((group) => (
                            <section key={group.state} className="px-4 py-3">
                                <h3 className="flex items-center gap-2 text-sm font-medium">
                                    {group.label}
                                    <Badge>{String(group.keys.length)}</Badge>
                                </h3>
                                <p className="text-muted-foreground mt-1 text-sm">
                                    {group.hint}
                                </p>
                                <ul className="mt-2 space-y-1">
                                    {group.keys.map((row) => (
                                        <li
                                            key={row.key}
                                            className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5"
                                        >
                                            <span className="font-mono text-sm break-all">
                                                {row.key}
                                            </span>
                                            {row.state === 'unknown' &&
                                            row.reason ? (
                                                <span className="text-muted-foreground text-sm">
                                                    {row.reason}
                                                </span>
                                            ) : null}
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        ))}
                    </div>
                )}
            </Panel>

            <Panel
                title="Repository drift"
                description="The repository's declared configuration versus the running service."
                meta={
                    drift.data && !deniedRepository
                        ? String(repository.length)
                        : undefined
                }
            >
                {drift.data && notCheckedRepository ? (
                    <div className="p-4">
                        <NotChecked
                            sources={['repository']}
                            onRetry={() => void drift.refetch()}
                        >
                            The repository plan could not be read, so drift is
                            unknown — not empty.
                        </NotChecked>
                    </div>
                ) : null}
                <DataTable
                    caption="Settings that differ from the declared configuration"
                    rows={repository}
                    getRowId={(item) => item.id}
                    columns={repositoryColumns}
                    maxHeight="none"
                    loading={drift.isPending}
                    empty={
                        deniedRepository ? (
                            <EmptyState
                                title="You may not read drift"
                                hint="This caller was refused the running state. Ask an administrator for access."
                            />
                        ) : notCheckedRepository ? (
                            false
                        ) : (
                            <EmptyState
                                title="No drift"
                                hint="The running service matches the configuration declared for it."
                            />
                        )
                    }
                />
            </Panel>

            <ConfirmDialog
                open={applying}
                onOpenChange={setApplying}
                title={`Apply ${String(affectedKeys.length)} environment ${affectedKeys.length === 1 ? 'change' : 'changes'}?`}
                consequence={`The release in force in ${comparedEnvironment ?? 'the selected environment'} is redeployed with the saved values. No build runs, and the running service restarts.`}
                confirmLabel="Apply changes"
                destructive={false}
                pending={apply.pending}
                onConfirm={async () => {
                    if (environmentId === undefined) return
                    await apply.mutateAsync(environmentId)
                    setApplying(false)
                }}
            />
        </div>
    )
}
