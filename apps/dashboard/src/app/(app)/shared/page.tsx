'use client'

import { useMemo } from 'react'

import {
    Badge,
    Breadcrumbs,
    Button,
    DataTable,
    EmptyState,
    PageFrame,
    PageHeader,
    ReadError,
    SearchInput,
    StatusMark,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    matchesSharedQuery,
    SHARED_EXPOSURE_WORD,
    sharedPortRows,
    sortSharedPorts,
    type SharedPortRow,
} from '@/domains/tree/network/shared-ports'
import { useTree } from '@/domains/tree/core/store'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import {
    Infrastructure,
    Services,
    ServicesServiceId,
    ServicesServiceIdPorts,
} from '@/routes'

import { DetailSheet } from './_components/detail-sheet'
import { GroupValue } from './_components/group-value'

const DEFAULT_SORT = { id: 'service', direction: 'asc' } as const

const LIST = {
    q: param.string(),
    sort: param.sort(DEFAULT_SORT),
    open: param.string(),
}

/** Every port whose exposure reaches outside its own service, with the bindings that consume it. */
export default function SharedServicesPage() {
    const { state: view, set, reset } = useUrlState(LIST)
    const { state, restored, isError, refetch } = useTree()
    const failed = isError && !restored
    const rows = useMemo(() => sharedPortRows(state), [state])
    const sort = view.sort ?? DEFAULT_SORT
    const filtered = useMemo(
        () =>
            sortSharedPorts(
                rows.filter((row) => matchesSharedQuery(row, view.q)),
                sort
            ),
        [rows, view.q, sort]
    )
    const opened = rows.find((row) => row.id === view.open)
    const emptyService =
        state.services.find((service) =>
            state.ports.some((port) => port.serviceId === service.id)
        ) ?? state.services[0]

    const columns: DataTableColumn<SharedPortRow>[] = [
        {
            id: 'service',
            header: 'Service',
            primary: true,
            sortable: true,
            cell: (row) => (
                <button
                    type="button"
                    className="text-left font-medium hover:underline"
                    onClick={() => {
                        set({ open: row.id })
                    }}
                >
                    {row.serviceName}
                    <span className="text-muted-foreground block font-mono text-xs font-normal break-all">
                        {row.servicePath || row.serviceId}
                    </span>
                </button>
            ),
        },
        {
            id: 'owner',
            header: 'Owner group',
            sortable: true,
            hideBelow: 'sm',
            cell: (row) => <GroupValue group={row.ownerGroup} />,
        },
        {
            id: 'exposure',
            header: 'Exposure',
            sortable: true,
            hideBelow: 'md',
            cell: (row) => (
                <span className="flex flex-col gap-1">
                    <Badge>{SHARED_EXPOSURE_WORD[row.exposure]}</Badge>
                    {row.exposure === 'ancestor' ? (
                        <GroupValue group={row.exposureGroup} />
                    ) : null}
                </span>
            ),
        },
        {
            id: 'port',
            header: 'Port',
            sortable: true,
            cell: (row) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-mono text-sm">{row.portName}</span>
                    <span className="text-muted-foreground text-xs">
                        {row.protocol} {String(row.number)}
                    </span>
                </span>
            ),
        },
        {
            id: 'confirmed',
            header: 'Confirmed',
            sortable: true,
            hideBelow: 'lg',
            cell: (row) => (
                <StatusMark
                    tone={row.confirmed ? 'live' : 'idle'}
                    word={row.confirmed ? 'Confirmed' : 'Suggested'}
                />
            ),
        },
        {
            id: 'consumers',
            header: 'Consumers',
            sortable: true,
            cell: (row) =>
                row.consumers.length === 0 ? (
                    <span className="text-muted-foreground">No binding</span>
                ) : (
                    <span className="flex flex-col gap-1">
                        {row.consumers.map((consumer) => (
                            <span
                                key={consumer.id}
                                className="flex flex-wrap items-baseline gap-x-1.5"
                            >
                                <span className="font-medium">
                                    {consumer.serviceName}
                                </span>
                                <span className="text-muted-foreground text-xs">
                                    as {consumer.alias}
                                </span>
                                {consumer.envVar === null ? null : (
                                    <span className="font-mono text-xs">
                                        {consumer.envVar}
                                    </span>
                                )}
                            </span>
                        ))}
                    </span>
                ),
        },
    ]

    const rowActions = (row: SharedPortRow): ActionMenuItem[] => [
        {
            label: 'Open details',
            onSelect: () => {
                set({ open: row.id })
            },
        },
        {
            label: 'Open service',
            href: ServicesServiceId({ serviceId: row.serviceId }),
        },
        {
            label: "Manage on the service's Ports tab",
            href: ServicesServiceIdPorts({ serviceId: row.serviceId }),
        },
    ]

    const empty =
        rows.length === 0 ? (
            <EmptyState
                title="No shared port yet"
                hint="A service becomes shared when one of its ports is set to reach beyond the service itself: its group, an ancestor group, or the public internet. Open a service's Ports tab to change a port's exposure."
                action={
                    emptyService === undefined ? (
                        <Button variant="primary" asChild>
                            <AppLink href={Services()}>Open Services</AppLink>
                        </Button>
                    ) : (
                        <Button variant="primary" asChild>
                            <AppLink
                                href={ServicesServiceIdPorts({
                                    serviceId: emptyService.id,
                                })}
                            >
                                Open {emptyService.name}’s Ports tab
                            </AppLink>
                        </Button>
                    )
                }
            />
        ) : (
            <EmptyState
                title="No shared port matches"
                hint="Check the spelling, or clear the search."
                action={<Button onClick={reset}>Clear search</Button>}
            />
        )

    return (
        <PageFrame>
            <PageHeader
                title="Shared services"
                description="Ports whose reach goes beyond their own service: their group, an ancestor group, or the public internet. Consumers are the bindings that point at them."
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[
                            {
                                label: 'Infrastructure',
                                href: Infrastructure(),
                            },
                            { label: 'Shared services' },
                        ]}
                    />
                }
            />

            <DataTable
                caption="Shared ports"
                rows={filtered}
                getRowId={(row) => row.id}
                columns={columns}
                sort={sort}
                onSortChange={(next) => {
                    set({ sort: next })
                }}
                loading={!restored && !isError}
                error={
                    failed ? (
                        <ReadError
                            what="the service tree"
                            onRetry={() => void refetch()}
                        />
                    ) : undefined
                }
                toolbar={
                    <SearchInput
                        className="max-w-sm"
                        aria-label="Search shared ports"
                        placeholder="Search by service, owner group or consumer"
                        value={view.q}
                        onValueChange={(q) => {
                            set({ q })
                        }}
                        debounceMs={200}
                    />
                }
                empty={empty}
                rowActions={rowActions}
                rowActionsLabel={(row) =>
                    `Actions for ${row.serviceName} ${row.portName}`
                }
                link={AppLink}
                maxHeight="none"
            />

            {opened === undefined ? null : (
                <DetailSheet
                    key={opened.id}
                    row={opened}
                    onClose={() => {
                        set({ open: '' })
                    }}
                />
            )}
        </PageFrame>
    )
}
