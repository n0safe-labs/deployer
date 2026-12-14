'use client'

import type { ReactNode } from 'react'

import type { ReleaseActionCentre } from '@deployer/bff-contracts'
import {
    Button,
    InlineAlert,
    Panel,
    errorMessage,
} from '@deployer/ui/dashboard'

/**
 * D01 Feature 3 — the one place the release page offers cancel, retry and
 * rollback.
 *
 * What is offered comes from the action-centre read (the deployment's own
 * recorded facts, judged server-side); why an action is not offered is shown
 * as a sentence, never as an unexplained disabled button. The buttons here
 * only open the existing confirm dialogs — the runtime decides again on the
 * write. A role the caller does not hold is the one further block, and it is
 * stated the same way.
 */
export function DeploymentActionBar({
    centre,
    loading,
    error,
    rollbackTargetName,
    roleBlocked,
    onCancel,
    onRetry,
    onRollback,
}: {
    centre: ReleaseActionCentre | undefined
    loading: boolean
    error: Error | null
    /** The rollback target the dialog opens on (the newest read target). */
    rollbackTargetName: string | null
    /** Why the caller's project role blocks each action, or `null` when it does not. */
    roleBlocked: {
        cancel: string | null
        retry: string | null
        rollback: string | null
    }
    onCancel: () => void
    onRetry: () => void
    onRollback: () => void
}) {
    return (
        <Panel
            title="Deployment actions"
            description="What can happen to this deployment next, from its recorded state. The runtime decides again when the action runs."
        >
            {centre === undefined ? (
                error !== null ? (
                    <div className="p-4">
                        <InlineAlert
                            tone="warn"
                            title="Deployment actions could not be checked"
                        >
                            {errorMessage(error)} No action is offered until the
                            deployment’s state can be read.
                        </InlineAlert>
                    </div>
                ) : (
                    <p className="text-muted-foreground px-4 py-3 text-sm">
                        {loading
                            ? 'Reading which actions this deployment allows…'
                            : 'No action read yet.'}
                    </p>
                )
            ) : (
                <ul className="divide-border divide-y">
                    <ActionRow
                        label="Cancel"
                        available={centre.cancel.available}
                        refusalReason={centre.cancel.refusalReason}
                        roleBlockedReason={roleBlocked.cancel}
                    >
                        <Button variant="danger" onClick={onCancel}>
                            Cancel deployment
                        </Button>
                    </ActionRow>
                    <ActionRow
                        label="Retry"
                        available={centre.retry.available}
                        refusalReason={centre.retry.refusalReason}
                        roleBlockedReason={roleBlocked.retry}
                    >
                        <Button variant="primary" onClick={onRetry}>
                            Retry deployment
                        </Button>
                    </ActionRow>
                    <ActionRow
                        label="Rollback"
                        available={centre.rollback.available}
                        refusalReason={centre.rollback.refusalReason}
                        roleBlockedReason={roleBlocked.rollback}
                    >
                        <Button
                            variant="secondary"
                            onClick={onRollback}
                            disabled={rollbackTargetName === null}
                        >
                            {rollbackTargetName === null
                                ? 'Roll back'
                                : `Roll back to ${rollbackTargetName}`}
                        </Button>
                    </ActionRow>
                </ul>
            )}
        </Panel>
    )
}

function ActionRow({
    label,
    available,
    refusalReason,
    roleBlockedReason,
    children,
}: {
    label: string
    available: boolean
    refusalReason: string | null
    roleBlockedReason: string | null
    children: ReactNode
}) {
    if (available && roleBlockedReason === null) {
        return (
            <li className="flex flex-wrap items-center gap-3 px-4 py-3">
                {children}
            </li>
        )
    }
    return (
        <li className="px-4 py-3">
            <p className="text-muted-foreground text-sm">
                <span className="text-foreground font-medium">{label}.</span>{' '}
                {available
                    ? (roleBlockedReason ?? 'This action is not available.')
                    : (refusalReason ?? 'This action is not available.')}
            </p>
        </li>
    )
}
