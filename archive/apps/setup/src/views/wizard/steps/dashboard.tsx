'use client'

import { LayoutDashboard, Server } from 'lucide-react'

import { ChoiceGroup, Heading } from '../ui'

import type { Dashboard, Draft } from '../machine'

interface Props {
    draft: Draft
    patch: (patch: Partial<Draft>) => void
}

export function DashboardStep({ draft, patch }: Props) {
    return (
        <div className="flex flex-col gap-6">
            <Heading
                eyebrow="Dashboard"
                title="Include the web dashboard?"
                description="You can change this later from the platform console."
            />
            <ChoiceGroup<Dashboard>
                label="Dashboard"
                value={draft.dashboard}
                onChange={(dashboard) => {
                    patch({ dashboard })
                }}
                options={[
                    {
                        value: 'managed',
                        icon: LayoutDashboard,
                        badge: 'Default',
                        title: 'Include the dashboard',
                        description:
                            'The platform runs and supervises its own web app on this node.',
                    },
                    {
                        value: 'api-only',
                        icon: Server,
                        title: 'API only',
                        description:
                            'No web app on this node. Point your own frontend at the API.',
                    },
                ]}
            />
        </div>
    )
}
