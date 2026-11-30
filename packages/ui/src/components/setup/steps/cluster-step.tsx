'use client'

/**
 * ClusterStep — the FOUNDING step of the setup wizard (reached only from
 * "Set up a new instance").
 *
 * The previous step already decided that this node CREATES the cluster, so
 * this step only asks how Swarm should run here: run a Swarm cluster (this
 * node becomes the founding manager) or stay on plain containers. Offering
 * "join an existing cluster" here contradicted the founding decision and was
 * impossible anyway — see `swarmFoundingSelectionSchema`.
 */

import { useState } from 'react'

import type { SwarmPolicyDocument } from '@deployer/contracts-entities'
import {
    SwarmParticipationForm,
    type SwarmParticipationDraft,
} from '@deployer/ui/components/setup/swarm-participation-form'
import { StepHeader } from '@deployer/ui/components/setup/step-layout'
import { StepFooter } from '@deployer/ui/components/setup/wizard-footer'

/**
 * Founding policies (copy mirrors the API's policy documents — only the two
 * that are possible for a founder are listed; the API rejects the rest, and
 * "worker" would leave the brand-new cluster with no manager).
 */
const FOUNDING_POLICIES: SwarmPolicyDocument[] = [
    {
        policy: 'auto',
        name: 'Mixed — manager & worker',
        description:
            "This node is the cluster's manager AND keeps running workloads. Every server pulls its weight: a small cluster (2–3 nodes) gets quorum and capacity without dedicating a server to the control plane.",
        bestFor: 'Small clusters (2–3 nodes), single-node',
        role: 'manager',
        schedulesWorkloads: true,
        recommended: true,
    },
    {
        policy: 'manager',
        name: 'Dedicated master',
        description:
            'This node manages the cluster but does NOT run workload tasks (drained). Reserve it for the control plane — this needs more than one manager, so it is only useful once you have added other nodes.',
        bestFor: 'Larger clusters with a dedicated controller',
        role: 'manager',
        schedulesWorkloads: false,
        recommended: false,
    },
]

interface Props {
    initial: SwarmParticipationDraft
    onBack?: () => void
    onContinue: (draft: SwarmParticipationDraft) => void
}

export function ClusterStep({ initial, onBack, onContinue }: Props) {
    const [draft, setDraft] = useState<SwarmParticipationDraft>(initial)

    return (
        <div className="flex flex-col gap-6">
            <StepHeader
                eyebrow="Cluster"
                title="Run the cluster on Swarm?"
                description="This node starts the cluster. Choose whether it also runs your workloads, or only manages them."
                info="Swarm lets the cluster span several servers later, and every supervised service (Traefik, the database, Redis) is scheduled through it. Nothing starts now: Swarm is initialised once setup completes, and you can change this later from the Cluster page."
            />

            <SwarmParticipationForm
                initial={draft}
                policies={FOUNDING_POLICIES}
                context="founding"
                onChange={setDraft}
            />

            <StepFooter
                back={onBack ? { onClick: onBack } : undefined}
                next={{
                    label: 'Continue',
                    onClick: () => {
                        onContinue(draft)
                    },
                }}
            />
        </div>
    )
}
