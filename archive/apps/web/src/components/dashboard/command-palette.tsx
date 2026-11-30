'use client'

import {
    Boxes,
    FolderKanban,
    Rocket,
    Server,
    Star,
    TerminalSquare,
} from 'lucide-react'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { useQuery } from '@tanstack/react-query'

import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    CommandShortcut,
} from '@n0safe-labs/ui/components/shadcn/command'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import { can, type Permission } from '@deployer/auth/authz'

import { DecisionDialog } from '@/components/forms/decision-dialog'
import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { useCapabilities } from '@/lib/access/permissions'
import { cn } from '@/lib/utils'
import {
    AuthDashboardDeploymentsDeploymentId,
    AuthDashboardNodesNodeId,
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'

import { subscribeCommandPalette } from './command-palette-store'
import {
    SHELL_ACTIONS,
    offeredActions,
    useRegisteredKeymap,
    type ActionDef,
} from './keymap'
import { readStoredJson, writeStoredJson } from './persisted-state'
import { visibleHomeRows, visibleSections, type Destination } from './sections'

import type { LucideIcon } from 'lucide-react'

import type { ReactNode } from 'react'

// ─── server search contract ────────────────────────────────────────────────
// The palette asks for this shape; the one-call endpoint does not exist yet.
// Until it does, `FallbackResults` runs one ordinary list query per kind with
// the endpoint's `q` (name/id, server-side), `limit: 8` and no `offset` scan —
// no kind ever sends a 100-row window and nothing is filtered in the browser.

export type PaletteKind =
    'project' | 'service' | 'deployment' | 'node' | 'environment'

export interface PaletteSearchInput {
    q: string
    kinds?: readonly PaletteKind[]
    limit?: number
}

export interface PaletteEntity {
    id: string
    kind: PaletteKind
    label: string
    hint?: string
    href: string
}

/** The expected endpoint: one call, every kind, server-filtered. */
export interface PaletteSearch {
    search(input: PaletteSearchInput): Promise<PaletteEntity[]>
}

let paletteSearch: PaletteSearch | null = null

/**
 * Install the server search implementation (module scope, before the first
 * open: the palette picks the provider up when it mounts). Passing `null`
 * restores the fallback.
 */
export function registerPaletteSearch(search: PaletteSearch | null): void {
    paletteSearch = search
}

/** The registered provider, if one was installed. */
export function currentPaletteSearch(): PaletteSearch | null {
    return paletteSearch
}

// ─── nav rows ──────────────────────────────────────────────────────────────

interface PaletteEntry {
    id: string
    label: string
    hint?: string
    icon: LucideIcon
    href: string
    shortcut?: string
    keywords?: string
    group: string
}

/**
 * The palette's navigation section, flattened from the rail catalogue — the
 * rail and search can never disagree about a page's name or capability gate.
 * Home rows lead, then each job section in rail order.
 */
function navigationEntries(
    capabilities: readonly Permission[]
): PaletteEntry[] {
    const toEntry = (
        destination: Destination,
        group: string
    ): PaletteEntry => ({
        id: `nav:${destination.id}`,
        label: destination.label,
        group,
        hint: destination.hint,
        icon: destination.icon,
        href: destination.href,
        shortcut: destination.shortcut,
        keywords: `${destination.keywords ?? ''} ${group}`.trim(),
    })
    return [
        ...visibleHomeRows(capabilities).map((row) => toEntry(row, 'Home')),
        ...visibleSections(capabilities).flatMap((section) =>
            section.items.map((item) => toEntry(item, section.label))
        ),
    ]
}

const RECENT_KEY = 'deployer.palette.recent'
const PIN_KEY = 'deployer.palette.pinned'

/**
 * A row the operator can keep: a page from the rail (`nav`) or an entity from
 * a search result. The label/href are stored because an entity has no local
 * catalogue to resolve it from; a removed page is dropped on read.
 */
interface PaletteRef {
    kind: 'nav' | PaletteKind
    id: string
    label: string
    href: string
    hint?: string
    group: string
}

const REF_KINDS = new Set([
    'nav',
    'project',
    'service',
    'deployment',
    'node',
    'environment',
])

function isPaletteRef(value: unknown): value is PaletteRef {
    if (typeof value !== 'object' || value === null) return false
    const row = value as Record<string, unknown>
    return (
        typeof row.kind === 'string' &&
        REF_KINDS.has(row.kind) &&
        typeof row.id === 'string' &&
        typeof row.label === 'string' &&
        typeof row.href === 'string' &&
        typeof row.group === 'string' &&
        (row.hint === undefined || typeof row.hint === 'string')
    )
}

function isPaletteRefArray(value: unknown): value is PaletteRef[] {
    return Array.isArray(value) && value.every(isPaletteRef)
}

function sameRef(a: PaletteRef, b: PaletteRef): boolean {
    return a.kind === b.kind && a.id === b.id
}

/** Move `ref` to the front, de-duplicate by kind + id, cap the length. */
function pushRef(
    list: readonly PaletteRef[],
    ref: PaletteRef,
    max: number
): PaletteRef[] {
    return [ref, ...list.filter((row) => !sameRef(row, ref))].slice(0, max)
}

const KIND_ICONS: Record<PaletteKind, LucideIcon> = {
    project: FolderKanban,
    service: Server,
    deployment: Rocket,
    node: Server,
    environment: Boxes,
}

interface ResolvedRow {
    ref: PaletteRef
    icon: LucideIcon
    shortcut?: string
}

/**
 * A stored ref → a renderable row. A page whose id is no longer in the rail is
 * dropped (the route was deleted); an entity keeps the label it was found with.
 */
function resolveRow(
    ref: PaletteRef,
    navEntries: readonly PaletteEntry[]
): ResolvedRow | null {
    if (ref.kind === 'nav') {
        const entry = navEntries.find((row) => row.id === ref.id)
        return entry
            ? {
                  ref: {
                      ...ref,
                      label: entry.label,
                      hint: entry.hint,
                      href: entry.href,
                      group: entry.group,
                  },
                  icon: entry.icon,
                  shortcut: entry.shortcut,
              }
            : null
    }
    return { ref, icon: KIND_ICONS[ref.kind] }
}

/** cmdk does not filter (`shouldFilter={false}`); this is the only filter. */
function matches(text: string, term: string): boolean {
    const needle = term.trim().toLowerCase()
    return needle === '' || text.toLowerCase().includes(needle)
}

function useDebounced<T>(value: T, ms: number): T {
    const [debounced, setDebounced] = useState(value)
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebounced(value)
        }, ms)
        return () => {
            clearTimeout(timer)
        }
    }, [value, ms])
    return debounced
}

/** A list page's rows, without trusting the client type of the payload. */
function pageRows(
    page: unknown,
    field: 'data' | 'items' = 'data'
): Record<string, unknown>[] {
    if (typeof page !== 'object' || page === null) return []
    const rows = (page as Record<string, unknown>)[field]
    if (!Array.isArray(rows)) return []
    return rows.filter(
        (row): row is Record<string, unknown> =>
            typeof row === 'object' && row !== null
    )
}

/** A non-empty string column, or `null`. */
function readText(row: Record<string, unknown>, key: string): string | null {
    const value = row[key]
    return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * CommandPalette — the operator's keyboard. ⌘K opens it; type to find a page,
 * project, service, run or node; prefix with `>` to run a verb. Pages and
 * entities can be pinned; the six most recent stay under them.
 * Registered once in the dashboard layout.
 *
 * NOTHING IS QUERIED UNTIL IT OPENS: the body (and therefore its queries) mounts
 * with the dialog, and entity search waits for two characters, so the dashboard
 * shell issues zero list reads of its own.
 */
export function CommandPalette() {
    const [open, setOpen] = useState(false)
    const [confirming, setConfirming] = useState<ActionDef | null>(null)

    useEffect(
        () =>
            subscribeCommandPalette(() => {
                setOpen(true)
            }),
        []
    )

    return (
        <>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent
                    className="top-1/3 translate-y-0 overflow-hidden rounded-xl! p-0"
                    showCloseButton={false}
                >
                    <DialogHeader className="sr-only">
                        <DialogTitle>Search the console</DialogTitle>
                        <DialogDescription>
                            Jump to a page, find a project or a service, or type
                            &gt; to run an action.
                        </DialogDescription>
                    </DialogHeader>
                    {open ? (
                        <PaletteBody
                            onNavigate={() => {
                                setOpen(false)
                            }}
                            onRequestConfirm={(action) => {
                                setOpen(false)
                                setConfirming(action)
                            }}
                        />
                    ) : null}
                </DialogContent>
            </Dialog>
            {confirming ? (
                <DecisionDialog
                    open
                    level="consequence"
                    onOpenChange={(next) => {
                        if (!next) setConfirming(null)
                    }}
                    title={confirming.label}
                    objectName={confirming.label}
                    confirmLabel={confirming.label}
                    consequence={
                        confirming.consequence ??
                        confirming.description ??
                        'This action cannot be undone.'
                    }
                    onConfirm={async () => {
                        await confirming.run()
                        setConfirming(null)
                    }}
                />
            ) : null}
        </>
    )
}

function PaletteBody({
    onNavigate,
    onRequestConfirm,
}: {
    onNavigate: () => void
    onRequestConfirm: (action: ActionDef) => void
}) {
    const router = useRouter()
    const pathname = usePathname()
    const capabilities = useCapabilities()
    const registered = useRegisteredKeymap()

    const [query, setQuery] = useState('')
    // Read once per open: the body mounts with the dialog, and every write lands
    // in the store before the palette closes, so a remount sees the latest list.
    const [recent, setRecent] = useState<PaletteRef[]>(() =>
        readStoredJson<PaletteRef[]>(RECENT_KEY, [], isPaletteRefArray)
    )
    const [pins, setPins] = useState<PaletteRef[]>(() =>
        readStoredJson<PaletteRef[]>(PIN_KEY, [], isPaletteRefArray)
    )
    const [entities, setEntities] = useState<PaletteEntity[]>([])
    const [notice, setNotice] = useState<string | null>(null)

    const verbMode = query.trimStart().startsWith('>')
    const term = verbMode ? query.trimStart().slice(1).trim() : query.trim()
    const debouncedTerm = useDebounced(term, 200)

    const navEntries = useMemo(
        () => navigationEntries(capabilities),
        [capabilities]
    )

    const navRows = useMemo(
        () =>
            verbMode
                ? []
                : navEntries.filter((entry) =>
                      matches(
                          `${entry.label} ${entry.hint ?? ''} ${entry.keywords ?? ''}`,
                          term
                      )
                  ),
        [navEntries, term, verbMode]
    )

    const pinnedRows = useMemo(
        () =>
            pins.flatMap((ref) => {
                const row = resolveRow(ref, navEntries)
                return row ? [row] : []
            }),
        [pins, navEntries]
    )

    const pinnedKeys = useMemo(
        () => new Set(pins.map((ref) => `${ref.kind}:${ref.id}`)),
        [pins]
    )

    const recentKeys = useMemo(
        () => new Set(recent.map((ref) => `${ref.kind}:${ref.id}`)),
        [recent]
    )

    const navGroups = useMemo(() => {
        const groups = new Map<string, PaletteEntry[]>()
        for (const entry of navRows) {
            if (pinnedKeys.has(`nav:${entry.id}`)) continue
            if (term === '' && recentKeys.has(`nav:${entry.id}`)) continue
            groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
        }
        return Array.from(groups.entries())
    }, [navRows, pinnedKeys, recentKeys, term])

    const recentRows = useMemo(
        () =>
            term === '' && !verbMode
                ? recent
                      .filter((ref) => !pinnedKeys.has(`${ref.kind}:${ref.id}`))
                      .flatMap((ref) => {
                          const row = resolveRow(ref, navEntries)
                          return row ? [row] : []
                      })
                : [],
        [recent, navEntries, term, verbMode, pinnedKeys]
    )

    const currentRef = useMemo((): PaletteRef | null => {
        const destination = [...navEntries]
            .filter(
                (entry) =>
                    pathname === entry.href ||
                    pathname.startsWith(
                        `${entry.href.replace(/\/$/, '')}/`
                    )
            )
            .sort((a, b) => b.href.length - a.href.length)[0]
        return destination
            ? {
                  kind: 'nav',
                  id: destination.id,
                  label: destination.label,
                  hint: destination.hint,
                  href: destination.href,
                  group: destination.group,
              }
            : null
    }, [navEntries, pathname])

    const togglePin = useCallback(
        (ref: PaletteRef) => {
            const pinned = pins.some((row) => sameRef(row, ref))
            const next = pinned
                ? pins.filter((row) => !sameRef(row, ref))
                : [ref, ...pins].slice(0, 8)
            setPins(next)
            writeStoredJson(PIN_KEY, next)
            setNotice(pinned ? 'Unpinned' : 'Pinned')
        },
        [pins]
    )

    const actions = useMemo(() => {
        if (!verbMode) return []
        const pinAction: ActionDef | null = currentRef
            ? {
                  id: 'shell.pin-page',
                  label: pinnedKeys.has(`nav:${currentRef.id}`)
                      ? 'Unpin this page'
                      : 'Pin this page',
                  description:
                      'Keeps it at the top of the palette on this browser.',
                  keywords: ['favourite', 'favorite', 'star', 'bookmark'],
                  run: () => {
                      togglePin(currentRef)
                  },
              }
            : null
        // Shell verbs first, then whatever the mounted page registered. A verb
        // the page does not offer is absent; one the session cannot run stays,
        // with its capability named.
        const offered = offeredActions(
            [
                ...(pinAction ? [pinAction] : []),
                ...SHELL_ACTIONS,
                ...registered.actions,
            ],
            { pathname, capabilities }
        ).filter((action) =>
            matches(
                `${action.label} ${action.description ?? ''} ${(
                    action.keywords ?? []
                ).join(' ')}`,
                term
            )
        )
        return offered.flatMap((action) => {
            const blockedReason =
                action.capability && !can(capabilities, action.capability)
                    ? `needs ${action.capability}`
                    : null
            // A destructive verb the session cannot run is hidden: an operator
            // must not learn a delete existed, and a row they can only read is
            // noise. Every other unavailable verb stays and names its gate.
            if (blockedReason && action.destructive) return []
            return [{ action, blockedReason }]
        })
    }, [
        verbMode,
        term,
        currentRef,
        pinnedKeys,
        registered.actions,
        capabilities,
        pathname,
        togglePin,
    ])

    const entityRows = verbMode
        ? []
        : entities.filter(
              (entity) =>
                  !pinnedKeys.has(`${entity.kind}:${entity.id}`)
          )
    const navDisplayCount = navGroups.reduce(
        (count, [, entries]) => count + entries.length,
        0
    )
    const total =
        navDisplayCount +
        (verbMode ? 0 : pinnedRows.length + recentRows.length) +
        actions.length +
        entityRows.length

    useEffect(() => {
        if (notice === null) return
        const timer = setTimeout(() => {
            setNotice(null)
        }, 1500)
        return () => {
            clearTimeout(timer)
        }
    }, [notice])

    const remember = (ref: PaletteRef) => {
        const next = pushRef(
            readStoredJson<PaletteRef[]>(RECENT_KEY, [], isPaletteRefArray),
            ref,
            6
        )
        setRecent(next)
        writeStoredJson(RECENT_KEY, next)
    }

    const go = (href: string, ref?: PaletteRef) => {
        if (ref) remember(ref)
        onNavigate()
        router.push(href)
    }

    const runAction = async (
        action: ActionDef,
        blockedReason: string | null
    ) => {
        if (blockedReason) {
            setNotice(`This action ${blockedReason}.`)
            return
        }
        if (action.destructive) {
            onRequestConfirm(action)
            return
        }
        // Copy and pin stay open to report what happened; everything else
        // closes so the verb can own the screen (a sheet, a navigation).
        const staysOpen =
            action.id === 'shell.copy-link' ||
            action.id === 'shell.pin-page'
        if (!staysOpen) onNavigate()
        try {
            await action.run()
            if (action.id === 'shell.copy-link') setNotice('Link copied')
        } catch {
            if (action.id === 'shell.copy-link') setNotice('Could not copy')
        }
    }

    return (
        <Command shouldFilter={false} label="Command palette">
            <CommandInput
                autoFocus
                placeholder="Search pages, projects, services, runs, nodes — type > for actions"
                value={query}
                onValueChange={setQuery}
            />
            <CommandList className="max-h-105">
                {!verbMode && pinnedRows.length > 0 ? (
                    <CommandGroup heading="Pinned">
                        {pinnedRows.map((row) => (
                            <PaletteRow
                                key={`pinned:${row.ref.kind}:${row.ref.id}`}
                                row={row}
                                pinned
                                onPin={() => {
                                    togglePin(row.ref)
                                }}
                                onOpen={() => {
                                    go(row.ref.href, row.ref)
                                }}
                                trailing={
                                    <span className="text-muted-foreground mr-1 hidden truncate text-xs sm:inline">
                                        {row.ref.hint ?? row.ref.group}
                                    </span>
                                }
                            />
                        ))}
                    </CommandGroup>
                ) : null}

                {recentRows.length > 0 ? (
                    <CommandGroup heading="Recent">
                        {recentRows.map((row) => (
                            <PaletteRow
                                key={`recent:${row.ref.kind}:${row.ref.id}`}
                                row={row}
                                pinned={false}
                                onPin={() => {
                                    togglePin(row.ref)
                                }}
                                onOpen={() => {
                                    go(row.ref.href, row.ref)
                                }}
                                trailing={
                                    <span className="text-muted-foreground mr-1 truncate text-xs">
                                        {row.ref.group}
                                    </span>
                                }
                            />
                        ))}
                    </CommandGroup>
                ) : null}

                {verbMode
                    ? actions.length > 0 && (
                          <CommandGroup heading="Actions">
                              {actions.map(({ action, blockedReason }) => (
                                  <CommandItem
                                      key={action.id}
                                      value={action.id}
                                      disabled={blockedReason !== null}
                                      onSelect={() => {
                                          void runAction(
                                              action,
                                              blockedReason
                                          )
                                      }}
                                  >
                                      <TerminalSquare
                                          aria-hidden
                                          className="size-4"
                                      />
                                      <span className="flex-1 truncate">
                                          {action.label}
                                      </span>
                                      {blockedReason ? (
                                          <span className="text-muted-foreground mr-1 truncate text-xs">
                                              {blockedReason}
                                          </span>
                                      ) : action.description ? (
                                          <span className="text-muted-foreground mr-1 hidden truncate text-xs sm:inline">
                                              {action.description}
                                          </span>
                                      ) : null}
                                      {action.keys ? (
                                          <CommandShortcut>
                                              {action.keys}
                                          </CommandShortcut>
                                      ) : null}
                                  </CommandItem>
                              ))}
                          </CommandGroup>
                      )
                    : null}

                {/* Pinned rows lead; every unpinned destination follows in rail order. */}
                {navGroups.map(([groupLabel, entries]) => (
                    <CommandGroup key={groupLabel} heading={groupLabel}>
                        {entries.map((entry) => (
                            <PaletteRow
                                key={entry.id}
                                row={{
                                    ref: {
                                        kind: 'nav',
                                        id: entry.id,
                                        label: entry.label,
                                        hint: entry.hint,
                                        href: entry.href,
                                        group: entry.group,
                                    },
                                    icon: entry.icon,
                                    shortcut: entry.shortcut,
                                }}
                                pinned={false}
                                onPin={() => {
                                    togglePin({
                                        kind: 'nav',
                                        id: entry.id,
                                        label: entry.label,
                                        hint: entry.hint,
                                        href: entry.href,
                                        group: entry.group,
                                    })
                                }}
                                onOpen={() => {
                                    go(entry.href, {
                                        kind: 'nav',
                                        id: entry.id,
                                        label: entry.label,
                                        hint: entry.hint,
                                        href: entry.href,
                                        group: entry.group,
                                    })
                                }}
                                trailing={
                                    entry.hint ? (
                                        <span className="text-muted-foreground mr-1 hidden truncate text-xs sm:inline">
                                            {entry.hint}
                                        </span>
                                    ) : null
                                }
                            />
                        ))}
                    </CommandGroup>
                ))}

                {!verbMode ? (
                    <EntityResults
                        term={debouncedTerm}
                        capabilities={capabilities}
                        hiddenKeys={pinnedKeys}
                        onResults={setEntities}
                        onOpen={(entity) => {
                            go(entity.href, {
                                kind: entity.kind,
                                id: entity.id,
                                label: entity.label,
                                hint: entity.hint,
                                href: entity.href,
                                group: KIND_LABELS[entity.kind],
                            })
                        }}
                    />
                ) : null}

                {total === 0 ? (
                    <CommandEmpty className="flex flex-col items-center gap-1 py-10 text-center">
                        <p className="text-foreground text-sm font-medium">
                            {term === ''
                                ? 'Start typing to search'
                                : `Nothing found for “${term}”`}
                        </p>
                        <p className="text-muted-foreground text-sm">
                            {verbMode
                                ? 'No action here matches. Actions come from the page you are on.'
                                : 'Try a page name (nodes, network), a project, a service, a run, or > for actions.'}
                        </p>
                    </CommandEmpty>
                ) : null}
            </CommandList>

            <div className="border-border/60 text-muted-foreground flex items-center justify-between gap-3 border-t px-3 py-2 text-xs">
                <span aria-live="polite">
                    {notice ??
                        `${String(total)} ${total === 1 ? 'result' : 'results'}`}
                </span>
                <span className="hidden sm:inline">
                    {verbMode ? 'Verbs' : 'Pages first · > for actions'}
                </span>
            </div>
        </Command>
    )
}

/**
 * One palette row. The star is a pointer affordance beside the row's select
 * action; it stays out of the tab order so a list of rows remains one stop.
 */
function PaletteRow({
    row,
    pinned,
    onPin,
    onOpen,
    trailing,
}: {
    row: { ref: PaletteRef; icon: LucideIcon; shortcut?: string }
    pinned: boolean
    onPin: () => void
    onOpen: () => void
    trailing?: ReactNode
}) {
    const Icon = row.icon
    return (
        <CommandItem
            value={`${row.ref.kind}:${row.ref.id}`}
            onSelect={onOpen}
        >
            <Icon aria-hidden className="size-4" />
            <span className="flex-1 truncate">{row.ref.label}</span>
            {trailing}
            {row.shortcut ? (
                <CommandShortcut>{row.shortcut}</CommandShortcut>
            ) : null}
            <button
                type="button"
                tabIndex={-1}
                aria-label={
                    pinned
                        ? `Unpin ${row.ref.label}`
                        : `Pin ${row.ref.label}`
                }
                aria-pressed={pinned}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring shrink-0 rounded p-0.5 focus-visible:ring-2"
                onClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    onPin()
                }}
                onPointerDown={(event) => {
                    event.stopPropagation()
                }}
            >
                <Star
                    aria-hidden
                    className={cn('size-4', pinned && 'fill-current')}
                />
            </button>
        </CommandItem>
    )
}

/**
 * Entity results. The provider branch and the fallback are separate components
 * so the list queries never mount when the endpoint is installed.
 */
function EntityResults({
    term,
    capabilities,
    hiddenKeys,
    onResults,
    onOpen,
}: {
    term: string
    capabilities: readonly Permission[]
    hiddenKeys: ReadonlySet<string>
    onResults: (entities: PaletteEntity[]) => void
    onOpen: (entity: PaletteEntity) => void
}) {
    const provider = currentPaletteSearch()
    return provider ? (
        <ProviderResults
            provider={provider}
            term={term}
            hiddenKeys={hiddenKeys}
            onResults={onResults}
            onOpen={onOpen}
        />
    ) : (
        <FallbackResults
            term={term}
            capabilities={capabilities}
            hiddenKeys={hiddenKeys}
            onResults={onResults}
            onOpen={onOpen}
        />
    )
}

function ResultGroups({
    entities,
    hiddenKeys,
    onOpen,
}: {
    entities: PaletteEntity[]
    hiddenKeys: ReadonlySet<string>
    onOpen: (entity: PaletteEntity) => void
}) {
    const groups = new Map<PaletteKind, PaletteEntity[]>()
    for (const entity of entities) {
        if (hiddenKeys.has(`${entity.kind}:${entity.id}`)) continue
        groups.set(entity.kind, [...(groups.get(entity.kind) ?? []), entity])
    }
    return (
        <>
            {Array.from(groups.entries()).map(([kind, rows]) => {
                const Icon = KIND_ICONS[kind]
                return (
                    <CommandGroup key={kind} heading={KIND_LABELS[kind]}>
                        {rows.map((entity) => (
                            <CommandItem
                                key={`${entity.kind}:${entity.id}`}
                                value={`${entity.kind}:${entity.id}`}
                                onSelect={() => {
                                    onOpen(entity)
                                }}
                            >
                                <Icon aria-hidden className="size-4" />
                                <span className="flex-1 truncate">
                                    {entity.label}
                                </span>
                                {entity.hint ? (
                                    <span className="text-muted-foreground mr-1 truncate text-xs">
                                        {entity.hint}
                                    </span>
                                ) : null}
                            </CommandItem>
                        ))}
                    </CommandGroup>
                )
            })}
        </>
    )
}

const KIND_LABELS: Record<PaletteKind, string> = {
    project: 'Projects',
    service: 'Services',
    deployment: 'Deployments',
    node: 'Nodes',
    environment: 'Environments',
}

/** Stable empty list: `results` must not change identity every render. */
const EMPTY_RESULTS: PaletteEntity[] = []

/** The one call, when the endpoint lands. Two characters minimum, 8 a kind. */
function ProviderResults({
    provider,
    term,
    hiddenKeys,
    onResults,
    onOpen,
}: {
    provider: PaletteSearch
    term: string
    hiddenKeys: ReadonlySet<string>
    onResults: (entities: PaletteEntity[]) => void
    onOpen: (entity: PaletteEntity) => void
}) {
    // The answer is tagged with the term it belongs to, so a slower reply for
    // an older term can never render as the current one. Below two characters
    // the derived list is empty without writing state from an effect.
    const [answer, setAnswer] = useState<{
        term: string
        entities: PaletteEntity[]
    }>({ term: '', entities: EMPTY_RESULTS })

    const results = useMemo(
        () =>
            term.length >= 2 && answer.term === term
                ? answer.entities
                : EMPTY_RESULTS,
        [answer, term]
    )

    useEffect(() => {
        if (term.length < 2) return
        let cancelled = false
        provider
            .search({
                q: term,
                kinds: ['project', 'service', 'deployment', 'node'],
                limit: 8,
            })
            .then((next) => {
                if (!cancelled) setAnswer({ term, entities: next })
            })
            .catch(() => {
                if (!cancelled) setAnswer({ term, entities: EMPTY_RESULTS })
            })
        return () => {
            cancelled = true
        }
    }, [provider, term])

    useEffect(() => {
        onResults(results)
    }, [results, onResults])

    return (
        <ResultGroups
            entities={results}
            hiddenKeys={hiddenKeys}
            onOpen={onOpen}
        />
    )
}

/**
 * Fallback until the endpoint lands: one list read per kind, filtered by the
 * endpoint's own `q` (server-side), `limit: 8`, no offset scan. Four kinds at
 * most, only after two characters — opening the palette reads nothing.
 *
 * Environments are absent: there is no cross-project environment list, and a
 * per-project read would be a fake search. They arrive with the endpoint.
 */
function FallbackResults({
    term,
    capabilities,
    hiddenKeys,
    onResults,
    onOpen,
}: {
    term: string
    capabilities: readonly Permission[]
    hiddenKeys: ReadonlySet<string>
    onResults: (entities: PaletteEntity[]) => void
    onOpen: (entity: PaletteEntity) => void
}) {
    const searching = term.length >= 2
    const enabled = (permission: Permission) =>
        searching && can(capabilities, permission)

    const projects = useQuery({
        ...projectEndpoints.list.queryOptions({
            input: {
                query: {
                    limit: 8,
                    offset: 0,
                    sortBy: 'name',
                    sortDirection: 'asc',
                    // The list filters by column, not by a free-text `q`.
                    filter: {
                        name: { operator: 'ilike', value: `%${term}%` },
                    },
                },
            },
        }),
        enabled: enabled('project:read'),
    })
    const services = useQuery({
        ...serviceEndpoints.crud.list.queryOptions({
            input: {
                query: {
                    limit: 8,
                    offset: 0,
                    sortBy: 'name',
                    sortDirection: 'asc',
                    filter: {
                        name: { operator: 'ilike', value: `%${term}%` },
                    },
                },
            },
        }),
        enabled: enabled('service:read'),
    })
    const deployments = useQuery({
        ...deploymentEndpoints.list.queryOptions({
            input: {
                query: {
                    limit: 8,
                    offset: 0,
                    // A run has no name to search: the eight newest are read and
                    // matched on this side against the id, status and environment
                    // the row already carries.
                    sortBy: 'createdAt',
                    sortDirection: 'desc',
                },
            },
        }),
        enabled: enabled('deployment:read'),
    })
    const nodes = useQuery({
        // The fleet contract takes no filter: the palette matches on this side
        // and keeps the same eight-row ceiling the other lists get server-side.
        ...fleetEndpoints.listServers.queryOptions({ input: {} }),
        enabled: enabled('node:read'),
    })

    // The list payload crosses a server boundary: treat it as `unknown` and
    // read named columns instead of trusting the inferred client type.
    const projectPage: unknown = projects.data
    const servicePage: unknown = services.data
    const deploymentPage: unknown = deployments.data
    const nodePage: unknown = nodes.data

    const results = useMemo<PaletteEntity[]>(() => {
        if (!searching) return []
        const projectEntities: PaletteEntity[] = pageRows(projectPage).flatMap(
            (row) => {
                const id = readText(row, 'id')
                if (id === null) return []
                return [
                    {
                        id,
                        kind: 'project' as const,
                        label: readText(row, 'name') ?? id,
                        href: AuthDashboardProjectsProjectId({ projectId: id }),
                    },
                ]
            }
        )
        const serviceEntities: PaletteEntity[] = pageRows(servicePage).flatMap(
            (row) => {
                const id = readText(row, 'id')
                const projectId = readText(row, 'projectId')
                if (id === null || projectId === null) return []
                return [
                    {
                        id,
                        kind: 'service' as const,
                        label: readText(row, 'name') ?? id,
                        href: AuthDashboardProjectsProjectIdServicesServiceId({
                            projectId,
                            serviceId: id,
                        }),
                    },
                ]
            }
        )
        const deploymentEntities: PaletteEntity[] = pageRows(deploymentPage)
            .filter((row) => {
                const id = readText(row, 'id') ?? ''
                const status = readText(row, 'status') ?? ''
                const environment = readText(row, 'environment') ?? ''
                return (
                    matches(id, term) ||
                    matches(status, term) ||
                    matches(environment, term)
                )
            })
            .slice(0, 8)
            .flatMap((row) => {
                const id = readText(row, 'id')
                if (id === null) return []
                const status = readText(row, 'status')
                const environment = readText(row, 'environment')
                return [
                    {
                        id,
                        kind: 'deployment' as const,
                        label: `Run ${id.slice(0, 8)}`,
                        hint: [status, environment]
                            .filter(Boolean)
                            .join(' · '),
                        href: AuthDashboardDeploymentsDeploymentId({
                            deploymentId: id,
                        }),
                    },
                ]
            })
        const nodeEntities: PaletteEntity[] = pageRows(nodePage, 'items')
            .filter(
                (row) =>
                    matches(readText(row, 'displayName') ?? '', term) ||
                    matches(readText(row, 'nodeId') ?? '', term)
            )
            .slice(0, 8)
            .flatMap((row) => {
                const id = readText(row, 'nodeId')
                if (id === null) return []
                const status = readText(row, 'status')
                return [
                    {
                        id,
                        kind: 'node' as const,
                        label: readText(row, 'displayName') ?? id,
                        hint: status ?? undefined,
                        href: AuthDashboardNodesNodeId({ nodeId: id }),
                    },
                ]
            })
        return [
            ...projectEntities,
            ...serviceEntities,
            ...deploymentEntities,
            ...nodeEntities,
        ]
    }, [
        searching,
        projectPage,
        servicePage,
        deploymentPage,
        nodePage,
    ])

    useEffect(() => {
        onResults(results)
    }, [results, onResults])

    return (
        <ResultGroups
            entities={results}
            hiddenKeys={hiddenKeys}
            onOpen={onOpen}
        />
    )
}
