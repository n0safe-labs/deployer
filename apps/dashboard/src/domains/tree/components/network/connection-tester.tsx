'use client'

import { useMemo, useState } from 'react'

import {
    Badge,
    cn,
    EmptyState,
    Panel,
    StatusBadge,
    StatusMark,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { Groups, GroupsPath } from '@/routes'

import { exposureLabel } from '../../network/exposure'
import { decisionTrail, type TrailTarget } from '../../network/network'
import {
    pathOfGroup,
    pathOfNode,
    serviceById,
    servicesBelow,
} from '../../core/path'
import { useTree } from '../../core/store'
import { serviceHref } from '../path-crumbs'

import { InlinePicker, type PickOption } from './policy-builder'

import type { TreeState } from '../../core/types'

/** Where the setting behind a step lives. */
function hrefOf(state: TreeState, target: TrailTarget): string {
    if (target.kind === 'service') {
        const service = serviceById(state, target.nodeId)
        return service === undefined ? Groups() : serviceHref(state, service)
    }
    const segments = pathOfGroup(state, target.nodeId)
        .split('/')
        .filter((part) => part !== '')
    return target.kind === 'rules'
        ? GroupsPath({ path: segments }, { tab: 'network', net: 'policies' })
        : GroupsPath({ path: segments }, { section: 'network' })
}

/**
 * "Can this call that?": pick a caller, a target and one of its ports and read the verdict as a
 * trail of the five checks, each with its result in words, which rule or setting decided it, and a
 * link to that setting. Nothing is written.
 */
export function ConnectionTester({ groupId }: { groupId: string }) {
    const { state } = useTree()
    const [fromId, setFromId] = useState('')
    const [toId, setToId] = useState('')
    const [portId, setPortId] = useState('')

    const callers = useMemo<PickOption[]>(
        () =>
            state.services
                .map((service) => ({
                    value: service.id,
                    label: service.name,
                    secondary: pathOfNode(state, service.id),
                }))
                .sort((a, b) => a.secondary.localeCompare(b.secondary)),
        [state]
    )
    const targets = useMemo<PickOption[]>(
        () =>
            servicesBelow(state, groupId)
                .filter((service) =>
                    state.ports.some((port) => port.serviceId === service.id)
                )
                .map((service) => ({
                    value: service.id,
                    label: service.name,
                    secondary: pathOfNode(state, service.id),
                }))
                .sort((a, b) => a.secondary.localeCompare(b.secondary)),
        [state, groupId]
    )

    const ports = state.ports.filter((port) => port.serviceId === toId)
    const port = ports.find((entry) => entry.id === portId) ?? ports[0]
    const portOptions: PickOption[] = ports.map((entry) => ({
        value: entry.id,
        label: `${entry.name} · ${String(entry.number)}`,
        secondary: `Reaches ${exposureLabel(state, entry.exposure).toLowerCase()}`,
    }))
    const result =
        fromId !== '' && port !== undefined
            ? decisionTrail(state, fromId, port)
            : null

    return (
        <Panel
            title="Can this call that?"
            description="Pick a caller and a target to see where the call is decided."
            padded
        >
            {targets.length === 0 ? (
                <EmptyState
                    className="px-0 py-2"
                    title="No service here opens a port yet"
                    hint="Open a port on a service in this group, then test who can call it."
                />
            ) : (
                <div className="space-y-4">
                    <div
                        role="group"
                        aria-label="The call to test"
                        className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm"
                    >
                        <span>Can</span>
                        <InlinePicker
                            label="Calling service"
                            value={fromId}
                            options={callers}
                            placeholder="choose a caller"
                            onValueChange={setFromId}
                        />
                        <span>call</span>
                        <InlinePicker
                            label="Target service"
                            value={toId}
                            options={targets}
                            placeholder="choose a target"
                            onValueChange={(next) => {
                                setToId(next)
                                setPortId('')
                            }}
                        />
                        <span>on</span>
                        <InlinePicker
                            label="Port"
                            value={port?.id ?? ''}
                            options={portOptions}
                            placeholder="choose a port"
                            disabled={ports.length === 0}
                            onValueChange={setPortId}
                        />
                        <span aria-hidden>?</span>
                    </div>

                    {result === null ? (
                        <p className="text-muted-foreground text-sm">
                            {fromId === ''
                                ? 'Choose who calls, and the verdict appears here.'
                                : 'Choose the service to call, and the verdict appears here.'}
                        </p>
                    ) : (
                        <div aria-live="polite" className="space-y-4">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <StatusBadge
                                    tone={
                                        result.verdict.allowed
                                            ? 'live'
                                            : 'fault'
                                    }
                                    word={
                                        result.verdict.allowed
                                            ? 'Allowed'
                                            : 'Denied'
                                    }
                                />
                                <p className="min-w-0 text-sm">
                                    {result.verdict.reason}
                                </p>
                            </div>
                            <ol
                                className="space-y-0"
                                aria-label="How the call was decided"
                            >
                                {result.steps.map((step, index) => (
                                    <li key={step.rule} className="flex gap-3">
                                        <div className="flex flex-col items-center">
                                            <span
                                                aria-hidden
                                                className="border-border bg-muted grid size-6 shrink-0 place-items-center rounded-full border text-xs font-medium tabular-nums"
                                            >
                                                {index + 1}
                                            </span>
                                            {index < result.steps.length - 1 ? (
                                                <span
                                                    aria-hidden
                                                    className="bg-border w-px flex-1"
                                                />
                                            ) : null}
                                        </div>
                                        <div
                                            className={cn(
                                                'min-w-0 flex-1 space-y-1 pb-4',
                                                index ===
                                                    result.steps.length - 1 &&
                                                    'pb-0'
                                            )}
                                        >
                                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                                <span className="text-sm font-medium">
                                                    {step.title}
                                                </span>
                                                <StatusMark
                                                    tone={step.tone}
                                                    word={step.outcome}
                                                />
                                                {step.decisive ? (
                                                    <Badge>Decided here</Badge>
                                                ) : null}
                                            </div>
                                            <p className="text-muted-foreground text-sm">
                                                {step.sentence}
                                            </p>
                                            {step.target === null ? null : (
                                                <AppLink
                                                    href={hrefOf(
                                                        state,
                                                        step.target
                                                    )}
                                                    className="text-sm underline underline-offset-2"
                                                >
                                                    {step.target.label}
                                                </AppLink>
                                            )}
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    )}
                </div>
            )}
        </Panel>
    )
}
