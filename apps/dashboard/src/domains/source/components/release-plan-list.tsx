'use client'

import { PrimitiveBadge } from '@/domains/topology/components/atoms'
import { useProjectTopology } from '@/domains/topology/core/store'

import { releasePlan } from '../models/release-plan'

/**
 * Before "Start release" on a stack: each component in the order the release touches it, and what
 * happens to it. A service with one component shows nothing; there is nothing to order.
 */
export function ReleasePlanList({
    projectId,
    serviceId,
}: {
    projectId: string
    serviceId: string
}) {
    const topology = useProjectTopology(projectId)
    const service = topology.state.services.find(
        (entry) => entry.serviceId === serviceId
    )
    if (service === undefined || service.components.length < 2) return null
    const steps = releasePlan(service.components)
    return (
        <div className="space-y-2">
            <h3 className="text-sm font-medium">
                What this deployment does, in order
            </h3>
            <ol className="border-border divide-border divide-y rounded-lg border">
                {steps.map((step, index) => (
                    <li key={step.componentId} className="flex gap-3 p-3">
                        <span className="text-muted-foreground w-5 shrink-0 text-sm tabular-nums">
                            {String(index + 1)}
                        </span>
                        <div className="min-w-0 space-y-1">
                            <p className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="font-mono font-medium">
                                    {step.name}
                                </span>
                                <PrimitiveBadge primitive={step.primitive} />
                            </p>
                            <p className="text-muted-foreground text-sm">
                                {step.text}
                            </p>
                        </div>
                    </li>
                ))}
            </ol>
        </div>
    )
}
