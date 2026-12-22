'use client'

import {
    ArrowRight,
    Box,
    ChevronRight,
    ChevronsDownUp,
    ChevronsUpDown,
    Folder,
    FolderOpen,
    Lock,
} from 'lucide-react'
import type { Route } from 'next'
import { useRouter } from 'next/navigation'
import {
    Fragment,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent,
    type ReactNode,
} from 'react'

import {
    Button,
    cn,
    EmptyState,
    IconButton,
    ReadError,
    SearchInput,
    Skeleton,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import {
    ancestorChain,
    childGroups,
    childServices,
    pathOfGroup,
    pathOfService,
} from '../core/path'
import { countsOf } from '../core/state'
import { useTree } from '../core/store'

import { groupHref, serviceHref } from './path-crumbs'
import {
    scrollTopForRow,
    TREE_VIRTUALIZE_ABOVE,
    TREE_VIEWPORT_HEIGHT,
    treeRowWindow,
} from './tree-window/window'

import type { GroupNode, ServiceNode, TreeState } from '../core/types'

function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

/** Ids of every node that matches the search, and of the groups above each match. */
function matchSet(
    state: TreeState,
    query: string
): { visible: Set<string>; matched: Set<string> } {
    const needle = query.trim().toLowerCase()
    const visible = new Set<string>()
    const matched = new Set<string>()
    const reveal = (groupId: string) => {
        for (const group of ancestorChain(state, groupId)) visible.add(group.id)
    }
    for (const group of state.groups) {
        if (
            group.name.toLowerCase().includes(needle) ||
            pathOfGroup(state, group.id).includes(needle)
        ) {
            matched.add(group.id)
            reveal(group.id)
        }
    }
    for (const service of state.services) {
        if (
            service.name.toLowerCase().includes(needle) ||
            pathOfService(state, service.id).includes(needle)
        ) {
            matched.add(service.id)
            visible.add(service.id)
            reveal(service.groupId)
        }
    }
    return { visible, matched }
}

/** Wraps the part of a name that matches the search. */
function Highlight({
    text,
    query,
}: {
    text: string
    query: string
}): ReactNode {
    const needle = query.trim().toLowerCase()
    if (needle === '') return text
    const at = text.toLowerCase().indexOf(needle)
    if (at < 0) return text
    return (
        <>
            {text.slice(0, at)}
            <mark className="bg-live-soft text-foreground rounded-sm px-0.5">
                {text.slice(at, at + needle.length)}
            </mark>
            {text.slice(at + needle.length)}
        </>
    )
}

interface Row {
    key: string
    level: number
    parentKey: string | null
    group?: GroupNode
    service?: ServiceNode
    hasChildren: boolean
    open: boolean
    posInSet: number
    setSize: number
}

function flatten(
    state: TreeState,
    expanded: ReadonlySet<string>,
    filter: { visible: Set<string> } | null
): Row[] {
    const out: Row[] = []
    const walk = (
        group: GroupNode,
        level: number,
        parentKey: string | null,
        pos: number,
        size: number
    ) => {
        const groups = childGroups(state, group.id).filter(
            (entry) => filter === null || filter.visible.has(entry.id)
        )
        const services = childServices(state, group.id).filter(
            (entry) => filter === null || filter.visible.has(entry.id)
        )
        const hasChildren = groups.length + services.length > 0
        const open =
            hasChildren && (filter !== null ? true : expanded.has(group.id))
        out.push({
            key: group.id,
            level,
            parentKey,
            group,
            hasChildren,
            open,
            posInSet: pos,
            setSize: size,
        })
        if (!open) return
        const total = groups.length + services.length
        groups.forEach((child, index) => {
            walk(child, level + 1, group.id, index + 1, total)
        })
        services.forEach((service, index) => {
            out.push({
                key: service.id,
                level: level + 1,
                parentKey: group.id,
                service,
                hasChildren: false,
                open: false,
                posInSet: groups.length + index + 1,
                setSize: total,
            })
        })
    }
    const roots = state.groups.filter(
        (entry) =>
            entry.parentId === null &&
            (filter === null || filter.visible.has(entry.id))
    )
    roots.forEach((root, index) => {
        walk(root, 0, null, index + 1, roots.length)
    })
    return out
}

function Count({
    icon,
    count,
    one,
    many,
}: {
    icon: ReactNode
    count: number
    one: string
    many: string
}) {
    return (
        <span className="text-muted-foreground inline-flex items-center gap-1 text-xs tabular-nums">
            {icon}
            <span aria-hidden>{count}</span>
            <span className="sr-only">{plural(count, one, many)}</span>
        </span>
    )
}

function EnvChips({ state, group }: { state: TreeState; group: GroupNode }) {
    const own = state.environments
        .filter((entry) => entry.nodeId === group.id)
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    if (own.length === 0) return null
    const shown = own.slice(0, 3)
    return (
        <span className="hidden items-center gap-1 md:inline-flex">
            <span className="sr-only">
                Environments declared here:{' '}
                {own.map((entry) => entry.name).join(', ')}
            </span>
            {shown.map((entry) => (
                <span
                    key={entry.id}
                    aria-hidden
                    className="border-border bg-card text-muted-foreground inline-flex h-5 items-center rounded-md border px-1.5 text-xs"
                >
                    {entry.name}
                </span>
            ))}
            {own.length > shown.length ? (
                <span aria-hidden className="text-muted-foreground text-xs">
                    +{own.length - shown.length}
                </span>
            ) : null}
        </span>
    )
}

function Marker({ group, level }: { group: GroupNode; level: number }) {
    if (group.projectId !== null) {
        return (
            <span className="text-live inline-flex shrink-0 items-center gap-1 text-xs font-medium">
                <span aria-hidden className="bg-live size-1.5 rounded-full" />
                Live
            </span>
        )
    }
    if (group.reserved) {
        return (
            <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-xs">
                <Lock aria-hidden className="size-3" />
                Reserved
            </span>
        )
    }
    if (level > 0) {
        return (
            <span className="text-muted-foreground inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-xs">
                Group
            </span>
        )
    }
    return null
}

/** The whole tree as an expandable, keyboard-navigable list, with search. */
export function TreeBrowser({ onNewGroup }: { onNewGroup?: () => void }) {
    const { state, ready, isError, refetch } = useTree()
    const router = useRouter()
    const [query, setQuery] = useState('')
    const [open, setOpen] = useState<ReadonlySet<string> | null>(null)
    const [active, setActive] = useState<string | null>(null)
    const [scrollTop, setScrollTop] = useState(0)
    const [viewportHeight, setViewportHeight] = useState(TREE_VIEWPORT_HEIGHT)
    const listRef = useRef<HTMLUListElement>(null)

    // Until the person opens or closes something, the first two levels are open.
    const expanded = useMemo<ReadonlySet<string>>(
        () =>
            open ??
            new Set(
                state.groups
                    .filter(
                        (entry) => ancestorChain(state, entry.id).length <= 2
                    )
                    .map((entry) => entry.id)
            ),
        [open, state]
    )
    const filter = useMemo(
        () => (query.trim() === '' ? null : matchSet(state, query)),
        [state, query]
    )
    const rows = useMemo(
        () => flatten(state, expanded, filter),
        [state, expanded, filter]
    )
    const virtualized = rows.length > TREE_VIRTUALIZE_ABOVE
    const visibleWindow = virtualized
        ? treeRowWindow({
              count: rows.length,
              scrollTop,
              viewportHeight,
          })
        : null
    const visibleRows =
        visibleWindow === null
            ? rows
            : rows.slice(visibleWindow.start, visibleWindow.end)
    const tabbable = visibleRows.some((row) => row.key === active)
        ? active
        : (visibleRows[0]?.key ?? null)

    const toggle = (id: string) => {
        const next = new Set(expanded)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        setOpen(next)
    }

    const focusRow = (key: string) => {
        setActive(key)
        const index = rows.findIndex((row) => row.key === key)
        const list = listRef.current
        if (virtualized && index >= 0 && list !== null) {
            const next = scrollTopForRow({
                index,
                count: rows.length,
                viewportHeight,
                currentScrollTop: list.scrollTop,
            })
            if (next !== list.scrollTop) {
                list.scrollTop = next
                setScrollTop(next)
            }
        }
        let attempts = 6
        const reveal = () => {
            const target = listRef.current?.querySelector<HTMLElement>(
                `[data-row="${CSS.escape(key)}"]`
            )
            if (target !== null && target !== undefined) {
                target.focus()
                return
            }
            if (attempts > 0) {
                attempts -= 1
                requestAnimationFrame(reveal)
            }
        }
        requestAnimationFrame(reveal)
    }

    const hrefOf = (row: Row): Route => {
        if (row.group !== undefined)
            return groupHref(pathOfGroup(state, row.group.id))
        // Pre-existing groupless-row fallback: '' preserved as-is.
        if (row.service === undefined) return '' as Route
        return serviceHref(state, row.service)
    }

    const onKeyDown = (
        event: KeyboardEvent<HTMLElement>,
        row: Row,
        index: number
    ) => {
        if (event.target !== event.currentTarget) return
        switch (event.key) {
            case 'ArrowDown': {
                event.preventDefault()
                const next = rows[index + 1]
                if (next) focusRow(next.key)
                break
            }
            case 'ArrowUp': {
                event.preventDefault()
                const prev = rows[index - 1]
                if (prev) focusRow(prev.key)
                break
            }
            case 'Home':
                event.preventDefault()
                if (rows[0]) focusRow(rows[0].key)
                break
            case 'End':
                event.preventDefault()
                {
                    const last = rows.at(-1)
                    if (last) focusRow(last.key)
                }
                break
            case 'ArrowRight':
                event.preventDefault()
                if (row.hasChildren && !row.open && filter === null)
                    toggle(row.key)
                else if (row.open) {
                    const next = rows[index + 1]
                    if (next) focusRow(next.key)
                } else router.push(hrefOf(row))
                break
            case 'ArrowLeft':
                event.preventDefault()
                if (row.open && filter === null) toggle(row.key)
                else if (row.parentKey !== null) focusRow(row.parentKey)
                break
            case 'Enter':
                event.preventDefault()
                router.push(hrefOf(row))
                break
            default:
        }
    }

    const total = ready
        ? `${plural(state.groups.length, 'group', 'groups')}, ${plural(state.services.length, 'service', 'services')}`
        : null

    return (
        <section
            aria-label="All groups and services"
            className="border-border bg-card overflow-hidden rounded-lg border"
        >
            <div className="border-border flex flex-wrap items-center gap-2 border-b p-3">
                <SearchInput
                    className="max-w-sm min-w-48 flex-1"
                    aria-label="Search groups and services"
                    placeholder="Search by name or path"
                    value={query}
                    onValueChange={setQuery}
                    debounceMs={150}
                />
                {total !== null ? (
                    <p className="text-muted-foreground order-last w-full text-xs sm:order-none sm:ml-auto sm:w-auto">
                        {total}
                    </p>
                ) : (
                    <span className="sm:ml-auto" />
                )}
                <div className="flex items-center gap-1">
                    <IconButton
                        aria-label="Expand all groups"
                        disabled={!ready}
                        onClick={() => {
                            setOpen(
                                new Set(state.groups.map((entry) => entry.id))
                            )
                        }}
                    >
                        <ChevronsUpDown aria-hidden />
                    </IconButton>
                    <IconButton
                        aria-label="Collapse all groups"
                        disabled={!ready}
                        onClick={() => {
                            setOpen(new Set())
                        }}
                    >
                        <ChevronsDownUp aria-hidden />
                    </IconButton>
                </div>
            </div>

            {!ready ? (
                isError ? (
                    <ReadError
                        what="the groups"
                        onRetry={() => void refetch()}
                    />
                ) : (
                    <TreeSkeleton />
                )
            ) : rows.length === 0 ? (
                <EmptyState
                    icon={Folder}
                    title={
                        filter === null ? 'No groups yet' : 'Nothing matches'
                    }
                    hint={
                        filter === null
                            ? 'Create a group to organise services. Projects from the platform appear here on their own.'
                            : 'Try a shorter name, or part of a path.'
                    }
                    action={
                        filter === null && onNewGroup !== undefined ? (
                            <Button variant="primary" onClick={onNewGroup}>
                                New group
                            </Button>
                        ) : (
                            <Button
                                onClick={() => {
                                    setQuery('')
                                }}
                            >
                                Clear search
                            </Button>
                        )
                    }
                />
            ) : (
                <ul
                    ref={listRef}
                    role="tree"
                    aria-label="Groups and services"
                    className={
                        visibleWindow === null
                            ? undefined
                            : 'max-h-[70dvh] overflow-auto'
                    }
                    onScroll={
                        visibleWindow === null
                            ? undefined
                            : (event) => {
                                  const element = event.currentTarget
                                  setScrollTop(element.scrollTop)
                                  const height = element.clientHeight
                                  if (
                                      height > 0 &&
                                      Math.abs(height - viewportHeight) > 1
                                  ) {
                                      setViewportHeight(height)
                                  }
                              }
                    }
                    style={
                        visibleWindow === null
                            ? undefined
                            : {
                                  height: `${String(visibleWindow.totalHeight)}px`,
                                  paddingTop: `${String(visibleWindow.top)}px`,
                                  paddingBottom: `${String(visibleWindow.bottom)}px`,
                              }
                    }
                >
                    {visibleRows.map((row, localIndex) => {
                        const index =
                            visibleWindow === null
                                ? localIndex
                                : visibleWindow.start + localIndex
                        const group = row.group
                        const service = row.service
                        const name = group?.name ?? service?.name ?? ''
                        const counts = group ? countsOf(state, group.id) : null
                        const matched = filter?.matched.has(row.key) === true
                        return (
                            <li
                                key={row.key}
                                role="treeitem"
                                data-row={row.key}
                                aria-level={row.level + 1}
                                aria-posinset={row.posInSet}
                                aria-setsize={row.setSize}
                                aria-expanded={
                                    row.hasChildren ? row.open : undefined
                                }
                                tabIndex={row.key === tabbable ? 0 : -1}
                                onFocus={(event) => {
                                    if (event.target === event.currentTarget)
                                        setActive(row.key)
                                }}
                                onKeyDown={(event) => {
                                    onKeyDown(event, row, index)
                                }}
                                className={cn(
                                    'group/row hover:bg-muted focus-visible:bg-muted relative flex h-11 items-center gap-2 py-1 pr-3 focus-visible:-outline-offset-2',
                                    matched && 'bg-live-soft/40'
                                )}
                                style={{
                                    paddingLeft: `${String(12 + row.level * 20)}px`,
                                }}
                            >
                                {Array.from({ length: row.level }, (_, i) => (
                                    <span
                                        key={i}
                                        aria-hidden
                                        className="bg-border absolute inset-y-0 w-px"
                                        style={{
                                            left: `${String(22 + i * 20)}px`,
                                        }}
                                    />
                                ))}
                                {row.hasChildren ? (
                                    <button
                                        type="button"
                                        tabIndex={-1}
                                        aria-label={`${row.open ? 'Collapse' : 'Expand'} ${name}`}
                                        onClick={() => {
                                            toggle(row.key)
                                        }}
                                        className="text-muted-foreground hover:text-foreground hover:bg-card relative grid size-7 shrink-0 place-items-center rounded-md"
                                    >
                                        <ChevronRight
                                            aria-hidden
                                            className={cn(
                                                'size-4 transition-transform motion-reduce:transition-none',
                                                row.open && 'rotate-90'
                                            )}
                                        />
                                    </button>
                                ) : (
                                    <span
                                        className="size-7 shrink-0"
                                        aria-hidden
                                    />
                                )}
                                {group ? (
                                    group.reserved ? (
                                        <Lock
                                            aria-hidden
                                            className="text-muted-foreground relative size-4 shrink-0"
                                        />
                                    ) : row.open ? (
                                        <FolderOpen
                                            aria-hidden
                                            className="text-live relative size-4 shrink-0"
                                        />
                                    ) : (
                                        <Folder
                                            aria-hidden
                                            className="text-live relative size-4 shrink-0"
                                        />
                                    )
                                ) : (
                                    <Box
                                        aria-hidden
                                        className="text-muted-foreground relative size-4 shrink-0"
                                    />
                                )}
                                <AppLink
                                    href={hrefOf(row)}
                                    tabIndex={-1}
                                    className={cn(
                                        'relative min-w-0 truncate rounded-sm hover:underline',
                                        group ? 'font-medium' : 'text-sm'
                                    )}
                                >
                                    <Highlight text={name} query={query} />
                                </AppLink>
                                {group ? (
                                    <Marker group={group} level={row.level} />
                                ) : null}
                                <span className="ml-auto flex shrink-0 items-center gap-3">
                                    {group ? (
                                        <EnvChips state={state} group={group} />
                                    ) : (
                                        <span className="text-muted-foreground text-xs">
                                            Service
                                        </span>
                                    )}
                                    {counts !== null ? (
                                        <Fragment>
                                            {counts.groups > 0 ? (
                                                <Count
                                                    icon={
                                                        <Folder
                                                            aria-hidden
                                                            className="size-3.5"
                                                        />
                                                    }
                                                    count={counts.groups}
                                                    one="group"
                                                    many="groups"
                                                />
                                            ) : null}
                                            <Count
                                                icon={
                                                    <Box
                                                        aria-hidden
                                                        className="size-3.5"
                                                    />
                                                }
                                                count={counts.services}
                                                one="service"
                                                many="services"
                                            />
                                        </Fragment>
                                    ) : null}
                                    <span
                                        aria-hidden
                                        className="text-muted-foreground hidden items-center gap-1 text-xs opacity-0 group-focus-visible/row:opacity-100 group-hover/row:opacity-100 sm:inline-flex"
                                    >
                                        Open
                                        <ArrowRight className="size-3.5" />
                                    </span>
                                </span>
                            </li>
                        )
                    })}
                </ul>
            )}
        </section>
    )
}

/** Rows shaped like the tree: indents, an icon, a name and quiet counts. */
export function TreeSkeleton() {
    const shape = [0, 1, 1, 2, 2, 1, 0, 1]
    return (
        <div aria-busy="true" className="divide-border divide-y">
            {shape.map((level, index) => (
                <div
                    key={index}
                    className="flex min-h-11 items-center gap-2 py-1 pr-3"
                    style={{ paddingLeft: `${String(12 + level * 20)}px` }}
                >
                    <Skeleton className="size-5" />
                    <Skeleton className="size-4" />
                    <Skeleton className={index % 2 === 0 ? 'w-40' : 'w-28'} />
                    <Skeleton className="ml-auto h-3 w-14" />
                </div>
            ))}
        </div>
    )
}
