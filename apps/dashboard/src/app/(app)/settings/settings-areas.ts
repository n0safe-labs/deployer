import {
    Archive,
    BarChart3,
    Bell,
    BellRing,
    Boxes,
    Building2,
    CreditCard,
    Fingerprint,
    Flag,
    Gauge,
    Activity,
    Globe,
    Hammer,
    KeyRound,
    Layers,
    Mail,
    Package,
    PhoneCall,
    Plug,
    Server,
    ShieldCheck,
    SlidersHorizontal,
    Webhook,
} from 'lucide-react'

import type { LucideIcon } from 'lucide-react'
import {
    AppSettingsEnvironments,
    SettingsAccount,
    SettingsAlerts,
    SettingsAuthentication,
    SettingsAuditStreams,
    SettingsBuildServers,
    SettingsCluster,
    SettingsConfigRepo,
    SettingsCompany,
    SettingsEmail,
    SettingsFlags,
    SettingsInboundWebhooks,
    SettingsIntegrations,
    SettingsKubernetes,
    SettingsLogDrains,
    SettingsMetering,
    SettingsDiagnostics,
    SettingsNode,
    SettingsNotifications,
    SettingsOnCall,
    SettingsPreferences,
    SettingsRegistries,
    SettingsRetention,
    SettingsSecrets,
    SettingsSecretsProviders,
    SettingsStatusPage,
    SettingsUsage,
    SettingsUsageBilling,
    SettingsWebhooks,
    SettingsWorkloadIdentity,
} from '@/routes'

/** The three jobs the Settings index and tab strip agree on. */
export type SettingsAreaGroup = 'company' | 'you' | 'platform'

export interface SettingsArea {
    readonly href: string
    readonly title: string
    readonly description: string
    readonly icon: LucideIcon
    readonly group: SettingsAreaGroup
}

export const SETTINGS_GROUP_TITLES: Record<SettingsAreaGroup, string> = {
    company: 'Company',
    you: 'You',
    platform: 'This platform',
}

export const SETTINGS_GROUP_ORDER: readonly SettingsAreaGroup[] = [
    'company',
    'you',
    'platform',
]

/**
 * The one source of Settings navigation.
 *
 * The overview cards and the tab strip are both derived from this list, in this
 * order, so a page cannot be advertised in one and missing from the other. The
 * command menu (`lib/nav.ts`) is a separate surface; its Settings entries should
 * mirror this list, but that file is owned elsewhere.
 */
export const SETTINGS_AREAS: readonly SettingsArea[] = [
    {
        href: SettingsCompany(),
        title: 'Company defaults',
        description:
            'The root group is the company. See what it sets for every group and service below, and where to change it.',
        icon: Building2,
        group: 'company',
    },
    {
        href: SettingsAccount(),
        title: 'Account',
        description:
            'Your name and email, password, two-factor, passkeys, the devices signed in, and your data.',
        icon: Fingerprint,
        group: 'you',
    },
    {
        href: SettingsNotifications(),
        title: 'Notifications',
        description:
            'Push notifications for this browser, and the platform channels that deliver alerts.',
        icon: Bell,
        group: 'you',
    },
    {
        href: SettingsPreferences(),
        title: 'Preferences',
        description:
            'Keyboard shortcuts and where the browser-local theme toggle lives.',
        icon: SlidersHorizontal,
        group: 'you',
    },
    {
        href: SettingsNode(),
        title: 'Console node',
        description:
            'The web app, the mesh agent and the bootstrap configuration of the node this console talks to.',
        icon: Server,
        group: 'platform',
    },
    {
        href: SettingsAuthentication(),
        title: 'Authentication',
        description:
            'Single sign-on, SCIM provisioning and the organization MFA policy.',
        icon: ShieldCheck,
        group: 'platform',
    },
    {
        href: SettingsWorkloadIdentity(),
        title: 'Workload identity',
        description:
            'Federated OIDC identities workloads exchange for a capped platform token.',
        icon: Fingerprint,
        group: 'platform',
    },
    {
        href: SettingsEmail(),
        title: 'Email',
        description:
            'The SMTP transport, verification state and the addresses alert email must reach.',
        icon: Mail,
        group: 'platform',
    },
    {
        href: SettingsBuildServers(),
        title: 'Build server',
        description:
            'The remote Docker daemon builds run on, its probe, and the credential it uses.',
        icon: Hammer,
        group: 'platform',
    },
    {
        href: SettingsSecrets(),
        title: 'Secrets',
        description:
            'Which node holds each platform secret by fingerprint, and rotating or retiring a generation.',
        icon: KeyRound,
        group: 'platform',
    },
    {
        href: SettingsSecretsProviders(),
        title: 'Secrets providers',
        description:
            'External secret stores the platform can read and the values they provide.',
        icon: ShieldCheck,
        group: 'platform',
    },
    {
        href: SettingsWebhooks(),
        title: 'Webhooks',
        description:
            'Outbound webhook subscriptions, their delivery attempts and replay.',
        icon: Webhook,
        group: 'platform',
    },
    {
        href: SettingsConfigRepo(),
        title: 'Config repo',
        description:
            'Connect the tenant configuration repository, review drift and plans, and publish configuration files.',
        icon: Plug,
        group: 'platform',
    },
    {
        href: SettingsAuditStreams(),
        title: 'Audit streams',
        description:
            'Stream platform and authentication audit events to webhook, Splunk HEC or syslog sinks with persisted checkpoints, retries and delivery ledger.',
        icon: ShieldCheck,
        group: 'platform',
    },
    {
        href: SettingsInboundWebhooks(),
        title: 'Inbound webhooks',
        description:
            'Signed inbound endpoints, redacted event ledger and runbook webhook triggers.',
        icon: Webhook,
        group: 'platform',
    },
    {
        href: SettingsLogDrains(),
        title: 'Log drains',
        description:
            'Copy deployment and service logs to a webhook, Loki or an OTLP collector, with filters, batching and delivery history.',
        icon: Webhook,
        group: 'platform',
    },
    {
        href: SettingsFlags(),
        title: 'Feature flags',
        description:
            'Persisted typed flags with platform, project, environment and service scopes, rollout and an audit trail.',
        icon: Flag,
        group: 'platform',
    },
    {
        href: SettingsAlerts(),
        title: 'Alerts',
        description:
            'Alert rules, silences and maintenance windows. Incidents live in the inbox.',
        icon: BellRing,
        group: 'platform',
    },
    {
        href: SettingsIntegrations(),
        title: 'Integrations',
        description:
            'Git connections for GitHub, GitLab, Bitbucket and Gitea, notification channels, webhooks and the delivery log.',
        icon: Plug,
        group: 'platform',
    },
    {
        href: SettingsRegistries(),
        title: 'Registries',
        description:
            'The container registries images are pulled from, their credentials and a connection test.',
        icon: Package,
        group: 'platform',
    },
    {
        href: AppSettingsEnvironments(),
        title: 'Environments',
        description:
            'Declared environments, their variable matrix, secret bindings and drift — secret values are never shown, only names, refs and hashes.',
        icon: Layers,
        group: 'platform',
    },
    {
        href: SettingsStatusPage(),
        title: 'Status page',
        description:
            'Publish a public page from your real services and incident ledger, and preview what visitors see.',
        icon: Globe,
        group: 'platform',
    },
    {
        href: SettingsUsage(),
        title: 'Usage',
        description:
            'What each top-level group consumes, and reports you can download or have emailed on a schedule.',
        icon: BarChart3,
        group: 'platform',
    },
    {
        href: SettingsMetering(),
        title: 'Metering & quotas',
        description:
            'The metered CPU, memory, storage and egress behind cost, and the quotas that limit them.',
        icon: Gauge,
        group: 'platform',
    },
    {
        href: SettingsDiagnostics(),
        title: 'Diagnostics',
        description:
            'Redacted support bundles: collect the platform state under one reference, download or send it, and triage what the bundle reports.',
        icon: Activity,
        group: 'platform',
    },
    {
        href: SettingsUsageBilling(),
        title: 'Billing & cost',
        description:
            'The billing account and plan, the price sheet and budgets that rate cost from stored metering, and invoices with their dunning.',
        icon: CreditCard,
        group: 'platform',
    },
    {
        href: SettingsOnCall(),
        title: 'On-call',
        description:
            'Schedules, escalation policies and overrides for the people alerts page.',
        icon: PhoneCall,
        group: 'platform',
    },
    {
        href: SettingsCluster(),
        title: 'Cluster',
        description:
            'The signed cluster spec, its revision history and one-time signed join codes.',
        icon: Layers,
        group: 'platform',
    },
    {
        href: SettingsKubernetes(),
        title: 'Kubernetes',
        description:
            'The clusters service workloads can target, their credentials and routing defaults.',
        icon: Boxes,
        group: 'platform',
    },
    {
        href: SettingsRetention(),
        title: 'Runtime-log retention',
        description:
            'Runtime-log retention policies, bounded enforcement runs and archive sink availability.',
        icon: Archive,
        group: 'platform',
    },
]

export function settingsAreasIn(
    group: SettingsAreaGroup
): readonly SettingsArea[] {
    return SETTINGS_AREAS.filter((area) => area.group === group)
}
