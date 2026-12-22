'use client'

import { InlineAlert } from '@deployer/ui/dashboard'

import { copy } from '@/domains/dr/copy'
import type { FailoverRefusalView } from '@/domains/dr/failover-execution-model'
import {
    failoverErrorView,
    type FailoverConflictView,
} from '@/domains/dr/models/error-model'

export function RefusalGuidance({
    refusal,
}: {
    readonly refusal: FailoverRefusalView
}) {
    return (
        <InlineAlert tone="danger" title={refusal.title}>
            <div className="space-y-2">
                <p>{copy.errors.refusedGuidance}</p>
                <p>{refusal.dependencyLabel}</p>
                <p>{refusal.reason}</p>
                <p className="font-mono text-xs break-words">
                    {`${copy.common.manualPathLabel}: ${refusal.manualPath}`}
                </p>
                <p className="text-xs">{copy.errors.manualPathNote}</p>
            </div>
        </InlineAlert>
    )
}

export function StepRefusalBlock({
    refusal,
}: {
    readonly refusal: FailoverRefusalView
}) {
    return (
        <div className="text-fault space-y-1 text-xs">
            <p className="font-medium">{refusal.title}</p>
            <p>{refusal.dependencyLabel}</p>
            <p>{refusal.reason}</p>
            <p className="font-mono break-words">
                {`${copy.common.manualPathLabel}: ${refusal.manualPath}`}
            </p>
        </div>
    )
}

export function ConflictGuidance({
    conflict,
}: {
    readonly conflict: FailoverConflictView
}) {
    return (
        <InlineAlert tone="danger" title={conflict.title}>
            <div className="space-y-2">
                <p>{copy.errors.conflictGuidance}</p>
                <p>{conflict.reason}</p>
                {conflict.existingExecutionLabel === null ? null : (
                    <p className="font-mono text-xs break-words">
                        {conflict.existingExecutionLabel}
                    </p>
                )}
                {conflict.existingDrillLabel === null ? null : (
                    <p className="font-mono text-xs break-words">
                        {conflict.existingDrillLabel}
                    </p>
                )}
            </div>
        </InlineAlert>
    )
}

/** Typed refusal / conflict / generic error rendering for any failover mutation. */
export function MutationErrorAlert({ error }: { readonly error: unknown }) {
    if (error === null || error === undefined) return null
    const view = failoverErrorView(error)
    if (view.kind === 'refused') {
        return <RefusalGuidance refusal={view.refusal} />
    }
    if (view.kind === 'conflict') {
        return <ConflictGuidance conflict={view.conflict} />
    }
    return (
        <InlineAlert tone="danger" title={view.title}>
            {view.message}
        </InlineAlert>
    )
}
