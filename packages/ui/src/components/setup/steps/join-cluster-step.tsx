'use client'

/**
 * JoinClusterStep — the JOINING step of the setup wizard (reached only from
 * "Join an existing cluster").
 *
 * The mirror of `ClusterStep`: the previous step already decided that this
 * node JOINS an existing cluster, so Swarm mode is implied (`join`) and never
 * asked. Only the ROLE this node takes in the target cluster is chosen —
 * worker (pure capacity), mixed manager, or dedicated manager — plus the
 * cluster's join token, which can also be added later once the node is up.
 *
 * Without this step a joining node kept the env default (`SWARM_MODE=create`)
 * and would have founded a SECOND, unrelated swarm next to the cluster it
 * just joined.
 */

import { useState } from 'react'

import type { SwarmPolicyDocument } from '@deployer/contracts-entities'
import { StepHeader } from '@deployer/ui/components/setup/step-layout'
import {
    SwarmParticipationForm,
    type SwarmParticipationDraft,
} from '@deployer/ui/components/setup/swarm-participation-form'
import { StepFooter } from '@deployer/ui/components/setup/wizard-footer'

/** Roles a joining node can take (copy mirrors the API's policy documents). */
const JOINING_POLICIES: SwarmPolicyDocument[] = [
    {
        policy: 'worker',
        name: 'Worker only',
        description:
            "This node only runs workloads. Control-plane duties stay on the cluster's existing managers — the most common way to add capacity.",
        bestFor: 'Adding capacity to a running cluster',
        role: 'worker',
        schedulesWorkloads: true,
        recommended: true,
    },
    {
        policy: 'auto',
        name: 'Mixed — manager & worker',
        description:
            'This node joins as a manager as well, so it shares control-plane duties (redundancy) while still running workloads. Recommended once a cluster has 3+ nodes.',
        bestFor: "Reinforcing a cluster's control plane",
        role: 'manager',
        schedulesWorkloads: true,
        recommended: false,
    },
    {
        policy: 'manager',
        name: 'Dedicated master',
        description:
            'This node joins as a manager that does NOT run workload tasks (drained) — a pure control-plane node for larger clusters.',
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

export function JoinClusterStep({ initial, onBack, onContinue }: Props) {
    const [draft, setDraft] = useState<SwarmParticipationDraft>({
        ...initial,
        mode: 'join',
    })

    return (
        <div className="flex flex-col gap-6">
            <StepHeader
                eyebrow="Role"
                title="Your role in the cluster"
                description="This node joins the cluster your fleet already runs. Choose whether it runs workloads, helps manage the cluster, or both."
                info="This node joins the Swarm cluster the fleet already runs and never starts one of its own. Node identity, database and swarm credentials are inherited from the fleet during setup, and Swarm joins once setup completes."
            />

            <SwarmParticipationForm
                initial={draft}
                policies={JOINING_POLICIES}
                context="joining"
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
