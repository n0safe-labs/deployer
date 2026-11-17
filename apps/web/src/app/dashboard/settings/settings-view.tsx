'use client'

import { Boxes, FolderKanban, Gauge, Network } from 'lucide-react'

import { PageHeader } from '@/components/dashboard'
import {
    AuthDashboardCluster,
    AuthDashboardNetwork,
    AuthDashboardNodesCapacity,
    AuthDashboardProjects,
} from '@/routes'

import { useIntegrationSummary } from '../admin/providers/_components/integration-list'

import { SettingsCard } from './_components/settings-card'
import { useSettingsAreas } from './_hooks/use-settings-areas'

function GroupHeading({
    title,
    description,
}: {
    title: string
    description: string
}) {
    return (
        <div className="space-y-1">
            <h2 className="text-sm font-semibold">{title}</h2>
            <p className="text-muted-foreground text-sm">{description}</p>
        </div>
    )
}

/**
 * The Settings hub: every settings area in one list, plus pointers to the settings
 * that deliberately live next to what they configure. This page is what makes
 * settings findable — if you do not know where something is, start here.
 */
function SettingsPage() {
    const areas = useSettingsAreas()
    const accountAreas = areas.filter(
        (area) => area.visible && area.audience === 'account'
    )
    const platformAreas = areas.filter(
        (area) => area.visible && area.audience === 'platform'
    )
    const integrations = useIntegrationSummary()
    const integrationsStatus =
        integrations.loading || integrations.failed
            ? null
            : `${String(integrations.connected)} of ${String(integrations.total)} connected${integrations.attention > 0 ? ` · ${String(integrations.attention)} need a look` : ''}`

    return (
        <div className="space-y-8">
            <PageHeader
                eyebrow="Settings"
                title="Settings"
                description="Everything you can configure about your account, your team, your integrations and this node — and where to find the settings that live elsewhere."
            />

            <section className="space-y-3">
                <GroupHeading
                    title="Your account"
                    description="Personal settings for the signed-in account."
                />
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {accountAreas.map((area) => (
                        <SettingsCard
                            key={area.key}
                            title={area.title}
                            icon={area.icon}
                            route={area.route}
                            description={area.description}
                        />
                    ))}
                </div>
            </section>

            <section className="space-y-3">
                <GroupHeading
                    title="This platform"
                    description="Settings that apply to everyone using this platform."
                />
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {platformAreas.map((area) => (
                        <SettingsCard
                            key={area.key}
                            title={area.title}
                            icon={area.icon}
                            route={area.route}
                            status={
                                area.key === 'integrations'
                                    ? integrationsStatus
                                    : null
                            }
                            description={area.description}
                        />
                    ))}
                </div>
            </section>

            <section className="space-y-3">
                <GroupHeading
                    title="Configured elsewhere, on purpose"
                    description="These settings sit next to the thing they change, so you see the effect while you edit."
                />
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    <SettingsCard
                        title="Network"
                        icon={Network}
                        route={AuthDashboardNetwork}
                        cta="Go to Network"
                        description="Lanes, the public edge, the mesh between nodes, DNS records and domains."
                        why="they are one connected system; changing a lane without seeing the mesh and DNS would be guesswork."
                    />
                    <SettingsCard
                        title="Cluster"
                        icon={Boxes}
                        route={AuthDashboardCluster}
                        cta="Go to Cluster"
                        description="Whether this stack takes part in a swarm cluster, and how."
                        why="joining or leaving a cluster changes where services run, so it sits with the cluster's live state."
                    />
                    <SettingsCard
                        title="Capacity & admissions"
                        icon={Gauge}
                        route={AuthDashboardNodesCapacity}
                        cta="Go to Capacity"
                        description="How much CPU and memory each node offers, and which nodes may join."
                        why="capacity decisions depend on what each node is currently running."
                    />
                    <SettingsCard
                        title="Projects & services"
                        icon={FolderKanban}
                        route={AuthDashboardProjects}
                        cta="Go to Projects"
                        description="Environment variables, domains, build and deploy options for each project and service."
                        why="they belong to the project or service they configure, and are not global."
                    />
                </div>
            </section>
        </div>
    )
}

export { SettingsPage as SettingsView }
