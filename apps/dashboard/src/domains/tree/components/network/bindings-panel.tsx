'use client'

import { ArrowRight, Link2, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

import {
    Badge,
    Button,
    CopyButton,
    EmptyState,
    IconButton,
    Panel,
} from '@deployer/ui/dashboard'

import { bindingVariables } from '../../network/network'
import { bindingRows } from '../../routing-policy/routing'
import { removeBinding } from '../../core/state'
import { useTree } from '../../core/store'

import { BindingSheet } from './binding-sheet'

/**
 * What this service calls. Each binding reads as a sentence; a badge says when it leaves a
 * boundary or joins two environments, and when the port it points at cannot be called.
 */
export function BindingsPanel({ serviceId }: { serviceId: string }) {
    const { state, apply } = useTree()
    const [open, setOpen] = useState(false)
    const rows = bindingRows(state, serviceId)
    const variables = Object.entries(bindingVariables(state, serviceId))
    const canBind = state.ports.some((port) => port.serviceId !== serviceId)

    return (
        <div className="space-y-4">
            <Panel
                title="What this service calls"
                meta={String(rows.length)}
                description="A binding gives this service the internal address of another service as a variable."
                actions={
                    rows.length === 0 ? null : (
                        <Button
                            size="sm"
                            iconStart={<Plus aria-hidden />}
                            onClick={() => {
                                setOpen(true)
                            }}
                        >
                            Bind a service
                        </Button>
                    )
                }
            >
                {rows.length === 0 ? (
                    <EmptyState
                        icon={Link2}
                        title="Nothing is connected yet"
                        hint={
                            canBind
                                ? 'Bind a service to call it by name. Its address arrives here as a variable.'
                                : 'No other service opens a port yet. Add a port to a service first, then bind it here.'
                        }
                        action={
                            canBind ? (
                                <Button
                                    variant="primary"
                                    iconStart={<Plus aria-hidden />}
                                    onClick={() => {
                                        setOpen(true)
                                    }}
                                >
                                    Bind a service
                                </Button>
                            ) : undefined
                        }
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {rows.map((row) => (
                            <li
                                key={row.id}
                                className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
                            >
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium break-words">
                                        {row.sentence}
                                    </p>
                                    <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-sm">
                                        <span>Named {row.alias}</span>
                                        {row.envPair === null ? null : (
                                            <span className="inline-flex items-center gap-1">
                                                {row.envPair.consumer}
                                                <ArrowRight
                                                    aria-hidden
                                                    className="size-3"
                                                />
                                                {row.envPair.provider}
                                            </span>
                                        )}
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    {row.crossing === null ? null : (
                                        <Badge>
                                            {row.crossing === 'environment'
                                                ? 'Joins two environments'
                                                : 'Crosses a boundary'}
                                        </Badge>
                                    )}
                                    {row.reachable ? null : (
                                        <Badge>Cannot call it yet</Badge>
                                    )}
                                    <IconButton
                                        aria-label={`Remove binding ${row.alias}`}
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            apply(
                                                (current) =>
                                                    removeBinding(
                                                        current,
                                                        row.id
                                                    ),
                                                `Removed binding ${row.alias}`
                                            )
                                        }}
                                    >
                                        <Trash2 aria-hidden />
                                    </IconButton>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>

            {variables.length === 0 ? null : (
                <Panel
                    title="Variables this service receives"
                    description="Filled in with the internal address of each service it calls."
                >
                    <ul className="divide-border divide-y">
                        {variables.map(([key, value]) => (
                            <li
                                key={key}
                                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2"
                            >
                                <span className="font-mono text-sm font-medium">
                                    {key}
                                </span>
                                <span className="text-muted-foreground font-mono text-sm break-all">
                                    {value}
                                </span>
                                <span className="ml-auto">
                                    <CopyButton value={value} label={key} />
                                </span>
                            </li>
                        ))}
                    </ul>
                </Panel>
            )}
            <BindingSheet
                serviceId={serviceId}
                open={open}
                onOpenChange={setOpen}
            />
        </div>
    )
}
