'use client'

import { Pencil } from 'lucide-react'
import { useState } from 'react'

import type {
    MeteringGroupRow,
    MeteringQuotaRow,
    UsageRange,
} from '@deployer/bff-contracts'
import {
    PROJECT_PLAN_CATALOG,
    type ProjectPlanId,
} from '@deployer/contracts-entities'
import {
    Bytes,
    Button,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    Missing,
    Num,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SegmentedControl,
    Select,
    TextInput,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useMetering, useUpdateMeteringQuota } from '@/domains/metering/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { isNotFound } from '@/lib/errors/http-errors'
import { Settings, SettingsUsageBilling } from '@/routes'

const RANGES: readonly { value: UsageRange; label: string }[] = [
    { value: '7d', label: '7 days' },
    { value: '30d', label: '30 days' },
    { value: '90d', label: '90 days' },
]

const GIB = 1024 ** 3

function figure(value: number | null, format: 'num' | 'bytes' = 'num') {
    if (value === null) {
        return <span className="text-muted-foreground">Not reported</span>
    }
    return format === 'bytes' ? <Bytes value={value} /> : <Num value={value} />
}

interface Draft {
    projectId: string
    projectName: string
    planId: ProjectPlanId
    maxCpuLimit: string
    maxMemoryLimit: string
    maxReplicasPerService: string
    maxServicesPerProject: string
    maxStorageGib: string
}

function toDraft(row: MeteringQuotaRow): Draft {
    return {
        projectId: row.projectId,
        projectName: row.projectName,
        planId: row.planId,
        maxCpuLimit: row.maxCpuLimit ?? '',
        maxMemoryLimit: row.maxMemoryLimit ?? '',
        maxReplicasPerService:
            row.maxReplicasPerService === null
                ? ''
                : String(row.maxReplicasPerService),
        maxServicesPerProject: String(row.maxServicesPerProject),
        maxStorageGib:
            row.maxStorageBytes === null
                ? ''
                : String(Math.round((row.maxStorageBytes / GIB) * 100) / 100),
    }
}

function optionalText(value: string): string | null {
    return value.trim() === '' ? null : value.trim()
}

function optionalInteger(value: string): number | null {
    if (value.trim() === '') return null
    const parsed = Number(value)
    return Number.isInteger(parsed) ? parsed : null
}

export default function MeteringPage() {
    const [range, setRange] = useState<UsageRange>('30d')
    const query = useMetering(range)
    const update = useUpdateMeteringQuota()
    const [draft, setDraft] = useState<Draft | null>(null)

    const data = query.data
    const groups = data?.groups ?? []
    const quotas = data?.quotas ?? []

    const groupColumns: DataTableColumn<MeteringGroupRow>[] = [
        {
            id: 'service',
            header: 'Service',
            primary: true,
            cell: (row) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-medium">
                        {row.serviceName ?? row.serviceId}
                    </span>
                    <span className="text-muted-foreground text-xs">
                        {row.projectName ?? row.projectId} · {row.environment}
                    </span>
                </span>
            ),
        },
        {
            id: 'cpu',
            header: 'CPU hours',
            align: 'end',
            cell: (row) => figure(row.cpuHours),
        },
        {
            id: 'memory',
            header: 'Memory GiB-hours',
            align: 'end',
            cell: (row) => figure(row.memoryGibHours),
        },
        {
            id: 'egress',
            header: 'Egress',
            align: 'end',
            cell: (row) => figure(row.egressBytes, 'bytes'),
        },
        {
            id: 'storage',
            header: 'Storage',
            align: 'end',
            cell: (row) => figure(row.storageBytes, 'bytes'),
        },
        {
            id: 'replicas',
            header: 'Replicas',
            align: 'end',
            cell: (row) => figure(row.runningReplicas),
        },
        {
            id: 'releases',
            header: 'Deployments',
            align: 'end',
            cell: (row) => figure(row.releases),
        },
    ]

    const quotaColumns: DataTableColumn<MeteringQuotaRow>[] = [
        {
            id: 'project',
            header: 'Project',
            primary: true,
            cell: (row) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{row.projectName}</span>
                    <span className="text-muted-foreground text-xs">
                        <Num value={row.currentServices} /> of{' '}
                        <Num value={row.maxServicesPerProject} /> services
                    </span>
                </span>
            ),
        },
        {
            id: 'plan',
            header: 'Plan',
            cell: (row) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{row.planName}</span>
                    <span className="text-muted-foreground text-xs">
                        {row.planId}
                    </span>
                </span>
            ),
        },
        {
            id: 'capacity',
            header: 'Usage / entitlement',
            cell: (row) => (
                <span className="flex flex-col gap-0.5 text-sm">
                    <span>
                        <Num value={row.usage.seats} /> /{' '}
                        <Num value={row.entitlements.seats} /> seats
                    </span>
                    <span>
                        <Num value={row.usage.projects} /> /{' '}
                        <Num value={row.entitlements.projects} /> projects
                    </span>
                    <span>
                        <Num value={row.usage.services} /> /{' '}
                        <Num value={row.entitlements.services} /> services
                    </span>
                    <span>
                        <Num value={row.usage.liveDeployments} /> /{' '}
                        <Num value={row.entitlements.concurrency} /> live
                    </span>
                    <span>
                        <Num value={row.usage.deploymentsThisMonth} /> /{' '}
                        <Num value={row.entitlements.deploysPerMonth} /> deploys
                        this month
                    </span>
                    <span>
                        {figure(row.usage.storageBytes, 'bytes')} /{' '}
                        <Bytes value={row.entitlements.storageBytes} />
                    </span>
                </span>
            ),
        },
        {
            id: 'cpu',
            header: 'CPU cap',
            cell: (row) =>
                row.maxCpuLimit ?? (
                    <span className="text-muted-foreground">Default only</span>
                ),
        },
        {
            id: 'memory',
            header: 'Memory cap',
            cell: (row) =>
                row.maxMemoryLimit ?? (
                    <span className="text-muted-foreground">Default only</span>
                ),
        },
        {
            id: 'replicas',
            header: 'Replicas',
            align: 'end',
            cell: (row) =>
                row.maxReplicasPerService === null ? (
                    <span className="text-muted-foreground">Env only</span>
                ) : (
                    <Num value={row.maxReplicasPerService} />
                ),
        },
        {
            id: 'storage',
            header: 'Storage cap',
            align: 'end',
            cell: (row) =>
                row.maxStorageBytes === null ? (
                    <span className="text-muted-foreground">Plan only</span>
                ) : (
                    <Bytes value={row.maxStorageBytes} />
                ),
        },
        {
            id: 'usage',
            header: 'Used this window',
            align: 'end',
            cell: (row) => (
                <span className="flex flex-col items-end gap-0.5 text-sm">
                    <span>{figure(row.cpuHours)} h CPU</span>
                    <span>{figure(row.storageBytes, 'bytes')}</span>
                    <span>{figure(row.releases)} deployments</span>
                </span>
            ),
        },
        {
            id: 'edit',
            header: '',
            align: 'end',
            cell: (row) => (
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                        setDraft(toDraft(row))
                    }}
                >
                    <Pencil aria-hidden />
                    Edit
                </Button>
            ),
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Metering & quotas"
                description="What the runtime actually consumed, and the per-project limits the deploy and scale paths enforce. A missing measurement is shown as “Not reported”, never as zero."
                actions={
                    <SegmentedControl
                        aria-label="Window"
                        value={range}
                        onValueChange={(value) => {
                            setRange(value as UsageRange)
                        }}
                        options={RANGES.map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                        }))}
                    />
                }
            />

            <Panel title="Cost is derived, not metered" padded>
                <p>
                    Cost is derived from the stored rollups and the active price
                    sheet, under{' '}
                    <AppLink
                        href={SettingsUsageBilling()}
                        className="text-primary underline-offset-2 hover:underline"
                    >
                        Billing
                    </AppLink>
                    . Storage cost is not rated because metering stores a
                    maximum byte count, not byte-seconds.
                </p>
            </Panel>

            {query.isError && data === undefined ? (
                isNotFound(query.error) ? (
                    <Missing
                        what="metering"
                        hint="The API answered that this window has no metering to read."
                        action={{
                            label: 'Back to settings',
                            href: Settings(),
                        }}
                    />
                ) : (
                    <ReadError
                        what="metering"
                        onRetry={() => void query.refetch()}
                    />
                )
            ) : data === undefined ? (
                <Panel padded>
                    <p className="text-muted-foreground text-sm">
                        Reading metering…
                    </p>
                </Panel>
            ) : (
                <>
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
                        <Panel title="CPU" padded>
                            <p className="text-2xl font-semibold">
                                {figure(data.figures.cpuHours)} h
                            </p>
                        </Panel>
                        <Panel title="Memory" padded>
                            <p className="text-2xl font-semibold">
                                {figure(data.figures.memoryGibHours)} GiB·h
                            </p>
                        </Panel>
                        <Panel title="Egress" padded>
                            <p className="text-2xl font-semibold">
                                {figure(data.figures.egressBytes, 'bytes')}
                            </p>
                        </Panel>
                        <Panel title="Storage" padded>
                            <p className="text-2xl font-semibold">
                                {figure(data.figures.storageBytes, 'bytes')}
                            </p>
                        </Panel>
                        <Panel title="Running replicas" padded>
                            <p className="text-2xl font-semibold">
                                {figure(data.figures.runningReplicas)}
                            </p>
                        </Panel>
                        <Panel title="Registry reclaimed" padded>
                            <p className="text-2xl font-semibold">
                                {figure(data.figures.reclaimedBytes, 'bytes')}
                            </p>
                        </Panel>
                    </div>

                    <Panel
                        title="Consumption by service"
                        description={`${data.resolution === 'hour' ? 'Hourly' : 'Daily'} buckets for the selected window.`}
                    >
                        {groups.length === 0 ? (
                            <EmptyState
                                title="Not reported"
                                hint="The runtime has no samples for this window yet."
                            />
                        ) : (
                            <DataTable
                                caption="Metered consumption"
                                rows={groups}
                                getRowId={(row) =>
                                    `${row.serviceId}:${row.environment}`
                                }
                                columns={groupColumns}
                            />
                        )}
                    </Panel>

                    <Panel
                        title="Project quotas"
                        description="Each project's plan entitlement and explicit caps. CPU and memory caps are per service; storage is the project's measured total. The service-count quota is the project service's existing one."
                    >
                        {quotas.length === 0 ? (
                            <EmptyState
                                title="No projects"
                                hint="Create a project before setting quotas."
                            />
                        ) : (
                            <DataTable
                                caption="Project quotas"
                                rows={quotas}
                                getRowId={(row) => row.projectId}
                                columns={quotaColumns}
                            />
                        )}
                    </Panel>
                </>
            )}

            <FormSheet
                open={draft !== null}
                onOpenChange={(open) => {
                    if (!open) setDraft(null)
                }}
                title={
                    draft === null
                        ? 'Project quota'
                        : `Quota for ${draft.projectName}`
                }
                description="A blank cap means no extra limit; the project's existing defaults and environment rules still apply."
                submitLabel="Save quota"
                pending={update.pending}
                onSubmit={() => {
                    if (draft === null) return
                    const services = Number(draft.maxServicesPerProject)
                    const maxReplicas = optionalInteger(
                        draft.maxReplicasPerService
                    )
                    if (
                        !Number.isInteger(services) ||
                        (maxReplicas !== null &&
                            (!Number.isInteger(maxReplicas) || maxReplicas < 1))
                    ) {
                        return
                    }
                    const maxStorageBytes =
                        draft.maxStorageGib.trim() === ''
                            ? null
                            : Math.round(Number(draft.maxStorageGib) * GIB)
                    update.mutate(
                        {
                            projectId: draft.projectId,
                            planId: draft.planId,
                            maxCpuLimit: optionalText(draft.maxCpuLimit),
                            maxMemoryLimit: optionalText(draft.maxMemoryLimit),
                            maxReplicasPerService: maxReplicas,
                            maxServicesPerProject: services,
                            maxStorageBytes,
                        },
                        {
                            onSuccess: () => {
                                setDraft(null)
                            },
                        }
                    )
                }}
            >
                {draft === null ? null : (
                    <>
                        <Field
                            label="Plan"
                            hint="A plan is the capacity ceiling for the project. Changing it is a platform-admin action."
                        >
                            <Select
                                value={draft.planId}
                                onValueChange={(value) => {
                                    setDraft({
                                        ...draft,
                                        planId: value as ProjectPlanId,
                                    })
                                }}
                                options={PROJECT_PLAN_CATALOG.map((plan) => ({
                                    value: plan.id,
                                    label: plan.name,
                                }))}
                            />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label="CPU cap per service"
                                hint="For example 1 or 500m. Blank keeps the default only."
                            >
                                <TextInput
                                    mono
                                    value={draft.maxCpuLimit}
                                    onChange={(event) => {
                                        setDraft({
                                            ...draft,
                                            maxCpuLimit: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field
                                label="Memory cap per service"
                                hint="For example 1GiB or 512MB."
                            >
                                <TextInput
                                    mono
                                    value={draft.maxMemoryLimit}
                                    onChange={(event) => {
                                        setDraft({
                                            ...draft,
                                            maxMemoryLimit: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label="Replicas per service"
                                hint="The environment's own range is still enforced."
                            >
                                <TextInput
                                    mono
                                    value={draft.maxReplicasPerService}
                                    onChange={(event) => {
                                        setDraft({
                                            ...draft,
                                            maxReplicasPerService:
                                                event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field
                                label="Maximum services"
                                hint="1–100; this is the existing service-count quota."
                            >
                                <TextInput
                                    mono
                                    value={draft.maxServicesPerProject}
                                    onChange={(event) => {
                                        setDraft({
                                            ...draft,
                                            maxServicesPerProject:
                                                event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                        </div>
                        <Field
                            label="Storage cap for the project"
                            hint="Measured labelled volume bytes, in GiB. Blank keeps the plan's storage entitlement."
                        >
                            <TextInput
                                mono
                                value={draft.maxStorageGib}
                                onChange={(event) => {
                                    setDraft({
                                        ...draft,
                                        maxStorageGib: event.target.value,
                                    })
                                }}
                            />
                        </Field>
                    </>
                )}
            </FormSheet>
        </PageFrame>
    )
}
