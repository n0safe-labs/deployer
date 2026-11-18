'use client'

import {
    Boxes,
    Layers3,
    LayoutDashboard,
    Settings2,
    type LucideIcon,
} from 'lucide-react'

import { cn } from '@/lib/utils'
import {
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdEnvironments,
    AuthDashboardProjectsProjectIdSettings,
    AuthDashboardServices,
} from '@/routes'

import type { ReactNode } from 'react'

/**
 * The project's tabs, declared once.
 *
 * The strip and the active state used to be two derivations — six entries in one
 * array, five branches in the layout's ternary — so `Deployments` could be
 * declared and never current (`D3`). One array is now the only list and
 * `activeProjectSection` the only rule: a tab is current when the layout segment
 * under `[projectId]` is its segment, and the project root is Overview.
 *
 * `Services` is the one entry that is not a project route: the scoped list lives
 * at `/services?project=` (one paged owner per table), while this project's own
 * service pages remain under the segment — so the tab is current for the whole
 * service subtree even though its href leaves the shell.
 */
type ProjectSectionKey = 'overview' | 'services' | 'environments' | 'settings'

interface ProjectSection {
    key: ProjectSectionKey
    title: string
    icon: LucideIcon
    /** `useSelectedLayoutSegment()` value that makes this tab current. */
    segment: string | null
}

const PROJECT_SECTIONS: readonly ProjectSection[] = [
    { key: 'overview', title: 'Overview', icon: LayoutDashboard, segment: null },
    { key: 'services', title: 'Services', icon: Boxes, segment: 'services' },
    {
        key: 'environments',
        title: 'Environments',
        icon: Layers3,
        segment: 'environments',
    },
    { key: 'settings', title: 'Settings', icon: Settings2, segment: 'settings' },
]

/**
 * Exactly one tab is current on every project URL: a segment the array does not
 * name (a nested page added later) falls back to Overview rather than leaving the
 * strip with none.
 */
function activeProjectSection(
    segment: string | null | undefined
): ProjectSectionKey {
    return (
        PROJECT_SECTIONS.find(
            (section) => section.segment === (segment ?? null)
        )?.key ?? 'overview'
    )
}

/**
 * The project tab strip: route-backed tabs, exactly one `aria-current` per URL.
 *
 * `SectionNav` from wave 1 binds a route that takes no params, and every project
 * route takes `projectId`, so the link builder is bound here: the same underline
 * geometry, one entry per `PROJECT_SECTIONS` row, and no second active-state
 * derivation to drift from the array.
 */
export function ProjectSectionNav({
    projectId,
    active,
}: {
    projectId: string
    /** The layout segment under `[projectId]`; `null` on the overview. */
    active: string | null
}) {
    const current = activeProjectSection(active)

    const linkProps = (key: ProjectSectionKey) => {
        const isCurrent = current === key
        return {
            className: cn(
                '-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors',
                isCurrent
                    ? 'border-primary text-foreground font-medium'
                    : 'text-muted-foreground hover:text-foreground border-transparent'
            ),
            'aria-current': isCurrent ? ('page' as const) : undefined,
        }
    }

    const renderLink = (key: ProjectSectionKey, children: ReactNode) => {
        switch (key) {
            case 'overview':
                return (
                    <AuthDashboardProjectsProjectId.Link
                        projectId={projectId}
                        {...linkProps(key)}
                    >
                        {children}
                    </AuthDashboardProjectsProjectId.Link>
                )
            case 'services':
                return (
                    <AuthDashboardServices.Link
                        search={{ project: projectId }}
                        {...linkProps(key)}
                    >
                        {children}
                    </AuthDashboardServices.Link>
                )
            case 'environments':
                return (
                    <AuthDashboardProjectsProjectIdEnvironments.Link
                        projectId={projectId}
                        {...linkProps(key)}
                    >
                        {children}
                    </AuthDashboardProjectsProjectIdEnvironments.Link>
                )
            case 'settings':
                return (
                    <AuthDashboardProjectsProjectIdSettings.Link
                        projectId={projectId}
                        {...linkProps(key)}
                    >
                        {children}
                    </AuthDashboardProjectsProjectIdSettings.Link>
                )
        }
    }

    return (
        <nav
            aria-label="Project sections"
            className="-mb-2 flex gap-1 overflow-x-auto border-b"
        >
            {PROJECT_SECTIONS.map((section) => {
                const Icon = section.icon
                return (
                    <span key={section.key} className="contents">
                        {renderLink(
                            section.key,
                            <>
                                <Icon className="size-4" aria-hidden />
                                {section.title}
                            </>
                        )}
                    </span>
                )
            })}
        </nav>
    )
}
