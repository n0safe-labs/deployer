'use client'

import { useMemo, useState } from 'react'

import { useProjectGroups } from '@/domains/tree/use-project-groups'
import { ExposureLabel, PortChip } from '@/domains/topology/components/atoms'
import { consumerProjects, crossingConsumers, type SharedService } from '@/domains/topology/shared'
import { useBindSharedToProjects, useSharedServices } from '@/domains/topology/shared-store'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Badge,
    Breadcrumbs,
    Button,
    DataTable,
    EmptyState,
    NotChecked,
    PageFrame,
    PageHeader,
    SearchInput,
    StatusMark,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { DetailSheet } from './_components/detail-sheet'
import { GrantSheet } from './_components/grant-sheet'
import { ShareSheet } from './_components/share-sheet'

const LIST = { q: param.string(), open: param.string() }

const STATUS = {
    live: { tone: 'live', word: 'Running' },
    idle: { tone: 'idle', word: 'Stopped' },
    fault: { tone: 'fault', word: 'Failing' },
} as const

export default function SharedServicesPage() {
    const { state, set, reset } = useUrlState(LIST)
    const all = useSharedServices()
    const projectGroups = useProjectGroups()
    const projectRows = useMemo(
        () => projectGroups.items.map((project) => ({ id: project.id, name: project.name })),
        [projectGroups.items]
    )
    useBindSharedToProjects(projectRows)

    const [sharing, setSharing] = useState(false)
    const [granting, setGranting] = useState<string | null>(null)

    const needle = state.q.trim().toLowerCase()
    const rows = all.filter(
        (service) =>
            needle === '' ||
            service.name.toLowerCase().includes(needle) ||
            service.ownerName.toLowerCase().includes(needle) ||
            service.consumers.some((consumer) => consumer.projectName.toLowerCase().includes(needle))
    )
    const opened = all.find((service) => service.id === state.open)
    const grantTarget = all.find((service) => service.id === granting)
    const projectsUnread = false

    const columns: DataTableColumn<SharedService>[] = [
        {
            id: 'name',
            header: 'Service',
            primary: true,
            cell: (service) => (
                <button
                    type="button"
                    className="text-left font-medium hover:underline"
                    onClick={() => {
                        set({ open: service.id })
                    }}
                >
                    {service.name}
                </button>
            ),
        },
        { id: 'owner', header: 'Owner project', hideBelow: 'sm', cell: (service) => service.ownerName },
        {
            id: 'status',
            header: 'Status',
            cell: (service) => <StatusMark {...STATUS[service.status]} />,
        },
        {
            id: 'ports',
            header: 'Ports',
            hideBelow: 'md',
            cell: (service) => (
                <span className="flex flex-wrap gap-1.5">
                    {service.ports.map((port) => (
                        <PortChip key={`${String(port.number)}/${port.protocol}`} port={port} />
                    ))}
                </span>
            ),
        },
        { id: 'exposure', header: 'Reaches', hideBelow: 'lg', cell: (service) => <ExposureLabel exposure={service.exposure} /> },
        {
            id: 'consumers',
            header: 'Consumers',
            align: 'end',
            cell: (service) => {
                const crossing = crossingConsumers(service).length
                return (
                    <span className="inline-flex items-center gap-2">
                        {crossing > 0 ? <Badge>Crossing environments</Badge> : null}
                        <span title={consumerProjects(service).join(', ')}>
                            {service.consumers.length} in {consumerProjects(service).length}{' '}
                            {consumerProjects(service).length === 1 ? 'project' : 'projects'}
                        </span>
                    </span>
                )
            },
        },
        { id: 'grants', header: 'Grants', align: 'end', hideBelow: 'md', cell: (service) => String(service.grants.length) },
    ]

    const rowActions = (service: SharedService): ActionMenuItem[] => [
        {
            label: 'Open details',
            onSelect: () => {
                set({ open: service.id })
            },
        },
        {
            label: 'Grant access',
            onSelect: () => {
                setGranting(service.id)
            },
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Shared services"
                description="Tools and databases that one project runs and other projects consume, under grants."
                breadcrumbs={<Breadcrumbs link={AppLink} items={[{ label: 'Infrastructure' }, { label: 'Shared services' }]} />}
                actions={
                    <Button
                        variant="primary"
                        disabled={projectRows.length === 0}
                        onClick={() => {
                            setSharing(true)
                        }}
                    >
                        Share a service
                    </Button>
                }
            />
            <PreviewNote what="Shared services, grants and consumers">
                <p>
                    Shared services, grants and consumers on this screen are sample data kept in this tab; the backend for
                    global services is not built yet. Owner groups are the groups backed by a real project.
                </p>
            </PreviewNote>
            {projectsUnread ? (
                <NotChecked
                    sources={['your projects']}
                    onRetry={() => {}}
                >
                    Owners and the project picker may be incomplete until they load.
                </NotChecked>
            ) : null}
            <DataTable
                caption="Shared services"
                rows={rows}
                getRowId={(service) => service.id}
                columns={columns}
                minWidth={720}
                toolbar={
                    <SearchInput
                        className="max-w-xs"
                        aria-label="Search shared services"
                        placeholder="Search by service, owner or consumer"
                        value={state.q}
                        onValueChange={(q) => {
                            set({ q })
                        }}
                        debounceMs={200}
                    />
                }
                empty={
                    needle === '' ? (
                        <EmptyState
                            title="No shared service yet"
                            hint="Share a service to let other projects use it under grants, such as a database, a cache or a mail catcher."
                            action={
                                <Button
                                    variant="primary"
                                    disabled={projectRows.length === 0}
                                    onClick={() => {
                                        setSharing(true)
                                    }}
                                >
                                    Share a service
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No shared service matches"
                            hint="Check the spelling, or clear the search."
                            action={<Button onClick={reset}>Clear search</Button>}
                        />
                    )
                }
                rowActions={rowActions}
                rowActionsLabel={(service) => `Actions for ${service.name}`}
                link={AppLink}
            />

            {opened ? (
                <DetailSheet
                    key={opened.id}
                    service={opened}
                    onClose={() => {
                        set({ open: '' })
                    }}
                    onGrant={() => {
                        setGranting(opened.id)
                    }}
                />
            ) : null}
            {grantTarget ? (
                <GrantSheet
                    key={grantTarget.id}
                    service={grantTarget}
                    projects={projectRows}
                    onClose={() => {
                        setGranting(null)
                    }}
                />
            ) : null}
            {sharing ? (
                <ShareSheet
                    projects={projectRows}
                    onClose={() => {
                        setSharing(false)
                    }}
                    onShared={(id) => {
                        set({ open: id })
                    }}
                />
            ) : null}
        </PageFrame>
    )
}
