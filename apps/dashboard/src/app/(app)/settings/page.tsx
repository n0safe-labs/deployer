'use client'

import {
    BarChart3,
    Bell,
    BellRing,
    Building2,
    CreditCard,
    Fingerprint,
    Globe,
    KeyRound,
    Package,
    Plug,
    Server,
    SlidersHorizontal,
    Users,
    Webhook,
} from 'lucide-react'

import { PageFrame, PageHeader, Panel } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/app-link'
import { useSession } from '@/lib/auth'

import type { LucideIcon } from 'lucide-react'

interface Area {
    href: string
    title: string
    description: string
    icon: LucideIcon
}

const COMPANY: readonly Area[] = [
    {
        href: '/settings/company',
        title: 'Company defaults',
        description:
            'The root group is the company. See what it sets for every group and service below, and where to change it.',
        icon: Building2,
    },
]

const YOU: readonly Area[] = [
    {
        href: '/settings/account',
        title: 'Account',
        description:
            'Your name and email, password, two-factor, passkeys, the devices signed in, and your data.',
        icon: Fingerprint,
    },
    {
        href: '/settings/notifications',
        title: 'Notifications',
        description:
            'Push notifications for this browser, and the platform channels that deliver alerts.',
        icon: Bell,
    },
    {
        href: '/settings/preferences',
        title: 'Preferences',
        description:
            'Density, time and number formats, the page the console opens on, and keyboard shortcuts. Stored in this browser.',
        icon: SlidersHorizontal,
    },
]

const PLATFORM: readonly Area[] = [
    {
        href: '/settings/node',
        title: 'Console node',
        description:
            'The web app, the mesh agent and the bootstrap configuration of the node this console talks to.',
        icon: Server,
    },
    {
        href: '/settings/secrets',
        title: 'Secrets',
        description:
            'Which node holds each platform secret by fingerprint, and rotating or retiring a generation.',
        icon: KeyRound,
    },
    {
        href: '/settings/integrations',
        title: 'Integrations',
        description:
            'Git providers, notification channels, webhooks and the delivery log.',
        icon: Plug,
    },
    {
        href: '/settings/registries',
        title: 'Registries',
        description:
            'The container registries images are pulled from, their credentials and a connection test.',
        icon: Package,
    },
    {
        href: '/settings/log-drains',
        title: 'Log drains',
        description:
            'Copy deployment and service logs to a webhook, Loki or an OTLP collector, with filters, batching and delivery history.',
        icon: Webhook,
    },
    {
        href: '/settings/alerts',
        title: 'Alerts & incidents',
        description:
            'Open outages and the incidents behind them, with their timeline, acknowledgements and delivery attempts.',
        icon: BellRing,
    },
    {
        href: '/settings/usage',
        title: 'Usage and reports',
        description:
            'What each top-level group consumes, and reports you can download or have emailed on a schedule.',
        icon: BarChart3,
    },
    {
        href: '/settings/usage/billing',
        title: 'Billing and cost',
        description:
            'The billing account and plan, the price sheet and budgets that rate cost from stored metering, and invoices with their dunning.',
        icon: CreditCard,
    },
    {
        href: '/settings/status-page',
        title: 'Status page',
        description:
            'Publish a public page from your real services and incident ledger, and preview what visitors see.',
        icon: Globe,
    },
]

function AreaList({ areas }: { areas: readonly Area[] }) {
    return (
        <ul className="divide-border divide-y">
            {areas.map((area) => {
                const Icon = area.icon
                return (
                    <li key={area.href}>
                        <AppLink
                            href={area.href}
                            className="hover:bg-muted/60 focus-visible:bg-muted/60 flex items-start gap-3 px-4 py-3 transition-colors focus-visible:outline-none"
                        >
                            <Icon
                                aria-hidden
                                className="text-muted-foreground mt-0.5 size-5 shrink-0"
                            />
                            <span className="min-w-0">
                                <span className="block font-medium">
                                    {area.title}
                                </span>
                                <span className="text-muted-foreground block">
                                    {area.description}
                                </span>
                            </span>
                        </AppLink>
                    </li>
                )
            })}
        </ul>
    )
}

/**
 * The Settings index: one row per area, each a link to a page of its own. It reads nothing but
 * the session, so it has no loading, empty or read-error state of its own: every fact lives on
 * the page it links to.
 */
export default function SettingsPage() {
    const { data: session } = useSession()
    const name = session?.user.name

    return (
        <PageFrame>
            <PageHeader
                title="Settings"
                description={
                    name
                        ? `Signed in as ${name}. The company, you, then the platform: one page per job.`
                        : 'The company, you, then the platform: one page per job.'
                }
            />
            <Panel
                title="Company"
                description="Defaults every group and service inherits from the root group."
            >
                <AreaList areas={COMPANY} />
            </Panel>
            <Panel title="You">
                <AreaList areas={YOU} />
            </Panel>
            <Panel title="This platform">
                <AreaList areas={PLATFORM} />
            </Panel>
            <Panel title="Lives elsewhere" padded>
                <p className="flex items-start gap-2">
                    <Users
                        aria-hidden
                        className="text-muted-foreground mt-0.5 size-5 shrink-0"
                    />
                    <span>
                        People, roles, invitations and API keys are under{' '}
                        <AppLink
                            href="/access"
                            className="text-primary underline-offset-2 hover:underline"
                        >
                            Access
                        </AppLink>
                        . Settings of one group or service live on its own page
                        under{' '}
                        <AppLink
                            href="/groups"
                            className="text-primary underline-offset-2 hover:underline"
                        >
                            Groups
                        </AppLink>
                        .
                    </span>
                </p>
            </Panel>
        </PageFrame>
    )
}
