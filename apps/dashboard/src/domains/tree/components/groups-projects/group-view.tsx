'use client'

import {
    ArrowRight,
    Box,
    Folder,
    FolderOpen,
    Lock,
    Move,
    Plus,
    Trash2,
} from 'lucide-react'
import type { Route } from 'next'
import { usePathname, useRouter } from 'next/navigation'
import {
    useEffect,
    useRef,
    useState,
    type KeyboardEvent,
    type ReactNode,
} from 'react'

import {
    Button,
    ConfirmDialog,
    cn,
    EmptyState,
    Field,
    InlineAlert,
    MonoId,
    PageFrame,
    ReadError,
    Skeleton,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import { GroupSettingsPanel } from '@/domains/group-settings/group-settings-panel'
import { ProjectLimitsPanel } from '@/domains/group-settings/project-limits-panel'
import { ProjectTransferPanel } from '@/domains/project-transfer/project-transfer-panel'
import { CreateServiceSheet } from '@/domains/topology/components/create-service/create-service-sheet'
import { InternalGroupView } from '@/domains/tree/components/internal/internal-group-view'
import { AppLink } from '@/lib/nav/app-link'
import { Groups, GroupsPath } from '@/routes'

import {
    instancesOf,
    visibleEnvironments,
} from '../../environments/environments'
import { boundaryOf } from '../../network/exposure'
import {
    childGroups,
    childServices,
    groupById,
    internalName,
    pathOfGroup,
    pathOfService,
    slugOf,
} from '../../core/path'
import { resolvePreviewDefaults } from '../../settings-previews/previews'
import { markGroupRename } from '../../mutations/rename-intent'
import {
    countsOf,
    deleteGroup,
    deleteGroupProblem,
    describeGroup,
    renameGroup,
    renameGroupProblem,
} from '../../core/state'
import { useTree } from '../../core/store'

import { AccessPanel } from '../access/access-panel'
import { EnvironmentsPanel } from '../environments-panel'
import { GroupGraph } from '../graph/group-graph'
import { MoveSheet } from '../move-sheet'
import { NetworkTab } from '../network/network-tab'
import { useNetworkSummary } from '../network/use-network-summary'
import { NewGroupSheet } from './new-group-sheet'
import {
    groupHref,
    PathCrumbs,
    realProjectOf,
    serviceHref,
} from '../path-crumbs'
import { PreviewsPanel } from '../previews-panel'
import { ReachLine } from '../reach-line'
import { ownEntries } from '../settings/sections'
import { SetupCard } from '../setup/setup-card'
import { GroupUses } from '../uses/group-uses'

import type { GroupNode, ServiceNode, TreeState } from '../../core/types'

const TABS = [
    { value: 'contents', label: 'Contents' },
    { value: 'graph', label: 'Graph' },
    { value: 'settings', label: 'Settings' },
    { value: 'environments', label: 'Environments' },
    { value: 'network', label: 'Network' },
    { value: 'previews', label: 'Previews' },
    { value: 'access', label: 'Access' },
    { value: 'manage', label: 'Manage' },
] as const

type TabId = (typeof TABS)[number]['value']

const isTabId = (value: string): value is TabId =>
    TABS.some((entry) => entry.value === value)

function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

/** The header, reach line, tabs and a list, as grey shapes while the tree loads. */
export function GroupViewSkeleton() {
    return (
        <PageFrame>
            <div aria-busy="true" className="space-y-6">
                <Skeleton className="h-4 w-56" />
                <div className="flex items-start gap-4">
                    <Skeleton className="size-12 rounded-lg" />
                    <div className="flex-1 space-y-2">
                        <Skeleton className="h-8 w-64" />
                        <Skeleton className="w-96 max-w-full" />
                    </div>
                    <Skeleton className="hidden h-9 w-32 sm:block" />
                </div>
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-9 w-full max-w-xl" />
                <div className="border-border divide-border divide-y rounded-lg border">
                    {Array.from({ length: 4 }, (_, i) => (
                        <div key={i} className="flex items-center gap-3 p-4">
                            <Skeleton className="size-5" />
                            <div className="flex-1 space-y-2">
                                <Skeleton className="w-40" />
                                <Skeleton className="h-3 w-64 max-w-full" />
                            </div>
                            <Skeleton className="h-3 w-16" />
                        </div>
                    ))}
                </div>
            </div>
        </PageFrame>
    )
}

/** The tree could not be read: say so, with a retry, instead of loading forever. */
export function TreeReadError({ onRetry }: { onRetry: () => void }) {
    return (
        <PageFrame>
            <div className="border-border overflow-hidden rounded-lg border">
                <ReadError what="the groups" onRetry={onRetry} />
            </div>
        </PageFrame>
    )
}

function Chip({
    children,
    dashed = false,
}: {
    children: ReactNode
    dashed?: boolean
}) {
    return (
        <span
            className={cn(
                'text-muted-foreground bg-card inline-flex h-5 items-center rounded-md border px-1.5 text-xs whitespace-nowrap',
                dashed ? 'border-dashed' : 'border-border'
            )}
        >
            {children}
        </span>
    )
}

function ContentRow({
    state,
    group,
    service,
}: {
    state: TreeState
    group?: GroupNode
    service?: ServiceNode
}) {
    if (group !== undefined) {
        const inner = countsOf(state, group.id)
        const envs = state.environments
            .filter((entry) => entry.nodeId === group.id)
            .sort((a, b) => a.order - b.order)
        return (
            <li>
                <AppLink
                    href={groupHref(pathOfGroup(state, group.id))}
                    className="group/row hover:bg-muted focus-visible:bg-muted flex items-center gap-3 px-4 py-3 focus-visible:-outline-offset-2"
                >
                    {group.reserved ? (
                        <Lock
                            aria-hidden
                            className="text-muted-foreground size-5 shrink-0"
                        />
                    ) : (
                        <Folder
                            aria-hidden
                            className="text-live size-5 shrink-0"
                        />
                    )}
                    <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2">
                            <span className="font-medium">{group.name}</span>
                            {group.projectId !== null ? (
                                <span className="text-live inline-flex items-center gap-1 text-xs font-medium">
                                    <span
                                        aria-hidden
                                        className="bg-live size-1.5 rounded-full"
                                    />
                                    Live
                                </span>
                            ) : group.reserved ? (
                                <span className="text-muted-foreground text-xs">
                                    Reserved
                                </span>
                            ) : (
                                <Chip>Group</Chip>
                            )}
                        </span>
                        <span className="text-muted-foreground block truncate text-sm">
                            {group.description === ''
                                ? pathOfGroup(state, group.id)
                                : group.description}
                        </span>
                    </span>
                    <span className="hidden shrink-0 flex-wrap items-center justify-end gap-1 md:flex">
                        {envs.slice(0, 3).map((entry) => (
                            <Chip key={entry.id}>{entry.name}</Chip>
                        ))}
                        {envs.length > 3 ? (
                            <span className="text-muted-foreground text-xs">
                                +{envs.length - 3}
                            </span>
                        ) : null}
                    </span>
                    <span className="text-muted-foreground shrink-0 text-right text-xs tabular-nums">
                        <span className="block">
                            {plural(inner.services, 'service', 'services')}
                        </span>
                        {inner.groups > 0 ? (
                            <span className="block">
                                {plural(inner.groups, 'group', 'groups')}
                            </span>
                        ) : null}
                    </span>
                    <ArrowRight
                        aria-hidden
                        className="text-muted-foreground size-4 shrink-0 opacity-0 group-hover/row:opacity-100 group-focus-visible/row:opacity-100"
                    />
                </AppLink>
            </li>
        )
    }
    if (service === undefined) return null
    const svc = service
    const instances = instancesOf(state, svc.id)
    return (
        <li>
            <AppLink
                href={serviceHref(state, svc)}
                className="group/row hover:bg-muted focus-visible:bg-muted flex items-center gap-3 px-4 py-3 focus-visible:-outline-offset-2"
            >
                <Box
                    aria-hidden
                    className="text-muted-foreground size-5 shrink-0"
                />
                <span className="min-w-0 flex-1">
                    <span className="block font-medium">{svc.name}</span>
                    <span className="text-muted-foreground block truncate font-mono text-xs">
                        {pathOfService(state, svc.id)}
                    </span>
                </span>
                <span className="hidden shrink-0 flex-wrap items-center justify-end gap-1 md:flex">
                    {instances.map((entry) => (
                        <Chip key={entry.id}>
                            {entry.environment ?? 'Shared'}
                        </Chip>
                    ))}
                </span>
                <ArrowRight
                    aria-hidden
                    className="text-muted-foreground size-4 shrink-0 opacity-0 group-hover/row:opacity-100 group-focus-visible/row:opacity-100"
                />
            </AppLink>
        </li>
    )
}

/** One group: what is inside and how far it reaches, the settings it gives, its environments and previews. */
export function GroupView({ groupId }: { groupId: string }) {
    const { state, apply, applyPersisted, ready, isError, refetch } = useTree()
    const router = useRouter()
    const pathname = usePathname()
    const [requestedTab, setTab] = useState<TabId>('contents')
    // A link with ?tab= opens that tab; one with only ?section= opens Settings on that section.
    /* eslint-disable react-hooks/set-state-in-effect -- ?tab= and ?section= are only readable in the browser; select the tab after hydration */
    useEffect(() => {
        const params = new URLSearchParams(window.location.search)
        const wanted = params.get('tab')
        if (wanted !== null && isTabId(wanted)) setTab(wanted)
        else if (params.has('section')) setTab('settings')
    }, [])
    /* eslint-enable react-hooks/set-state-in-effect */
    const [newOpen, setNewOpen] = useState(false)
    const [addServiceOpen, setAddServiceOpen] = useState(false)
    const [moveOpen, setMoveOpen] = useState(false)
    const [deleteOpen, setDeleteOpen] = useState(false)
    const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
    // Before the early returns below: hooks run in the same order every render.
    const networkProblems = useNetworkSummary(groupId).findingsCount

    const group = groupById(state, groupId)
    const [name, setName] = useState(group?.name ?? '')
    const [description, setDescription] = useState(group?.description ?? '')
    /* eslint-disable react-hooks/set-state-in-effect -- the editable name and description adopt the selected group */
    useEffect(() => {
        setName(group?.name ?? '')
        setDescription(group?.description ?? '')
    }, [group?.id, group?.name, group?.description])
    /* eslint-enable react-hooks/set-state-in-effect */

    if (!ready) {
        if (isError) return <TreeReadError onRetry={() => void refetch()} />
        return <GroupViewSkeleton />
    }
    if (group === undefined) {
        return (
            <PageFrame>
                <EmptyState
                    icon={Folder}
                    title="This group no longer exists"
                    hint="It may have been deleted or moved."
                    action={
                        <Button asChild>
                            <AppLink href={Groups()}>
                                Back to all groups
                            </AppLink>
                        </Button>
                    }
                />
            </PageFrame>
        )
    }

    const readOnly = group.reserved
    const path = pathOfGroup(state, group.id)
    const counts = countsOf(state, group.id)
    const isRoot = group.parentId === null
    const deleteProblem = deleteGroupProblem(state, group.id)
    const nameChanged = name.trim() !== group.name
    const renameBlocked = readOnly || isRoot || group.projectId !== null
    const renameProblem = renameGroupProblem(state, group.id, name)

    const groups = childGroups(state, group.id)
    const services = childServices(state, group.id)

    const boundary = boundaryOf(state, group.id)
    const environments = visibleEnvironments(state, group.id)
    const ownEnvironments = state.environments.filter(
        (entry) => entry.nodeId === group.id
    ).length
    // Only the settings the editor shows: environments and previews have their own tabs.
    const ownSettings = ownEntries(state, group.id).length

    const selectTab = (next: TabId) => {
        setTab(next)
        // Keep the tab in the address; leaving Settings drops its ?section=, ?env= and ?view=, and
        // leaving Network drops its ?net=. Each tab keeps only the parameters it owns.
        const params = new URLSearchParams({ tab: next })
        const owned =
            next === 'settings'
                ? ['section', 'env', 'view']
                : next === 'network'
                  ? ['net']
                  : []
        if (owned.length > 0) {
            const current = new URLSearchParams(window.location.search)
            for (const key of owned) {
                const value = current.get(key)
                if (value !== null) params.set(key, value)
            }
        }
        // Runtime pathname from usePathname is an in-app route; query built dynamically, no builder covers arbitrary current pathname.
        router.replace(`${pathname}?${params.toString()}` as Route, {
            scroll: false,
        })
    }
    const openSettings = (section: string) => {
        setTab('settings')
        // Runtime pathname from usePathname is an in-app route; query built dynamically, no builder covers arbitrary current pathname.
        router.replace(
            `${pathname}?${new URLSearchParams({ tab: 'settings', section }).toString()}` as Route,
            { scroll: false }
        )
    }
    /** Where the panels ask to go: a tab id (`network` is the Network tab), or `settings:<section>`. */
    const navigate = (next: string) => {
        if (next.startsWith('settings:'))
            openSettings(next.slice('settings:'.length))
        else if (isTabId(next)) selectTab(next)
    }

    // The platform has its own map and its own network, so a reserved group has no Graph or Network tab.
    const tabs = TABS.filter(
        (entry) =>
            !(
                (entry.value === 'graph' || entry.value === 'network') &&
                readOnly
            )
    )
    // A link to a tab this group does not have falls back to Contents.
    const tab: TabId = tabs.some((entry) => entry.value === requestedTab)
        ? requestedTab
        : 'contents'

    const badge = (value: TabId): ReactNode => {
        if (value === 'graph' && counts.services > 0)
            return (
                <CountMark
                    n={counts.services}
                    label={`${plural(counts.services, 'service', 'services')} below`}
                />
            )
        if (value === 'settings' && ownSettings > 0)
            return (
                <CountMark
                    n={ownSettings}
                    label={`${plural(ownSettings, 'setting', 'settings')} set here`}
                />
            )
        if (value === 'environments' && ownEnvironments > 0)
            return (
                <CountMark
                    n={ownEnvironments}
                    label={`${plural(ownEnvironments, 'environment', 'environments')} declared here`}
                />
            )
        if (value === 'network' && networkProblems > 0)
            return (
                <CountMark
                    n={networkProblems}
                    label={`${plural(networkProblems, 'network problem', 'network problems')} to look at`}
                />
            )
        if (
            value === 'previews' &&
            resolvePreviewDefaults(state, group.id).enabled.value
        )
            return <DotMark label="Previews are on" />
        return null
    }

    const onTabKey = (
        event: KeyboardEvent<HTMLButtonElement>,
        index: number
    ) => {
        let next: number
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
        else if (event.key === 'ArrowLeft')
            next = (index - 1 + tabs.length) % tabs.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = tabs.length - 1
        else return
        event.preventDefault()
        const target = tabs[next]
        if (target === undefined) return
        selectTab(target.value)
        tabRefs.current[target.value]?.focus()
    }

    return (
        <PageFrame>
            <header className="space-y-4">
                <PathCrumbs state={state} groupId={group.id} />
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex min-w-0 items-start gap-4">
                        <span
                            className="bg-live-soft text-live grid size-12 shrink-0 place-items-center rounded-lg"
                            aria-hidden
                        >
                            {readOnly ? (
                                <Lock className="size-6" />
                            ) : (
                                <FolderOpen className="size-6" />
                            )}
                        </span>
                        <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <h1 className="font-display text-[1.75rem] leading-8 font-semibold">
                                    {group.name}
                                </h1>
                                {group.projectId !== null ? (
                                    <span className="text-live inline-flex items-center gap-1 text-sm font-medium">
                                        <span
                                            aria-hidden
                                            className="bg-live size-2 rounded-full"
                                        />
                                        Live
                                    </span>
                                ) : readOnly ? (
                                    <span className="text-muted-foreground inline-flex items-center gap-1 text-sm">
                                        <Lock
                                            aria-hidden
                                            className="size-3.5"
                                        />
                                        Reserved
                                    </span>
                                ) : (
                                    <Chip>Group</Chip>
                                )}
                            </div>
                            {group.description === '' ? null : (
                                <p className="text-muted-foreground max-w-prose">
                                    {group.description}
                                </p>
                            )}
                            <MonoId value={path} label="path" />
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        {readOnly ? null : (
                            <GroupUses
                                groupId={group.id}
                                onOpenSettings={openSettings}
                            />
                        )}
                        {readOnly || isRoot ? null : (
                            <Button
                                iconStart={<Move aria-hidden />}
                                onClick={() => {
                                    setMoveOpen(true)
                                }}
                            >
                                Move
                            </Button>
                        )}
                        {readOnly ? null : (
                            <>
                                <Button
                                    variant="primary"
                                    iconStart={<Plus aria-hidden />}
                                    onClick={() => {
                                        setAddServiceOpen(true)
                                    }}
                                >
                                    Add service
                                </Button>
                                <Button
                                    iconStart={<Plus aria-hidden />}
                                    onClick={() => {
                                        setNewOpen(true)
                                    }}
                                >
                                    New group here
                                </Button>
                            </>
                        )}
                    </div>
                </div>
            </header>

            {readOnly ? (
                <InlineAlert tone="info">
                    This group is reserved for the platform. You can read it,
                    but not change it.
                </InlineAlert>
            ) : null}

            {readOnly ? null : (
                <ReachLine
                    internalName={internalName(path)}
                    boundary={
                        boundary === null
                            ? null
                            : {
                                  here: boundary.id === group.id,
                                  path: pathOfGroup(state, boundary.id),
                              }
                    }
                    environments={environments}
                    onEditNetwork={() => {
                        openSettings('network')
                    }}
                />
            )}

            <div
                role="tablist"
                aria-label="Group sections"
                className="border-border -mb-2 flex gap-1 overflow-x-auto border-b"
            >
                {tabs.map((entry, index) => {
                    const selected = tab === entry.value
                    return (
                        <button
                            key={entry.value}
                            ref={(node) => {
                                tabRefs.current[entry.value] = node
                            }}
                            type="button"
                            role="tab"
                            id={`group-tab-${entry.value}`}
                            aria-selected={selected}
                            aria-controls={`group-panel-${entry.value}`}
                            tabIndex={selected ? 0 : -1}
                            onClick={() => {
                                selectTab(entry.value)
                            }}
                            onKeyDown={(event) => {
                                onTabKey(event, index)
                            }}
                            className={cn(
                                '-mb-px inline-flex h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium whitespace-nowrap',
                                selected
                                    ? 'border-live text-foreground'
                                    : 'text-muted-foreground hover:text-foreground border-transparent'
                            )}
                        >
                            {entry.label}
                            {badge(entry.value)}
                        </button>
                    )
                })}
            </div>

            <div
                role="tabpanel"
                id={`group-panel-${tab}`}
                aria-labelledby={`group-tab-${tab}`}
                className="space-y-6"
            >
                {tab === 'contents' && readOnly ? (
                    <InternalGroupView group={group} />
                ) : null}

                {tab === 'graph' && !readOnly ? (
                    <GroupGraph
                        groupId={group.id}
                        onAddService={() => {
                            setAddServiceOpen(true)
                        }}
                    />
                ) : null}

                {tab === 'contents' && !readOnly ? (
                    <SetupCard groupId={group.id} />
                ) : null}

                {tab === 'contents' && !readOnly ? (
                    groups.length + services.length === 0 ? (
                        <div className="border-border bg-card rounded-lg border border-dashed">
                            <EmptyState
                                icon={FolderOpen}
                                title="Nothing inside yet"
                                hint="Groups organise services and pass settings down to them. Start with a group, or declare the environments services here will run in."
                                action={
                                    <div className="flex flex-wrap gap-2">
                                        <Button
                                            variant="primary"
                                            iconStart={<Plus aria-hidden />}
                                            onClick={() => {
                                                setAddServiceOpen(true)
                                            }}
                                        >
                                            Add service
                                        </Button>
                                        <Button
                                            iconStart={<Plus aria-hidden />}
                                            onClick={() => {
                                                setNewOpen(true)
                                            }}
                                        >
                                            New group here
                                        </Button>
                                        <Button
                                            onClick={() => {
                                                selectTab('environments')
                                            }}
                                        >
                                            Declare environments
                                        </Button>
                                    </div>
                                }
                            />
                        </div>
                    ) : (
                        <section
                            aria-label={`Contents of ${group.name}`}
                            className="border-border bg-card rounded-lg border"
                        >
                            <ul className="divide-border divide-y">
                                {groups.map((entry) => (
                                    <ContentRow
                                        key={entry.id}
                                        state={state}
                                        group={entry}
                                    />
                                ))}
                                {services.map((entry) => (
                                    <ContentRow
                                        key={entry.id}
                                        state={state}
                                        service={entry}
                                    />
                                ))}
                            </ul>
                        </section>
                    )
                ) : null}

                {tab === 'settings' ? (
                    <>
                        {group.projectId !== null ? (
                            <ProjectLimitsPanel
                                projectId={group.projectId}
                                readOnly={readOnly}
                            />
                        ) : null}
                        <GroupSettingsPanel
                            groupId={group.id}
                            readOnly={readOnly}
                        />
                    </>
                ) : null}

                {tab === 'network' && !readOnly ? (
                    <NetworkTab
                        groupId={group.id}
                        readOnly={readOnly}
                        onNavigate={navigate}
                    />
                ) : null}

                {tab === 'environments' ? (
                    <EnvironmentsPanel
                        state={state}
                        apply={apply}
                        groupId={group.id}
                        readOnly={readOnly}
                        onNavigate={navigate}
                    />
                ) : null}

                {tab === 'access' ? (
                    <AccessPanel groupId={group.id} readOnly={readOnly} />
                ) : null}

                {tab === 'previews' ? (
                    <PreviewsPanel
                        projectId={
                            realProjectOf(state, group.id)?.projectId ?? null
                        }
                        groupId={group.id}
                        groupName={group.name}
                        state={state}
                        apply={applyPersisted}
                        readOnly={readOnly}
                    />
                ) : null}

                {tab === 'manage' ? (
                    <div className="max-w-4xl space-y-10">
                        <section
                            aria-labelledby="manage-details"
                            className="space-y-4"
                        >
                            <div>
                                <h2
                                    id="manage-details"
                                    className="font-display text-xl font-semibold"
                                >
                                    Details
                                </h2>
                                <p className="text-muted-foreground text-sm">
                                    The name and description people see for this
                                    group.
                                </p>
                            </div>
                            <form
                                className="space-y-4"
                                onSubmit={(event) => {
                                    event.preventDefault()
                                    if (
                                        renameBlocked &&
                                        description === group.description
                                    )
                                        return
                                    if (
                                        nameChanged &&
                                        !renameBlocked &&
                                        renameProblem === null
                                    ) {
                                        const parent = groupById(
                                            state,
                                            group.parentId
                                        )
                                        const parentPath =
                                            parent === undefined
                                                ? ''
                                                : pathOfGroup(state, parent.id)
                                        const nextPath =
                                            parentPath === ''
                                                ? slugOf(name)
                                                : `${parentPath}/${slugOf(name)}`
                                        // The store changes the slug first, so the route
                                        // follows immediately; otherwise the old address
                                        // renders as "Nothing at this address".
                                        markGroupRename(path, nextPath)
                                        apply(
                                            (current) =>
                                                renameGroup(
                                                    current,
                                                    group.id,
                                                    name
                                                ),
                                            `Renamed group to ${name.trim()}`
                                        )
                                        router.replace(groupHref(nextPath))
                                    }
                                    if (
                                        description !== group.description &&
                                        !readOnly
                                    )
                                        apply(
                                            (current) =>
                                                describeGroup(
                                                    current,
                                                    group.id,
                                                    description
                                                ),
                                            'Updated the description'
                                        )
                                }}
                            >
                                <Field
                                    label="Name"
                                    hint={
                                        group.projectId !== null
                                            ? 'This is a real project. Rename it from the projects list.'
                                            : 'Changing it changes the address of everything inside.'
                                    }
                                >
                                    <TextInput
                                        value={name}
                                        disabled={renameBlocked}
                                        onChange={(event) => {
                                            setName(event.target.value)
                                        }}
                                    />
                                </Field>
                                {nameChanged &&
                                !renameBlocked &&
                                renameProblem !== null ? (
                                    <InlineAlert tone="warn">
                                        {renameProblem}
                                    </InlineAlert>
                                ) : null}
                                <Field label="Description" optional>
                                    <Textarea
                                        value={description}
                                        disabled={readOnly}
                                        onChange={(event) => {
                                            setDescription(event.target.value)
                                        }}
                                    />
                                </Field>
                                {readOnly ? null : (
                                    <Button
                                        type="submit"
                                        disabled={
                                            (renameBlocked || !nameChanged) &&
                                            description === group.description
                                        }
                                    >
                                        Save details
                                    </Button>
                                )}
                            </form>
                        </section>

                        {group.projectId === null || readOnly ? null : (
                            <section
                                aria-labelledby="manage-transfer"
                                className="space-y-4"
                            >
                                <div>
                                    <h2
                                        id="manage-transfer"
                                        className="font-display text-xl font-semibold"
                                    >
                                        Export, clone, import and move
                                    </h2>
                                    <p className="text-muted-foreground text-sm">
                                        Portable project configuration without
                                        secret values.
                                    </p>
                                </div>
                                <ProjectTransferPanel
                                    projectId={group.projectId}
                                    projectName={group.name}
                                    services={state.services
                                        .filter(
                                            (service) =>
                                                service.projectId ===
                                                group.projectId
                                        )
                                        .map((service) => ({
                                            id: service.id,
                                            name: service.name,
                                        }))}
                                    groups={state.groups
                                        .filter(
                                            (candidate) =>
                                                candidate.id !== group.id &&
                                                pathOfGroup(
                                                    state,
                                                    candidate.id
                                                ).startsWith(`${path}/`)
                                        )
                                        .map((candidate) => ({
                                            id: candidate.id,
                                            name: candidate.name,
                                        }))}
                                />
                            </section>
                        )}

                        {readOnly || isRoot ? null : (
                            <section
                                aria-labelledby="manage-delete"
                                className="border-fault/40 rounded-lg border"
                            >
                                <div className="bg-fault-soft/40 border-fault/40 border-b px-4 py-3">
                                    <h2
                                        id="manage-delete"
                                        className="font-display text-xl font-semibold"
                                    >
                                        Delete this group
                                    </h2>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-4 p-4">
                                    <p className="text-muted-foreground max-w-prose text-sm">
                                        {deleteProblem ??
                                            'The group is empty, so it can be deleted. Its settings and environments go with it. This cannot be undone.'}
                                    </p>
                                    <Button
                                        variant="danger"
                                        disabled={deleteProblem !== null}
                                        iconStart={<Trash2 aria-hidden />}
                                        onClick={() => {
                                            setDeleteOpen(true)
                                        }}
                                    >
                                        Delete group
                                    </Button>
                                </div>
                            </section>
                        )}
                    </div>
                ) : null}
            </div>

            <CreateServiceSheet
                open={addServiceOpen}
                onOpenChange={setAddServiceOpen}
                groupId={group.id}
            />
            <NewGroupSheet
                open={newOpen}
                onOpenChange={setNewOpen}
                parentId={group.id}
                onCreated={(created, landing) => {
                    router.push(
                        landing === 'settings'
                            ? GroupsPath(
                                  {
                                      path: created
                                          .split('/')
                                          .filter((part) => part !== ''),
                                  },
                                  { section: 'ownership' }
                              )
                            : groupHref(created)
                    )
                }}
            />
            <MoveSheet
                open={moveOpen}
                onOpenChange={setMoveOpen}
                nodeId={group.id}
                onMoved={(next) => {
                    router.replace(groupHref(next))
                }}
            />
            <ConfirmDialog
                open={deleteOpen}
                onOpenChange={setDeleteOpen}
                title={`Delete group ${group.name}?`}
                consequence="The group, its settings and environments are removed. This cannot be undone."
                confirmLabel="Delete group"
                onConfirm={() => {
                    const parent = groupById(state, group.parentId)
                    apply(
                        (current) => deleteGroup(current, group.id),
                        `Deleted group ${group.name}`
                    )
                    router.replace(
                        parent === undefined
                            ? Groups()
                            : groupHref(pathOfGroup(state, parent.id))
                    )
                }}
            />
        </PageFrame>
    )
}

function CountMark({ n, label }: { n: number; label: string }) {
    return (
        <span className="bg-live-soft text-foreground inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1.5 text-xs font-medium tabular-nums">
            <span aria-hidden>{n}</span>
            <span className="sr-only">{label}</span>
        </span>
    )
}

function DotMark({ label }: { label: string }) {
    return (
        <span className="inline-flex items-center">
            <span aria-hidden className="bg-live size-2 rounded-full" />
            <span className="sr-only">{label}</span>
        </span>
    )
}
