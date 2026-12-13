'use client'

import { Plus, Trash2 } from 'lucide-react'

import { Button, Field, Select, TextInput } from '@deployer/ui/dashboard'

import { exposureLabel } from '@/domains/tree/network/exposure'
import type { TreeState } from '@/domains/tree/core/types'

import type { PortDraftSeed } from '../../core/primitive-profile'
import type { Exposure, PortProtocol } from '../../core/types'

/**
 * How far a port reaches, as the tree words it: its own process, its service, its group,
 * everything in a group above, or public. Each rung maps onto the exposure the topology stores
 * (process, service, project, global, public), so the model underneath does not change.
 */
export interface ReachChoice {
    value: Exposure
    label: string
}

export function reachChoices(
    state: TreeState,
    ancestorId: string
): ReachChoice[] {
    return [
        { value: 'process', label: exposureLabel(state, { kind: 'process' }) },
        { value: 'service', label: exposureLabel(state, { kind: 'service' }) },
        { value: 'project', label: exposureLabel(state, { kind: 'group' }) },
        {
            value: 'global',
            label: exposureLabel(state, {
                kind: 'ancestor',
                groupId: ancestorId,
            }),
        },
        { value: 'public', label: exposureLabel(state, { kind: 'public' }) },
    ]
}

const PROTOCOLS: readonly { value: PortProtocol; label: string }[] = [
    { value: 'http', label: 'HTTP' },
    { value: 'https', label: 'HTTPS' },
    { value: 'grpc', label: 'gRPC' },
    { value: 'tcp', label: 'TCP' },
    { value: 'udp', label: 'UDP' },
]

function asProtocol(value: string, fallback: PortProtocol): PortProtocol {
    return PROTOCOLS.find((entry) => entry.value === value)?.value ?? fallback
}

function asReach(value: string, fallback: Exposure): Exposure {
    const all: Exposure[] = [
        'process',
        'service',
        'project',
        'global',
        'public',
    ]
    return all.find((entry) => entry === value) ?? fallback
}

function whole(text: string): number {
    const trimmed = text.trim()
    return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
}

/** The ports of one component: what it listens on, over what, and how far each one reaches. */
export function PortsEditor({
    ports,
    onChange,
    choices,
    hint,
}: {
    ports: readonly PortDraftSeed[]
    onChange: (next: PortDraftSeed[]) => void
    choices: readonly ReachChoice[]
    hint: string
}) {
    const patch = (index: number, change: Partial<PortDraftSeed>) => {
        onChange(
            ports.map((port, at) =>
                at === index ? { ...port, ...change } : port
            )
        )
    }
    return (
        <div className="space-y-4">
            <p className="text-muted-foreground text-sm">{hint}</p>
            {ports.length === 0 ? (
                <p className="text-sm">
                    No port. Nothing can call this component directly.
                </p>
            ) : null}
            <ul className="space-y-3">
                {ports.map((port, index) => (
                    <li
                        key={index}
                        className="border-border space-y-3 rounded-lg border p-3"
                    >
                        <div className="grid gap-3 sm:grid-cols-4">
                            <Field label="Name">
                                <TextInput
                                    value={port.name}
                                    autoComplete="off"
                                    onChange={(event) => {
                                        patch(index, {
                                            name: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field label="Port number">
                                <TextInput
                                    value={
                                        Number.isNaN(port.number)
                                            ? ''
                                            : String(port.number)
                                    }
                                    inputMode="numeric"
                                    mono
                                    onChange={(event) => {
                                        patch(index, {
                                            number: whole(event.target.value),
                                        })
                                    }}
                                />
                            </Field>
                            <Field label="Speaks">
                                <Select
                                    value={port.protocol}
                                    options={PROTOCOLS}
                                    onValueChange={(next) => {
                                        patch(index, {
                                            protocol: asProtocol(
                                                next,
                                                port.protocol
                                            ),
                                        })
                                    }}
                                />
                            </Field>
                            <Field label="Reaches">
                                <Select
                                    value={port.exposure}
                                    options={choices}
                                    onValueChange={(next) => {
                                        patch(index, {
                                            exposure: asReach(
                                                next,
                                                port.exposure
                                            ),
                                        })
                                    }}
                                />
                            </Field>
                        </div>
                        <div className="flex flex-wrap items-end justify-between gap-3">
                            <Field
                                label="Also open on the machine as"
                                optional
                                hint="A port number on the node itself. Leave empty to keep it inside."
                            >
                                <TextInput
                                    value={
                                        port.publishedAs === null
                                            ? ''
                                            : String(port.publishedAs)
                                    }
                                    inputMode="numeric"
                                    mono
                                    className="w-32"
                                    onChange={(event) => {
                                        const text = event.target.value.trim()
                                        patch(index, {
                                            publishedAs:
                                                text === ''
                                                    ? null
                                                    : whole(text),
                                        })
                                    }}
                                />
                            </Field>
                            <Button
                                size="sm"
                                variant="quiet"
                                iconStart={<Trash2 aria-hidden />}
                                onClick={() => {
                                    onChange(
                                        ports.filter((_, at) => at !== index)
                                    )
                                }}
                            >
                                Remove port{' '}
                                {port.name === ''
                                    ? String(index + 1)
                                    : port.name}
                            </Button>
                        </div>
                    </li>
                ))}
            </ul>
            <Button
                size="sm"
                iconStart={<Plus aria-hidden />}
                onClick={() => {
                    const taken = new Set(ports.map((port) => port.number))
                    let number = 8080
                    while (taken.has(number)) number += 1
                    onChange([
                        ...ports,
                        {
                            number,
                            name: 'http',
                            protocol: 'http',
                            exposure: choices[2]?.value ?? 'project',
                            publishedAs: null,
                        },
                    ])
                }}
            >
                Add a port
            </Button>
        </div>
    )
}
