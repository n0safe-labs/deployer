'use client'

import { Minus, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
    ConfirmDialog,
    Field,
    FormSheet,
    IconButton,
    InlineAlert,
    TextInput,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { useForceUpdateSwarmService } from '@/domains/fleet/hooks/ops-hooks'
import {
    useRemoveSwarmService,
    useRollbackSwarmService,
    useScaleSwarmService,
    type FleetSwarmService,
} from '@/domains/fleet/hooks/swarm-hooks'

import { parseReplicas, placementPreview, type PlacementNode } from '../model'

export type ServiceActionKind = 'scale' | 'rollback' | 'force' | 'remove'

export interface ServiceActionTarget {
    service: FleetSwarmService
    action: ServiceActionKind
}

/**
 * The row menu of a service: safe actions first, the destructive one last behind a rule.
 */
export function serviceMenu(
    service: FleetSwarmService,
    request: (target: ServiceActionTarget) => void
): ActionMenuItem[] {
    return [
        {
            label: 'Scale',
            onSelect: () => {
                request({ service, action: 'scale' })
            },
            disabled: service.mode === 'global',
        },
        {
            label: 'Force update',
            onSelect: () => {
                request({ service, action: 'force' })
            },
        },
        {
            label: 'Roll back',
            onSelect: () => {
                request({ service, action: 'rollback' })
            },
        },
        {
            label: 'Remove service',
            onSelect: () => {
                request({ service, action: 'remove' })
            },
            tone: 'danger',
            separatorBefore: true,
        },
    ]
}

function ScaleSheet({
    service,
    nodes,
    onClose,
}: {
    service: FleetSwarmService
    nodes: readonly PlacementNode[]
    onClose: () => void
}) {
    const scale = useScaleSwarmService()
    const [text, setText] = useState(String(service.desiredTasks))
    const parsed = parseReplicas(text)
    const placement = useMemo(
        () =>
            placementPreview(
                nodes,
                [],
                'replicated',
                parsed ?? service.desiredTasks
            ),
        [nodes, parsed, service.desiredTasks]
    )
    const step = (delta: number) => {
        const current = parsed ?? service.desiredTasks
        setText(String(Math.min(100, Math.max(0, current + delta))))
    }
    const error =
        parsed === null
            ? 'Enter a whole number of replicas from 0 to 100.'
            : undefined
    const unchanged = parsed === service.desiredTasks

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Scale ${service.name}`}
            description="Swarm adds or removes tasks until the service runs this many replicas."
            submitLabel="Scale service"
            pending={scale.pending}
            submitDisabled={parsed === null || unchanged}
            onSubmit={(event) => {
                event.preventDefault()
                if (parsed === null) return
                void scale
                    .mutateAsync({ serviceId: service.id, replicas: parsed })
                    .then(onClose)
                    .catch(() => undefined)
            }}
        >
            <Field
                label="Replicas"
                hint={`Now ${String(service.desiredTasks)}. Maximum 100.`}
                error={error}
            >
                <div className="flex items-center gap-2">
                    <IconButton
                        type="button"
                        aria-label="Remove one replica"
                        variant="secondary"
                        disabled={(parsed ?? 0) <= 0}
                        onClick={() => {
                            step(-1)
                        }}
                    >
                        <Minus aria-hidden />
                    </IconButton>
                    <TextInput
                        inputMode="numeric"
                        className="w-24 text-center tabular-nums"
                        value={text}
                        onChange={(event) => {
                            setText(event.target.value)
                        }}
                        autoComplete="off"
                    />
                    <IconButton
                        type="button"
                        aria-label="Add one replica"
                        variant="secondary"
                        disabled={(parsed ?? 0) >= 100}
                        onClick={() => {
                            step(1)
                        }}
                    >
                        <Plus aria-hidden />
                    </IconButton>
                </div>
            </Field>

            <section aria-label="Placement preview" className="mt-6 space-y-2">
                <h3 className="text-sm font-medium">Where the tasks land</h3>
                {parsed === null ? (
                    <p className="text-muted-foreground text-sm">
                        Enter a replica count to see the placement.
                    </p>
                ) : placement.perNode.length === 0 ? (
                    <InlineAlert
                        tone="warn"
                        title="No node can take these tasks"
                    >
                        No node is schedulable. Activate a node first, or the
                        tasks would stay pending.
                    </InlineAlert>
                ) : (
                    <ul className="border-border divide-border divide-y rounded-lg border text-sm">
                        {placement.perNode.map((entry) => (
                            <li
                                key={entry.node}
                                className="flex items-center justify-between gap-3 px-3 py-2"
                            >
                                <span>{entry.node}</span>
                                <span className="text-muted-foreground tabular-nums">
                                    {entry.tasks}{' '}
                                    {entry.tasks === 1 ? 'task' : 'tasks'}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
                <p className="text-muted-foreground text-xs">
                    Swarm spreads replicas across eligible nodes, one at a time
                    on the node running the fewest of this service.
                </p>
            </section>
        </FormSheet>
    )
}

function RollbackDialog({
    service,
    onClose,
}: {
    service: FleetSwarmService
    onClose: () => void
}) {
    const rollback = useRollbackSwarmService()
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Roll back ${service.name}?`}
            consequence="Tasks are replaced one at a time with the service's previous good spec, using the update settings stored with it. Replicas not yet replaced keep serving."
            confirmLabel="Roll back"
            destructive={false}
            pending={rollback.pending}
            onConfirm={() => rollback.mutateAsync(service.id)}
        />
    )
}

function ForceUpdateDialog({
    service,
    onClose,
}: {
    service: FleetSwarmService
    onClose: () => void
}) {
    const force = useForceUpdateSwarmService()
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Force update ${service.name}?`}
            consequence="Swarm replaces this service's tasks with fresh ones from the current spec and starts an update rollout. The operation is recorded in service provenance. This is not a rollback to an earlier spec."
            confirmLabel="Force update"
            destructive={false}
            pending={force.pending}
            onConfirm={() => force.mutateAsync(service.id)}
        />
    )
}

function RemoveDialog({
    service,
    onClose,
    onRemoved,
}: {
    service: FleetSwarmService
    onClose: () => void
    onRemoved?: () => void
}) {
    const remove = useRemoveSwarmService()
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Remove service ${service.name}?`}
            consequence={`Its ${String(service.desiredTasks)} ${service.desiredTasks === 1 ? 'task' : 'tasks'} stop and the service disappears from the swarm. Volumes it mounted are kept. This cannot be undone.`}
            confirmLabel="Remove service"
            confirmPhrase={service.name}
            pending={remove.pending}
            onConfirm={() =>
                remove.mutateAsync(service.id).then(() => {
                    onRemoved?.()
                })
            }
        />
    )
}

/** Mounts the dialog or sheet for whichever action is requested. Render it once per page. */
export function ServiceActionHost({
    target,
    nodes,
    onClose,
    onRemoved,
}: {
    target: ServiceActionTarget | null
    nodes: readonly PlacementNode[]
    onClose: () => void
    onRemoved?: () => void
}) {
    if (!target) return null
    const key = `${target.service.id}:${target.action}`
    switch (target.action) {
        case 'scale':
            return (
                <ScaleSheet
                    key={key}
                    service={target.service}
                    nodes={nodes}
                    onClose={onClose}
                />
            )
        case 'rollback':
            return (
                <RollbackDialog
                    key={key}
                    service={target.service}
                    onClose={onClose}
                />
            )
        case 'force':
            return (
                <ForceUpdateDialog
                    key={key}
                    service={target.service}
                    onClose={onClose}
                />
            )
        case 'remove':
            return (
                <RemoveDialog
                    key={key}
                    service={target.service}
                    onClose={onClose}
                    {...(onRemoved ? { onRemoved } : {})}
                />
            )
    }
}
