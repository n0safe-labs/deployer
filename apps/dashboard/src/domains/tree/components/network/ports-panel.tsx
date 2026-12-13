'use client'

import { Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'

import {
    Badge,
    Button,
    EmptyState,
    IconButton,
    Panel,
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@deployer/ui/dashboard'

import { exposureLabel } from '../../network/exposure'
import {
    ancestorChoices,
    plural,
    reachCount,
    reachLadder,
    reachShort,
    setPortExposure,
} from '../../routing-policy/routing'
import { removePort } from '../../core/state'
import { useTree } from '../../core/store'

import { ExposePortSheet, ReachLadder, ReachMeter } from './expose-port-sheet'

import type { ServicePort } from '../../core/types'

/** The same ladder as the sheet, in a popover on one row. Choosing a step applies it at once, with an undo. */
function ChangeReach({ port }: { port: ServicePort }) {
    const { state, apply } = useTree()
    const [ancestorChoice, setAncestorChoice] = useState<string | null>(null)
    const ancestors = ancestorChoices(state, port.serviceId)
    const ancestorId =
        ancestorChoice ??
        (port.exposure.kind === 'ancestor'
            ? port.exposure.groupId
            : (ancestors[0]?.id ?? ''))
    const rungs = reachLadder(
        state,
        port.serviceId,
        ancestorId === '' ? null : ancestorId
    )
    const service = state.services.find((entry) => entry.id === port.serviceId)

    function choose(kind: ServicePort['exposure']['kind'], groupId: string) {
        const rung = reachLadder(
            state,
            port.serviceId,
            groupId === '' ? null : groupId
        ).find((entry) => entry.kind === kind)
        const exposure = rung?.exposure ?? null
        if (exposure === null) return
        apply(
            (current) => setPortExposure(current, port.id, exposure),
            `${service?.name ?? 'Service'} port ${String(port.number)}: ${exposureLabel(state, exposure).toLowerCase()}`
        )
    }

    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    size="sm"
                    variant="quiet"
                    iconStart={<SlidersHorizontal aria-hidden />}
                >
                    Change reach
                    <span className="sr-only"> of {port.name}</span>
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[26rem]">
                <p className="mb-3 text-sm font-medium">
                    Who can reach {port.name}
                </p>
                <ReachLadder
                    rungs={rungs}
                    value={port.exposure.kind}
                    onChange={(kind) => {
                        choose(kind, ancestorId)
                    }}
                    ancestors={ancestors}
                    ancestorId={ancestorId}
                    onAncestorChange={(groupId) => {
                        setAncestorChoice(groupId)
                        if (port.exposure.kind === 'ancestor')
                            choose('ancestor', groupId)
                    }}
                />
            </PopoverContent>
        </Popover>
    )
}

/**
 * The ports a service opens, one row each. A port says how far up the tree it reaches (five
 * steps, from its own process to the public internet) and how many services that lets in.
 */
export function PortsPanel({ serviceId }: { serviceId: string }) {
    const { state, apply } = useTree()
    const [open, setOpen] = useState(false)
    const service = state.services.find((entry) => entry.id === serviceId)
    const ports = state.ports.filter((entry) => entry.serviceId === serviceId)

    if (service === undefined) return null

    function remove(port: ServicePort) {
        const bound = state.bindings.filter(
            (entry) => entry.providerPortId === port.id
        ).length
        const suffix =
            bound === 0
                ? ''
                : ` and ${String(bound)} ${plural(bound, 'binding', 'bindings')} to it`
        apply(
            (current) => removePort(current, port.id),
            `Removed port ${port.name}${suffix}`
        )
    }

    return (
        <>
            <Panel
                title={`Ports of ${service.name}`}
                meta={String(ports.length)}
                description="Each port says how far it reaches: who is allowed to call it."
                actions={
                    ports.length === 0 ? null : (
                        <Button
                            size="sm"
                            iconStart={<Plus aria-hidden />}
                            onClick={() => {
                                setOpen(true)
                            }}
                        >
                            Add a port
                        </Button>
                    )
                }
            >
                {ports.length === 0 ? (
                    <EmptyState
                        title="No port yet"
                        hint="A port is how other services, or the internet, call this one."
                        action={
                            <Button
                                variant="primary"
                                iconStart={<Plus aria-hidden />}
                                onClick={() => {
                                    setOpen(true)
                                }}
                            >
                                Add a port
                            </Button>
                        }
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {ports.map((port) => {
                            const count = reachCount(
                                state,
                                serviceId,
                                port.exposure
                            )
                            return (
                                <li
                                    key={port.id}
                                    className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3"
                                >
                                    <div className="min-w-[10rem]">
                                        <p className="flex flex-wrap items-center gap-2">
                                            <span className="font-medium">
                                                {port.name}
                                            </span>
                                            {port.confirmed ? null : (
                                                <Badge>Suggested</Badge>
                                            )}
                                        </p>
                                        <p className="text-muted-foreground font-mono text-sm">
                                            {port.protocol} {port.number}
                                        </p>
                                    </div>
                                    <div className="min-w-[12rem]">
                                        <ReachMeter
                                            exposure={port.exposure}
                                            label={exposureLabel(
                                                state,
                                                port.exposure
                                            )}
                                        />
                                        <p className="text-muted-foreground text-sm">
                                            {reachShort(
                                                port.exposure.kind,
                                                count
                                            )}{' '}
                                            can call it
                                        </p>
                                    </div>
                                    <div className="ml-auto flex items-center gap-1">
                                        <ChangeReach port={port} />
                                        <IconButton
                                            aria-label={`Remove ${port.name}`}
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => {
                                                remove(port)
                                            }}
                                        >
                                            <Trash2 aria-hidden />
                                        </IconButton>
                                    </div>
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Panel>
            <ExposePortSheet
                groupId={service.groupId}
                serviceId={serviceId}
                open={open}
                onOpenChange={setOpen}
                intent="add"
            />
        </>
    )
}
