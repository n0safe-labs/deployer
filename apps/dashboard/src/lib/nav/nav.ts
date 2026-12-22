import {
    Activity,
    Archive,
    Bell,
    Boxes,
    Building2,
    CalendarClock,
    ClipboardCheck,
    Container,
    CreditCard,
    Database,
    FileClock,
    Flag,
    Fingerprint,
    FolderTree,
    Gauge,
    Globe,
    Hammer,
    HardDrive,
    KeyRound,
    LayoutDashboard,
    LayoutTemplate,
    Layers,
    MessageSquare,
    Network as NetworkIcon,
    PhoneCall,
    Rocket,
    Route,
    Search as SearchIcon,
    Server,
    Settings as SettingsIcon,
    ScrollText,
    ShieldAlert,
    ShieldCheck,
    Users,
    SlidersHorizontal,
    Sparkles,
    Waypoints,
    Webhook,
    Workflow,
} from 'lucide-react'

import type { Route as NextRoute } from 'next'

import type { MessageKey } from '@/i18n/messages/en'

import {
    Access,
    AccessAudit,
    AccessInvitations,
    AccessKeys,
    AccessRoles,
    AccessUsers,
    App,
    Approvals,
    Assistant,
    Audit,
    Backups,
    Builds,
    Connectors,
    Databases,
    Dr,
    Edge,
    Fleet,
    FleetActivity,
    FleetAdmissions,
    FleetContainers,
    FleetImages,
    FleetMembership,
    FleetVolumes,
    Groups,
    Inbox,
    Infrastructure,
    Logs,
    Metrics,
    MetricsDashboards,
    MetricsTraces,
    MonitoringHeartbeats,
    Network,
    NetworkCertificates,
    NetworkMiddlewares,
    NetworkProviders,
    NetworkRoutes,
    Oncall,
    Organizations,
    PlatformHealth,
    Previews,
    Releases,
    ReleasesInsights,
    ReleasesPreviews,
    Requests,
    Schedules,
    Search,
    Services,
    Settings,
    SettingsAccount,
    SettingsAuthentication,
    SettingsCluster,
    SettingsCompany,
    SettingsFlags,
    SettingsIntegrations,
    SettingsIntegrationsChatops,
    SettingsKubernetes,
    SettingsLogDrains,
    SettingsMetering,
    SettingsNode,
    SettingsNotifications,
    SettingsRegistries,
    SettingsSecrets,
    SettingsStatusPage,
    SettingsUsage,
    SettingsUsageBilling,
    SettingsWebhooks,
    SettingsWorkloadIdentity,
    Shared,
    Storage,
    Templates,
    Upgrade,
} from '@/routes'

import { isActivePath } from './active-path'

import type { LucideIcon } from 'lucide-react'

export interface NavItem {
    href: NextRoute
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
        href: App(),
        labelKey: 'nav.board',
        icon: LayoutDashboard,
        key: 'b',
        descriptionKey: 'nav.board.description',
    },
    {
        href: Search(),
        labelKey: 'nav.search',
        icon: SearchIcon,
        descriptionKey: 'nav.search.description',
    },
    {
        href: Groups(),
        labelKey: 'nav.groups',
        icon: FolderTree,
        key: 'g',
        descriptionKey: 'nav.groups.description',
        matches: ['/services'],
    },
    {
        href: Infrastructure(),
        labelKey: 'nav.infrastructure',
        icon: Workflow,
        key: 'm',
        descriptionKey: 'nav.infrastructure.description',
    },
    {
        href: Shared(),
        labelKey: 'nav.shared',
        icon: NetworkIcon,
        key: 'h',
        descriptionKey: 'nav.shared.description',
    },
    {
        href: Databases(),
        labelKey: 'nav.databases',
        icon: Database,
        key: 't',
        descriptionKey: 'nav.databases.description',
    },
    {
        href: Connectors(),
        labelKey: 'nav.connectors',
        icon: Database,
        descriptionKey: 'nav.connectors.description',
    },
    {
        href: Storage(),
        labelKey: 'nav.storage',
        icon: Boxes,
        key: 'v',
        descriptionKey: 'nav.storage.description',
    },
    {
        href: Schedules(),
        labelKey: 'nav.schedules',
        icon: CalendarClock,
        key: 'x',
        descriptionKey: 'nav.schedules.description',
    },
    {
        href: Oncall(),
        labelKey: 'nav.onCall',
        icon: PhoneCall,
        descriptionKey: 'nav.onCall.description',
    },
    {
        href: Templates(),
        labelKey: 'nav.templates',
        icon: LayoutTemplate,
        key: 'l',
        descriptionKey: 'nav.templates.description',
    },
    {
        href: Releases(),
        labelKey: 'nav.releases',
        icon: Rocket,
        key: 'r',
        descriptionKey: 'nav.releases.description',
    },
    {
        href: Builds(),
        labelKey: 'nav.builds',
        icon: Hammer,
        key: 'k',
        descriptionKey: 'nav.builds.description',
    },
    {
        href: Edge(),
        labelKey: 'nav.edge',
        icon: Globe,
        descriptionKey: 'nav.edge.description',
    },
    {
        href: Fleet(),
        labelKey: 'nav.fleet',
        icon: Server,
        key: 'f',
        descriptionKey: 'nav.fleet.description',
    },
    {
        href: SettingsWebhooks(),
        labelKey: 'nav.webhooks',
        icon: Webhook,
        descriptionKey: 'nav.webhooks.description',
    },
    {
        href: Requests(),
        labelKey: 'nav.requests',
        icon: Activity,
        key: 'q',
        descriptionKey: 'nav.requests.description',
    },
    {
        href: Logs(),
        labelKey: 'nav.logs',
        icon: ScrollText,
        key: 'l',
        descriptionKey: 'nav.logs.description',
    },
    {
        href: Network(),
        labelKey: 'nav.network',
        icon: Globe,
        key: 'n',
        descriptionKey: 'nav.network.description',
    },
]

export const ADMIN: readonly NavItem[] = [
    {
        href: Access(),
        labelKey: 'nav.access',
        icon: ShieldCheck,
        key: 'a',
        descriptionKey: 'nav.access.description',
    },
    {
        href: Organizations(),
        labelKey: 'nav.organizations',
        icon: Building2,
        descriptionKey: 'nav.organizations.description',
    },
    {
        href: Audit(),
        labelKey: 'nav.audit',
        icon: FileClock,
        descriptionKey: 'nav.audit.description',
    },
    {
        href: Metrics(),
        labelKey: 'nav.metrics',
        icon: Activity,
        key: 'o',
        descriptionKey: 'nav.metrics.description',
    },
    {
        href: MetricsTraces(),
        labelKey: 'nav.traces',
        icon: Waypoints,
        key: 'e',
        descriptionKey: 'nav.traces.description',
    },
    {
        href: MetricsDashboards(),
        labelKey: 'nav.dashboards',
        icon: LayoutDashboard,
        key: 'c',
        descriptionKey: 'nav.dashboards.description',
    },
    {
        href: PlatformHealth(),
        labelKey: 'nav.platformHealth',
        icon: Gauge,
        descriptionKey: 'nav.platformHealth.description',
    },
    {
        href: MonitoringHeartbeats(),
        labelKey: 'nav.heartbeats',
        icon: Activity,
        descriptionKey: 'nav.heartbeats.description',
    },
    {
        href: Backups(),
        labelKey: 'nav.backups',
        icon: Archive,
        key: 'd',
        descriptionKey: 'nav.backups.description',
    },
    {
        href: Dr(),
        labelKey: 'nav.dr',
        icon: ShieldAlert,
        key: 'y',
        descriptionKey: 'nav.dr.description',
    },
    {
        href: Upgrade(),
        labelKey: 'nav.upgrade',
        icon: Rocket,
        key: 'u',
        descriptionKey: 'nav.upgrade.description',
    },
    {
        href: Settings(),
        labelKey: 'nav.settings',
        icon: SettingsIcon,
        key: 's',
        descriptionKey: 'nav.settings.description',
    },
    {
        href: SettingsKubernetes(),
        labelKey: 'nav.kubernetes',
        icon: Boxes,
        descriptionKey: 'nav.kubernetes.description',
    },
    {
        href: SettingsCluster(),
        labelKey: 'nav.cluster',
        icon: Layers,
        descriptionKey: 'nav.cluster.description',
    },
    {
        href: Approvals(),
        labelKey: 'nav.approvals',
        icon: ClipboardCheck,
        key: 'p',
        descriptionKey: 'nav.approvals.description',
    },
    {
        href: Assistant(),
        labelKey: 'nav.assistant',
        icon: Sparkles,
        key: 'j',
        descriptionKey: 'nav.assistant.description',
    },
]

/**
 * The inbox is not a rail section: it is reached from the Board's "Needs you" panel and the bell
 * in the header. It still has a route, a label and an icon here so the palette and the
 * not-yet-built placeholder can name it.
 */
export const INBOX: NavItem = {
    href: Inbox(),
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
): NextRoute | undefined {
    let best: { href: NextRoute; length: number } | undefined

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
        href: Infrastructure(),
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
        href: Shared(),
        labelKey: 'deep.shared',
        icon: NetworkIcon,
        keywords: ['global', 'grants', 'tools'],
    },
    {
        groupKey: 'deep.group.infrastructure',
        href: Services(),
        labelKey: 'deep.allServices',
        icon: Boxes,
        keywords: ['every group', 'list', 'pause', 'redeploy'],
    },
    {
        groupKey: 'deep.group.groups',
        href: Groups(),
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
        href: Databases(),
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
        href: Previews(),
        labelKey: 'deep.pullRequestPreviews',
        icon: Rocket,
        keywords: [
            'pull request',
            'pr',
            'preview',
            'environment',
            'status check',
            'github',
            'gitlab',
            'bitbucket',
            'gitea',
        ],
    },
    {
        groupKey: 'deep.group.deployments',
        href: ReleasesPreviews(),
        labelKey: 'deep.previews',
        icon: Rocket,
        keywords: ['pr', 'branch', 'preview'],
    },
    {
        groupKey: 'deep.group.deployments',
        href: ReleasesInsights(),
        labelKey: 'deep.insights',
        icon: Rocket,
        keywords: ['stats', 'success rate', 'dora'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: FleetContainers(),
        labelKey: 'deep.containers',
        icon: Container,
        keywords: ['docker', 'shell', 'terminal', 'logs'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: FleetImages(),
        labelKey: 'deep.images',
        icon: HardDrive,
        keywords: ['docker', 'prune'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: FleetVolumes(),
        labelKey: 'deep.volumes',
        icon: Database,
        keywords: ['storage', 'disk'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: FleetAdmissions(),
        labelKey: 'deep.joinRequests',
        icon: Server,
        keywords: ['admissions', 'nodes', 'token'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: FleetMembership(),
        labelKey: 'deep.meshMembership',
        icon: Waypoints,
        keywords: ['overlay', 'wireguard'],
    },
    {
        groupKey: 'deep.group.fleet',
        href: FleetActivity(),
        labelKey: 'deep.fleetActivity',
        icon: FileClock,
        keywords: ['events'],
    },
    // Zones and tunnels live under an account, so there is no static route for them: they are found through Providers.
    {
        groupKey: 'deep.group.network',
        href: NetworkProviders(),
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
        href: NetworkMiddlewares(),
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
        href: NetworkRoutes(),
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
        href: NetworkCertificates(),
        labelKey: 'deep.certificates',
        icon: ShieldCheck,
        keywords: ['tls', 'https', 'issuer'],
    },
    {
        groupKey: 'deep.group.access',
        href: AccessUsers(),
        labelKey: 'deep.people',
        icon: Users,
        keywords: ['users', 'accounts'],
    },
    {
        groupKey: 'deep.group.access',
        href: AccessRoles(),
        labelKey: 'deep.roles',
        icon: ShieldCheck,
        keywords: ['permissions'],
    },
    {
        groupKey: 'deep.group.access',
        href: AccessInvitations(),
        labelKey: 'deep.invitations',
        icon: Users,
        keywords: ['invite'],
    },
    {
        groupKey: 'deep.group.access',
        href: AccessKeys(),
        labelKey: 'deep.apiKeys',
        icon: KeyRound,
        keywords: ['token', 'pat'],
    },
    {
        groupKey: 'deep.group.access',
        href: Organizations(),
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
        href: AccessAudit(),
        labelKey: 'deep.auditLog',
        icon: FileClock,
        keywords: ['history', 'who did'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsAccount(),
        labelKey: 'deep.account',
        icon: Users,
        keywords: ['password', '2fa', 'passkey', 'profile'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsIntegrationsChatops(),
        labelKey: 'deep.chatops',
        icon: MessageSquare,
        keywords: ['slack', 'discord', 'teams', 'chatops', 'commands'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsWorkloadIdentity(),
        labelKey: 'deep.workloadIdentity',
        icon: Fingerprint,
        keywords: ['oidc', 'federation', 'workload', 'exchange', 'jwt'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsCompany(),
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
        href: SettingsNode(),
        labelKey: 'deep.node',
        icon: Server,
        descriptionKey: 'deep.node.description',
        keywords: ['database', 'agent', 'web', 'bootstrap', 'this node'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsSecrets(),
        labelKey: 'deep.secrets',
        icon: KeyRound,
        keywords: ['rotate'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsAuthentication(),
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
        href: SettingsIntegrations(),
        labelKey: 'deep.integrations',
        icon: SettingsIcon,
        keywords: [
            'github',
            'gitlab',
            'bitbucket',
            'gitea',
            'gitea or forgejo',
            'webhook',
            'notifications',
            'push',
        ],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsNotifications(),
        labelKey: 'deep.notifications',
        icon: Bell,
        keywords: ['email', 'push', 'digest', 'quiet hours'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsStatusPage(),
        labelKey: 'deep.statusPage',
        icon: Globe,
        keywords: ['public', 'incident', 'uptime'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsRegistries(),
        labelKey: 'deep.registries',
        icon: Container,
        keywords: ['docker hub', 'ghcr'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsLogDrains(),
        labelKey: 'deep.logDrains',
        icon: Webhook,
        keywords: ['logs', 'loki', 'otlp', 'webhook', 'export'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsFlags(),
        labelKey: 'deep.flags',
        icon: Flag,
        keywords: ['flags', 'rollout', 'kill switch', 'experiment', 'toggle'],
    },
    {
        groupKey: 'deep.group.settings',
        href: SettingsUsage(),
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
        href: SettingsUsageBilling(),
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
        href: SettingsMetering(),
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
