'use client'

import { ChevronRight, Plus } from 'lucide-react'
import Link from 'next/link'
import { useMemo, useState } from 'react'

import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from '@n0safe-labs/ui/components/shadcn/collapsible'
import {
    SidebarMenuItem,
    SidebarMenuSub,
    SidebarMenuSubButton,
    SidebarMenuSubItem,
} from '@n0safe-labs/ui/components/shadcn/sidebar'

import { useProject, useProjectList } from '@/domains/project/hooks'
import { useServiceList } from '@/domains/service/hooks'
import {
    AuthDashboardProjects,
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'

import { useStoredStringList } from './persisted-state'

interface NamedRow {
    id: string
    name: string
}
interface ServiceRow extends NamedRow {
    parentId?: string | null
    parent_id?: string | null
    projectId?: string
    project_id?: string
}

/** The pins slot: `{kind,id}` land in wave 3, the rail only reads it. */
const PINNED_PROJECTS_KEY = 'deployer.sidebar.pinnedProjects'

/**
 * Row budget. The rail is 14 destinations in groups of at most 7 visible rows;
 * the tree is a slot INSIDE the Workloads group, which already spends 4 rows on
 * Projects, Services, Deployments and Analytics. Three project rows keep the
 * group at 7.
 */
const MAX_PROJECT_ROWS = 3
/** Services under an expanded project: a peek, not a second inventory. */
const MAX_SERVICE_ROWS = 3
/** One page of names is enough to fill the slot and resolve its pins. */
const PROJECT_PAGE_LIMIT = 20

/**
 * The live project tree, drawn under the Workloads rows.
 *
 * Not a second navigation entry: the `Projects` row opens the list, this slot
 * jumps straight into the project (or service) you were last in. Pins first,
 * then the project that owns the current route, then the rest by recency — and
 * `All N projects` carries the real total, so the cap is never mistaken for the
 * inventory. There is no filter field: ⌘K is the one search (REWORK §2.1).
 */
export function SidebarProjectTree({ pathname }: { pathname: string }) {
    const [pinned] = useStoredStringList(PINNED_PROJECTS_KEY)
    const [expandedProject, setExpandedProject] = useState<string | null>(null)

    const { data: projectsData, isPending } = useProjectList({
        query: { limit: PROJECT_PAGE_LIMIT, offset: 0 },
    })
    const { data: servicesData } = useServiceList({
        query: { limit: PROJECT_PAGE_LIMIT, offset: 0 },
    })

    const page = projectsData as
        | { data?: NamedRow[]; meta?: { total?: number } }
        | undefined
    const allProjects = useMemo(() => page?.data ?? [], [page])
    const total = page?.meta?.total ?? allProjects.length
    const services = useMemo(
        () =>
            (servicesData as { data?: ServiceRow[] } | undefined)?.data ?? [],
        [servicesData]
    )

    // The project that owns the current route is always one of the rows, even
    // when it fell off the first page of names.
    const activeProjectId =
        /^\/dashboard\/projects\/([^/]+)/.exec(pathname)?.[1] ?? null
    const { data: activeProject } = useProject(activeProjectId ?? '')
    const openProject = expandedProject ?? activeProjectId

    const rows = useMemo(() => {
        const byId = new Map(allProjects.map((project) => [project.id, project]))
        if (activeProject != null) {
            byId.set(activeProject.id, {
                id: activeProject.id,
                name: activeProject.name,
            })
        }
        const ordered: NamedRow[] = []
        const add = (id: string | undefined) => {
            if (id === undefined || ordered.length >= MAX_PROJECT_ROWS) return
            const project = byId.get(id)
            if (project === undefined) return
            if (ordered.some((row) => row.id === project.id)) return
            ordered.push(project)
        }
        pinned.forEach(add)
        add(activeProjectId ?? undefined)
        allProjects.forEach((project) => {
            add(project.id)
        })
        return ordered
    }, [allProjects, activeProject, activeProjectId, pinned])

    return (
        <SidebarMenuItem className="group-data-[collapsible=icon]:hidden">
            <div className="flex items-center justify-between gap-2 px-2 pt-3 pb-1">
                <AuthDashboardProjects.Link
                    title={`All ${String(total)} projects`}
                    className="text-sidebar-foreground/70 hover:text-sidebar-foreground inline-flex max-md:min-h-11 max-md:items-center truncate text-xs font-medium"
                >
                    Projects
                    {total > 0 ? ` (${String(total)})` : ''}
                </AuthDashboardProjects.Link>
                <AuthDashboardProjects.Link
                    aria-label="New project"
                    title="New project — opens the Projects page"
                    className="text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-sidebar-ring inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs focus-visible:ring-2 focus-visible:outline-none max-md:min-h-11"
                >
                    <Plus className="size-3.5" aria-hidden />
                    New
                </AuthDashboardProjects.Link>
            </div>

            {isPending ? (
                // Rows, not the word "loading": the tree sits in the PPR shell,
                // and a sentence there reads as a stuck page.
                <div className="space-y-1 px-2 py-1" aria-hidden>
                    {[0, 1, 2].map((i) => (
                        <div
                            key={i}
                            className="bg-sidebar-accent/60 h-7 w-full rounded-md max-md:h-11"
                        />
                    ))}
                </div>
            ) : rows.length === 0 ? (
                <p className="text-muted-foreground px-2 py-1 text-xs">
                    No projects yet. Create one to see it here.
                </p>
            ) : (
                <SidebarMenuSub className="mx-2 px-1.5">
                    {rows.map((project) => {
                        const projectServices = services
                            .filter(
                                (s) =>
                                    (s.projectId === project.id ||
                                        s.project_id === project.id) &&
                                    s.parentId == null &&
                                    s.parent_id == null
                            )
                            .slice(0, MAX_SERVICE_ROWS)
                        const href = AuthDashboardProjectsProjectId({
                            projectId: project.id,
                        })
                        return (
                            <Collapsible
                                key={project.id}
                                open={openProject === project.id}
                                onOpenChange={(next) => {
                                    setExpandedProject(next ? project.id : '')
                                }}
                                className="group/sub"
                            >
                                <SidebarMenuSubItem>
                                    <div className="flex items-center">
                                        <SidebarMenuSubButton
                                            asChild
                                            isActive={pathname === href}
                                            className="min-w-0 flex-1 max-md:min-h-11"
                                        >
                                            <Link
                                                href={href}
                                                title={project.name}
                                            >
                                                <span className="truncate">
                                                    {project.name}
                                                </span>
                                            </Link>
                                        </SidebarMenuSubButton>
                                        <CollapsibleTrigger asChild>
                                            <button
                                                type="button"
                                                aria-label={`Toggle services of ${project.name}`}
                                                className="text-sidebar-foreground/70 hover:bg-sidebar-accent focus-visible:ring-sidebar-ring flex size-11 shrink-0 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none md:size-6"
                                            >
                                                <ChevronRight
                                                    className="size-3.5 transition-transform group-data-[state=open]/sub:rotate-90"
                                                    aria-hidden
                                                />
                                            </button>
                                        </CollapsibleTrigger>
                                    </div>
                                    <CollapsibleContent>
                                        <SidebarMenuSub className="mx-2 px-1.5">
                                            {projectServices.length === 0 ? (
                                                <li className="text-muted-foreground px-2 py-1 text-xs">
                                                    No services yet
                                                </li>
                                            ) : (
                                                projectServices.map((svc) => {
                                                    const svcHref =
                                                        AuthDashboardProjectsProjectIdServicesServiceId(
                                                            {
                                                                projectId:
                                                                    project.id,
                                                                serviceId:
                                                                    svc.id,
                                                            }
                                                        )
                                                    return (
                                                        <SidebarMenuSubItem
                                                            key={svc.id}
                                                        >
                                                            <SidebarMenuSubButton
                                                                asChild
                                                                isActive={
                                                                    pathname ===
                                                                    svcHref
                                                                }
                                                                className="max-md:min-h-11"
                                                            >
                                                                <Link
                                                                    href={
                                                                        svcHref
                                                                    }
                                                                    title={
                                                                        svc.name
                                                                    }
                                                                >
                                                                    <span className="truncate">
                                                                        {
                                                                            svc.name
                                                                        }
                                                                    </span>
                                                                </Link>
                                                            </SidebarMenuSubButton>
                                                        </SidebarMenuSubItem>
                                                    )
                                                })
                                            )}
                                        </SidebarMenuSub>
                                    </CollapsibleContent>
                                </SidebarMenuSubItem>
                            </Collapsible>
                        )
                    })}
                </SidebarMenuSub>
            )}
        </SidebarMenuItem>
    )
}
