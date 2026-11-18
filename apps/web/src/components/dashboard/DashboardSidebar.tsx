'use client'

import { Rocket, X } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect } from 'react'

import ModeToggle from '@n0safe-labs/ui/components/shadcn/mode-toggle'
import {
    Sidebar,
    SidebarContent,
    SidebarFooter,
    SidebarGroup,
    SidebarGroupContent,
    SidebarGroupLabel,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuBadge,
    SidebarMenuButton,
    SidebarMenuItem,
    SidebarRail,
    SidebarSeparator,
    useSidebar,
} from '@n0safe-labs/ui/components/shadcn/sidebar'

import { useAttention } from '@/domains/attention/hooks'
import { useCapabilities } from '@/lib/access/permissions'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'
import { AuthDashboard } from '@/routes'

import {
    isDestinationActive,
    visibleHomeRows,
    visibleSections,
    type Destination,
    type Section,
} from './sections'
import { SidebarProjectTree } from './SidebarProjectTree'
import { SidebarUserMenu } from './SidebarUserMenu'

/**
 * One rail row, from the shared catalogue.
 *
 * The row names ONE destination; a workspace's tabs live in its own strip. The
 * prerendered shell draws the same rows with the same labels, so hydration only
 * adds the admin-gated rows — nothing is renamed under the cursor.
 */
export function RailRow({
    destination,
    pathname,
    live = true,
}: {
    destination: Destination
    pathname: string
    /** The prerendered shell cannot resolve the queue count; it renders no badge. */
    live?: boolean
}) {
    const active = isDestinationActive(destination, pathname)
    return (
        <SidebarMenuItem>
            <SidebarMenuButton
                asChild
                isActive={active}
                tooltip={destination.label}
                className="max-md:h-11"
            >
                <Link
                    href={destination.href}
                    aria-current={active ? 'page' : undefined}
                >
                    <destination.icon aria-hidden />
                    <span>{destination.label}</span>
                </Link>
            </SidebarMenuButton>
            {destination.badge === 'blocking' && live ? (
                <BlockingBadge />
            ) : null}
        </SidebarMenuItem>
    )
}

/**
 * The `Operations` badge: the count of blocking rows in the same queue the bell
 * shows. Same query key as the bell (`domains/attention`), so it is one read,
 * and it renders nothing while unknown — never a zero that claims "clear".
 */
function BlockingBadge() {
    const { data } = useAttention('open')
    const blocking = (data?.items ?? []).filter(
        (item) => item.severity === 'blocking'
    ).length
    if (blocking === 0) return null
    return (
        <SidebarMenuBadge aria-label={`${String(blocking)} blocking`}>
            {blocking}
        </SidebarMenuBadge>
    )
}

/** The brand row. Shared with the prerendered shell so both name the product. */
export function SidebarBrand() {
    return (
        <SidebarHeader>
            <SidebarMenu>
                <SidebarMenuItem>
                    <SidebarMenuButton
                        size="lg"
                        asChild
                        tooltip="Deployer — Command center"
                    >
                        <AuthDashboard.Link>
                            <div className="bg-primary text-primary-foreground flex aspect-square size-8 items-center justify-center rounded-lg">
                                <Rocket className="size-4" aria-hidden />
                            </div>
                            <div className="flex flex-col gap-0.5 leading-none">
                                <span className="font-semibold">Deployer</span>
                                <span className="text-muted-foreground text-xs">
                                    Self-hosted platform
                                </span>
                            </div>
                        </AuthDashboard.Link>
                    </SidebarMenuButton>
                </SidebarMenuItem>
            </SidebarMenu>
        </SidebarHeader>
    )
}

/**
 * The phone rail's close control.
 *
 * The vendored sheet hides its own close button (`[&>button]:hidden`), so the
 * rail had no way out except picking a destination. This is that way out, at
 * 44 px, and it only exists where the rail is a sheet.
 */
function MobileCloseRow() {
    const { setOpenMobile } = useSidebar()
    return (
        <div className="flex items-center justify-between px-2 pt-2 md:hidden">
            <span className="text-muted-foreground text-xs font-medium">
                Menu
            </span>
            <button
                type="button"
                aria-label="Close navigation"
                onClick={() => {
                    setOpenMobile(false)
                }}
                className="text-sidebar-foreground/70 hover:bg-sidebar-accent focus-visible:ring-sidebar-ring inline-flex size-11 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
            >
                <X className="size-5" aria-hidden />
            </button>
        </div>
    )
}

/** The group label: a link to the group's landing page. */
export function SectionLabel({ section }: { section: Section }) {
    return (
        <SidebarGroupLabel asChild>
            <Link
                href={section.landing}
                className="hover:text-sidebar-foreground max-md:min-h-11"
            >
                <section.icon className="mr-1 size-3.5" aria-hidden />
                {section.label}
            </Link>
        </SidebarGroupLabel>
    )
}

/** One job group: its landing link, its rows, and the tree slot. */
function SectionGroup({
    section,
    pathname,
}: {
    section: Section
    pathname: string
}) {
    return (
        <SidebarGroup>
            <SectionLabel section={section} />
            <SidebarGroupContent>
                <SidebarMenu>
                    {section.items.map((item) => (
                        <RailRow
                            key={item.id}
                            destination={item}
                            pathname={pathname}
                        />
                    ))}
                    {section.id === 'workloads' ? (
                        <SidebarProjectTree pathname={pathname} />
                    ) : null}
                </SidebarMenu>
            </SidebarGroupContent>
        </SidebarGroup>
    )
}

// ─── Main Sidebar ────────────────────────────────────────────────────────

/**
 * DashboardSidebar — the LIVE rail.
 *
 * `usePathname()` is URL data, and under `cacheComponents` a client component
 * reading it may only render behind a boundary that is a direct server child.
 * That shape is impossible here: `SidebarProvider` (client) has to wrap both the
 * rail and `{children}`. So the layout mounts this after hydration
 * (`<ClientOnly>`) and the prerendered shell shows `DashboardSidebarShell`.
 */
export function DashboardSidebar() {
    return <DashboardSidebarInner pathname={usePathname()} />
}

/**
 * DashboardSidebarShell — the rail with no active route.
 *
 * Same markup, same links, same labels, same groups as the live rail; only the
 * active state and the capability-gated rows are missing (there is no URL and no
 * session during prerendering). Because the links are real `<a>` elements, the
 * rail is already usable in the prerendered HTML.
 */
export function DashboardSidebarShell() {
    return <DashboardSidebarInner pathname="" />
}

function DashboardSidebarInner({ pathname }: { pathname: string }) {
    const { isMobile, setOpenMobile } = useSidebar()
    const capabilities = useCapabilities()
    // The gate for the admin surfaces. The rule lives in
    // `@/lib/access/platform-role` rather than inline.
    const isAdmin = useIsPlatformAdmin()

    // On phones the rail is an offcanvas sheet: close it once a page is chosen.
    useEffect(() => {
        if (isMobile) setOpenMobile(false)
    }, [pathname, isMobile, setOpenMobile])

    return (
        <Sidebar collapsible="icon">
            <MobileCloseRow />
            <SidebarBrand />

            <SidebarContent>
                {/* Two home rows: state now, and the queue that needs a human. */}
                <SidebarGroup>
                    <SidebarGroupContent>
                        <SidebarMenu>
                            {visibleHomeRows(capabilities).map((row) => (
                                <RailRow
                                    key={row.id}
                                    destination={row}
                                    pathname={pathname}
                                />
                            ))}
                        </SidebarMenu>
                    </SidebarGroupContent>
                </SidebarGroup>

                <SidebarSeparator />

                {/* Four job groups; each label links to its landing page. */}
                {visibleSections(capabilities).map((section) => (
                    <SectionGroup
                        key={section.id}
                        section={section}
                        pathname={pathname}
                    />
                ))}
            </SidebarContent>

            <SidebarSeparator />

            <SidebarFooter>
                <SidebarUserMenu isAdmin={isAdmin} />
                <SidebarMenu>
                    <SidebarMenuItem>
                        <ModeToggle />
                    </SidebarMenuItem>
                </SidebarMenu>
            </SidebarFooter>

            <SidebarRail />
        </Sidebar>
    )
}
