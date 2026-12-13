import {
    BarChart3,
    Bell,
    BellRing,
    Boxes,
    Building2,
    CreditCard,
    Fingerprint,
    Flag,
    Gauge,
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
        href: '/settings/company',
        title: 'Company defaults',
        description:
            'The root group is the company. See what it sets for every group and service below, and where to change it.',
        icon: Building2,
        group: 'company',
    },
    {
        href: '/settings/account',
        title: 'Account',
        description:
            'Your name and email, password, two-factor, passkeys, the devices signed in, and your data.',
        icon: Fingerprint,
        group: 'you',
    },
    {
        href: '/settings/notifications',
        title: 'Notifications',
        description:
            'Push notifications for this browser, and the platform channels that deliver alerts.',
        icon: Bell,
        group: 'you',
    },
    {
        href: '/settings/preferences',
        title: 'Preferences',
        description:
            'Keyboard shortcuts and where the browser-local theme toggle lives.',
        icon: SlidersHorizontal,
        group: 'you',
    },
    {
        href: '/settings/node',
        title: 'Console node',
        description:
            'The web app, the mesh agent and the bootstrap configuration of the node this console talks to.',
        icon: Server,
        group: 'platform',
    },
    {
        href: '/settings/authentication',
        title: 'Authentication',
        description:
            'Single sign-on, SCIM provisioning and the organization MFA policy.',
        icon: ShieldCheck,
        group: 'platform',
    },
    {
        href: '/settings/workload-identity',
        title: 'Workload identity',
        description:
            'Federated OIDC identities workloads exchange for a capped platform token.',
        icon: Fingerprint,
        group: 'platform',
    },
    {
        href: '/settings/email',
        title: 'Email',
        description:
            'The SMTP transport, verification state and the addresses alert email must reach.',
        icon: Mail,
        group: 'platform',
    },
    {
        href: '/settings/build-servers',
        title: 'Build server',
        description:
            'The remote Docker daemon builds run on, its probe, and the credential it uses.',
        icon: Hammer,
        group: 'platform',
    },
    {
        href: '/settings/secrets',
        title: 'Secrets',
        description:
            'Which node holds each platform secret by fingerprint, and rotating or retiring a generation.',
        icon: KeyRound,
        group: 'platform',
    },
    {
        href: '/settings/secrets/providers',
        title: 'Secrets providers',
        description:
            'External secret stores the platform can read and the values they provide.',
        icon: ShieldCheck,
        group: 'platform',
    },
    {
        href: '/settings/webhooks',
        title: 'Webhooks',
        description:
            'Outbound webhook subscriptions, their delivery attempts and replay.',
        icon: Webhook,
        group: 'platform',
    },
    {
        href: '/settings/log-drains',
        title: 'Log drains',
        description:
            'Copy deployment and service logs to a webhook, Loki or an OTLP collector, with filters, batching and delivery history.',
        icon: Webhook,
        group: 'platform',
    },
    {
        href: '/settings/flags',
        title: 'Feature flags',
        description:
            'Persisted typed flags with platform, project, environment and service scopes, rollout and an audit trail.',
        icon: Flag,
        group: 'platform',
    },
    {
        href: '/settings/alerts',
        title: 'Alerts',
        description:
            'Alert rules, silences and maintenance windows. Incidents live in the inbox.',
        icon: BellRing,
        group: 'platform',
    },
    {
        href: '/settings/integrations',
        title: 'Integrations',
        description:
            'Git providers, notification channels, webhooks and the delivery log.',
        icon: Plug,
        group: 'platform',
    },
    {
        href: '/settings/registries',
        title: 'Registries',
        description:
            'The container registries images are pulled from, their credentials and a connection test.',
        icon: Package,
        group: 'platform',
    },
    {
        href: '/settings/environments',
        title: 'Environments',
        description:
            'Declared environments, their variable matrix, secret bindings and drift — secret values are never shown, only names, refs and hashes.',
        icon: Layers,
        group: 'platform',
    },
    {
        href: '/settings/status-page',
        title: 'Status page',
        description:
            'Publish a public page from your real services and incident ledger, and preview what visitors see.',
        icon: Globe,
        group: 'platform',
    },
    {
        href: '/settings/usage',
        title: 'Usage',
        description:
            'What each top-level group consumes, and reports you can download or have emailed on a schedule.',
        icon: BarChart3,
        group: 'platform',
    },
    {
        href: '/settings/metering',
        title: 'Metering & quotas',
        description:
            'The metered CPU, memory, storage and egress behind cost, and the quotas that limit them.',
        icon: Gauge,
        group: 'platform',
    },
    {
        href: '/settings/usage/billing',
        title: 'Billing & cost',
        description:
            'The billing account and plan, the price sheet and budgets that rate cost from stored metering, and invoices with their dunning.',
        icon: CreditCard,
        group: 'platform',
    },
    {
        href: '/settings/on-call',
        title: 'On-call',
        description:
            'Schedules, escalation policies and overrides for the people alerts page.',
        icon: PhoneCall,
        group: 'platform',
    },
    {
        href: '/settings/kubernetes',
        title: 'Kubernetes',
        description:
            'The clusters service workloads can target, their credentials and routing defaults.',
        icon: Boxes,
        group: 'platform',
    },
]

export function settingsAreasIn(
    group: SettingsAreaGroup
): readonly SettingsArea[] {
    return SETTINGS_AREAS.filter((area) => area.group === group)
}
