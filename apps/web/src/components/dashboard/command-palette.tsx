'use client'

import { Clock, FolderKanban, Server, TerminalSquare } from 'lucide-react'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'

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

import type { Permission } from '@deployer/auth/authz'

import { useProjectList } from '@/domains/project/hooks'
import { useServiceList } from '@/domains/service/hooks'
import { useCapabilities } from '@/lib/access/permissions'
import {
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'

import { subscribeCommandPalette } from './command-palette-store'
import {
    SHELL_ACTIONS,
    availableActions,
    useRegisteredKeymap,
    type ActionDef,
} from './keymap'
import {
    isStringArray,
    pushRecent,
    readStoredJson,
    writeStoredJson,
} from './persisted-state'
import { visibleHomeRows, visibleSections, type Destination } from './sections'

import type { LucideIcon } from 'lucide-react'

// ─── server search contract ────────────────────────────────────────────────
// The palette asks for this shape; the endpoint does not exist yet. Until it
// does, the built-in fallback below runs the ordinary list queries with a
// server-side `name ilike` filter — still one request per kind, no 100-row
// window and no client-side fuzzy pass.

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
function pageRows(page: unknown): Record<string, unknown>[] {
    if (typeof page !== 'object' || page === null) return []
    const rows = (page as { data?: unknown }).data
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
 * project or service; prefix with `>` to run a verb. Registered once in the
 * dashboard layout.
 *
 * NOTHING IS QUERIED UNTIL IT OPENS: the body (and therefore its queries) mounts
 * with the dialog, so the dashboard shell issues zero list reads of its own.
 */
export function CommandPalette() {
    const [open, setOpen] = useState(false)

    useEffect(
        () =>
            subscribeCommandPalette(() => {
                setOpen(true)
            }),
        []
    )

    return (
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
                    />
                ) : null}
            </DialogContent>
        </Dialog>
    )
}

function PaletteBody({ onNavigate }: { onNavigate: () => void }) {
    const router = useRouter()
    const pathname = usePathname()
    const capabilities = useCapabilities()
    const registered = useRegisteredKeymap()

    const [query, setQuery] = useState('')
    // Read once per open: the body mounts with the dialog, and the store is
    // written on every jump, so a remount already sees the latest list.
    const [recent] = useState<string[]>(() =>
        readStoredJson<string[]>(RECENT_KEY, [], isStringArray)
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

    const navGroups = useMemo(() => {
        const groups = new Map<string, PaletteEntry[]>()
        for (const entry of navRows) {
            groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
        }
        return Array.from(groups.entries())
    }, [navRows])

    const recentRows = useMemo(
        () =>
            term === '' && !verbMode
                ? recent.flatMap(
                      (id) => navEntries.find((e) => e.id === id) ?? []
                  )
                : [],
        [recent, navEntries, term, verbMode]
    )

    const actions = useMemo(() => {
        if (!verbMode) return []
        // Shell verbs first, then whatever the mounted page registered. The
        // gate is the same one the sheet uses: absent, never disabled.
        return availableActions([...SHELL_ACTIONS, ...registered.actions], {
            pathname,
            capabilities,
        }).filter((action) =>
            matches(`${action.label} ${action.description ?? ''}`, term)
        )
    }, [verbMode, registered.actions, term, capabilities, pathname])

    const entityRows = verbMode ? [] : entities
    const total =
        navRows.length + recentRows.length + actions.length + entityRows.length

    useEffect(() => {
        if (notice === null) return
        const timer = setTimeout(() => {
            setNotice(null)
        }, 1500)
        return () => {
            clearTimeout(timer)
        }
    }, [notice])

    const go = (href: string, entryId?: string) => {
        if (entryId) {
            writeStoredJson(
                RECENT_KEY,
                pushRecent(
                    readStoredJson<string[]>(RECENT_KEY, [], isStringArray),
                    entryId
                )
            )
        }
        onNavigate()
        router.push(href)
    }

    const runAction = async (action: ActionDef) => {
        // Copy stays open to report what happened; everything else closes so
        // the verb can own the screen (a confirm, a sheet, a navigation).
        if (action.id !== 'shell.copy-link') onNavigate()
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
                placeholder="Search pages, projects, services — type > for actions"
                value={query}
                onValueChange={setQuery}
            />
            <CommandList className="max-h-105">
                {recentRows.length > 0 ? (
                    <CommandGroup heading="Recent">
                        {recentRows.map((entry) => (
                            <CommandItem
                                key={`recent:${entry.id}`}
                                value={`recent:${entry.id}`}
                                onSelect={() => {
                                    go(entry.href, entry.id)
                                }}
                            >
                                <Clock className="size-4" />
                                <span className="flex-1 truncate">
                                    {entry.label}
                                </span>
                                <span className="text-muted-foreground mr-1 truncate text-xs">
                                    {entry.group}
                                </span>
                            </CommandItem>
                        ))}
                    </CommandGroup>
                ) : null}

                {verbMode
                    ? actions.length > 0 && (
                          <CommandGroup heading="Actions">
                              {actions.map((action) => (
                                  <CommandItem
                                      key={action.id}
                                      value={action.id}
                                      onSelect={() => {
                                          void runAction(action)
                                      }}
                                  >
                                      <TerminalSquare className="size-4" />
                                      <span className="flex-1 truncate">
                                          {action.label}
                                      </span>
                                      {action.description ? (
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

                {/* Recent first (≤5), then every destination in rail order. */}
                {navGroups.map(([groupLabel, entries]) => (
                    <CommandGroup key={groupLabel} heading={groupLabel}>
                        {entries.map((entry) => (
                            <CommandItem
                                key={entry.id}
                                value={entry.id}
                                onSelect={() => {
                                    go(entry.href, entry.id)
                                }}
                            >
                                <entry.icon className="size-4" />
                                <span className="flex-1 truncate">
                                    {entry.label}
                                </span>
                                {entry.hint ? (
                                    <span className="text-muted-foreground mr-1 hidden truncate text-xs sm:inline">
                                        {entry.hint}
                                    </span>
                                ) : null}
                                {entry.shortcut ? (
                                    <CommandShortcut>
                                        {entry.shortcut}
                                    </CommandShortcut>
                                ) : null}
                            </CommandItem>
                        ))}
                    </CommandGroup>
                ))}

                {!verbMode ? (
                    <EntityResults
                        term={debouncedTerm}
                        onResults={setEntities}
                        onOpen={(href) => {
                            go(href)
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
                                : 'Try a page name (nodes, network), a project, a service, or > for actions.'}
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
 * Entity results. The provider branch and the fallback are separate components
 * so the list queries never mount when the endpoint is installed.
 */
function EntityResults({
    term,
    onResults,
    onOpen,
}: {
    term: string
    onResults: (entities: PaletteEntity[]) => void
    onOpen: (href: string) => void
}) {
    const provider = currentPaletteSearch()
    return provider ? (
        <ProviderResults
            provider={provider}
            term={term}
            onResults={onResults}
            onOpen={onOpen}
        />
    ) : (
        <FallbackResults term={term} onResults={onResults} onOpen={onOpen} />
    )
}

function ResultGroups({
    entities,
    onOpen,
}: {
    entities: PaletteEntity[]
    onOpen: (href: string) => void
}) {
    const groups = new Map<PaletteKind, PaletteEntity[]>()
    for (const entity of entities) {
        groups.set(entity.kind, [...(groups.get(entity.kind) ?? []), entity])
    }
    return (
        <>
            {Array.from(groups.entries()).map(([kind, rows]) => (
                <CommandGroup key={kind} heading={KIND_LABELS[kind]}>
                    {rows.map((entity) => (
                        <CommandItem
                            key={`${entity.kind}:${entity.id}`}
                            value={`${entity.kind}:${entity.id}`}
                            onSelect={() => {
                                onOpen(entity.href)
                            }}
                        >
                            {kind === 'project' ? (
                                <FolderKanban className="size-4" />
                            ) : (
                                <Server className="size-4" />
                            )}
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
            ))}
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

/** Server search, when the endpoint lands. */
function ProviderResults({
    provider,
    term,
    onResults,
    onOpen,
}: {
    provider: PaletteSearch
    term: string
    onResults: (entities: PaletteEntity[]) => void
    onOpen: (href: string) => void
}) {
    const [results, setResults] = useState<PaletteEntity[]>([])

    useEffect(() => {
        let cancelled = false
        const limit = term.length >= 2 ? 8 : 6
        provider
            .search({ q: term, kinds: ['project', 'service'], limit })
            .then((next) => {
                if (!cancelled) setResults(next)
            })
            .catch(() => {
                if (!cancelled) setResults([])
            })
        return () => {
            cancelled = true
        }
    }, [provider, term])

    useEffect(() => {
        onResults(results)
    }, [results, onResults])

    return <ResultGroups entities={results} onOpen={onOpen} />
}

/**
 * Fallback until the endpoint lands: the existing list queries, name-filtered
 * server-side (`name ilike`), 6–8 rows per kind. It cannot reach a target
 * outside the first page by id, and it never scans 100 rows in the browser.
 */
function FallbackResults({
    term,
    onResults,
    onOpen,
}: {
    term: string
    onResults: (entities: PaletteEntity[]) => void
    onOpen: (href: string) => void
}) {
    const searching = term.length >= 2
    const limit = searching ? 8 : 6
    const filter = searching
        ? { name: { operator: 'ilike' as const, value: `%${term}%` } }
        : undefined

    const projects = useProjectList({
        query: {
            limit,
            offset: 0,
            ...(filter ? { filter } : {}),
            ...(searching
                ? { sortBy: 'name' as const, sortDirection: 'asc' as const }
                : {}),
        },
    })
    const services = useServiceList({
        query: {
            limit,
            offset: 0,
            ...(filter ? { filter } : {}),
            ...(searching
                ? { sortBy: 'name' as const, sortDirection: 'asc' as const }
                : {}),
        },
    })

    // The list payload crosses a server boundary: treat it as `unknown` and
    // read named columns instead of trusting the inferred client type.
    const projectPage: unknown = projects.data
    const servicePage: unknown = services.data

    const results = useMemo<PaletteEntity[]>(() => {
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
        return [...projectEntities, ...serviceEntities]
    }, [projectPage, servicePage])

    useEffect(() => {
        onResults(results)
    }, [results, onResults])

    return <ResultGroups entities={results} onOpen={onOpen} />
}
