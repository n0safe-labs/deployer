'use client'

import { Check } from 'lucide-react'
import Link from 'next/link'
import { useId, useState, type SyntheticEvent } from 'react'

import {
    cn,
    Field,
    FormSheet,
    InlineAlert,
    Select,
    TextInput,
} from '@deployer/ui/dashboard'

import { EXPOSURE_ORDER, exposureLabel } from '../../network/exposure'
import { pathOfNode, servicesBelow } from '../../core/path'
import {
    ancestorChoices,
    portProblems,
    previewHost,
    reachLadder,
    setPortExposure,
    settingsHref,
    type ReachRung,
} from '../../routing-policy/routing'
import { addPort } from '../../core/state'
import { useTree } from '../../core/store'

import type { Exposure, GroupNode, ServicePort } from '../../core/types'

const PROTOCOLS: readonly ServicePort['protocol'][] = [
    'http',
    'https',
    'grpc',
    'tcp',
    'udp',
]

/** Five notches, one per step of reach. Every notch up to the reached one is filled. */
function Notches({ reached }: { reached: number }) {
    return (
        <span aria-hidden className="inline-flex shrink-0 items-end gap-0.5">
            {EXPOSURE_ORDER.map((kind, index) => (
                <span
                    key={kind}
                    style={{ height: 6 + index * 3 }}
                    className={cn(
                        'w-1.5 rounded-sm border',
                        index <= reached
                            ? 'bg-foreground border-foreground'
                            : 'border-border bg-transparent'
                    )}
                />
            ))}
        </span>
    )
}

/** A compact indicator for a row: the notches and, beside them, the words. */
export function ReachMeter({
    exposure,
    label,
}: {
    exposure: Exposure
    label: string
}) {
    return (
        <span className="inline-flex items-center gap-2 text-sm">
            <Notches reached={EXPOSURE_ORDER.indexOf(exposure.kind)} />
            <span>{label}</span>
        </span>
    )
}

/**
 * The stepped control for how far a port reaches. Each step says in words who can call the port;
 * an ancestor step asks which group when there is more than one. Arrow keys move between steps.
 */
export function ReachLadder({
    rungs,
    value,
    onChange,
    ancestors,
    ancestorId,
    onAncestorChange,
}: {
    rungs: readonly ReachRung[]
    value: Exposure['kind']
    onChange: (kind: Exposure['kind']) => void
    ancestors: readonly GroupNode[]
    ancestorId: string
    onAncestorChange: (groupId: string) => void
}) {
    const name = useId()
    return (
        <div
            role="radiogroup"
            aria-label="Who can reach this port"
            className="space-y-2"
        >
            {rungs.map((rung, index) => {
                const disabled = rung.exposure === null
                const checked = rung.kind === value
                return (
                    <div key={rung.kind}>
                        <label
                            className={cn(
                                'flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary',
                                checked
                                    ? 'border-foreground bg-muted/50'
                                    : 'border-border hover:bg-muted/40',
                                disabled && 'cursor-not-allowed opacity-60'
                            )}
                        >
                            <input
                                type="radio"
                                name={name}
                                className="sr-only"
                                checked={checked}
                                disabled={disabled}
                                onChange={() => {
                                    onChange(rung.kind)
                                }}
                            />
                            <span className="pt-1">
                                <Notches reached={index} />
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-sm font-medium">
                                    {rung.label}
                                </span>
                                <span className="text-muted-foreground block text-sm">
                                    {rung.who}
                                </span>
                            </span>
                            {checked ? (
                                <Check
                                    aria-hidden
                                    className="mt-0.5 size-4 shrink-0"
                                />
                            ) : null}
                        </label>
                        {checked &&
                        rung.kind === 'ancestor' &&
                        ancestors.length > 1 ? (
                            <div className="mt-2 pl-9">
                                <Field label="Which group">
                                    <Select
                                        value={ancestorId}
                                        onValueChange={onAncestorChange}
                                        options={ancestors.map((group) => ({
                                            value: group.id,
                                            label: group.name,
                                        }))}
                                    />
                                </Field>
                            </div>
                        ) : null}
                    </div>
                )
            })}
        </div>
    )
}

/**
 * Open a port to someone: choose a service of the group, one of its ports (or a new one), how far
 * it reaches and, for a public port, see the address it gets before anything is written.
 * With `serviceId` the service is fixed (the ports panel of one service).
 */
export function ExposePortSheet({
    groupId,
    open,
    onOpenChange,
    serviceId,
    intent = 'expose',
}: {
    groupId: string
    open: boolean
    onOpenChange: (open: boolean) => void
    serviceId?: string
    intent?: 'expose' | 'add'
}) {
    const { state, apply } = useTree()
    const services = [...servicesBelow(state, groupId)].sort((a, b) =>
        a.name.localeCompare(b.name)
    )
    const [serviceChoice, setServiceChoice] = useState<string | null>(null)
    const [portChoice, setPortChoice] = useState<string | null>(null)
    const [rungChoice, setRungChoice] = useState<Exposure['kind'] | null>(null)
    const [ancestorChoice, setAncestorChoice] = useState<string | null>(null)
    const [name, setName] = useState('http')
    const [number, setNumber] = useState('8080')
    const [protocol, setProtocol] = useState<ServicePort['protocol']>('http')
    const [attempted, setAttempted] = useState(false)

    const activeId = serviceId ?? serviceChoice ?? services[0]?.id ?? ''
    const service =
        services.find((entry) => entry.id === activeId) ??
        state.services.find((entry) => entry.id === activeId)
    const ports = state.ports.filter((entry) => entry.serviceId === activeId)
    const portValue =
        portChoice !== null &&
        (portChoice === 'new' || ports.some((entry) => entry.id === portChoice))
            ? portChoice
            : (ports[0]?.id ?? 'new')
    const existing = ports.find((entry) => entry.id === portValue)

    const ancestors = ancestorChoices(state, activeId)
    const existingAncestor =
        existing?.exposure.kind === 'ancestor'
            ? existing.exposure.groupId
            : null
    const ancestorValue =
        ancestorChoice ?? existingAncestor ?? ancestors[0]?.id ?? ''
    const kind =
        rungChoice ??
        (existing !== undefined && intent === 'add'
            ? existing.exposure.kind
            : intent === 'expose'
              ? 'public'
              : 'service')
    const rungs = reachLadder(
        state,
        activeId,
        ancestorValue === '' ? null : ancestorValue
    )
    const selected = rungs.find((rung) => rung.kind === kind)
    const problems =
        portValue === 'new'
            ? portProblems(state, activeId, { name, number, protocol })
            : {}
    const host = previewHost(state, activeId)

    function reset() {
        setServiceChoice(null)
        setPortChoice(null)
        setRungChoice(null)
        setAncestorChoice(null)
        setName('http')
        setNumber('8080')
        setProtocol('http')
        setAttempted(false)
    }

    function handleOpenChange(next: boolean) {
        if (!next) reset()
        onOpenChange(next)
    }

    function submit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        const exposure = selected?.exposure ?? null
        if (service === undefined || exposure === null) return
        if (existing !== undefined) {
            apply(
                (current) => setPortExposure(current, existing.id, exposure),
                `${service.name} port ${String(existing.number)}: ${exposureLabel(state, exposure).toLowerCase()}`
            )
        } else {
            if (problems.name !== undefined || problems.number !== undefined) {
                setAttempted(true)
                return
            }
            const value = Number(number)
            apply(
                (current) =>
                    addPort(current, {
                        serviceId: service.id,
                        name: name.trim(),
                        number: value,
                        protocol,
                        exposure,
                        confirmed: true,
                    }),
                `${intent === 'expose' ? 'Exposed' : 'Added'} ${protocol} ${String(value)} on ${service.name}`
            )
        }
        handleOpenChange(false)
    }

    const path = service === undefined ? '' : pathOfNode(state, service.id)

    return (
        <FormSheet
            open={open}
            onOpenChange={handleOpenChange}
            title={intent === 'expose' ? 'Expose a port' : 'Add a port'}
            description={
                service !== undefined && serviceId !== undefined
                    ? `A port of ${service.name}. Choose who can call it.`
                    : 'Choose a service, a port and who can call it.'
            }
            submitLabel={intent === 'expose' ? 'Expose port' : 'Add port'}
            onSubmit={submit}
            submitDisabled={
                service === undefined || selected?.exposure === null
            }
            size="lg"
        >
            {service === undefined ? (
                <InlineAlert tone="info" title="No service yet">
                    Add a service to this group first, then open one of its
                    ports.
                </InlineAlert>
            ) : (
                <>
                    {serviceId === undefined ? (
                        <Field label="Service">
                            <Select
                                value={activeId}
                                onValueChange={(value) => {
                                    setServiceChoice(value)
                                    setPortChoice(null)
                                    setRungChoice(null)
                                    setAncestorChoice(null)
                                }}
                                options={services.map((entry) => ({
                                    value: entry.id,
                                    label: pathOfNode(state, entry.id),
                                }))}
                            />
                        </Field>
                    ) : null}
                    <Field label="Port">
                        <Select
                            value={portValue}
                            onValueChange={(value) => {
                                setPortChoice(value)
                                setRungChoice(null)
                            }}
                            options={[
                                ...ports.map((entry) => ({
                                    value: entry.id,
                                    label: `${entry.name} · ${entry.protocol} ${String(entry.number)}`,
                                    description: `Now: ${exposureLabel(state, entry.exposure)}`,
                                })),
                                { value: 'new', label: 'Add a new port' },
                            ]}
                        />
                    </Field>
                    {portValue === 'new' ? (
                        <div className="grid gap-4 sm:grid-cols-3">
                            <Field
                                label="Name"
                                error={attempted ? problems.name : undefined}
                            >
                                <TextInput
                                    value={name}
                                    onChange={(event) => {
                                        setName(event.target.value)
                                    }}
                                />
                            </Field>
                            <Field
                                label="Number"
                                error={attempted ? problems.number : undefined}
                            >
                                <TextInput
                                    value={number}
                                    inputMode="numeric"
                                    mono
                                    onChange={(event) => {
                                        setNumber(event.target.value)
                                    }}
                                />
                            </Field>
                            <Field label="Protocol">
                                <Select
                                    value={protocol}
                                    onValueChange={(value) => {
                                        setProtocol(
                                            value as ServicePort['protocol']
                                        )
                                    }}
                                    options={PROTOCOLS.map((entry) => ({
                                        value: entry,
                                        label: entry,
                                    }))}
                                />
                            </Field>
                        </div>
                    ) : null}
                    <Field label="Who can reach it" group>
                        <ReachLadder
                            rungs={rungs}
                            value={kind}
                            onChange={setRungChoice}
                            ancestors={ancestors}
                            ancestorId={ancestorValue}
                            onAncestorChange={setAncestorChoice}
                        />
                    </Field>
                    {kind === 'public' ? (
                        <InlineAlert
                            tone={host.domain === null ? 'warn' : 'info'}
                            title={`Public address: https://${host.host}`}
                            {...(host.domain === null
                                ? {
                                      action: (
                                          <Link
                                              href={settingsHref(
                                                  path,
                                                  'domains'
                                              )}
                                              className="text-sm underline underline-offset-2"
                                          >
                                              Set a domain
                                          </Link>
                                      ),
                                  }
                                : {})}
                        >
                            {host.domain === null
                                ? 'No domain is set, so this address is a placeholder until you set one.'
                                : 'The certificate is created automatically.'}
                        </InlineAlert>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            No public address is created. {selected?.who ?? ''}
                        </p>
                    )}
                </>
            )}
        </FormSheet>
    )
}
