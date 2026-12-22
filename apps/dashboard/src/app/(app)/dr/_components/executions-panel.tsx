'use client'

import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    MonoId,
    Panel,
    ReadError,
    Select,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/dr/copy'
import { useFailoverExecutions } from '@/domains/dr/hooks'
import {
    EXECUTION_MODE_FILTERS,
    EXECUTION_STATUS_FILTERS,
    executionListQuery,
    executionRows as toExecutionRows,
    type FailoverModeFilter,
    type FailoverStatusFilter,
} from '@/domains/dr/models/screen-model'
import { isForbiddenError } from '@/lib/errors/http-errors'

export function ExecutionsPanel({
    environmentId,
    mode,
    status,
    onFiltersChange,
    onSelectExecution,
    onCreate,
    canOperate,
}: {
    readonly environmentId: string
    readonly mode: FailoverModeFilter
    readonly status: FailoverStatusFilter
    readonly onFiltersChange: (patch: {
        environmentId?: string
        mode?: FailoverModeFilter
        status?: FailoverStatusFilter
    }) => void
    readonly onSelectExecution: (executionId: string) => void
    readonly onCreate: () => void
    readonly canOperate: boolean
}) {
    const query = useFailoverExecutions(
        executionListQuery({ environmentId, mode, status })
    )
    const rows = toExecutionRows(query.data ?? [], { now: Date.now() })
    const denied = query.data === undefined && isForbiddenError(query.error)
    const failed = query.data === undefined && query.isError && !denied
    const stale = query.isError && query.data !== undefined
    const filtered =
        environmentId.trim() !== '' || mode !== 'all' || status !== 'all'

    const modeOptions = EXECUTION_MODE_FILTERS.map((value) => ({
        value,
        label: copy.filters.modes[value],
    }))
    const statusOptions = EXECUTION_STATUS_FILTERS.map((value) => ({
        value,
        label: copy.filters.executionStatuses[value],
    }))

    return (
        <Panel
            title={copy.executions.title}
            meta={
                query.data === undefined
                    ? undefined
                    : copy.executions.count(query.data.length)
            }
            description={copy.executions.description}
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={query.isFetching}
                    onClick={() => {
                        void query.refetch()
                    }}
                >
                    {copy.executions.refresh}
                </Button>
            }
        >
            <div className="border-border flex flex-wrap items-center gap-2 border-b p-3">
                <Select
                    value={mode}
                    onValueChange={(value) => {
                        if (
                            (
                                EXECUTION_MODE_FILTERS as readonly string[]
                            ).includes(value)
                        ) {
                            onFiltersChange({
                                mode: value as FailoverModeFilter,
                            })
                        }
                    }}
                    options={modeOptions}
                    aria-label={copy.executions.filters.modeLabel}
                    className="h-8 w-auto"
                />
                <Select
                    value={status}
                    onValueChange={(value) => {
                        if (
                            (
                                EXECUTION_STATUS_FILTERS as readonly string[]
                            ).includes(value)
                        ) {
                            onFiltersChange({
                                status: value as FailoverStatusFilter,
                            })
                        }
                    }}
                    options={statusOptions}
                    aria-label={copy.executions.filters.statusLabel}
                    className="h-8 w-auto"
                />
                <TextInput
                    value={environmentId}
                    onChange={(event) => {
                        onFiltersChange({
                            environmentId: event.target.value,
                        })
                    }}
                    placeholder={copy.executions.filters.environmentPlaceholder}
                    aria-label={copy.executions.filters.environmentLabel}
                    className="h-8 w-56"
                    autoComplete="off"
                />
                {filtered ? (
                    <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                            onFiltersChange({
                                environmentId: '',
                                mode: 'all',
                                status: 'all',
                            })
                        }}
                    >
                        {copy.executions.filters.clear}
                    </Button>
                ) : null}
            </div>
            {stale ? (
                <div className="p-4">
                    <InlineAlert tone="warn" title={copy.page.staleTitle}>
                        {copy.page.staleMessage}
                    </InlineAlert>
                </div>
            ) : null}
            <DataTable
                caption={copy.executions.caption}
                rows={rows}
                getRowId={(row) => row.execution.id}
                maxHeight="none"
                minWidth={960}
                pending={query.isFetching}
                skeletonRows={5}
                error={
                    denied ? (
                        <InlineAlert title={copy.page.deniedTitle}>
                            {copy.page.deniedMessage(copy.executions.readWhat)}
                        </InlineAlert>
                    ) : failed ? (
                        <ReadError
                            what={copy.executions.readWhat}
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={copy.executions.emptyTitle}
                        hint={copy.executions.emptyHint}
                        action={
                            canOperate ? (
                                <Button onClick={onCreate}>
                                    {copy.executions.createButton}
                                </Button>
                            ) : undefined
                        }
                    />
                }
                columns={[
                    {
                        id: 'route',
                        header: copy.executions.columns.route,
                        primary: true,
                        cell: (row) => (
                            <Button
                                variant="quiet"
                                size="sm"
                                aria-label={copy.executions.openDetailLabel(
                                    row.view.title
                                )}
                                onClick={() => {
                                    onSelectExecution(row.execution.id)
                                }}
                            >
                                {row.view.title}
                            </Button>
                        ),
                    },
                    {
                        id: 'status',
                        header: copy.executions.columns.status,
                        cell: (row) => (
                            <div className="space-y-0.5">
                                <StatusMark
                                    tone={row.view.tone}
                                    word={row.view.statusLabel}
                                />
                                {row.view.refusal === null ? null : (
                                    <span className="text-fault block font-mono text-xs">
                                        {row.view.refusal.code}
                                    </span>
                                )}
                                {row.view.stale &&
                                row.view.staleLabel !== null ? (
                                    <span className="text-muted-foreground block max-w-64 text-xs">
                                        {row.view.staleLabel}
                                    </span>
                                ) : null}
                            </div>
                        ),
                    },
                    {
                        id: 'mode',
                        header: copy.executions.columns.mode,
                        cell: (row) => (
                            <span className="inline-flex items-center gap-2">
                                {row.view.modeLabel}
                                {row.view.simulation ? (
                                    <span className="text-muted-foreground text-xs">
                                        {copy.executions.simulationWord}
                                    </span>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'steps',
                        header: copy.executions.columns.steps,
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (row) => String(row.view.steps.length),
                    },
                    {
                        id: 'environment',
                        header: copy.executions.columns.environment,
                        hideBelow: 'lg',
                        cell: (row) =>
                            row.execution.environmentId === null ? (
                                <span className="text-muted-foreground">
                                    {copy.common.placeholder}
                                </span>
                            ) : (
                                <MonoId
                                    value={row.execution.environmentId}
                                    short
                                    label={copy.executions.columns.environment}
                                />
                            ),
                    },
                    {
                        id: 'updated',
                        header: copy.executions.columns.updated,
                        hideBelow: 'md',
                        cell: (row) => <Time value={row.execution.updatedAt} />,
                    },
                ]}
            />
        </Panel>
    )
}
