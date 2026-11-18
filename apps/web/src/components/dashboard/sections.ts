import {
    Activity,
    Boxes,
    FolderKanban,
    GitFork,
    Globe,
    Inbox,
    KeyRound,
    Layers,
    LayoutDashboard,
    Network,
    Radar,
    Rocket,
    Server,
    ServerCog,
    Settings,
    UserCircle,
    Users,
    Waypoints,
    type LucideIcon,
} from 'lucide-react'

import { can, type Permission } from '@deployer/auth/authz'

import {
    AuthDashboard,
    AuthDashboardDeployments,
    AuthDashboardDocker,
    AuthDashboardNetwork,
    AuthDashboardNetworkDns,
    AuthDashboardNodes,
    AuthDashboardOperations,
    AuthDashboardProjects,
    AuthDashboardServices,
    AuthDashboardSettings,
    AuthDashboardSettingsAccount,
    AuthDashboardSettingsSecrets,
    DashboardAnalytics,
} from '@/routes'

/**
 * THE rail catalogue: four job groups, two home rows, fourteen destinations.
 *
 * One list feeds the rail, the ⌘K palette, the shortcut chords and the trail, so
 * a label cannot differ between them. Rules this file encodes (REWORK §2.1):
 *
 * - A row names ONE destination. A section's tabs live in its own strip, never
 *   here — Docker is one row, not six.
 * - A group label is a LINK to the group's landing page.
 * - A row is hidden by its capability, never by a role name. `capability` is the
 *   permission the destination needs; absent means every signed-in session sees
 *   it (the session gate lives in `WithAuth`, not here).
 * - Node configuration is NOT a rail row: it is the Settings tab of a node page,
 *   offered by ⌘K. The route stays (`/settings/node`); only the row is gone.
 * - `pendingHref` marks a row that wave 2 has not moved yet. It names the route
 *   the row will own; the href still points at the page that answers today.
 */

export type SectionId = 'workloads' | 'fleet' | 'network' | 'settings'

export interface Destination {
    /** Stable key — the palette, the chords and the trail all key on it. */
    id: string
    label: string
    /** Produced by a typed route builder, so a renamed route fails to compile. */
    href: string
    icon: LucideIcon
    /** Match only this path; needed when siblings nest under the same prefix. */
    exact?: boolean
    /** Permission the destination needs. Absent = every signed-in session. */
    capability?: Permission
    /**
     * The route this row owns once wave 2 lands it, as a literal path — the
     * builder cannot exist before the page does. The `href` is the page that
     * answers today.
     */
    pendingHref?: string
    /** Palette / tooltip subtitle. */
    hint?: string
    /** Palette chord, `g` + key. */
    shortcut?: string
    /** Extra palette match terms. */
    keywords?: string
    /** Badge slot, filled from live data by the rail. */
    badge?: 'blocking'
}

export interface Section {
    id: SectionId
    label: string
    icon: LucideIcon
    /** The group label links here. */
    landing: string
    items: readonly Destination[]
}

/** `Overview` is a time axis and `Operations` is a queue: neither is a job group. */
export const HOME_ROWS: readonly Destination[] = [
    {
        id: 'command-center',
        label: 'Command center',
        href: AuthDashboard(),
        icon: LayoutDashboard,
        // Without `exact`, `/dashboard` would read as active on every route.
        exact: true,
        hint: 'State now: thesis, queue and change stream',
        shortcut: 'g o',
        keywords: 'home dashboard overview start landing stream history',
    },
    {
        id: 'operations',
        label: 'Operations',
        href: AuthDashboardOperations(),
        icon: Inbox,
        hint: 'Close what needs a human',
        shortcut: 'g q',
        keywords:
            'inbox queue approvals attention admission incidents audit delivery duty desk',
        badge: 'blocking',
    },
]

export const SECTIONS: readonly Section[] = [
    {
        id: 'workloads',
        label: 'Workloads',
        icon: Layers,
        landing: AuthDashboardProjects(),
        items: [
            {
                id: 'projects',
                label: 'Projects',
                href: AuthDashboardProjects(),
                icon: FolderKanban,
                hint: 'All projects',
                shortcut: 'g p',
                keywords: 'folders infrastructure apps workspaces',
            },
            {
                id: 'services',
                label: 'Services',
                href: AuthDashboardServices(),
                icon: ServerCog,
                hint: 'Service inventory',
                shortcut: 'g s',
                keywords: 'runners replicas health services workloads',
            },
            {
                id: 'deployments',
                label: 'Deployments',
                href: AuthDashboardDeployments(),
                icon: Rocket,
                hint: 'Run ledger',
                shortcut: 'g d',
                keywords: 'runs deploys rollback rollout timeline',
            },
            {
                id: 'analytics',
                label: 'Analytics',
                href: DashboardAnalytics(),
                icon: Activity,
                hint: 'What changed in this window',
                shortcut: 'g r',
                keywords:
                    'analytics reports metrics usage telemetry charts history range compare',
            },
        ],
    },
    {
        id: 'fleet',
        label: 'Fleet',
        icon: Server,
        landing: AuthDashboardNodes(),
        items: [
            {
                id: 'nodes',
                label: 'Nodes',
                href: AuthDashboardNodes(),
                // Fleet, membership and capacity are tabs of this page.
                exact: true,
                icon: Network,
                hint: 'Fleet, membership and capacity',
                shortcut: 'g n',
                keywords:
                    'nodes fleet servers machines mesh topology allocation membership capacity',
            },
            {
                id: 'docker',
                label: 'Docker',
                href: AuthDashboardDocker(),
                exact: true,
                icon: Boxes,
                hint: 'Resources of the connected node',
                shortcut: 'g c',
                keywords:
                    'engine node runtime resources docker daemon containers images storage logs activity',
            },
        ],
    },
    {
        id: 'network',
        label: 'Network',
        icon: Radar,
        landing: AuthDashboardNetwork(),
        items: [
            {
                id: 'lanes',
                label: 'Lanes',
                href: AuthDashboardNetwork(),
                // DNS is a sibling under `/dashboard/network`, not a child of this page.
                exact: true,
                icon: Waypoints,
                hint: 'Lane register: public, private, local',
                keywords: 'network reachability exposure edge mesh ingress lanes',
            },
            {
                id: 'dns',
                label: 'DNS',
                href: AuthDashboardNetworkDns(),
                icon: Globe,
                hint: 'Zones, records and providers',
                keywords: 'dns zones records cname wildcard provider',
            },
        ],
    },
    {
        id: 'settings',
        // Ordered personal → platform-wide. A setting that belongs to a thing lives
        // WITH that thing: lanes under Network, capacity on the node, project config
        // on its own page.
        label: 'Settings',
        icon: Settings,
        landing: AuthDashboardSettingsAccount(),
        items: [
            {
                id: 'account',
                label: 'Account',
                href: AuthDashboardSettingsAccount(),
                icon: UserCircle,
                hint: 'Your profile, security and sessions',
                shortcut: 'g a',
                keywords:
                    'account profile person password avatar theme dark light appearance security sessions',
            },
            {
                id: 'access',
                label: 'Access',
                // `/settings/access` lands in wave 2. Until then the settings hub
                // is the live page that names it (the users/roles pages are gone).
                href: AuthDashboardSettings(),
                icon: Users,
                capability: 'settings:manage',
                pendingHref: '/dashboard/settings/access',
                hint: 'People, roles and effective access',
                keywords:
                    'access users people roles permissions capabilities ban invite admins',
            },
            {
                id: 'secrets',
                label: 'Secrets',
                href: AuthDashboardSettingsSecrets(),
                icon: KeyRound,
                capability: 'platform.secret:read',
                hint: 'Platform secret generations',
                keywords: 'secret generations rotate retire reveal',
            },
            {
                id: 'integrations',
                label: 'Integrations',
                // `/settings/integrations` lands in wave 2; the `/admin/providers`
                // tree it replaces is a 308, so the settings hub answers until then.
                href: AuthDashboardSettings(),
                icon: GitFork,
                capability: 'settings:manage',
                pendingHref: '/dashboard/settings/integrations',
                hint: 'Git hosts, registries and DNS providers',
                keywords:
                    'integrations providers code dns cloudflare github gitlab route53 docker hub webhooks',
            },
        ],
    },
]

/** Home rows this capability set may see, in rail order. */
export function visibleHomeRows(
    capabilities: readonly Permission[]
): Destination[] {
    return HOME_ROWS.filter(
        (row) =>
            row.capability === undefined || can(capabilities, row.capability)
    )
}

/**
 * The groups a session may see, capability-gated rows removed and empty groups
 * dropped. ONE filter for the rail, the trail and the palette.
 *
 * Called with `[]` it yields exactly the rows every signed-in session sees — the
 * set the prerendered rail must show, so hydration only ever ADDS rows.
 */
export function visibleSections(
    capabilities: readonly Permission[]
): Section[] {
    return SECTIONS.map((section) => ({
        ...section,
        items: section.items.filter(
            (item) =>
                item.capability === undefined ||
                can(capabilities, item.capability)
        ),
    })).filter((section) => section.items.length > 0)
}

/** A destination owns every path beneath it unless it is marked `exact`. */
export function isDestinationActive(
    destination: Pick<Destination, 'href' | 'exact'>,
    pathname: string
): boolean {
    if (destination.exact === true) return pathname === destination.href
    return (
        pathname === destination.href ||
        pathname.startsWith(`${destination.href}/`)
    )
}

/** True when the current route belongs to one of the group's destinations. */
export function sectionHasActiveRoute(
    section: Section,
    pathname: string
): boolean {
    return section.items.some((item) =>
        isDestinationActive(item, pathname)
    )
}

/**
 * One label per destination for the trail. Longest matching prefix wins, so
 * `/dashboard/nodes` reads `Nodes` and `/dashboard` reads `Command center`.
 */
const CRUMB_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
    [...HOME_ROWS, ...SECTIONS.flatMap((section) => section.items)].map(
        (destination) => [destination.href, destination.label]
    )
)

export function crumbLabelFor(pathname: string): string | undefined {
    let best: { href: string; label: string } | undefined
    for (const [href, label] of Object.entries(CRUMB_LABELS)) {
        if (pathname !== href && !pathname.startsWith(`${href}/`)) continue
        if (best === undefined || href.length > best.href.length) {
            best = { href, label }
        }
    }
    return best?.label
}
