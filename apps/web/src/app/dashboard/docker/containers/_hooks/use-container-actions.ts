'use client'

import { useCallback, useState } from 'react'
import { toast } from 'sonner'

import { useDockerRunContainerAction } from '@/domains/docker/hooks'

import {
    CONTAINER_ACTION_IDS,
    CONTAINER_ACTION_META,
    type ContainerAction,
    type ContainerRow,
} from '../_models/container-list.model'
import { actionTargets } from '../_utils/container-rows'

export interface ContainerActionRequest {
    action: ContainerAction
    rows: ContainerRow[]
    /** `typed` requires the operator to repeat the target name. */
    level: 'consequence' | 'typed'
    typedValue: string
}

const CONFIRMING = new Set<ContainerAction>(
    CONTAINER_ACTION_IDS.filter(
        (action) => CONTAINER_ACTION_META[action].confirm !== 'none'
    )
)

function plural(count: number): string {
    return `${String(count)} container${count === 1 ? '' : 's'}`
}

/**
 * Resolves the confirm level for a target set. Removing a deployment-owned
 * container names it back; a bulk remove names the set size. Stop stays a
 * consequence; restart, pause, unpause and start run immediately because they
 * are reversible and frequently used.
 */
function confirmationFor(
    action: ContainerAction,
    rows: readonly ContainerRow[]
): Pick<ContainerActionRequest, 'level' | 'typedValue'> {
    if (action !== 'remove') return { level: 'consequence', typedValue: '' }
    const managed = rows.filter(
        (row) => row.managedBy === 'deployment_service'
    ).length
    if (managed === 0) return { level: 'consequence', typedValue: '' }
    return {
        level: 'typed',
        typedValue: rows.length === 1 ? (rows[0]?.name ?? '') : plural(rows.length),
    }
}

/**
 * Runs the seven lifecycle actions on one or many containers. Rows an action
 * cannot apply to are skipped (stopping a stopped container is a no-op, not an
 * error). Stop, kill and remove go through a confirmation request first.
 */
export function useContainerActions({
    onSettled,
    onRemoved,
}: {
    onSettled: () => Promise<void>
    onRemoved?: (ids: string[]) => void
}): {
    request: (action: ContainerAction, rows: readonly ContainerRow[]) => void
    confirmation: ContainerActionRequest | null
    confirm: () => void
    cancel: () => void
    isBusy: boolean
} {
    const mutation = useDockerRunContainerAction()
    const [confirmation, setConfirmation] =
        useState<ContainerActionRequest | null>(null)
    const [isBusy, setIsBusy] = useState(false)
    const { mutateAsync } = mutation

    const execute = useCallback(
        async ({ action, rows }: ContainerActionRequest) => {
            setIsBusy(true)
            try {
                const results = await Promise.allSettled(
                    rows.map((row) =>
                        mutateAsync({ containerId: row.id, action })
                    )
                )
                const succeededIds = rows
                    .filter(
                        (_, index) => results[index]?.status === 'fulfilled'
                    )
                    .map((row) => row.id)
                const failures = results.filter(
                    (result): result is PromiseRejectedResult =>
                        result.status === 'rejected'
                )
                await onSettled()
                if (succeededIds.length > 0) {
                    toast.success(
                        `${plural(succeededIds.length)} ${CONTAINER_ACTION_META[action].pastTense}`
                    )
                    if (action === 'remove') onRemoved?.(succeededIds)
                }
                if (failures.length > 0) {
                    const reason: unknown = failures[0]?.reason
                    toast.error(
                        `Could not ${action} ${plural(failures.length)}`,
                        {
                            description:
                                reason instanceof Error
                                    ? reason.message
                                    : 'The Docker engine rejected the request.',
                        }
                    )
                }
            } finally {
                setIsBusy(false)
                setConfirmation(null)
            }
        },
        [mutateAsync, onRemoved, onSettled]
    )

    const request = useCallback(
        (action: ContainerAction, rows: readonly ContainerRow[]) => {
            const targets = actionTargets(action, rows)
            if (targets.length === 0) {
                toast.info(`Nothing to ${action}`, {
                    description:
                        'None of the selected containers are in a state where this applies.',
                })
                return
            }
            const next: ContainerActionRequest = {
                action,
                rows: targets,
                ...confirmationFor(action, targets),
            }
            if (CONFIRMING.has(action)) setConfirmation(next)
            else void execute(next)
        },
        [execute]
    )

    const confirm = useCallback(() => {
        if (confirmation) void execute(confirmation)
    }, [confirmation, execute])

    const cancel = useCallback(() => {
        setConfirmation(null)
    }, [])

    return { request, confirmation, confirm, cancel, isBusy }
}
