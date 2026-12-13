'use client'

import { Database } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import {
    Badge,
    Button,
    clampOffset,
    ConfirmDialog,
    DataTable,
    DeploymentStatusMark,
    EmptyState,
    HealthStatusMark,
    InlineAlert,
    NotChecked,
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
} from '@/domains/services-index/hooks'
import { useAllServices } from '@/domains/services-index/hooks'
import {
    bulkTargets,
    distinctKinds,
    filterServices,
    normalizeSort,
    pageOf,
    sortServices,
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
import { groupById, pathOfGroup, servicesBelow } from '@/domains/tree/core/path'
import { useTree } from '@/domains/tree/core/store'
import type { TreeState } from '@/domains/tree/core/types'
import { AppLink } from '@/lib/nav/app-link'
import { serviceTypeLabel } from '@/domains/services/format'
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
    failed: 'Failed',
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

interface PathSection {
    key: string
    path: string
    name: string
    entries: ServiceEntry[]
}

/** Entries split by the group they sit in, sections ordered by path. Entry order is kept inside a section. */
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

/** Every service of every group in one list: search, filter, group, act on several at once. */
export default function ServicesPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const all = useAllServices()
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
    const allowedIds = useMemo(
        () =>
            underId === '' || !treeReady
                ? null
                : new Set(
                      servicesBelow(tree, underId).map((service) => service.id)
                  ),
        [tree, underId, treeReady]
    )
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

    const filtered = useMemo(
        () =>
            filterServices(all.entries, {
                q: state.q,
                project: '',
                kind: state.kind,
                status: state.status,
            }).filter(
                (entry) => allowedIds === null || allowedIds.has(entry.id)
            ),
        [all.entries, state.q, state.kind, state.status, allowedIds]
    )

    // Sorted; in grouped mode the page is cut from a path-ordered list so a group never splits
    // across pages in the middle of the order.
    const ordered = useMemo(() => {
        const sorted = sortServices(filtered, sort, groupPathOf)
        return state.group
            ? sectionsByPath(sorted, groupPathOf).flatMap(
                  (section) => section.entries
              )
            : sorted
    }, [filtered, sort, state.group, groupPathOf])

    const offset = clampOffset(state.offset, state.limit, ordered.length)
    const page = useMemo(
        () => pageOf(ordered, offset, state.limit),
        [ordered, offset, state.limit]
    )
    const groups = useMemo(
        () => (state.group ? sectionsByPath(page, groupPathOf) : []),
        [page, state.group, groupPathOf]
    )

    const { facts, pending: factsPending } = useServiceFacts(
        page.map((entry) => ({
            key: entry.key,
            projectId: entry.projectId,
            serviceId: entry.id,
        }))
    )
    const {
        facts: catalog,
        pending: catalogPending,
        unread: catalogUnread,
    } = useCatalogFacts(page.map((entry) => ({ serviceId: entry.id })))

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
    const kindOptions = useMemo(
        () =>
            distinctKinds(all.entries).map((value) => ({
                value,
                label: serviceTypeLabel(value),
            })),
        [all.entries]
    )

    const selectedEntries = useMemo(
        () => all.entries.filter((entry) => selected.has(entry.key)),
        [all.entries, selected]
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
                <AppLink
                    href={ServicesServiceId({ serviceId: entry.id })}
                    className="hover:underline"
                >
                    {entry.name}
                </AppLink>
            ),
        },
        ...(state.group
            ? []
            : [
                  {
                      // Sorts by the group path (`project` is its old id, still read from links and saved views).
                      id: 'where',
                      header: 'Where',
                      sortable: true,
                      cell: (entry: ServiceEntry) => {
                          const path = groupPathOf(entry)
                          return (
                              <span className="inline-flex flex-wrap items-center gap-x-2">
                                  {path === '' ? (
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
                                  )}
                                  {entry.projectArchived ? (
                                      <Badge>Archived</Badge>
                                  ) : null}
                              </span>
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
            id: 'status',
            header: 'State',
            sortable: true,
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
            sortable: true,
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
                  disabled: entry.projectArchived,
                  onSelect: () => {
                      ask('resume', [entry])
                  },
              },
        {
            label: 'Redeploy service',
            disabled: !entry.active || entry.projectArchived,
            onSelect: () => {
                ask('redeploy', [entry])
            },
        },
    ]

    const empty = (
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

    const loading =
        all.loading || (all.entries.length === 0 && all.remaining > 0)
    const readFailed =
        all.failed ||
        (!loading && all.entries.length === 0 && all.unread.length > 0)

    const footer = (
        <Pagination
            offset={offset}
            limit={state.limit}
            total={ordered.length}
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

            {all.truncatedProjects || all.truncatedServices ? (
                <InlineAlert tone="warn" title="Some services are not listed">
                    {all.truncatedProjects
                        ? 'The group list stopped at its page safety bound, so later groups are missing. '
                        : ''}
                    {all.truncatedServices
                        ? 'At least one group has more services than the service pages read, so some of its rows are missing. '
                        : ''}
                    Open a group to see everything it holds.
                </InlineAlert>
            ) : null}
            {all.unread.length > 0 ? (
                <NotChecked sources={all.unread} onRetry={all.refetch} />
            ) : null}
            {all.remaining > 0 && !loading ? (
                <p className="text-muted-foreground" role="status">
                    Reading {String(all.remaining)} more{' '}
                    {all.remaining === 1 ? 'group' : 'groups'}…
                </p>
            ) : null}

            {readFailed ? (
                <Panel title="Services">
                    <ReadError what="the service list" onRetry={all.refetch} />
                </Panel>
            ) : state.group && !loading && page.length > 0 ? (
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
                    rows={page}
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
                            left alone: already in that state, archived, or
                            rolling out.
                        </p>
                    ) : null}
                </ConfirmDialog>
            ) : null}
        </PageFrame>
    )
}
