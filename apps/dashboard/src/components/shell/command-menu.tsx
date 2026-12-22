'use client'

import { useDebouncer } from '@tanstack/react-pacer'
import { Command } from 'cmdk'
import {
    Activity,
    Box,
    Building2,
    CheckCircle2,
    Clock,
    Database as DatabaseIcon,
    Folder,
    Globe,
    Maximize2,
    Moon,
    Plug,
    Power,
    RefreshCw,
    Rocket,
    RotateCcw,
    Star,
    Sun,
    SunMoon,
    Undo2,
} from 'lucide-react'
import type { Route } from 'next'
import { usePathname, useRouter } from 'next/navigation'
import { useTheme } from 'next-themes'
import { useEffect, useState, type ReactNode } from 'react'

import { Dialog as DialogPrimitive } from 'radix-ui'

import { cn, Shortcut } from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import {
    listFavouriteResources,
    listRecentResources,
    recordRecentResource,
} from '@/domains/saved-views/hooks'
import type {
    FavouriteResource,
    RecentResource,
} from '@/domains/saved-views/models'
import { searchResources } from '@/domains/search/hooks'
import {
    groupSearchResults,
    SEARCH_KIND_LABELS,
    type SearchResponse,
} from '@/domains/search/models'
import { useTreeSearch } from '@/domains/tree/components/search/use-tree-search'
import { useT } from '@/i18n/provider'
import { ADMIN, DEEP_LINKS, INBOX, WORK } from '@/lib/nav/nav'
import { startNavigation } from '@/lib/nav/navigation-progress'
import { GroupsPath } from '@/routes'

import { CommandActionDialog } from './command-actions/command-action-dialog'
import { COMMAND_ACTIONS_COPY } from './command-actions/command-actions-copy'
import {
    COMMAND_ACTIONS,
    COMMAND_ACTION_LIST,
    filterCommandActions,
    type CommandAction,
    type CommandActionId,
} from './command-actions/command-actions-model'
import {
    readRecentCommands,
    recordRecentCommand,
    writeRecentCommands,
} from './command-actions/command-recent'
import {
    commandNeedle,
    matchesPaletteQuery,
    paletteEmptyLabel,
    paletteMode,
} from './command-menu-model'

const TREE_ENTRY_LIMIT = 200

/**
 * The dim layer and surface classes for this dialog, copied verbatim from
 * the design system's overlay (`packages/ui` `overlay/dialog.tsx`): the
 * constants are not exported from the dashboard barrel, so they travel
 * with the shell that needs the same paper and scrim.
 */
const OVERLAY_CLASS =
    'fixed inset-0 z-50 bg-sidebar/60 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 duration-150'
const SURFACE_CLASS =
    'bg-popover text-popover-foreground border-border border outline-none'

interface CommandItem {
    id: string
    label: string
    hint?: string
    icon?: ReactNode
    keywords?: readonly string[]
    shortcut?: readonly string[]
    onSelect: () => void
}

interface CommandGroup {
    heading: string
    items: readonly CommandItem[]
}

function kindIcon(kind: string): ReactNode {
    switch (kind) {
        case 'project':
            return <Building2 aria-hidden />
        case 'service':
            return <Box aria-hidden />
        case 'release':
            return <Rocket aria-hidden />
        case 'database':
            return <DatabaseIcon aria-hidden />
        case 'domain':
            return <Globe aria-hidden />
        case 'incident':
            return <Activity aria-hidden />
        default:
            return <Box aria-hidden />
    }
}

function actionIcon(id: CommandActionId): ReactNode {
    switch (id) {
        case 'deploy':
            return <Rocket aria-hidden />
        case 'redeploy':
            return <RefreshCw aria-hidden />
        case 'rollback':
            return <Undo2 aria-hidden />
        case 'restart':
            return <RotateCcw aria-hidden />
        case 'scale':
            return <Maximize2 aria-hidden />
        case 'approve':
            return <CheckCircle2 aria-hidden />
        case 'connect-node':
            return <Plug aria-hidden />
        case 'restart-web':
            return <Power aria-hidden />
    }
}

/** Local command filtering (see `command-menu-model`): drop groups the needle empties. */
function filterGroups(
    groups: readonly CommandGroup[],
    needle: string
): CommandGroup[] {
    if (needle.trim() === '') return [...groups]
    const out: CommandGroup[] = []
    for (const group of groups) {
        const items = group.items.filter((item) =>
            matchesPaletteQuery(
                `${item.label} ${item.hint ?? ''} ${(item.keywords ?? []).join(' ')}`,
                needle
            )
        )
        if (items.length > 0) out.push({ heading: group.heading, items })
    }
    return out
}

/**
 * The app's command palette.
 *
 * The design system's `CommandPalette` shell filters internally with
 * cmdk and never hands the typed query back, so it cannot drive a
 * server search, a leading-`>` command mode, or a favourites/recents
 * empty state. This shell therefore renders the same cmdk dialog
 * structure locally (same classes, same keyboard behaviour, `loop`
 * arrows + Enter from cmdk) with `shouldFilter` off: command groups
 * are filtered locally by the typed needle, resources are the
 * server's ranked answer to the debounced query, and selecting a
 * resource records a recent fire-and-forget.
 *
 * To add entries: append a group or an item to `commandGroups` below;
 * items are `{ id, label, hint?, icon?, keywords?, onSelect }`.
 */
export function CommandMenu({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const router = useRouter()
    const pathname = usePathname()
    const t = useT()
    const { setTheme } = useTheme()

    const [rawQuery, setRawQuery] = useState('')
    const [debouncedQuery, setDebouncedQuery] = useState('')
    const [searching, setSearching] = useState(false)
    const [searchResponse, setSearchResponse] = useState<SearchResponse | null>(
        null
    )
    const [favourites, setFavourites] = useState<readonly FavouriteResource[]>(
        []
    )
    const [recents, setRecents] = useState<readonly RecentResource[]>([])
    const [selectedAction, setSelectedAction] = useState<CommandAction | null>(
        null
    )
    const [recentCommands, setRecentCommands] = useState<
        readonly CommandActionId[]
    >([])

    const canDeploymentCreate = useCan(COMMAND_ACTIONS.deploy.permission)
    const canDeploymentRollback = useCan(COMMAND_ACTIONS.rollback.permission)
    const canServiceUpdate = useCan(COMMAND_ACTIONS.scale.permission)
    const canApprovalApprove = useCan(COMMAND_ACTIONS.approve.permission)
    const canJoinTokenReveal = useCan(
        COMMAND_ACTIONS['connect-node'].permission
    )
    const canSettingsManage = useCan(COMMAND_ACTIONS['restart-web'].permission)
    const permissionAllowed: Readonly<Record<string, boolean>> = {
        [COMMAND_ACTIONS.deploy.permission]: canDeploymentCreate,
        [COMMAND_ACTIONS.redeploy.permission]: canDeploymentCreate,
        [COMMAND_ACTIONS.rollback.permission]: canDeploymentRollback,
        [COMMAND_ACTIONS.restart.permission]: canDeploymentCreate,
        [COMMAND_ACTIONS.scale.permission]: canServiceUpdate,
        [COMMAND_ACTIONS.approve.permission]: canApprovalApprove,
        [COMMAND_ACTIONS['connect-node'].permission]: canJoinTokenReveal,
        [COMMAND_ACTIONS['restart-web'].permission]: canSettingsManage,
    }
    const canRunPermission = (permission: string): boolean =>
        permissionAllowed[permission] === true

    // The repo's debounce (TanStack Pacer, as `SearchInput` uses it):
    // a pause commits the query the server search runs on; the raw
    // query still drives mode and local command filtering instantly.
    const commitQuery = useDebouncer(
        (next: string) => {
            setDebouncedQuery(next)
            const trimmed = next.trim()
            setSearching(trimmed !== '' && !trimmed.startsWith('>'))
        },
        { wait: 200 }
    )

    const handleOpenChange = (next: boolean) => {
        if (!next) {
            commitQuery.cancel()
            setRawQuery('')
            setDebouncedQuery('')
            setSearching(false)
            setSearchResponse(null)
        }
        onOpenChange(next)
    }

    // Favourites and recents for the empty state: fetched on open,
    // aborted when the palette closes first. A failed read answers
    // empty sections, never an error over the commands.
    useEffect(() => {
        if (!open) return
        setRecentCommands(readRecentCommands())
        const controller = new AbortController()
        const live = { current: true }
        void (async () => {
            try {
                const [nextFavourites, nextRecents] = await Promise.all([
                    listFavouriteResources({ signal: controller.signal }),
                    listRecentResources({ signal: controller.signal }),
                ])
                if (!live.current) return
                setFavourites(nextFavourites.items)
                setRecents(nextRecents.items)
            } catch {
                if (live.current) {
                    setFavourites([])
                    setRecents([])
                }
            }
        })()
        return () => {
            live.current = false
            controller.abort()
        }
    }, [open])

    // The server search for the debounced query. Empty and `>` queries
    // never reach the network (the hook-side guard lives in
    // `searchResources` too).
    useEffect(() => {
        const query = debouncedQuery.trim()
        if (query === '' || query.startsWith('>')) return
        const controller = new AbortController()
        let live = true
        searchResources(query, undefined, { signal: controller.signal })
            .then((response) => {
                if (live) setSearchResponse(response)
            })
            .catch(() => {
                if (live) setSearchResponse(null)
            })
            .finally(() => {
                if (live) setSearching(false)
            })
        return () => {
            live = false
            controller.abort()
        }
    }, [debouncedQuery])

    /**
     * The palette can pick the page it is already on; that push changes no pathname, so there is
     * nothing to wait for and no bar to start.
     */
    const go = (href: string) => {
        if (href !== pathname) startNavigation()
        // `href` comes from the route registry / palette model as a plain string.
        router.push(href as Route)
    }

    /** Open a resource and record the opening; the write never blocks the navigation. */
    const openResource = (resource: {
        kind: string
        resourceId: string
        name: string
        path: string
    }) => {
        go(resource.path)
        void recordRecentResource({
            kind: resource.kind,
            resourceId: resource.resourceId,
            name: resource.name,
            path: resource.path,
        }).catch(() => undefined)
    }

    const handleActionRan = (id: CommandActionId) => {
        setRecentCommands((current) => {
            const next = recordRecentCommand(current, id)
            writeRecentCommands(next)
            return next
        })
    }

    const actionItem = (
        action: CommandAction,
        prefix: string
    ): CommandItem => ({
        id: `${prefix}-${action.id}`,
        label: action.label,
        hint: action.riskLabel,
        icon: actionIcon(action.id),
        keywords: [...action.keywords, action.description],
        onSelect: () => {
            setSelectedAction(action)
        },
    })

    // The tree is already loaded for the shell; the palette addresses things by path.
    const matches = useTreeSearch('', TREE_ENTRY_LIMIT)
    const groupMatches = matches.filter((match) => match.kind === 'group')
    const serviceMatches = matches.filter((match) => match.kind === 'service')

    const mode = paletteMode(rawQuery)
    const needle = commandNeedle(rawQuery)
    const allowedActions = filterCommandActions(COMMAND_ACTION_LIST, {
        can: canRunPermission,
        needle,
    })
    const recentActionItems = recentCommands
        .map((id) => COMMAND_ACTIONS[id])
        .filter((action) => canRunPermission(action.permission))
        .map((action) => actionItem(action, 'recent-command'))

    const commandGroups: CommandGroup[] = [
        {
            heading: t('command.goTo'),
            items: [...WORK, ...ADMIN, INBOX].map((item) => {
                const Icon = item.icon
                return {
                    id: `go-${item.href}`,
                    label: t(item.labelKey),
                    icon: <Icon aria-hidden />,
                    ...(item.descriptionKey === undefined
                        ? {}
                        : { hint: t(item.descriptionKey) }),
                    ...(item.key === undefined
                        ? {}
                        : { shortcut: ['g', item.key] }),
                    onSelect: () => {
                        go(item.href)
                    },
                }
            }),
        },
        {
            heading: t('command.pages'),
            items: DEEP_LINKS.map((link) => {
                const Icon = link.icon
                const group = t(link.groupKey)
                return {
                    id: `page-${link.href}`,
                    label: t(link.labelKey),
                    hint: group,
                    icon: <Icon aria-hidden />,
                    keywords: [...(link.keywords ?? []), group],
                    onSelect: () => {
                        go(link.href)
                    },
                }
            }),
        },

        ...(groupMatches.length > 0
            ? [
                  {
                      heading: t('command.groups'),
                      items: groupMatches.map((match) => ({
                          id: `group-${match.id}`,
                          label: match.name,
                          hint: match.path,
                          icon: <Folder aria-hidden />,
                          keywords: ['group', 'tree', match.path],
                          onSelect: () => {
                              go(
                                  GroupsPath({
                                      path: match.path
                                          .split('/')
                                          .filter(Boolean),
                                  })
                              )
                          },
                      })),
                  },
              ]
            : []),
        ...(serviceMatches.length > 0
            ? [
                  {
                      heading: t('command.services'),
                      items: serviceMatches.map((match) => ({
                          id: `service-${match.id}`,
                          label: match.name,
                          hint: match.path,
                          icon: <Box aria-hidden />,
                          keywords: ['service', 'tree', match.path],
                          onSelect: () => {
                              go(
                                  GroupsPath({
                                      path: match.path
                                          .split('/')
                                          .filter(Boolean),
                                  })
                              )
                          },
                      })),
                  },
              ]
            : []),
        {
            heading: t('command.appearance'),
            items: [
                {
                    id: 'theme-light',
                    label: t('command.lightTheme'),
                    icon: <Sun aria-hidden />,
                    keywords: ['theme', 'appearance'],
                    onSelect: () => {
                        setTheme('light')
                    },
                },
                {
                    id: 'theme-dark',
                    label: t('command.darkTheme'),
                    icon: <Moon aria-hidden />,
                    keywords: ['theme', 'appearance'],
                    onSelect: () => {
                        setTheme('dark')
                    },
                },
                {
                    id: 'theme-system',
                    label: t('command.systemTheme'),
                    icon: <SunMoon aria-hidden />,
                    keywords: ['theme', 'appearance'],
                    onSelect: () => {
                        setTheme('system')
                    },
                },
            ],
        },
        ...(allowedActions.length > 0
            ? [
                  {
                      heading: COMMAND_ACTIONS_COPY.groupHeading,
                      items: allowedActions.map((action) =>
                          actionItem(action, 'action')
                      ),
                  },
              ]
            : []),
    ]

    const favouriteGroup: CommandGroup | null =
        mode === 'empty' && favourites.length > 0
            ? {
                  heading: 'Favourites',
                  items: favourites.map((entry) => ({
                      id: `fav-${entry.id}`,
                      label: entry.name,
                      hint: entry.path,
                      icon: <Star aria-hidden />,
                      keywords: [entry.kind, entry.path],
                      onSelect: () => {
                          openResource({
                              kind: entry.kind,
                              resourceId: entry.resourceId,
                              name: entry.name,
                              path: entry.path,
                          })
                      },
                  })),
              }
            : null

    const recentGroup: CommandGroup | null =
        mode === 'empty' && recents.length > 0
            ? {
                  heading: 'Recent',
                  items: recents.map((entry) => ({
                      id: `recent-${entry.id}`,
                      label: entry.name,
                      hint: entry.path,
                      icon: <Clock aria-hidden />,
                      keywords: [entry.kind, entry.path],
                      onSelect: () => {
                          openResource({
                              kind: entry.kind,
                              resourceId: entry.resourceId,
                              name: entry.name,
                              path: entry.path,
                          })
                      },
                  })),
              }
            : null

    const recentCommandGroup: CommandGroup | null =
        mode === 'empty' && recentActionItems.length > 0
            ? {
                  heading: COMMAND_ACTIONS_COPY.recentHeading,
                  items: recentActionItems,
              }
            : null

    const resourceGroups: CommandGroup[] =
        mode === 'search' && searchResponse !== null
            ? groupSearchResults(searchResponse.items).map((group) => ({
                  heading: group.heading,
                  items: group.items.map((item) => ({
                      id: `search-${item.kind}-${item.id}`,
                      label: item.name,
                      ...(item.subtitle === null
                          ? {}
                          : { hint: item.subtitle }),
                      icon: kindIcon(item.kind),
                      keywords: [
                          item.kind,
                          SEARCH_KIND_LABELS[item.kind],
                          item.path,
                          ...(item.subtitle === null ? [] : [item.subtitle]),
                      ],
                      onSelect: () => {
                          openResource({
                              kind: item.kind,
                              resourceId: item.id,
                              name: item.name,
                              path: item.path,
                          })
                      },
                  })),
              }))
            : []

    const groups: CommandGroup[] =
        mode === 'empty'
            ? [
                  ...(favouriteGroup === null ? [] : [favouriteGroup]),
                  ...(recentGroup === null ? [] : [recentGroup]),
                  ...(recentCommandGroup === null ? [] : [recentCommandGroup]),
                  ...commandGroups,
              ]
            : mode === 'commands'
              ? filterGroups(commandGroups, needle)
              : [...resourceGroups, ...filterGroups(commandGroups, needle)]

    const totalItems = groups.reduce(
        (sum, group) => sum + group.items.length,
        0
    )

    return (
        <>
            <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
                <DialogPrimitive.Portal>
                    <DialogPrimitive.Overlay className={OVERLAY_CLASS} />
                    <DialogPrimitive.Content
                        aria-describedby={undefined}
                        className={cn(
                            SURFACE_CLASS,
                            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 fixed top-[12dvh] left-1/2 z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-lg duration-150'
                        )}
                    >
                        <DialogPrimitive.Title className="sr-only">
                            Command palette
                        </DialogPrimitive.Title>
                        <Command
                            label="Command palette"
                            loop
                            shouldFilter={false}
                        >
                            <Command.Input
                                placeholder="Search or jump to…"
                                onValueChange={(value) => {
                                    setRawQuery(value)
                                    commitQuery.maybeExecute(value)
                                }}
                                className="border-border placeholder:text-muted-foreground h-12 w-full border-b bg-transparent px-4 text-sm outline-none"
                            />
                            <Command.List className="max-h-[min(24rem,60dvh)] overflow-y-auto p-1">
                                {searching ? (
                                    <Command.Loading>
                                        <p className="text-muted-foreground px-3 py-6 text-sm">
                                            Searching…
                                        </p>
                                    </Command.Loading>
                                ) : null}
                                {totalItems === 0 && !searching ? (
                                    <Command.Empty className="text-muted-foreground px-3 py-6 text-sm">
                                        {paletteEmptyLabel(mode)}
                                    </Command.Empty>
                                ) : null}
                                {groups.map((group) => (
                                    <Command.Group
                                        key={group.heading}
                                        heading={group.heading}
                                        className="[&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-sm"
                                    >
                                        {group.items.map((item) => (
                                            <Command.Item
                                                key={item.id}
                                                value={`${item.label} ${item.id}`}
                                                keywords={
                                                    item.keywords
                                                        ? [...item.keywords]
                                                        : undefined
                                                }
                                                onSelect={() => {
                                                    handleOpenChange(false)
                                                    item.onSelect()
                                                }}
                                                className="data-[selected=true]:bg-muted flex min-h-10 cursor-default items-center gap-3 rounded-md px-3 py-2 text-sm select-none [&_svg]:size-4 [&_svg]:shrink-0"
                                            >
                                                {item.icon}
                                                <span className="min-w-0 flex-1 truncate">
                                                    {item.label}
                                                </span>
                                                {item.hint ? (
                                                    <span className="text-muted-foreground">
                                                        {item.hint}
                                                    </span>
                                                ) : null}
                                                {item.shortcut ? (
                                                    <Shortcut
                                                        keys={item.shortcut}
                                                    />
                                                ) : null}
                                            </Command.Item>
                                        ))}
                                    </Command.Group>
                                ))}
                            </Command.List>
                        </Command>
                    </DialogPrimitive.Content>
                </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
            <CommandActionDialog
                action={selectedAction}
                onClose={() => {
                    setSelectedAction(null)
                }}
                onRan={handleActionRan}
            />
        </>
    )
}
