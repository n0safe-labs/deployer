'use client'

import { Plus, Trash2 } from 'lucide-react'
import { useMemo } from 'react'

import type {
    ServiceBuildOverview,
    ServiceBuildRun,
    ServiceBuildRunStatus,
} from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    Field,
    KeyValueList,
    Panel,
    ReadError,
    Skeleton,
    StatusMark,
    Switch,
    TextInput,
    Textarea,
    Time,
    type DataTableColumn,
    type Tone,
} from '@deployer/ui/dashboard'

import {
    toBuildConfig,
    toSaveInput,
    useSaveServiceBuild,
    useServiceBuildOverview,
    useServiceBuildRuns,
} from '@/domains/service-config/hooks/build-hooks'
import {
    UnsavedBar,
    useDraft,
} from '@/domains/service-config/components/fields'
import {
    hasBuildErrors,
    normalizeBuilder,
    validateBuild,
} from '@/domains/service-config/model'

import { DeploymentRulesPanel } from './deployment-rules-panel'

const RUN_TONE: Record<ServiceBuildRunStatus, { tone: Tone; word: string }> = {
    queued: { tone: 'idle', word: 'Queued' },
    running: { tone: 'motion', word: 'Running' },
    succeeded: { tone: 'live', word: 'Succeeded' },
    failed: { tone: 'fault', word: 'Failed' },
    canceled: { tone: 'idle', word: 'Canceled' },
}

function durationOf(ms: number | null): string {
    if (ms === null) return '—'
    if (ms < 60_000)
        return `${(Math.round(ms / 100) / 10).toLocaleString('en-US')}s`
    const minutes = Math.floor(ms / 60_000)
    const seconds = Math.round((ms % 60_000) / 1000)
    return `${String(minutes)}m ${String(seconds)}s`
}

export function BuildView({ serviceId }: { serviceId: string }) {
    const overview = useServiceBuildOverview(serviceId)

    if (overview.isPending) {
        return (
            <div
                className="space-y-4"
                aria-busy="true"
                aria-label="Loading build settings"
            >
                <Skeleton className="h-40 w-full" />
                <Skeleton className="h-72 w-full" />
            </div>
        )
    }
    if (overview.isError && overview.data === undefined) {
        return (
            <ReadError
                what="the build settings"
                onRetry={() => void overview.refetch()}
            />
        )
    }

    return <BuildForm serviceId={serviceId} overview={overview.data} />
}

function BuildForm({
    serviceId,
    overview,
}: {
    serviceId: string
    overview: ServiceBuildOverview
}) {
    const saved = useMemo(() => toBuildConfig(overview), [overview])
    const { value: build, update, dirty, discard } = useDraft(saved)
    const save = useSaveServiceBuild(serviceId)
    const runs = useServiceBuildRuns(serviceId)
    const { service, triggers } = overview
    const buildErrors = validateBuild(build)
    const buildInvalid = hasBuildErrors(buildErrors)

    const runColumns: DataTableColumn<ServiceBuildRun>[] = [
        {
            id: 'run',
            header: 'Run',
            primary: true,
            cell: (run) => (
                <span className="flex min-w-0 flex-col">
                    <StatusMark {...RUN_TONE[run.status]} />
                    <span className="text-muted-foreground truncate font-mono text-xs">
                        {run.commit === null
                            ? run.id.slice(0, 8)
                            : run.commit.slice(0, 12)}
                    </span>
                </span>
            ),
        },
        {
            id: 'branch',
            header: 'Branch / source',
            hideBelow: 'md',
            cell: (run) => (
                <span className="flex flex-col text-sm">
                    <span>{run.branch ?? 'No branch'}</span>
                    <span className="text-muted-foreground text-xs">
                        {run.source ?? 'Unknown source'}
                    </span>
                </span>
            ),
        },
        {
            id: 'started',
            header: 'Started',
            cell: (run) =>
                run.startedAt === null ? (
                    <span className="text-muted-foreground">Not started</span>
                ) : (
                    <Time value={run.startedAt} />
                ),
        },
        {
            id: 'duration',
            header: 'Duration',
            align: 'end',
            hideBelow: 'sm',
            cell: (run) => (
                <span className="tabular-nums">
                    {durationOf(run.durationMs)}
                </span>
            ),
        },
        {
            id: 'by',
            header: 'Triggered by',
            align: 'end',
            hideBelow: 'lg',
            cell: (run) => (
                <span className="text-muted-foreground text-sm">
                    {run.triggeredBy ?? 'Unknown'}
                </span>
            ),
        },
    ]

    return (
        <>
            <Panel
                title="Builder"
                description="What builds this service and where its source lives."
                padded
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Runner',
                            value: service.builderId,
                            mono: true,
                        },
                        {
                            label: 'Dashboard maps it to',
                            value: normalizeBuilder(service.builderId),
                        },
                        {
                            label: 'Source',
                            value: service.sourceUrl ?? 'No repository',
                            mono: true,
                        },
                        {
                            label: 'Branch',
                            value: service.branch ?? '—',
                            mono: true,
                        },
                        {
                            label: 'Image',
                            value: service.image ?? 'Built from source',
                            mono: true,
                        },
                        {
                            label: 'Port',
                            value:
                                service.port === null
                                    ? '—'
                                    : String(service.port),
                        },
                    ]}
                />
                <p className="text-muted-foreground mt-4 text-sm">
                    Build timeout and build CPU/memory are saved with the build
                    settings and recorded on each build attempt.
                </p>
            </Panel>

            <Panel
                title="Build settings"
                description="Saved on the service and applied on the next build."
                padded
            >
                <div className="space-y-5">
                    <Field
                        label="Root directory"
                        hint="Where the build starts inside the repository. Empty means the repository root."
                    >
                        <TextInput
                            value={build.rootDirectory}
                            placeholder="./"
                            onChange={(event) => {
                                const rootDirectory = event.target.value
                                update((current) => ({
                                    ...current,
                                    rootDirectory,
                                }))
                            }}
                        />
                    </Field>
                    <Field
                        label="Dockerfile"
                        hint="Path to the Dockerfile, relative to the root directory."
                    >
                        <TextInput
                            value={build.dockerfilePath}
                            placeholder="Dockerfile"
                            onChange={(event) => {
                                const dockerfilePath = event.target.value
                                update((current) => ({
                                    ...current,
                                    dockerfilePath,
                                }))
                            }}
                        />
                    </Field>
                    <Field
                        label="Watch paths"
                        hint="One glob per line. Empty watches the whole repository."
                    >
                        <Textarea
                            rows={4}
                            value={build.watchPaths.join('\n')}
                            placeholder={'apps/web/**\npackages/ui/**'}
                            onChange={(event) => {
                                const text = event.target.value
                                update((current) => ({
                                    ...current,
                                    watchPaths: text
                                        .split('\n')
                                        .map((path) => path.trim())
                                        .filter(Boolean),
                                }))
                            }}
                        />
                    </Field>
                    <Field
                        label="Deploy on push"
                        hint="Build and release every push to the tracked branch that matches a watch path."
                    >
                        <Switch
                            checked={build.autoDeploy}
                            onCheckedChange={(autoDeploy) => {
                                update((current) => ({
                                    ...current,
                                    autoDeploy,
                                }))
                            }}
                            label="Deploy on push"
                        />
                    </Field>

                    <div className="grid gap-4 sm:grid-cols-3">
                        <Field
                            label="Build timeout (minutes)"
                            hint="1 to 120 minutes."
                            error={buildErrors.fields.timeoutMinutes}
                        >
                            <TextInput
                                value={String(build.timeoutMinutes)}
                                inputMode="numeric"
                                mono
                                onChange={(event) => {
                                    const next = Number(
                                        event.target.value.trim()
                                    )
                                    update((current) => ({
                                        ...current,
                                        timeoutMinutes: Number.isFinite(next)
                                            ? next
                                            : 0,
                                    }))
                                }}
                            />
                        </Field>
                        <Field
                            label="Build CPU (cores)"
                            hint="Between 0.25 and 16 cores."
                            error={buildErrors.fields.buildCpu}
                        >
                            <TextInput
                                value={String(build.buildCpu)}
                                inputMode="decimal"
                                mono
                                onChange={(event) => {
                                    const next = Number(
                                        event.target.value.trim()
                                    )
                                    update((current) => ({
                                        ...current,
                                        buildCpu: Number.isFinite(next)
                                            ? next
                                            : 0,
                                    }))
                                }}
                            />
                        </Field>
                        <Field
                            label="Build memory (MiB)"
                            hint="At least 256 MiB."
                            error={buildErrors.fields.buildMemory}
                        >
                            <TextInput
                                value={String(build.buildMemoryMiB)}
                                inputMode="numeric"
                                mono
                                onChange={(event) => {
                                    const next = Number(
                                        event.target.value.trim()
                                    )
                                    update((current) => ({
                                        ...current,
                                        buildMemoryMiB: Number.isFinite(next)
                                            ? next
                                            : 0,
                                    }))
                                }}
                            />
                        </Field>
                    </div>

                    <div className="space-y-3">
                        <div className="flex items-center justify-between gap-3">
                            <div>
                                <p className="text-sm font-medium">
                                    Build arguments
                                </p>
                                <p className="text-muted-foreground text-xs">
                                    Passed to the builder. A value is stored as
                                    written.
                                </p>
                            </div>
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                    update((current) => ({
                                        ...current,
                                        buildArgs: [
                                            ...current.buildArgs,
                                            {
                                                id: `arg-${String(Date.now())}`,
                                                key: '',
                                                value: '',
                                                secret: false,
                                            },
                                        ],
                                    }))
                                }}
                            >
                                <Plus aria-hidden className="size-4" />
                                Add argument
                            </Button>
                        </div>
                        {build.buildArgs.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No build arguments.
                            </p>
                        ) : (
                            <div className="space-y-2">
                                {build.buildArgs.map((arg, index) => (
                                    <div
                                        key={arg.id}
                                        className="flex items-start gap-2"
                                    >
                                        <TextInput
                                            aria-label={`Argument ${String(index + 1)} name`}
                                            className="max-w-48 font-mono"
                                            value={arg.key}
                                            placeholder="NODE_ENV"
                                            onChange={(event) => {
                                                const key = event.target.value
                                                update((current) => ({
                                                    ...current,
                                                    buildArgs:
                                                        current.buildArgs.map(
                                                            (entry) =>
                                                                entry.id ===
                                                                arg.id
                                                                    ? {
                                                                          ...entry,
                                                                          key,
                                                                      }
                                                                    : entry
                                                        ),
                                                }))
                                            }}
                                        />
                                        <TextInput
                                            aria-label={`Argument ${String(index + 1)} value`}
                                            className="flex-1 font-mono"
                                            value={arg.value}
                                            placeholder="production"
                                            onChange={(event) => {
                                                const value = event.target.value
                                                update((current) => ({
                                                    ...current,
                                                    buildArgs:
                                                        current.buildArgs.map(
                                                            (entry) =>
                                                                entry.id ===
                                                                arg.id
                                                                    ? {
                                                                          ...entry,
                                                                          value,
                                                                      }
                                                                    : entry
                                                        ),
                                                }))
                                            }}
                                        />
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            aria-label={`Remove argument ${arg.key === '' ? String(index + 1) : arg.key}`}
                                            onClick={() => {
                                                update((current) => ({
                                                    ...current,
                                                    buildArgs:
                                                        current.buildArgs.filter(
                                                            (entry) =>
                                                                entry.id !==
                                                                arg.id
                                                        ),
                                                }))
                                            }}
                                        >
                                            <Trash2
                                                aria-hidden
                                                className="size-4"
                                            />
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                <div className="mt-5 flex justify-end">
                    <Button
                        variant="primary"
                        loading={save.pending}
                        disabled={!dirty || buildInvalid}
                        onClick={() => {
                            save.mutate(toSaveInput(build), {
                                onSuccess: () => {
                                    discard()
                                },
                            })
                        }}
                    >
                        Save build settings
                    </Button>
                </div>
            </Panel>

            <DeploymentRulesPanel
                serviceId={serviceId}
                triggers={triggers}
                notChecked={overview.notChecked.includes('triggers')}
                denied={overview.denied.includes('triggers')}
            />

            <Panel
                title="Build cache"
                description="The runtime seeds a cache from earlier images but exposes no size or clear operation."
            >
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <p className="text-muted-foreground text-sm">
                        Cache size and hit rate are not reported by the runtime.
                    </p>
                    <Button size="sm" variant="secondary" disabled>
                        Clear cache
                    </Button>
                </div>
            </Panel>

            <Panel
                title="Runs"
                description="Build and release runs the runtime recorded for this service."
                meta={
                    runs.data === undefined
                        ? undefined
                        : String(runs.data.runs.length)
                }
            >
                <DataTable
                    caption="Build and release runs"
                    rows={runs.data?.runs ?? []}
                    getRowId={(run) => run.id}
                    columns={runColumns}
                    loading={runs.isPending}
                    error={
                        runs.isError && runs.data === undefined ? (
                            <ReadError
                                what="the build runs"
                                onRetry={() => void runs.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No build yet"
                            hint="A run appears here after the first release triggers a build."
                        />
                    }
                    footer={
                        runs.data?.nextCursor === null ||
                        runs.data?.nextCursor === undefined ? undefined : (
                            <p className="text-muted-foreground px-4 py-3 text-sm">
                                Showing the newest{' '}
                                {String(runs.data.runs.length)} runs.
                            </p>
                        )
                    }
                />
            </Panel>

            <UnsavedBar
                dirty={dirty}
                pending={save.pending}
                saveLabel="Save build settings"
                onSave={() => {
                    if (buildInvalid) return
                    save.mutate(toSaveInput(build), {
                        onSuccess: () => {
                            discard()
                        },
                    })
                }}
                onDiscard={discard}
            />
        </>
    )
}
