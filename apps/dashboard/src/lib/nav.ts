import {
    Activity,
    Archive,
    Bell,
    Boxes,
    Building2,
    Container,
    CreditCard,
    Database,
    FileClock,
    FolderTree,
    Gauge,
    Globe,
    HardDrive,
    KeyRound,
    LayoutDashboard,
    LayoutTemplate,
    Network,
    Rocket,
    Route,
    Server,
    Settings,
    ScrollText,
    ShieldCheck,
    Users,
    SlidersHorizontal,
    Waypoints,
    Webhook,
    Workflow,
} from 'lucide-react'

import { isActivePath } from './active-path'

import type { LucideIcon } from 'lucide-react'

export interface NavItem {
    href: string
    label: string
    icon: LucideIcon
    /** The key pressed after `g` to go there ("g g" for Groups). */
    key?: string
    /** One quiet line the command menu shows beside the label. */
    description?: string
    /**
     * Additional route prefixes this section owns. A section can represent a
     * concept that has a direct route as well as its canonical tree; Groups
     * owns the service tree, so it also owns `/services`.
     */
    matches?: readonly string[]
}

/**
 * Sections named for what the person is doing there. The Board is home; Groups is the way to
 * reach any service (the tree is the product's one model); the rest are views of it or the
 * administration behind it.
 */
export const WORK: readonly NavItem[] = [
    {
        href: '/',
        label: 'Board',
        icon: LayoutDashboard,
        key: 'b',
        description: 'What is rolling out and what needs you',
    },
    {
        href: '/groups',
        label: 'Groups',
        icon: FolderTree,
        key: 'g',
        description: 'The tree of groups and services, from the company down',
        matches: ['/services'],
    },
    {
        href: '/infrastructure',
        label: 'Infrastructure',
        icon: Workflow,
        key: 'm',
        description: 'The map of services and what they depend on',
    },
    {
        href: '/shared',
        label: 'Shared services',
        icon: Network,
        key: 'h',
        description: 'Services other groups consume',
    },
    {
        href: '/databases',
        label: 'Databases',
        icon: Database,
        key: 't',
        description: 'Managed Postgres, MySQL, MariaDB, MongoDB and Redis',
    },
    {
        href: '/templates',
        label: 'Templates',
        icon: LayoutTemplate,
        key: 'l',
        description:
            'One-click apps and databases with validation and upgrades',
    },
    {
        href: '/releases',
        label: 'Deployments',
        icon: Rocket,
        key: 'r',
        description: 'Rollouts, previews and approvals',
    },
    {
        href: '/fleet',
        label: 'Fleet',
        icon: Server,
        key: 'f',
        description: 'Nodes, containers, images and volumes',
    },
    {
        href: '/settings/webhooks',
        label: 'Webhooks',
        icon: Webhook,
        description: 'Signed outbound event deliveries',
    },
    {
        href: '/requests',
        label: 'Requests',
        icon: Activity,
        key: 'q',
        description: 'Traefik access-log traffic, errors and latency',
    },
    {
        href: '/logs',
        label: 'Logs',
        icon: ScrollText,
        key: 'l',
        description: 'Persisted output across every service you can see',
    },
    {
        href: '/network',
        label: 'Network',
        icon: Globe,
        key: 'n',
        description: 'Providers, tunnels and DNS',
    },
]

export const ADMIN: readonly NavItem[] = [
    {
        href: '/access',
        label: 'Access',
        icon: ShieldCheck,
        key: 'a',
        description: 'People, roles, invitations and API keys',
    },
    {
        href: '/organizations',
        label: 'Organizations',
        icon: Building2,
        description: 'Tenants, memberships and organization invitations',
    },
    {
        href: '/audit',
        label: 'Audit',
        icon: FileClock,
        description: 'The tamper-evident log of privileged platform changes',
    },
    {
        href: '/metrics',
        label: 'Metrics',
        icon: Activity,
        key: 'o',
        description: 'Operational counts and alert signals',
    },
    {
        href: '/metrics/traces',
        label: 'Traces',
        icon: Waypoints,
        key: 'e',
        description: 'Search the collector for a distributed trace',
    },
    {
        href: '/metrics/dashboards',
        label: 'Dashboards',
        icon: LayoutDashboard,
        key: 'c',
        description: 'Saved metric views and panels',
    },
    {
        href: '/platform-health',
        label: 'Platform health',
        icon: Gauge,
        description:
            'The overall verdict: services, ingress, engine and artifacts',
    },
    {
        href: '/backups',
        label: 'Backups',
        icon: Archive,
        key: 'd',
        description: 'Platform database snapshots, downloads and restores',
    },
    {
        href: '/upgrade',
        label: 'Upgrade',
        icon: Rocket,
        key: 'u',
        description:
            'The platform upgrade journal: plan, begin, apply and rollback',
    },
    {
        href: '/settings',
        label: 'Settings',
        icon: Settings,
        key: 's',
        description: 'Your account, company defaults and the platform',
    },
    {
        href: '/settings/kubernetes',
        label: 'Kubernetes',
        icon: Boxes,
        description: 'Clusters the runtime deploys to, and their default',
    },
]

/**
 * The inbox is not a rail section: it is reached from the Board's "Needs you" panel and the bell
 * in the header. It still has a route, a label and an icon here so the palette and the
 * not-yet-built placeholder can name it.
 */
export const INBOX: NavItem = {
    href: '/inbox',
    label: 'Inbox',
    icon: Bell,
    key: 'i',
}

/**
 * The one section to light for `pathname`.
 *
 * Every candidate owns its `href` and any extra `matches` prefixes. The
 * longest matching prefix wins, so `/settings/webhooks` lights Webhooks rather
 * than Settings, and `/services/...` lights the Groups tree.
 */
export function activeNavHref(
    pathname: string,
    items: readonly NavItem[]
): string | undefined {
    let best: { href: string; length: number } | undefined

    for (const item of items) {
        for (const prefix of [item.href, ...(item.matches ?? [])]) {
            if (!isActivePath(pathname, prefix)) continue
            const length = prefix === '/' ? 0 : prefix.length
            if (best === undefined || length > best.length) {
                best = { href: item.href, length }
            }
        }
    }

    return best?.href
}

/**
 * Places below the sections that people look for by name: the palette offers them so
 * nobody has to remember which tab holds the audit log. Keywords are what someone might type
 * instead of the label.
 */
export interface DeepLink extends NavItem {
    group: string
    keywords?: readonly string[]
}

export const DEEP_LINKS: readonly DeepLink[] = [
    {
        group: 'Infrastructure',
        href: '/infrastructure',
        label: 'Infrastructure map',
        icon: Workflow,
        keywords: [
            'graph',
            'topology',
            'dependencies',
            'blast radius',
            'environments',
        ],
    },
    {
        group: 'Infrastructure',
        href: '/shared',
        label: 'Shared services',
        icon: Network,
        keywords: ['global', 'grants', 'tools'],
    },
    {
        group: 'Infrastructure',
        href: '/services',
        label: 'All services',
        icon: Boxes,
        keywords: ['every group', 'list', 'pause', 'redeploy'],
    },
    {
        group: 'Groups',
        href: '/groups',
        label: 'All groups and services',
        icon: FolderTree,
        keywords: [
            'tree',
            'address',
            'path',
            'company',
            'project',
            'organization',
        ],
    },
    {
        group: 'Databases',
        href: '/databases',
        label: 'Managed databases',
        icon: Database,
        keywords: [
            'postgres',
            'postgresql',
            'mysql',
            'mariadb',
            'mongodb',
            'redis',
            'sql',
            'db',
            'managed',
            'pitr',
            'recovery',
            'replication',
            'ha',
            'failover',
        ],
    },
    {
        group: 'Deployments',
        href: '/releases/previews',
        label: 'Preview deployments',
        icon: Rocket,
        keywords: ['pr', 'branch', 'preview'],
    },
    {
        group: 'Deployments',
        href: '/releases/insights',
        label: 'Deployment insights',
        icon: Rocket,
        keywords: ['stats', 'success rate', 'dora'],
    },
    {
        group: 'Fleet',
        href: '/fleet/containers',
        label: 'Containers',
        icon: Container,
        keywords: ['docker', 'shell', 'terminal', 'logs'],
    },
    {
        group: 'Fleet',
        href: '/fleet/images',
        label: 'Images',
        icon: HardDrive,
        keywords: ['docker', 'prune'],
    },
    {
        group: 'Fleet',
        href: '/fleet/volumes',
        label: 'Volumes',
        icon: Database,
        keywords: ['storage', 'disk'],
    },
    {
        group: 'Fleet',
        href: '/fleet/admissions',
        label: 'Join requests',
        icon: Server,
        keywords: ['admissions', 'nodes', 'token'],
    },
    {
        group: 'Fleet',
        href: '/fleet/membership',
        label: 'Mesh membership',
        icon: Waypoints,
        keywords: ['overlay', 'wireguard'],
    },
    {
        group: 'Fleet',
        href: '/fleet/activity',
        label: 'Fleet activity',
        icon: FileClock,
        keywords: ['events'],
    },
    // Zones and tunnels live under an account, so there is no static route for them: they are found through Providers.
    {
        group: 'Network',
        href: '/network/providers',
        label: 'Providers, zones and tunnels',
        icon: Waypoints,
        keywords: [
            'cloudflare',
            'accounts',
            'token',
            'dns',
            'domain',
            'zone',
            'record',
            'tunnel',
            'public',
            'connector',
        ],
    },
    {
        group: 'Network',
        href: '/network/middlewares',
        label: 'Middleware',
        icon: SlidersHorizontal,
        keywords: [
            'traefik',
            'rate limit',
            'headers',
            'redirect',
            'strip prefix',
            'buffer',
            'preview',
        ],
    },
    {
        group: 'Network',
        href: '/network/routes',
        label: 'Routes',
        icon: Route,
        keywords: [
            'host',
            'path',
            'traefik',
            'router',
            'split',
            'weight',
            'canary',
            'backend',
            'chains',
        ],
    },
    {
        group: 'Network',
        href: '/network/certificates',
        label: 'Certificates',
        icon: ShieldCheck,
        keywords: ['tls', 'https', 'issuer'],
    },
    {
        group: 'Access',
        href: '/access/users',
        label: 'People',
        icon: Users,
        keywords: ['users', 'accounts'],
    },
    {
        group: 'Access',
        href: '/access/roles',
        label: 'Roles',
        icon: ShieldCheck,
        keywords: ['permissions'],
    },
    {
        group: 'Access',
        href: '/access/invitations',
        label: 'Invitations',
        icon: Users,
        keywords: ['invite'],
    },
    {
        group: 'Access',
        href: '/access/keys',
        label: 'API keys',
        icon: KeyRound,
        keywords: ['token', 'pat'],
    },
    {
        group: 'Access',
        href: '/organizations',
        label: 'Organizations',
        icon: Building2,
        keywords: [
            'tenants',
            'memberships',
            'invitations',
            'switch organization',
        ],
    },
    {
        group: 'Access',
        href: '/access/audit',
        label: 'Audit log',
        icon: FileClock,
        keywords: ['history', 'who did'],
    },
    {
        group: 'Settings',
        href: '/settings/account',
        label: 'Your account',
        icon: Users,
        keywords: ['password', '2fa', 'passkey', 'profile'],
    },
    {
        group: 'Settings',
        href: '/settings/company',
        label: 'Company defaults',
        icon: Building2,
        keywords: [
            'root group',
            'defaults',
            'organization',
            'domain',
            'owner',
            'tier',
            'inherit',
        ],
    },
    {
        group: 'Settings',
        href: '/settings/node',
        label: 'Console node',
        icon: Server,
        description:
            'The web app, mesh agent and bootstrap configuration of the node this console talks to',
        keywords: ['database', 'agent', 'web', 'bootstrap', 'this node'],
    },
    {
        group: 'Settings',
        href: '/settings/secrets',
        label: 'Platform secrets',
        icon: KeyRound,
        keywords: ['rotate'],
    },
    {
        group: 'Settings',
        href: '/settings/authentication',
        label: 'Authentication',
        icon: ShieldCheck,
        keywords: [
            'sso',
            'oidc',
            'scim',
            'identity provider',
            'single sign-on',
        ],
    },
    {
        group: 'Settings',
        href: '/settings/integrations',
        label: 'Integrations',
        icon: Settings,
        keywords: ['github', 'gitlab', 'webhook', 'notifications', 'push'],
    },
    {
        group: 'Settings',
        href: '/settings/notifications',
        label: 'Notifications',
        icon: Bell,
        keywords: ['email', 'push', 'digest', 'quiet hours'],
    },
    {
        group: 'Settings',
        href: '/settings/status-page',
        label: 'Status page',
        icon: Globe,
        keywords: ['public', 'incident', 'uptime'],
    },
    {
        group: 'Settings',
        href: '/settings/registries',
        label: 'Image registries',
        icon: Container,
        keywords: ['docker hub', 'ghcr'],
    },
    {
        group: 'Settings',
        href: '/settings/log-drains',
        label: 'Log drains',
        icon: Webhook,
        keywords: ['logs', 'loki', 'otlp', 'webhook', 'export'],
    },
    {
        group: 'Settings',
        href: '/settings/usage',
        label: 'Usage, cost and billing',
        icon: FileClock,
        keywords: [
            'cost',
            'spend',
            'limits',
            'budget',
            'invoice',
            'price sheet',
            'showback',
        ],
    },
    {
        group: 'Settings',
        href: '/settings/usage/billing',
        label: 'Billing and cost',
        icon: CreditCard,
        keywords: [
            'billing',
            'invoice',
            'budget',
            'cost centre',
            'price sheet',
            'showback',
            'chargeback',
            'subscription',
            'plan',
            'tax',
            'dunning',
        ],
    },
    {
        group: 'Settings',
        href: '/settings/metering',
        label: 'Metering and quotas',
        icon: Gauge,
        keywords: ['cpu', 'memory', 'egress', 'storage', 'quota', 'limits'],
    },
]

/** Whether the keyboard focus is somewhere typing is expected (a shortcut must not steal it). */
export function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false
    return (
        target.isContentEditable ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
    )
}
