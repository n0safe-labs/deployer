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
    Flag,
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

import type { MessageKey } from '@/i18n/messages/en'

import { isActivePath } from './active-path'

import type { LucideIcon } from 'lucide-react'

export interface NavItem {
    href: string
    /** The message key for the section's name; resolved with `useT()` where it renders. */
    labelKey: MessageKey
    icon: LucideIcon
    /** The key pressed after `g` to go there ("g g" for Groups). */
    key?: string
    /** One quiet line the command menu shows beside the label. */
    descriptionKey?: MessageKey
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
        labelKey: 'nav.board',
        icon: LayoutDashboard,
        key: 'b',
        descriptionKey: 'nav.board.description',
    },
    {
        href: '/groups',
        labelKey: 'nav.groups',
        icon: FolderTree,
        key: 'g',
        descriptionKey: 'nav.groups.description',
        matches: ['/services'],
    },
    {
        href: '/infrastructure',
        labelKey: 'nav.infrastructure',
        icon: Workflow,
        key: 'm',
        descriptionKey: 'nav.infrastructure.description',
    },
    {
        href: '/shared',
        labelKey: 'nav.shared',
        icon: Network,
        key: 'h',
        descriptionKey: 'nav.shared.description',
    },
    {
        href: '/databases',
        labelKey: 'nav.databases',
        icon: Database,
        key: 't',
        descriptionKey: 'nav.databases.description',
    },
    {
        href: '/templates',
        labelKey: 'nav.templates',
        icon: LayoutTemplate,
        key: 'l',
        descriptionKey: 'nav.templates.description',
    },
    {
        href: '/releases',
        labelKey: 'nav.releases',
        icon: Rocket,
        key: 'r',
        descriptionKey: 'nav.releases.description',
    },
    {
        href: '/edge',
        labelKey: 'nav.edge',
        icon: Globe,
        descriptionKey: 'nav.edge.description',
    },
    {
        href: '/fleet',
        labelKey: 'nav.fleet',
        icon: Server,
        key: 'f',
        descriptionKey: 'nav.fleet.description',
    },
    {
        href: '/settings/webhooks',
        labelKey: 'nav.webhooks',
        icon: Webhook,
        descriptionKey: 'nav.webhooks.description',
    },
    {
        href: '/requests',
        labelKey: 'nav.requests',
        icon: Activity,
        key: 'q',
        descriptionKey: 'nav.requests.description',
    },
    {
        href: '/logs',
        labelKey: 'nav.logs',
        icon: ScrollText,
        key: 'l',
        descriptionKey: 'nav.logs.description',
    },
    {
        href: '/network',
        labelKey: 'nav.network',
        icon: Globe,
        key: 'n',
        descriptionKey: 'nav.network.description',
    },
]

export const ADMIN: readonly NavItem[] = [
    {
        href: '/access',
        labelKey: 'nav.access',
        icon: ShieldCheck,
        key: 'a',
        descriptionKey: 'nav.access.description',
    },
    {
        href: '/organizations',
        labelKey: 'nav.organizations',
        icon: Building2,
        descriptionKey: 'nav.organizations.description',
    },
    {
        href: '/audit',
        labelKey: 'nav.audit',
        icon: FileClock,
        descriptionKey: 'nav.audit.description',
    },
    {
        href: '/metrics',
        labelKey: 'nav.metrics',
        icon: Activity,
        key: 'o',
        descriptionKey: 'nav.metrics.description',
    },
    {
        href: '/metrics/traces',
        labelKey: 'nav.traces',
        icon: Waypoints,
        key: 'e',
        descriptionKey: 'nav.traces.description',
    },
    {
        href: '/metrics/dashboards',
        labelKey: 'nav.dashboards',
        icon: LayoutDashboard,
        key: 'c',
        descriptionKey: 'nav.dashboards.description',
    },
    {
        href: '/platform-health',
        labelKey: 'nav.platformHealth',
        icon: Gauge,
        descriptionKey: 'nav.platformHealth.description',
    },
    {
        href: '/backups',
        labelKey: 'nav.backups',
        icon: Archive,
        key: 'd',
        descriptionKey: 'nav.backups.description',
    },
    {
        href: '/upgrade',
        labelKey: 'nav.upgrade',
        icon: Rocket,
        key: 'u',
        descriptionKey: 'nav.upgrade.description',
    },
    {
        href: '/settings',
        labelKey: 'nav.settings',
        icon: Settings,
        key: 's',
        descriptionKey: 'nav.settings.description',
    },
    {
        href: '/settings/kubernetes',
        labelKey: 'nav.kubernetes',
        icon: Boxes,
        descriptionKey: 'nav.kubernetes.description',
    },
]

/**
 * The inbox is not a rail section: it is reached from the Board's "Needs you" panel and the bell
 * in the header. It still has a route, a label and an icon here so the palette and the
 * not-yet-built placeholder can name it.
 */
export const INBOX: NavItem = {
    href: '/inbox',
    labelKey: 'nav.inbox',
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
 * instead of the label; they stay in English as search aliases, like the data they name.
 */
export interface DeepLink extends NavItem {
    /** The translated palette group this destination is listed under. */
    groupKey: MessageKey
    keywords?: readonly string[]
}

export const DEEP_LINKS: readonly DeepLink[] = [
    {
        groupKey: 'deep.group.infrastructure',
        href: '/infrastructure',
        labelKey: 'deep.infrastructure',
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
        groupKey: 'deep.group.infrastructure',
        href: '/shared',
        labelKey: 'deep.shared',
        icon: Network,
        keywords: ['global', 'grants', 'tools'],
    },
    {
        groupKey: 'deep.group.infrastructure',
        href: '/services',
        labelKey: 'deep.allServices',
        icon: Boxes,
        keywords: ['every group', 'list', 'pause', 'redeploy'],
    },
    {
        groupKey: 'deep.group.groups',
        href: '/groups',
        labelKey: 'deep.allGroups',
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
        groupKey: 'deep.group.databases',
        href: '/databases',
        labelKey: 'deep.managedDatabases',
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
        groupKey: 'deep.group.deployments',
        href: '/releases/previews',
        labelKey: 'deep.previews',
        icon: Rocket,
        keywords: ['pr', 'branch', 'preview'],
    },
    {
        groupKey: 'deep.group.deployments',
        href: '/releases/insights',
        labelKey: 'deep.insights',
        icon: Rocket,
        keywords: ['stats', 'success rate', 'dora'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: '/fleet/containers',
        labelKey: 'deep.containers',
        icon: Container,
        keywords: ['docker', 'shell', 'terminal', 'logs'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: '/fleet/images',
        labelKey: 'deep.images',
        icon: HardDrive,
        keywords: ['docker', 'prune'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: '/fleet/volumes',
        labelKey: 'deep.volumes',
        icon: Database,
        keywords: ['storage', 'disk'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: '/fleet/admissions',
        labelKey: 'deep.joinRequests',
        icon: Server,
        keywords: ['admissions', 'nodes', 'token'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: '/fleet/membership',
        labelKey: 'deep.meshMembership',
        icon: Waypoints,
        keywords: ['overlay', 'wireguard'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: '/fleet/activity',
        labelKey: 'deep.fleetActivity',
        icon: FileClock,
        keywords: ['events'],
    },
    // Zones and tunnels live under an account, so there is no static route for them: they are found through Providers.
    {
        groupKey: 'deep.group.network',
        href: '/network/providers',
        labelKey: 'deep.providers',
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
        groupKey: 'deep.group.network',
        href: '/network/middlewares',
        labelKey: 'deep.middleware',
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
        groupKey: 'deep.group.network',
        href: '/network/routes',
        labelKey: 'deep.routes',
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
        groupKey: 'deep.group.network',
        href: '/network/certificates',
        labelKey: 'deep.certificates',
        icon: ShieldCheck,
        keywords: ['tls', 'https', 'issuer'],
    },
    {
        groupKey: 'deep.group.access',
        href: '/access/users',
        labelKey: 'deep.people',
        icon: Users,
        keywords: ['users', 'accounts'],
    },
    {
        groupKey: 'deep.group.access',
        href: '/access/roles',
        labelKey: 'deep.roles',
        icon: ShieldCheck,
        keywords: ['permissions'],
    },
    {
        groupKey: 'deep.group.access',
        href: '/access/invitations',
        labelKey: 'deep.invitations',
        icon: Users,
        keywords: ['invite'],
    },
    {
        groupKey: 'deep.group.access',
        href: '/access/keys',
        labelKey: 'deep.apiKeys',
        icon: KeyRound,
        keywords: ['token', 'pat'],
    },
    {
        groupKey: 'deep.group.access',
        href: '/organizations',
        labelKey: 'deep.organizations',
        icon: Building2,
        keywords: [
            'tenants',
            'memberships',
            'invitations',
            'switch organization',
        ],
    },
    {
        groupKey: 'deep.group.access',
        href: '/access/audit',
        labelKey: 'deep.auditLog',
        icon: FileClock,
        keywords: ['history', 'who did'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/account',
        labelKey: 'deep.account',
        icon: Users,
        keywords: ['password', '2fa', 'passkey', 'profile'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/company',
        labelKey: 'deep.company',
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
        groupKey: 'deep.group.settings',
        href: '/settings/node',
        labelKey: 'deep.node',
        icon: Server,
        descriptionKey: 'deep.node.description',
        keywords: ['database', 'agent', 'web', 'bootstrap', 'this node'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/secrets',
        labelKey: 'deep.secrets',
        icon: KeyRound,
        keywords: ['rotate'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/authentication',
        labelKey: 'deep.authentication',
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
        groupKey: 'deep.group.settings',
        href: '/settings/integrations',
        labelKey: 'deep.integrations',
        icon: Settings,
        keywords: ['github', 'gitlab', 'webhook', 'notifications', 'push'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/notifications',
        labelKey: 'deep.notifications',
        icon: Bell,
        keywords: ['email', 'push', 'digest', 'quiet hours'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/status-page',
        labelKey: 'deep.statusPage',
        icon: Globe,
        keywords: ['public', 'incident', 'uptime'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/registries',
        labelKey: 'deep.registries',
        icon: Container,
        keywords: ['docker hub', 'ghcr'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/log-drains',
        labelKey: 'deep.logDrains',
        icon: Webhook,
        keywords: ['logs', 'loki', 'otlp', 'webhook', 'export'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/flags',
        labelKey: 'deep.flags',
        icon: Flag,
        keywords: ['flags', 'rollout', 'kill switch', 'experiment', 'toggle'],
    },
    {
        groupKey: 'deep.group.settings',
        href: '/settings/usage',
        labelKey: 'deep.usage',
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
        groupKey: 'deep.group.settings',
        href: '/settings/usage/billing',
        labelKey: 'deep.billing',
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
        groupKey: 'deep.group.settings',
        href: '/settings/metering',
        labelKey: 'deep.metering',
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
