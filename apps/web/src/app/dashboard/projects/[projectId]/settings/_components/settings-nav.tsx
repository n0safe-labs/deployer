'use client'

import { cn } from '@/lib/utils'
import { AuthDashboardProjectsProjectIdSettings } from '@/routes'

import { SETTINGS_SECTIONS, type SettingsSection } from '../_utils/sections'

/**
 * In-page nav for the settings route. Each entry is a real address
 * (`?section=`), so a section is linkable, reloadable and walkable with Back —
 * the five stacked cards it replaces had no URL at all.
 *
 * Horizontal strip below `md`, left column above it: the form template is 880
 * wide and a 10 rem rail is the only thing that fits beside it.
 */
export function SettingsNav({
    projectId,
    active,
}: {
    projectId: string
    active: SettingsSection
}) {
    return (
        <nav
            aria-label="Settings sections"
            className="border-border/60 flex gap-1 overflow-x-auto border-b pb-1 md:flex-col md:gap-0.5 md:overflow-visible md:border-r md:border-b-0 md:pr-4 md:pb-0"
        >
            {SETTINGS_SECTIONS.map((section) => {
                const current = section.id === active
                return (
                    <AuthDashboardProjectsProjectIdSettings.Link
                        key={section.id}
                        projectId={projectId}
                        search={{ section: section.id }}
                        aria-current={current ? 'page' : undefined}
                        className={cn(
                            'rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors',
                            'focus-visible:ring-ring/60 focus-visible:ring-2 focus-visible:outline-none',
                            current
                                ? 'bg-muted text-foreground font-medium'
                                : 'text-muted-foreground hover:text-foreground'
                        )}
                    >
                        {section.label}
                    </AuthDashboardProjectsProjectIdSettings.Link>
                )
            })}
        </nav>
    )
}
