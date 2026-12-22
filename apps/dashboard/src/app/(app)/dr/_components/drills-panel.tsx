'use client'

import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/dr/copy'
import { useFailoverDrills } from '@/domains/dr/hooks'
import {
    DRILL_STATUS_FILTERS,
    drillListQuery,
    drillRows as toDrillRows,
    type FailoverDrillStatusFilter,
} from '@/domains/dr/models/screen-model'
import { isForbiddenError } from '@/lib/errors/http-errors'

export function DrillsPanel({
    environmentId,
    status,
    onFiltersChange,
    onSelectDrill,
    onCreate,
    canOperate,
}: {
    readonly environmentId: string
    readonly status: FailoverDrillStatusFilter
    readonly onFiltersChange: (patch: {
        environmentId?: string
        status?: FailoverDrillStatusFilter
    }) => void
    readonly onSelectDrill: (drillId: string) => void
    readonly onCreate: () => void
    readonly canOperate: boolean
}) {
    const query = useFailoverDrills(drillListQuery({ environmentId, status }))
    const rows = toDrillRows(query.data ?? [], { now: Date.now() })
    const denied = query.data === undefined && isForbiddenError(query.error)
    const failed = query.data === undefined && query.isError && !denied
    const stale = query.isError && query.data !== undefined
    const filtered = environmentId.trim() !== '' || status !== 'all'

    const statusOptions = DRILL_STATUS_FILTERS.map((value) => ({
        value,
        label: copy.filters.drillStatuses[value],
    }))

    return (
        <Panel
            title={copy.drills.title}
            meta={
                query.data === undefined
                    ? undefined
                    : copy.drills.count(query.data.length)
            }
            description={copy.drills.description}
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
                        {copy.drills.refresh}
                    </Button>
                    {canOperate ? (
                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={onCreate}
                        >
                            {copy.drills.createButton}
                        </Button>
                    ) : null}
                </>
            }
        >
            <div className="border-border flex flex-wrap items-center gap-2 border-b p-3">
                <Select
                    value={status}
                    onValueChange={(value) => {
                        if (
                            (
                                DRILL_STATUS_FILTERS as readonly string[]
                            ).includes(value)
                        ) {
                            onFiltersChange({
                                status: value as FailoverDrillStatusFilter,
                            })
                        }
                    }}
                    options={statusOptions}
                    aria-label={copy.drills.filters.statusLabel}
                    className="h-8 w-auto"
                />
                <TextInput
                    value={environmentId}
                    onChange={(event) => {
                        onFiltersChange({ environmentId: event.target.value })
                    }}
                    placeholder={copy.drills.filters.environmentPlaceholder}
                    aria-label={copy.drills.filters.environmentLabel}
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
                                status: 'all',
                            })
                        }}
                    >
                        {copy.drills.filters.clear}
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
                caption={copy.drills.caption}
                rows={rows}
                getRowId={(row) => row.drill.id}
                maxHeight="none"
                minWidth={960}
                pending={query.isFetching}
                skeletonRows={5}
                error={
                    denied ? (
                        <InlineAlert title={copy.page.deniedTitle}>
                            {copy.page.deniedMessage(copy.drills.readWhat)}
                        </InlineAlert>
                    ) : failed ? (
                        <ReadError
                            what={copy.drills.readWhat}
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={copy.drills.emptyTitle}
                        hint={copy.drills.emptyHint}
                        action={
                            canOperate ? (
                                <Button onClick={onCreate}>
                                    {copy.drills.createButton}
                                </Button>
                            ) : undefined
                        }
                    />
                }
                columns={[
                    {
                        id: 'route',
                        header: copy.drills.columns.route,
                        primary: true,
                        cell: (row) => (
                            <Button
                                variant="quiet"
                                size="sm"
                                aria-label={copy.drills.openDetailLabel(
                                    row.view.title
                                )}
                                onClick={() => {
                                    onSelectDrill(row.drill.id)
                                }}
                            >
                                {row.view.title}
                            </Button>
                        ),
                    },
                    {
                        id: 'scenario',
                        header: copy.drills.columns.scenario,
                        cell: (row) => row.view.scenario,
                    },
                    {
                        id: 'status',
                        header: copy.drills.columns.status,
                        cell: (row) => (
                            <StatusMark
                                tone={row.view.tone}
                                word={row.view.statusLabel}
                            />
                        ),
                    },
                    {
                        id: 'simulation',
                        header: copy.drills.columns.simulation,
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="text-muted-foreground text-xs">
                                {row.view.simulationLabel}
                            </span>
                        ),
                    },
                    {
                        id: 'checklist',
                        header: copy.drills.columns.checklist,
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (row) => String(row.view.checklist.length),
                    },
                    {
                        id: 'updated',
                        header: copy.drills.columns.updated,
                        hideBelow: 'md',
                        cell: (row) => <Time value={row.drill.updatedAt} />,
                    },
                ]}
            />
        </Panel>
    )
}
