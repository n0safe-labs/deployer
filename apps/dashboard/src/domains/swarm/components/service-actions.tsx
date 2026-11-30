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

import {
    useForceUpdateService,
    useRemoveService,
    useRollbackService,
    useScaleService,
} from '../hooks'
import { imageTag, type SwarmService } from '../mock-data'
import { parseReplicas, placementPreview, type PlacementNode } from '../model'

export type ServiceActionKind = 'scale' | 'rollback' | 'force' | 'remove'

export interface ServiceActionTarget {
    service: SwarmService
    action: ServiceActionKind
}

/** The row menu of a service: safe actions first, the destructive one last behind a rule. */
export function serviceMenu(
    service: SwarmService,
    request: (target: ServiceActionTarget) => void
): ActionMenuItem[] {
    return [
        {
            label: 'Scale',
            onSelect: () => request({ service, action: 'scale' }),
            disabled: service.mode === 'global',
        },
        {
            label: 'Force update',
            onSelect: () => request({ service, action: 'force' }),
        },
        {
            label: 'Roll back',
            onSelect: () => request({ service, action: 'rollback' }),
            disabled: service.previousImage === null,
        },
        {
            label: 'Remove service',
            onSelect: () => request({ service, action: 'remove' }),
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
    service: SwarmService
    nodes: readonly PlacementNode[]
    onClose: () => void
}) {
    const scale = useScaleService()
    const [text, setText] = useState(String(service.desired))
    const parsed = parseReplicas(text)
    const placement = useMemo(
        () => placementPreview(nodes, service.constraints, 'replicated', parsed ?? service.desired),
        [nodes, service.constraints, parsed, service.desired]
    )
    const step = (delta: number) => {
        const current = parsed ?? service.desired
        setText(String(Math.min(100, Math.max(0, current + delta))))
    }
    const error =
        parsed === null ? 'Enter a whole number of replicas from 0 to 100.' : undefined
    const unchanged = parsed === service.desired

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
                    .mutateAsync({ service, replicas: parsed })
                    .then(onClose)
                    .catch(() => undefined)
            }}
        >
            <Field label="Replicas" hint={`Now ${String(service.desired)}. Maximum 100.`} error={error}>
                <div className="flex items-center gap-2">
                    <IconButton
                        type="button"
                        aria-label="Remove one replica"
                        variant="secondary"
                        disabled={(parsed ?? 0) <= 0}
                        onClick={() => step(-1)}
                    >
                        <Minus aria-hidden />
                    </IconButton>
                    <TextInput
                        inputMode="numeric"
                        className="w-24 text-center tabular-nums"
                        value={text}
                        onChange={(event) => setText(event.target.value)}
                        autoComplete="off"
                    />
                    <IconButton
                        type="button"
                        aria-label="Add one replica"
                        variant="secondary"
                        disabled={(parsed ?? 0) >= 100}
                        onClick={() => step(1)}
                    >
                        <Plus aria-hidden />
                    </IconButton>
                </div>
            </Field>

            <section aria-label="Placement preview" className="mt-6 space-y-2">
                <h3 className="text-sm font-medium">Where the tasks land</h3>
                {parsed === null ? (
                    <p className="text-muted-foreground text-sm">Enter a replica count to see the placement.</p>
                ) : placement.perNode.length === 0 ? (
                    <InlineAlert tone="warn" title="No node can take these tasks">
                        {service.constraints.length > 0
                            ? `No schedulable node satisfies ${service.constraints.join(', ')}. The tasks would stay pending.`
                            : 'No node is schedulable. Activate a node first, or the tasks would stay pending.'}
                    </InlineAlert>
                ) : (
                    <ul className="border-border divide-border divide-y rounded-lg border text-sm">
                        {placement.perNode.map((entry) => (
                            <li key={entry.node} className="flex items-center justify-between gap-3 px-3 py-2">
                                <span>{entry.node}</span>
                                <span className="text-muted-foreground tabular-nums">
                                    {entry.tasks} {entry.tasks === 1 ? 'task' : 'tasks'}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
                <p className="text-muted-foreground text-xs">
                    Swarm spreads replicas across eligible nodes, one at a time on the node running the
                    fewest of this service.
                </p>
            </section>
        </FormSheet>
    )
}

function RollbackDialog({ service, onClose }: { service: SwarmService; onClose: () => void }) {
    const rollback = useRollbackService()
    const target = service.previousImage
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Roll back ${service.name}?`}
            consequence={
                target === null
                    ? 'This service has no earlier spec to return to.'
                    : `Tasks are replaced one at a time with ${target}, using the update settings stored with the previous spec. Replicas not yet replaced keep serving.`
            }
            confirmLabel={target === null ? 'Roll back' : `Roll back to ${imageTag(target).tag}`}
            destructive={false}
            pending={rollback.pending}
            onConfirm={() => (target === null ? undefined : rollback.mutateAsync(service))}
        />
    )
}

function ForceUpdateDialog({ service, onClose }: { service: SwarmService; onClose: () => void }) {
    const force = useForceUpdateService()
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Force an update of ${service.name}?`}
            consequence={`Every task is restarted on the same image, ${String(service.updateConfig.parallelism === 0 ? service.desired : service.updateConfig.parallelism)} at a time. Use it to redistribute tasks or to retry a paused update.`}
            confirmLabel="Force update"
            destructive={false}
            pending={force.pending}
            onConfirm={() => force.mutateAsync(service)}
        />
    )
}

function RemoveDialog({
    service,
    onClose,
    onRemoved,
}: {
    service: SwarmService
    onClose: () => void
    onRemoved?: () => void
}) {
    const remove = useRemoveService()
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Remove service ${service.name}?`}
            consequence={`Its ${String(service.desired)} ${service.desired === 1 ? 'task' : 'tasks'} stop and the service disappears from the swarm. Volumes it mounted are kept. This cannot be undone.`}
            confirmLabel="Remove service"
            confirmPhrase={service.name}
            pending={remove.pending}
            onConfirm={() =>
                remove.mutateAsync(service.name).then(() => {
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
    const key = `${target.service.name}:${target.action}`
    switch (target.action) {
        case 'scale':
            return <ScaleSheet key={key} service={target.service} nodes={nodes} onClose={onClose} />
        case 'rollback':
            return <RollbackDialog key={key} service={target.service} onClose={onClose} />
        case 'force':
            return <ForceUpdateDialog key={key} service={target.service} onClose={onClose} />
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
