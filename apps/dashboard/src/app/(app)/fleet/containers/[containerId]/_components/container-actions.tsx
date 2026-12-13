'use client'

import { useState } from 'react'

import type {
    FleetContainer,
    FleetContainerAction,
} from '@deployer/bff-contracts'
import { Button, ConfirmDialog } from '@deployer/ui/dashboard'

import { useContainerAction } from '@/domains/fleet/hooks'
import { CONTAINER_ACTION_COPY } from '@/domains/fleet/models/labels'

const SHOWN: readonly FleetContainerAction[] = ['start', 'stop', 'restart']

function ActionButton({
    container,
    action,
    primary,
}: {
    container: FleetContainer
    action: FleetContainerAction
    primary: boolean
}) {
    const copy = CONTAINER_ACTION_COPY[action]
    const run = useContainerAction(action)
    const [confirming, setConfirming] = useState(false)
    const needsConfirm = action !== 'start'
    return (
        <>
            <Button
                variant={primary ? 'primary' : 'secondary'}
                loading={run.pending}
                onClick={() => {
                    if (needsConfirm) setConfirming(true)
                    else run.mutate(container.id)
                }}
            >
                {copy.button}
            </Button>
            {needsConfirm ? (
                <ConfirmDialog
                    open={confirming}
                    onOpenChange={setConfirming}
                    title={`${copy.button} (${container.name})?`}
                    consequence={
                        container.managed
                            ? 'This container belongs to a deployment. The platform may start it again.'
                            : 'This container was not deployed by the platform, so nothing will bring it back on its own.'
                    }
                    confirmLabel={copy.button}
                    pending={run.pending}
                    onConfirm={() => run.mutateAsync(container.id)}
                />
            ) : null}
        </>
    )
}

/** Start, stop and restart, limited to what the engine allows in the container's current state. */
export function ContainerActions({ container }: { container: FleetContainer }) {
    const allowed = SHOWN.filter((action) => container.actions.includes(action))
    return (
        <>
            {allowed.map((action, index) => (
                <ActionButton
                    key={action}
                    container={container}
                    action={action}
                    primary={index === 0}
                />
            ))}
        </>
    )
}
