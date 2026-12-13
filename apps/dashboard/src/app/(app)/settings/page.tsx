'use client'

import { Users } from 'lucide-react'

import { PageFrame, PageHeader, Panel } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { useSession } from '@/lib/auth'
import { Access, Groups } from '@/routes'

import {
    SETTINGS_GROUP_ORDER,
    SETTINGS_GROUP_TITLES,
    settingsAreasIn,
} from './settings-areas'

import type { SettingsArea } from './settings-areas'

function AreaList({ areas }: { areas: readonly SettingsArea[] }) {
    return (
        <ul className="divide-border divide-y">
            {areas.map((area) => {
                const Icon = area.icon
                return (
                    <li key={area.href}>
                        <AppLink
                            href={area.href}
                            className="hover:bg-muted/60 focus-visible:bg-muted/60 flex items-start gap-3 px-4 py-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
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
 * the page it links to. The list and the tab strip share `settings-areas.ts`.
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
            {SETTINGS_GROUP_ORDER.map((group) => (
                <Panel key={group} title={SETTINGS_GROUP_TITLES[group]}>
                    <AreaList areas={settingsAreasIn(group)} />
                </Panel>
            ))}
            <Panel title="Lives elsewhere" padded>
                <p className="flex items-start gap-2">
                    <Users
                        aria-hidden
                        className="text-muted-foreground mt-0.5 size-5 shrink-0"
                    />
                    <span>
                        People, roles, invitations and API keys are under{' '}
                        <AppLink
                            href={Access()}
                            className="text-primary underline-offset-2 hover:underline"
                        >
                            Access
                        </AppLink>
                        . Settings of one group or service live on its own page
                        under{' '}
                        <AppLink
                            href={Groups()}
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
