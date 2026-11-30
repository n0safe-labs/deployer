'use client'

import { DecisionDialog } from '@/components/forms/decision-dialog'

import { CONTAINER_ACTION_META } from '../_models/container-list.model'

import type { ContainerActionRequest } from '../_hooks/use-container-actions'

function describeObjects(request: ContainerActionRequest): string {
    const names = request.rows.map((row) => row.name)
    if (names.length <= 3) return names.join(', ')
    return `${names.slice(0, 3).join(', ')} and ${String(names.length - 3)} more`
}

/** Confirmation for Stop, Kill and Remove: names the containers and states what will happen. */
export function ContainersActionConfirm({
    request,
    pending,
    onConfirm,
    onCancel,
}: {
    request: ContainerActionRequest | null
    pending: boolean
    onConfirm: () => void
    onCancel: () => void
}) {
    if (!request) return null
    const count = request.rows.length
    const noun = count === 1 ? 'container' : `${String(count)} containers`
    const meta = CONTAINER_ACTION_META[request.action]
    const managed = request.rows.filter(
        (row) => row.managedBy === 'deployment_service'
    ).length
    const managedNote =
        request.action === 'remove' && managed > 0
            ? ` ${String(managed)} ${managed === 1 ? 'is' : 'are'} managed by a deployment, so removing ${managed === 1 ? 'it' : 'them'} can break that deployment.`
            : ''

    const consequence =
        request.action === 'remove'
            ? `the container and anything written inside it that is not stored in a volume will be permanently deleted. This cannot be undone.${managedNote}`
            : request.action === 'kill'
              ? 'the process is killed immediately without a graceful stop. The container stays on disk and can be started again.'
              : 'running processes are stopped and in-flight requests are dropped. The container stays on disk and can be started again.'

    return (
        <DecisionDialog
            level={request.level}
            open
            onOpenChange={(open) => {
                if (!open) onCancel()
            }}
            title={`${meta.label.replace('…', '')} ${noun}?`}
            objectName={describeObjects(request)}
            consequence={consequence}
            typedValue={request.typedValue}
            confirmLabel={`${meta.label.replace('…', '')} ${noun}`}
            pending={pending}
            onConfirm={onConfirm}
        />
    )
}
