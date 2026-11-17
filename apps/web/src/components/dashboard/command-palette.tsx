'use client'

import { Clock } from 'lucide-react'
import { FolderKanban, Server, type LucideIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'

import {
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    CommandSeparator,
    CommandShortcut,
} from '@n0safe-labs/ui/components/shadcn/command'

import { useProjectList } from '@/domains/project/hooks'
import { useServiceList } from '@/domains/service/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'
import {
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'

// `useSession` is no longer needed here: the admin gate moved to the shared hook.
import { subscribeCommandPalette } from './command-palette-store'
import { fuzzyMatch } from './fuzzy'
import { visibleNavGroups } from './navigation'
import {
    isStringArray,
    pushRecent,
    readStoredJson,
    writeStoredJson,
} from './persisted-state'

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

const RECENT_KEY = 'deployer.palette.recent'

/**
 * The palette's navigation section, flattened from the shared navigation model.
 *
 * Flattened rather than written out here, because this list used to duplicate
 * the sidebar's catalogue and drifted from it: the two surfaces offered the
 * same pages under different names. The group label is kept as a prefix because
 * the palette draws no group headers — without it, "Containers" is
 * indistinguishable from any other container-flavoured result.
 */
function navigationEntries(isAdmin: boolean): PaletteEntry[] {
    return visibleNavGroups(isAdmin).flatMap((group) =>
        group.items.map((item) => ({
            id: `nav:${group.id}:${item.url}`,
            label: item.title,
            group: group.label,
            hint: item.hint,
            icon: item.icon,
            href: item.url,
            shortcut: item.shortcut,
            keywords: `${item.keywords ?? ''} ${group.label}`.trim(),
        }))
    )
}

interface ProjectLike {
    id: string
    name?: string | null
}
interface ServiceLike {
    id: string
    name?: string | null
    projectId?: string | null
}

/**
 * The text cmdk's own filter sees. The list is already narrowed by
 * `fuzzyMatch` over label + hint + keywords, and cmdk filters a second time on
 * `value`, so `value` must contain that same corpus — otherwise a hit that came
 * from `keywords`/`hint` (or a project name) is filtered straight back out.
 */
function entryValue(...parts: (string | null | undefined)[]): string {
    return parts.filter(Boolean).join(' ')
}

/**
 * CommandPalette — the operator's keyboard. ⌘K opens it; type to fuzzy-search
 * routes, projects, and services; ↑↓ to move; ↵ to jump. Registered once in
 * the dashboard layout.
 */
export function CommandPalette() {
    const router = useRouter()
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const [recent, setRecent] = useState<string[]>([])

    // Mirrors the rail's gate: someone who cannot see the Admin Panel in the
    // sidebar should not be offered its pages by search either. Both call the one
    // rule in `@/lib/access/platform-role`, so they cannot disagree.
    const isAdmin = useIsPlatformAdmin()
    const navEntries = useMemo(() => navigationEntries(isAdmin), [isAdmin])

    const { data: projectsData } = useProjectList({
        query: { limit: 100, offset: 0 },
    })
    const { data: servicesData } = useServiceList({
        query: { limit: 100, offset: 0 },
    })

    // Memoised on the query result, not rebuilt per render: these feed the
    // `useMemo`s below, and a new array identity every render would make those
    // recompute on every keystroke for no reason.
    const projects = useMemo(
        () =>
            (projectsData as { data?: ProjectLike[] } | undefined)?.data ?? [],
        [projectsData]
    )
    const services = useMemo(
        () =>
            (
                (servicesData as { data?: ServiceLike[] } | undefined)?.data ??
                []
            ).filter((s) => s.projectId != null),
        [servicesData]
    )

    useEffect(
        () =>
            subscribeCommandPalette(() => {
                setRecent(
                    readStoredJson<string[]>(RECENT_KEY, [], isStringArray)
                )
                setOpen(true)
            }),
        []
    )

    const filteredNav = useMemo(() => {
        if (!query.trim()) return navEntries
        return navEntries.filter((entry) =>
            fuzzyMatch(
                `${entry.label} ${entry.hint ?? ''} ${entry.keywords ?? ''}`,
                query
            )
        )
    }, [query, navEntries])

    const filteredProjects = useMemo(() => {
        if (!query.trim()) return projects.slice(0, 6)
        return projects
            .filter((p) => fuzzyMatch(`${p.name ?? ''} ${p.id}`, query))
            .slice(0, 6)
    }, [projects, query])

    const filteredServices = useMemo(() => {
        if (!query.trim()) return services.slice(0, 6)
        return services
            .filter((s) => fuzzyMatch(`${s.name ?? ''} ${s.id}`, query))
            .slice(0, 6)
    }, [services, query])

    const noResults =
        filteredNav.length === 0 &&
        filteredProjects.length === 0 &&
        filteredServices.length === 0

    const navGroups = useMemo(() => {
        const groups = new Map<string, PaletteEntry[]>()
        for (const entry of filteredNav)
            groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
        return Array.from(groups.entries())
    }, [filteredNav])

    // Recently opened pages, only those the user can still see (nav is already role-filtered).
    const recentEntries = useMemo(
        () =>
            query.trim()
                ? []
                : recent.flatMap((id) => navEntries.filter((e) => e.id === id)),
        [recent, navEntries, query]
    )

    const go = (href: string, entryId?: string) => {
        if (entryId) {
            const next = pushRecent(
                readStoredJson<string[]>(RECENT_KEY, [], isStringArray),
                entryId
            )
            writeStoredJson(RECENT_KEY, next)
        }
        setOpen(false)
        setQuery('')
        router.push(href)
    }

    return (
        <CommandDialog
            open={open}
            onOpenChange={setOpen}
            title="Search the console"
            description="Jump to any page, project, or service"
        >
            <CommandInput
                placeholder="Search pages, projects, services…"
                value={query}
                onValueChange={setQuery}
            />
            <CommandList className="max-h-105">
                {noResults ? (
                    <CommandEmpty className="flex flex-col items-center gap-1 py-10 text-center">
                        <p className="text-foreground text-sm font-medium">
                            Nothing found for “{query}”
                        </p>
                        <p className="text-muted-foreground text-sm">
                            Try a page name (nodes, network), a project, or a
                            service. Press Esc to close.
                        </p>
                    </CommandEmpty>
                ) : null}

                {recentEntries.length > 0 ? (
                    <CommandGroup heading="Recent">
                        {recentEntries.map((entry) => (
                            <CommandItem
                                key={`recent:${entry.id}`}
                                value={entryValue(
                                    entry.label,
                                    entry.hint,
                                    entry.keywords
                                )}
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

                {navGroups.map(([groupLabel, entries]) => (
                    <CommandGroup key={groupLabel} heading={groupLabel}>
                        {entries.map((entry) => (
                            <CommandItem
                                key={entry.id}
                                value={entryValue(
                                    entry.label,
                                    entry.hint,
                                    entry.keywords
                                )}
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

                {filteredProjects.length > 0 ? (
                    <>
                        <CommandSeparator />
                        <CommandGroup heading="Projects">
                            {filteredProjects.map((project) => {
                                const name = project.name ?? project.id
                                return (
                                    <CommandItem
                                        key={`project:${project.id}`}
                                        value={entryValue(name, project.id)}
                                        onSelect={() => {
                                            go(
                                                AuthDashboardProjectsProjectId({
                                                    projectId: project.id,
                                                })
                                            )
                                        }}
                                    >
                                        <FolderKanban className="size-4" />
                                        <span className="flex-1 truncate">
                                            {name}
                                        </span>
                                        <span className="text-muted-foreground mr-1 text-xs">
                                            project
                                        </span>
                                    </CommandItem>
                                )
                            })}
                        </CommandGroup>
                    </>
                ) : null}

                {filteredServices.length > 0 ? (
                    <>
                        <CommandSeparator />
                        <CommandGroup heading="Services">
                            {filteredServices.map((service) => {
                                const name = service.name ?? service.id
                                const projectId = service.projectId ?? ''
                                return (
                                    <CommandItem
                                        key={`service:${service.id}`}
                                        value={entryValue(name, service.id)}
                                        onSelect={() => {
                                            go(
                                                AuthDashboardProjectsProjectIdServicesServiceId(
                                                    {
                                                        projectId,
                                                        serviceId: service.id,
                                                    }
                                                )
                                            )
                                        }}
                                    >
                                        <Server className="size-4" />
                                        <span className="flex-1 truncate">
                                            {name}
                                        </span>
                                        <span className="text-muted-foreground mr-1 text-xs">
                                            service
                                        </span>
                                    </CommandItem>
                                )
                            })}
                        </CommandGroup>
                    </>
                ) : null}
            </CommandList>
            <div className="border-border/60 text-muted-foreground flex items-center justify-between border-t px-3 py-2 text-xs">
                <span className="flex items-center gap-3">
                    <span>
                        <kbd className="border-border/60 bg-muted/40 rounded-sm border px-1.5 py-0.5 font-sans">
                            ↑↓
                        </kbd>{' '}
                        navigate
                    </span>
                    <span>
                        <kbd className="border-border/60 bg-muted/40 rounded-sm border px-1.5 py-0.5 font-sans">
                            ↵
                        </kbd>{' '}
                        open
                    </span>
                    <span>
                        <kbd className="border-border/60 bg-muted/40 rounded-sm border px-1.5 py-0.5 font-sans">
                            esc
                        </kbd>{' '}
                        close
                    </span>
                </span>
                <span className="hidden sm:inline">
                    Shortcuts: g then a letter (e.g. g p)
                </span>
            </div>
        </CommandDialog>
    )
}
