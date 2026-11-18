'use client'

import { FolderKanban, Gauge, Network, RadioTower, Search } from 'lucide-react'
import { useId, useState } from 'react'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { EmptyState, PageHeader } from '@/components/dashboard'
import {
    AuthDashboardNetwork,
    AuthDashboardNodes,
    AuthDashboardOperationsDelivery,
    AuthDashboardProjects,
} from '@/routes'

import { SettingsRow, type SettingsRoute } from './_components/settings-row'
import { useSettingsAreas } from './_hooks/use-settings-areas'

function GroupHeading({ title }: { title: string }) {
    return (
        <h2 className="text-muted-foreground px-3 text-[11px] font-medium tracking-[0.14em] uppercase">
            {title}
        </h2>
    )
}

const ELSEWHERE: readonly {
    title: string
    route: SettingsRoute
    icon: typeof Network
}[] = [
    { title: 'Network', route: AuthDashboardNetwork, icon: Network },
    { title: 'Fleet & capacity', route: AuthDashboardNodes, icon: Gauge },
    { title: 'Projects', route: AuthDashboardProjects, icon: FolderKanban },
    {
        title: 'Delivery',
        route: AuthDashboardOperationsDelivery,
        icon: RadioTower,
    },
]

function ElsewhereLink({
    title,
    route,
    icon: Icon,
}: (typeof ELSEWHERE)[number]) {
    const Link = route.Link
    return (
        <Link className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 underline underline-offset-4">
            <Icon className="size-3.5" aria-hidden />
            {title}
        </Link>
    )
}

/**
 * The Settings hub: one column of rows, grouped by audience, with a filter.
 *
 * It is an index, not a gallery — every row is a link to a page of its own, and
 * the facts that belong to an area are read on that area's page, not restated
 * here. A platform area this account cannot open still appears, muted, with the
 * capability that would unlock it: an area that silently vanishes teaches
 * nobody why.
 */
function SettingsPage() {
    const [query, setQuery] = useState('')
    const searchId = useId()
    const areas = useSettingsAreas()

    const q = query.trim().toLowerCase()
    const matches = (text: string) => q === '' || text.toLowerCase().includes(q)
    const visible = areas.filter((area) => area.visible)
    const hidden = areas.filter((area) => !area.visible)
    const groups = [
        {
            title: 'Your account',
            rows: visible.filter(
                (area) =>
                    area.audience === 'account' &&
                    matches(`${area.title} ${area.description}`)
            ),
        },
        {
            title: 'This platform',
            rows: visible.filter(
                (area) =>
                    area.audience === 'platform' &&
                    matches(`${area.title} ${area.description}`)
            ),
        },
    ] as const
    const anyRow = groups.some((group) => group.rows.length > 0)

    return (
        <div className="space-y-8">
            <PageHeader
                eyebrow="Settings"
                title="Settings"
                description="Account, security, sessions, this node and the platform's secrets — one index, one page per job."
            />

            <div className="max-w-xl space-y-1">
                <label
                    htmlFor={searchId}
                    className="text-muted-foreground text-xs font-medium"
                >
                    Find a setting
                </label>
                <div className="relative">
                    <Search
                        className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
                        aria-hidden
                    />
                    <Input
                        id={searchId}
                        type="search"
                        value={query}
                        placeholder="password, passkey, restart…"
                        className="pl-8"
                        onChange={(event) => {
                            setQuery(event.target.value)
                        }}
                    />
                </div>
            </div>

            {groups.map((group) => (
                <section key={group.title} className="space-y-2">
                    <GroupHeading title={group.title} />
                    {group.rows.length > 0 ? (
                        <ul className="divide-border/60 divide-y">
                            {group.rows.map((area) => (
                                <SettingsRow
                                    key={area.key}
                                    title={area.title}
                                    description={area.description}
                                    icon={area.icon}
                                    route={area.route}
                                />
                            ))}
                        </ul>
                    ) : null}
                </section>
            ))}

            {!anyRow ? (
                <EmptyState
                    variant="filtered"
                    subject="settings"
                    onClear={() => {
                        setQuery('')
                    }}
                />
            ) : null}

            {hidden.length > 0 && q === '' ? (
                <section className="space-y-1" aria-label="Unavailable settings">
                    {hidden.map((area) => (
                        <p
                            key={area.key}
                            className="text-muted-foreground px-3 text-xs"
                        >
                            {area.title} is hidden — {area.reason}
                        </p>
                    ))}
                </section>
            ) : null}

            <section className="space-y-2">
                <GroupHeading title="Lives elsewhere" />
                <p className="flex flex-wrap gap-x-4 gap-y-1 px-3 text-sm">
                    {ELSEWHERE.map((item) => (
                        <ElsewhereLink key={item.title} {...item} />
                    ))}
                </p>
            </section>
        </div>
    )
}

export { SettingsPage as SettingsView }
