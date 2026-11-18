'use client'

import {
    Sidebar,
    SidebarContent,
    SidebarFooter,
    SidebarGroup,
    SidebarGroupContent,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    SidebarRail,
    SidebarSeparator,
} from '@n0safe-labs/ui/components/shadcn/sidebar'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { SidebarBrand, RailRow, SectionLabel } from './DashboardSidebar'
import { visibleHomeRows, visibleSections } from './sections'

/**
 * DashboardSidebarSkeleton — the rail without a session.
 *
 * It renders the SAME catalogue rows, labels and links as the live rail, only
 * without active state, the queue badge and the capability-gated rows: with an
 * empty capability set, `visibleSections([])` is exactly the set every signed-in
 * session sees. Hydration therefore only ever ADDS rows (Access, Secrets,
 * Integrations) — never renames one, which is the `/dashboard`
 * "Dashboard → Command center" swap the audit found.
 */
export function DashboardSidebarSkeleton() {
    const homeRows = visibleHomeRows([])
    const sections = visibleSections([])

    return (
        <Sidebar collapsible="icon">
            <SidebarBrand />

            <SidebarContent>
                <SidebarGroup>
                    <SidebarGroupContent>
                        <SidebarMenu>
                            {homeRows.map((row) => (
                                <RailRow
                                    key={row.id}
                                    destination={row}
                                    pathname=""
                                    live={false}
                                />
                            ))}
                        </SidebarMenu>
                    </SidebarGroupContent>
                </SidebarGroup>

                <SidebarSeparator />

                {sections.map((section) => (
                    <SidebarGroup key={section.id}>
                        <SectionLabel section={section} />
                        <SidebarGroupContent>
                            <SidebarMenu>
                                {section.items.map((item) => (
                                    <RailRow
                                        key={item.id}
                                        destination={item}
                                        pathname=""
                                        live={false}
                                    />
                                ))}
                            </SidebarMenu>
                        </SidebarGroupContent>
                    </SidebarGroup>
                ))}
            </SidebarContent>

            <SidebarSeparator />

            {/* Only the session-dependent footer is a placeholder: there is no user yet. */}
            <SidebarFooter>
                <SidebarMenu>
                    <SidebarMenuItem>
                        <SidebarMenuButton size="lg" className="cursor-default">
                            <Skeleton className="h-8 w-8 rounded-lg" />
                            <div className="grid flex-1 gap-1.5">
                                <Skeleton className="h-4 w-24" />
                                <Skeleton className="h-3 w-32" />
                            </div>
                        </SidebarMenuButton>
                    </SidebarMenuItem>
                </SidebarMenu>
            </SidebarFooter>

            <SidebarRail />
        </Sidebar>
    )
}
