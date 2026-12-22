'use client'

import { Database } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import type { ProjectServiceRow } from '@deployer/bff-contracts'
import {
    Button,
    clampOffset,
    ConfirmDialog,
    DataTable,
    DeploymentStatusMark,
    EmptyState,
    HealthStatusMark,
    InlineAlert,
    PageFrame,
    PageHeader,
    Pagination,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useBulkPause,
    useBulkRedeploy,
    useBulkResume,
    useCatalogFacts,
    useServiceFacts,
    useServicesPage,
} from '@/domains/services-index/hooks'
import {
    bulkTargets,
    distinctKinds,
    normalizeSort,
    serviceKey,
    servicesListQuery,
    STATUS_FILTERS,
    type BulkAction,
    type ServiceEntry,
    type StatusFilter,
} from '@/domains/services-index/model'
import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'

import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { CreateServiceSheet } from '@/domains/topology/components/create-service/create-service-sheet'
import { groupHref } from '@/domains/tree/components/path-crumbs'
import {
    ancestorChain,
    groupById,
    pathOfGroup,
    servicesBelow,
} from '@/domains/tree/core/path'
import type { ServiceNode, TreeState } from '@/domains/tree/core/types'
import { useTree } from '@/domains/tree/core/store'
import { AppLink } from '@/lib/nav/app-link'
import { serviceTypeLabel } from '@/domains/services/format'
import { SERVICES_DRAFT_COPY } from '@/domains/services/copy'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Databases, Releases, ServicesServiceId } from '@/routes'

const LIST = {
    q: param.string(),
    // The group a service must be in, or below. Saved views keep it in their `project` field.
    under: param.string(),
    kind: param.string(),
    status: param.oneOf(STATUS_FILTERS, 'all'),
    group: param.bool(false),
    sort: param.sort({ id: 'name', direction: 'asc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(25, { min: 1, max: 100 }),
}

const STATUS_LABEL: Record<StatusFilter, string> = {
    all: 'All',
    active: 'Active',
    paused: 'Paused',
}

const ALL = 'all'

const BULK_COPY: Record<
    BulkAction,
    { title: (n: number) => string; consequence: string; confirm: string }
> = {
    pause: {
        title: (n) => `Pause ${String(n)} ${n === 1 ? 'service' : 'services'}?`,
        consequence:
            'They stop taking new releases until you resume them. Running containers are not removed.',
        confirm: 'Pause services',
    },
    resume: {
        title: (n) =>
            `Resume ${String(n)} ${n === 1 ? 'service' : 'services'}?`,
        consequence:
            'They can take releases again. Nothing is deployed by resuming.',
        confirm: 'Resume services',
    },
    redeploy: {
        title: (n) =>
            `Redeploy ${String(n)} ${n === 1 ? 'service' : 'services'}?`,
        consequence:
            'Each service starts a new release from its current source. It goes to its production environment when that is active, else its first active stable environment, else its first active environment; a service with none fails with a named reason. Releases that need approval wait for it.',
        confirm: 'Redeploy services',
    },
}

function externalLabel(url: string): string {
    try {
        const parsed = new URL(url)
        return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
    } catch {
        return url
    }
}

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

/** A stored `sort` filter (`<id>:<direction>`) back to the list's sort state. */
function parseSavedSort(value: unknown) {
    const fallback = { id: 'name', direction: 'asc' as const }
    if (typeof value !== 'string') return fallback
    const at = value.lastIndexOf(':')
    if (at <= 0) return fallback
    const direction = value.slice(at + 1)
    return (
        normalizeSort({
            id: value.slice(0, at),
            direction: direction === 'desc' ? 'desc' : 'asc',
        }) ?? fallback
    )
}

/** The group id a filter value stands for. Older saved views hold a platform project id. */
function resolveGroupFilter(tree: TreeState, value: string): string {
    if (value === '') return ''
    if (groupById(tree, value) !== undefined) return value
    return tree.groups.find((entry) => entry.projectId === value)?.id ?? value
}

/** The server's page row + the tree, as the entry the table renders. */
function toEntry(
    row: ProjectServiceRow,
    tree: TreeState,
    servicesById: ReadonlyMap<string, ServiceNode>
): ServiceEntry {
    const node = servicesById.get(row.id)
    const group = node === undefined ? undefined : groupById(tree, node.groupId)
    const projectId = node?.projectId ?? ''
    return {
        key: serviceKey(projectId, row.id),
        id: row.id,
        name: row.name,
        description: row.description,
        projectId,
        // A real project is a top group: its name stands in for the project's.
        projectName:
            group === undefined
                ? ''
                : (ancestorChain(tree, group.id)[0]?.name ?? ''),
        type: row.type,
        providerId: row.providerId,
        active: row.active,
        state: row.state ?? 'active',
        port: row.port,
        updatedAt: row.updatedAt,
        latestRelease: row.latestRelease,
    }
}

interface PathSection {
    key: string
    path: string
    name: string
    entries: ServiceEntry[]
}

/**
 * Entries split by the group they sit in, sections ordered by path. Entry order is kept inside
 * a section. Groups are shown for the rows on THIS PAGE only: the server pages the whole list,
 * so a group can continue on the next page.
 */
function sectionsByPath(
    entries: readonly ServiceEntry[],
    pathOf: (entry: ServiceEntry) => string
): PathSection[] {
    const sections = new Map<string, PathSection>()
    for (const entry of entries) {
        const path = pathOf(entry)
        const key = path === '' ? `project:${entry.projectId}` : path
        const section = sections.get(key) ?? {
            key,
            path,
            name: entry.projectName,
            entries: [],
        }
        section.entries.push(entry)
        sections.set(key, section)
    }
    return [...sections.values()].sort((a, b) =>
        (a.path === '' ? a.name : a.path).localeCompare(
            b.path === '' ? b.name : b.path
        )
    )
}

/** One server page of every group's services: search, filter, act on several at once. */
export default function ServicesPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    // Without the tree the list still works: the Where column shows project names, and the
    // "In group" filter is left out until the tree loads (no error here).
    const { state: tree, ready: treeReady } = useTree()
    const sort = useMemo(() => normalizeSort(state.sort), [state.sort])
    const treeServices = useMemo(
        () => new Map(tree.services.map((service) => [service.id, service])),
        [tree.services]
    )
    // The path of the group a service sits in. A service the tree does not know yet falls back to the
    // group made from its platform project.
    const groupPathOf = useCallback(
        (entry: ServiceEntry): string => {
            const node = treeServices.get(entry.id)
            const group =
                node === undefined
                    ? tree.groups.find(
                          (candidate) => candidate.projectId === entry.projectId
                      )
                    : groupById(tree, node.groupId)
            return group === undefined ? '' : pathOfGroup(tree, group.id)
        },
        [tree, treeServices]
    )
    const underId = resolveGroupFilter(tree, state.under)
    // The project context a saved view may scope to: the project of the
    // group the list is narrowed to, when one is selected and known.
    const underProjectId =
        underId === ''
            ? undefined
            : (tree.groups.find((group) => group.id === underId)?.projectId ??
              (tree.groups.some((group) => group.projectId === underId)
                  ? underId
                  : undefined))
    // The ids of the group subtree. Without a selected group, or before the tree loads, the
    // filter is simply not applied — no id is invented.
    const underIds = useMemo<readonly string[] | null>(() => {
        if (underId === '' || !treeReady) return null
        return servicesBelow(tree, underId).map((service) => service.id)
    }, [tree, underId, treeReady])

    // The URL state → the server's filter/sort/page grammar. The server filters, sorts, counts
    // and pages; the browser only renders the page it gets back.
    const listPage = useMemo(
        () =>
            servicesListQuery({
                q: state.q,
                kind: state.kind,
                status: state.status,
                underIds,
                sort,
                offset: state.offset,
                limit: state.limit,
            }),
        [
            state.q,
            state.kind,
            state.status,
            underIds,
            sort,
            state.offset,
            state.limit,
        ]
    )
    // A null query keeps the read disabled: an empty group or one too large to filter has
    // nothing to ask the server, and asking would draw a total nobody filtered.
    const services = useServicesPage(
        listPage.kind === 'query' ? listPage.query : null
    )
    const rows = useMemo(
        () =>
            (listPage.kind === 'query' ? (services.data?.items ?? []) : []).map(
                (row) => toEntry(row, tree, treeServices)
            ),
        [listPage.kind, services.data, tree, treeServices]
    )
    const total = listPage.kind === 'query' ? (services.data?.total ?? 0) : 0

    // A page past the end (rows were removed) goes back to the last page that exists.
    useEffect(() => {
        if (listPage.kind !== 'query' || services.data === undefined) return
        if (
            services.data.items.length === 0 &&
            services.data.total > 0 &&
            state.offset > 0
        ) {
            set({
                offset: clampOffset(
                    state.offset,
                    state.limit,
                    services.data.total
                ),
            })
        }
    }, [listPage.kind, services.data, state.offset, state.limit, set])

    const pause = useBulkPause()
    const resume = useBulkResume()
    const redeploy = useBulkRedeploy()
    const [addOpen, setAddOpen] = useState(false)
    const [initialImage, setInitialImage] = useState<string | null>(null)
    // The command palette links here with ?new=1; the registry browser adds ?image= so the
    // create sheet starts with the chosen image as its source (FEAT-042).
    useEffect(() => {
        const params = new URLSearchParams(window.location.search)
        const image = params.get('image')
        if (params.get('new') === '1' || image !== null) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- ?new=1 and ?image= are only readable in the browser; open the sheet after hydration
            setAddOpen(true)
            setInitialImage(image !== null && image !== '' ? image : null)
            window.history.replaceState(null, '', window.location.pathname)
        }
    }, [])
    const [selected, setSelected] = useState<ReadonlySet<string>>(
        () => new Set()
    )
    const [pending, setPending] = useState<{
        action: BulkAction
        entries: ServiceEntry[]
    } | null>(null)

    // Selection, bulk actions and grouping act on the current page's rows only.
    const groups = useMemo(
        () => (state.group ? sectionsByPath(rows, groupPathOf) : []),
        [rows, state.group, groupPathOf]
    )

    const { facts, pending: factsPending } = useServiceFacts(
        rows.map((entry) => ({
            key: entry.key,
            projectId: entry.projectId,
            serviceId: entry.id,
        }))
    )
    const {
        facts: catalog,
        pending: catalogPending,
        unread: catalogUnread,
    } = useCatalogFacts(rows.map((entry) => ({ serviceId: entry.id })))

    const groupOptions = useMemo(
        () =>
            tree.groups
                .filter((group) => !group.reserved)
                .map((group) => ({
                    value: group.id,
                    label: pathOfGroup(tree, group.id),
                }))
                .filter((option) => option.label !== '')
                .sort((a, b) => a.label.localeCompare(b.label)),
        [tree]
    )
    // The kinds on this page, plus the selected one when it is not here, so the filter stays clearable.
    const kindOptions = useMemo(
        () =>
            distinctKinds(rows, state.kind).map((value) => ({
                value,
                label: serviceTypeLabel(value),
            })),
        [rows, state.kind]
    )

    const selectedEntries = useMemo(
        () => rows.filter((entry) => selected.has(entry.key)),
        [rows, selected]
    )

    const filtersActive =
        state.q !== '' ||
        state.under !== '' ||
        state.kind !== '' ||
        state.status !== 'all'

    function ask(action: BulkAction, entries: ServiceEntry[]) {
        setPending({ action, entries })
    }

    async function confirm() {
        if (!pending) return
        const { targets } = bulkTargets(pending.action, pending.entries)
        const refs = targets.map((entry) => ({
            projectId: entry.projectId,
            serviceId: entry.id,
        }))
        const run =
            pending.action === 'pause'
                ? pause
                : pending.action === 'resume'
                  ? resume
                  : redeploy
        await run.mutateAsync(refs)
        setSelected(new Set())
    }

    const running = pause.pending || resume.pending || redeploy.pending

    const releaseFactsOf = (entry: ServiceEntry) => {
        const fact = facts.get(entry.key)
        return {
            release: fact ? fact.latestRelease : entry.latestRelease,
            unread: fact?.releasesUnread === true,
            pending: fact === undefined && factsPending,
            /** The per-row read is missing, so the list-level null is not proof of "none". */
            unknown: fact === undefined,
        }
    }

    const releaseCell = (entry: ServiceEntry) => {
        const release = releaseFactsOf(entry)
        if (release.unread) {
            return <span className="text-muted-foreground">Not checked</span>
        }
        if (release.release === null) {
            return (
                <span className="text-muted-foreground">
                    {release.pending
                        ? '…'
                        : release.unknown
                          ? 'Not checked'
                          : 'No release yet'}
                </span>
            )
        }
        return (
            <AppLink
                href={Releases(undefined, { run: release.release.id })}
                className="inline-flex items-center gap-2 hover:underline"
            >
                <DeploymentStatusMark status={release.release.status} />
            </AppLink>
        )
    }

    const columns: DataTableColumn<ServiceEntry>[] = [
        {
            id: 'name',
            header: 'Service',
            primary: true,
            sortable: true,
            cell: (entry) => (
                <span className="inline-flex items-center gap-2">
                    <AppLink
                        href={ServicesServiceId({ serviceId: entry.id })}
                        className="hover:underline"
                    >
                        {entry.name}
                    </AppLink>
                    {entry.state === 'draft' ? (
                        <span className="border-border rounded border px-1.5 py-0.5 text-xs">
                            {SERVICES_DRAFT_COPY.badge}
                        </span>
                    ) : null}
                </span>
            ),
        },
        ...(state.group
            ? []
            : [
                  {
                      // The server cannot sort by a group path; the column shows it, it is not sortable.
                      id: 'where',
                      header: 'Where',
                      cell: (entry: ServiceEntry) => {
                          const path = groupPathOf(entry)
                          return path === '' ? (
                              <span className="text-muted-foreground">
                                  {entry.projectName}
                              </span>
                          ) : (
                              <AppLink
                                  href={groupHref(path)}
                                  className="text-muted-foreground font-mono text-xs break-all hover:underline"
                              >
                                  {path.split('/').join(' / ')}
                              </AppLink>
                          )
                      },
                  },
              ]),
        {
            id: 'kind',
            header: 'Kind',
            sortable: true,
            hideBelow: 'md',
            cell: (entry) => serviceTypeLabel(entry.type),
        },
        {
            // A latest release's status is a release fact; the service list cannot sort by it.
            id: 'status',
            header: 'State',
            cell: (entry) =>
                entry.active ? (
                    <StatusMark tone="live" word="Active" />
                ) : (
                    <StatusMark tone="idle" word="Paused" />
                ),
        },
        {
            id: 'owner',
            header: 'Owner',
            hideBelow: 'lg',
            cell: (entry) => {
                const fact = catalog.get(entry.id)
                if (!fact)
                    return (
                        <span className="text-muted-foreground">
                            {catalogUnread
                                ? 'Not checked'
                                : catalogPending
                                  ? '…'
                                  : '—'}
                        </span>
                    )
                return fact.owner === null ? (
                    <span className="text-muted-foreground">Unowned</span>
                ) : (
                    <span className="truncate">{fact.owner}</span>
                )
            },
        },
        {
            id: 'health',
            header: 'Health',
            hideBelow: 'md',
            cell: (entry) => {
                const fact = catalog.get(entry.id)
                if (!fact)
                    return (
                        <span className="text-muted-foreground">
                            {catalogUnread
                                ? 'Not checked'
                                : catalogPending
                                  ? '…'
                                  : '—'}
                        </span>
                    )
                if (fact.health === null) {
                    return fact.healthChecked ? (
                        <span className="text-muted-foreground">
                            Never probed
                        </span>
                    ) : (
                        <span className="text-muted-foreground">
                            Not checked
                        </span>
                    )
                }
                return (
                    <span
                        title={`Last probe ${fact.health.checkedAt}`}
                        className="inline-flex"
                    >
                        <HealthStatusMark status={fact.health.status} />
                    </span>
                )
            },
        },
        {
            id: 'dependencies',
            header: 'Depends on',
            align: 'end',
            hideBelow: 'lg',
            cell: (entry) => {
                const fact = catalog.get(entry.id)
                if (!fact) {
                    return (
                        <span className="text-muted-foreground">
                            {catalogUnread
                                ? 'Not checked'
                                : catalogPending
                                  ? '…'
                                  : '—'}
                        </span>
                    )
                }
                if (fact.dependencies === null) {
                    return <span className="text-muted-foreground">—</span>
                }
                return (
                    <span className="text-sm whitespace-nowrap">
                        {String(fact.dependencies.declared)}
                        {fact.dependencies.required > 0 ? (
                            <span className="text-muted-foreground">
                                {' '}
                                ({String(fact.dependencies.required)} required)
                            </span>
                        ) : null}
                    </span>
                )
            },
        },
        {
            id: 'source',
            header: 'Branch or image',
            hideBelow: 'lg',
            cell: (entry) => {
                const fact = facts.get(entry.key)
                if (!fact) {
                    return (
                        <span className="text-muted-foreground">
                            {factsPending ? '…' : '—'}
                        </span>
                    )
                }
                const text = fact.branch ?? fact.image
                return text === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span className="font-mono text-xs break-all">{text}</span>
                )
            },
        },
        {
            id: 'release',
            header: 'Latest release',
            hideBelow: 'sm',
            cell: releaseCell,
        },
        {
            id: 'deployed',
            header: 'Last deploy',
            align: 'end',
            sortable: true,
            hideBelow: 'md',
            cell: (entry) => {
                const release = releaseFactsOf(entry)
                if (release.unread) {
                    return (
                        <span className="text-muted-foreground">
                            Not checked
                        </span>
                    )
                }
                if (release.release === null) {
                    return (
                        <span className="text-muted-foreground">
                            {release.pending
                                ? '…'
                                : release.unknown
                                  ? 'Not checked'
                                  : '—'}
                        </span>
                    )
                }
                return (
                    <Time
                        value={release.release.createdAt}
                        className="text-muted-foreground"
                    />
                )
            },
        },
        {
            id: 'url',
            header: 'Address',
            hideBelow: 'lg',
            cell: (entry) => {
                const fact = facts.get(entry.key)
                if (!fact)
                    return <span className="text-muted-foreground">—</span>
                if (fact.urlUnread)
                    return (
                        <span className="text-muted-foreground">
                            Not checked
                        </span>
                    )
                return fact.url === null ? (
                    <span className="text-muted-foreground">None</span>
                ) : (
                    <a
                        href={fact.url}
                        target="_blank"
                        rel="noreferrer"
                        className="break-all hover:underline"
                    >
                        {externalLabel(fact.url)}
                    </a>
                )
            },
        },
    ]

    const bulkBar = (
        <>
            <Button
                size="sm"
                onClick={() => {
                    ask('pause', selectedEntries)
                }}
                disabled={
                    running ||
                    bulkTargets('pause', selectedEntries).targets.length === 0
                }
            >
                Pause
            </Button>
            <Button
                size="sm"
                onClick={() => {
                    ask('resume', selectedEntries)
                }}
                disabled={
                    running ||
                    bulkTargets('resume', selectedEntries).targets.length === 0
                }
            >
                Resume
            </Button>
            <Button
                size="sm"
                variant="primary"
                onClick={() => {
                    ask('redeploy', selectedEntries)
                }}
                disabled={
                    running ||
                    bulkTargets('redeploy', selectedEntries).targets.length ===
                        0
                }
            >
                Redeploy
            </Button>
        </>
    )

    const rowActions = (entry: ServiceEntry) => [
        {
            label: 'Open service',
            href: ServicesServiceId({ serviceId: entry.id }),
        },
        ...(groupPathOf(entry) === ''
            ? []
            : [{ label: 'Open group', href: groupHref(groupPathOf(entry)) }]),
        entry.active
            ? {
                  label: 'Pause service',
                  onSelect: () => {
                      ask('pause', [entry])
                  },
              }
            : {
                  label: 'Resume service',
                  onSelect: () => {
                      ask('resume', [entry])
                  },
              },
        {
            label: 'Redeploy service',
            disabled: !entry.active,
            onSelect: () => {
                ask('redeploy', [entry])
            },
        },
    ]

    const empty =
        listPage.kind === 'empty-group' ? (
            <EmptyState
                title="No services in this group"
                hint="The group and everything below it hold no service yet. Pick another group, or add a service there."
                action={<Button onClick={reset}>Clear filters</Button>}
            />
        ) : (
            <EmptyState
                title={
                    filtersActive
                        ? 'No service matches'
                        : 'No service in any group yet'
                }
                hint={
                    filtersActive
                        ? 'Change the search or the filters, or clear them to see every service.'
                        : 'Services live inside groups. Add the first one: it can come from a git repository or a container image, and you place it in a group as you go.'
                }
                action={
                    filtersActive ? (
                        <Button onClick={reset}>Clear filters</Button>
                    ) : (
                        <Button
                            variant="primary"
                            onClick={() => {
                                setAddOpen(true)
                            }}
                        >
                            Add service
                        </Button>
                    )
                }
            />
        )

    const tableCommon = {
        columns,
        getRowId: (entry: ServiceEntry) => entry.key,
        sort,
        onSortChange: (sort: typeof state.sort) => {
            set({ sort })
        },
        rowActions,
        rowActionsLabel: (entry: ServiceEntry) => `Actions for ${entry.name}`,
        link: AppLink,
        selection: {
            selected,
            onSelectedChange: (next: Set<string>) => {
                setSelected(next)
            },
            rowLabel: (entry: ServiceEntry) => `Select ${entry.name}`,
        },
        bulkActions: bulkBar,
        maxHeight: 'none' as const,
    }

    const toolbar = (
        <div className="flex flex-wrap items-center gap-3">
            <SearchInput
                className="w-full sm:w-64"
                aria-label="Search services"
                placeholder="Search services"
                value={state.q}
                onValueChange={(q) => {
                    set({ q })
                }}
                debounceMs={250}
            />
            <Select
                aria-label="In group"
                className="w-full font-mono text-xs sm:w-60"
                value={underId === '' ? ALL : underId}
                onValueChange={(value) => {
                    set({ under: value === ALL ? '' : value })
                }}
                options={[{ value: ALL, label: 'All groups' }, ...groupOptions]}
            />
            <Select
                aria-label="Kind"
                className="w-full sm:w-44"
                value={state.kind === '' ? ALL : state.kind}
                onValueChange={(value) => {
                    set({ kind: value === ALL ? '' : value })
                }}
                options={[{ value: ALL, label: 'All kinds' }, ...kindOptions]}
            />
            <SegmentedControl
                aria-label="State"
                value={state.status}
                onValueChange={(status) => {
                    set({
                        status:
                            STATUS_FILTERS.find((s) => s === status) ?? 'all',
                    })
                }}
                options={STATUS_FILTERS.map((value) => ({
                    value,
                    label: STATUS_LABEL[value],
                }))}
            />
            <div className="flex items-center gap-2">
                <span className="text-muted-foreground text-sm">Group by</span>
                <SegmentedControl
                    aria-label="Group by"
                    value={state.group ? 'group' : 'none'}
                    onValueChange={(value) => {
                        set({ group: value === 'group' })
                    }}
                    options={[
                        { value: 'none', label: 'None' },
                        { value: 'group', label: 'Group' },
                    ]}
                />
            </div>
            <SavedViewControls
                screen="services"
                projectId={underProjectId}
                currentFilters={serialiseFilters(
                    savedViewAllowedFilterKeys.services,
                    {
                        q: state.q,
                        under: state.under,
                        kind: state.kind,
                        status: state.status,
                        group: state.group,
                        sort:
                            sort === null
                                ? null
                                : `${sort.id}:${sort.direction}`,
                    }
                )}
                filtersActive={filtersActive}
                onApply={(view) => {
                    const filters = view.filters
                    const status = savedString(filters.status)
                    set({
                        q: savedString(filters.q),
                        under: savedString(filters.under),
                        kind: savedString(filters.kind),
                        status: (STATUS_FILTERS as readonly string[]).includes(
                            status
                        )
                            ? (status as StatusFilter)
                            : 'all',
                        group: filters.group === true,
                        sort: parseSavedSort(filters.sort),
                        offset: 0,
                    })
                }}
            />
        </div>
    )

    const loading = listPage.kind === 'query' && services.isPending
    const readFailed =
        listPage.kind === 'query' &&
        services.isError &&
        services.data === undefined
    const tooLarge = listPage.kind === 'group-too-large' ? listPage.count : null

    const footer = (
        <Pagination
            offset={state.offset}
            limit={state.limit}
            total={total}
            disabled={services.isFetching}
            onOffsetChange={(next) => {
                set({ offset: next })
            }}
            onLimitChange={(limit) => {
                set({ limit, offset: 0 })
            }}
        />
    )

    const pendingCopy = pending ? BULK_COPY[pending.action] : null
    const pendingPlan = pending
        ? bulkTargets(pending.action, pending.entries)
        : null

    return (
        <PageFrame>
            <PageHeader
                title="Services"
                description="Every service of every group in one place. Add one here, or open a group to add it there."
                actions={
                    <>
                        <Button variant="secondary" asChild>
                            <AppLink
                                href={Databases(undefined, { create: true })}
                            >
                                <Database aria-hidden />
                                Managed database
                            </AppLink>
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setAddOpen(true)
                            }}
                        >
                            Add service
                        </Button>
                    </>
                }
            />

            {readFailed ? (
                <Panel title="Services">
                    <ReadError
                        what="the service list"
                        onRetry={() => {
                            void services.refetch()
                        }}
                    />
                </Panel>
            ) : tooLarge !== null ? (
                <div className="space-y-4">
                    <div className="border-border bg-card rounded-lg border px-4 py-3">
                        {toolbar}
                    </div>
                    <InlineAlert
                        tone="warn"
                        title="This group holds too many services to filter as one list"
                    >
                        {String(tooLarge)} services are in or below this group;
                        the list narrows to at most 500 at a time. Pick a
                        smaller group, or clear the group filter to page the
                        whole workspace.
                    </InlineAlert>
                </div>
            ) : state.group && !loading && rows.length > 0 ? (
                <div className="space-y-4">
                    <div className="border-border bg-card rounded-lg border px-4 py-3">
                        {toolbar}
                    </div>
                    {groups.map((group) => (
                        <Panel
                            key={group.key}
                            title={
                                group.path === '' ? (
                                    group.name
                                ) : (
                                    <span className="font-mono text-base break-all">
                                        {group.path.split('/').join(' / ')}
                                    </span>
                                )
                            }
                            meta={`${String(group.entries.length)} on this page`}
                            as="h2"
                            actions={
                                group.path === '' ? undefined : (
                                    <Button variant="quiet" size="sm" asChild>
                                        <AppLink href={groupHref(group.path)}>
                                            Open group
                                        </AppLink>
                                    </Button>
                                )
                            }
                        >
                            <DataTable
                                {...tableCommon}
                                caption={`Services in ${group.path === '' ? group.name : group.path}`}
                                rows={group.entries}
                            />
                        </Panel>
                    ))}
                    <div className="border-border bg-card overflow-hidden rounded-lg border">
                        {footer}
                    </div>
                </div>
            ) : (
                <DataTable
                    {...tableCommon}
                    caption="Services of every group"
                    rows={rows}
                    loading={loading}
                    toolbar={toolbar}
                    empty={empty}
                    footer={footer}
                />
            )}

            <CreateServiceSheet
                open={addOpen}
                onOpenChange={(open) => {
                    setAddOpen(open)
                    if (!open) setInitialImage(null)
                }}
                initialImage={initialImage}
            />

            {pending && pendingCopy && pendingPlan ? (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setPending(null)
                    }}
                    destructive={false}
                    title={pendingCopy.title(pendingPlan.targets.length)}
                    consequence={pendingCopy.consequence}
                    confirmLabel={pendingCopy.confirm}
                    pending={running}
                    onConfirm={confirm}
                >
                    {pendingPlan.skipped.length > 0 ? (
                        <p className="text-muted-foreground">
                            {String(pendingPlan.skipped.length)} selected{' '}
                            {pendingPlan.skipped.length === 1
                                ? 'service is'
                                : 'services are'}{' '}
                            left alone: already in that state or rolling out.
                        </p>
                    ) : null}
                </ConfirmDialog>
            ) : null}
        </PageFrame>
    )
}
