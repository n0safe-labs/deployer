'use client'

import { DecisionDialog } from '@/components/forms'

import type { ProjectEnvironment } from '../_utils/environments-model'

/**
 * Deleting an environment cascades to its service links and its variables
 * (`environment_variables`, `service_environments` both reference it with
 * `on delete cascade`). Naming the counts is the point of the confirm.
 */
export function DeleteEnvironmentDialog({
    environment,
    linksCount,
    variablesCount,
    pending,
    error,
    onConfirm,
    onClose,
}: {
    environment: ProjectEnvironment
    linksCount: number
    /** `null` while the count is still loading — the sentence then omits it. */
    variablesCount: number | null
    pending: boolean
    error?: string | null
    onConfirm: () => void | Promise<void>
    onClose: () => void
}) {
    const parts = [
        `${String(linksCount)} service link${linksCount === 1 ? '' : 's'}`,
        variablesCount === null
            ? 'its variables'
            : `${String(variablesCount)} variable${variablesCount === 1 ? '' : 's'}`,
    ]
    return (
        <DecisionDialog
            level="typed"
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Delete environment"
            objectName={environment.name}
            confirmLabel="Delete environment"
            consequence={`Removes ${parts.join(' and ')} with it. Deployments already recorded keep their history.`}
            pending={pending}
            error={error ?? null}
            onConfirm={onConfirm}
        />
    )
}
