'use client'

import { Network, Sparkles } from 'lucide-react'

import type { SetupWizardApi } from '@deployer/ui/components/setup/types'
import { MeshStep } from '@deployer/ui/components/setup/steps/mesh-step'

import { ChoiceGroup, Heading } from '../ui'

import type { Mode } from '../machine'

interface Props {
    mode: Mode | null
    onChoose: (mode: Mode) => void
    api: SetupWizardApi
}

export function StartStep({ mode, onChoose, api }: Props) {
    // The mesh section only exists where the host has a node agent to ask.
    const meshApi =
        api.useMeshStatus && api.joinMesh && api.issueMeshToken
            ? {
                  useMeshStatus: api.useMeshStatus,
                  joinMesh: api.joinMesh,
                  issueMeshToken: api.issueMeshToken,
              }
            : null

    return (
        <div className="flex flex-col gap-6">
            <Heading
                eyebrow="Welcome"
                title="Set up this node"
                description="Start a new platform here, or add this node to one you already run."
            />
            <ChoiceGroup<Mode>
                label="How do you want to start?"
                value={mode}
                onChange={onChoose}
                options={[
                    {
                        value: 'local',
                        icon: Sparkles,
                        title: 'Start a new platform',
                        description:
                            'This node founds the cluster. You create the admin account and choose the database.',
                    },
                    {
                        value: 'remote',
                        icon: Network,
                        title: 'Join an existing cluster',
                        description:
                            'Add this node to a platform you already run. You need a join token from one of its nodes.',
                    },
                ]}
            />
            {meshApi ? (
                <details className="border-border group rounded-xl border">
                    <summary className="text-muted-foreground hover:text-foreground cursor-pointer list-none px-4 py-3 text-sm transition-colors [&::-webkit-details-marker]:hidden">
                        Already part of a mesh? View this node&apos;s mesh state
                    </summary>
                    <div className="border-border border-t p-4">
                        <MeshStep api={meshApi} />
                    </div>
                </details>
            ) : null}
        </div>
    )
}
