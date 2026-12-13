'use client'

import { Check, Layers } from 'lucide-react'
import { useState, type CSSProperties } from 'react'

import { Badge, Button, cn, EmptyState, Panel } from '@deployer/ui/dashboard'

import {
    instancesOf,
    visibleEnvironments,
} from '../../environments/environments'
import { pathOfNode, servicesBelow } from '../../core/path'
import { setServiceEnvironments } from '../../core/state'

import { TIER_GLYPH, plural } from './kind'

import type { TreeState } from '../../core/types'

type Apply = (change: (current: TreeState) => TreeState, label?: string) => void

const CAP = 12

/**
 * Instances for this group: one row per service below, one column per environment it can see.
 * A tick means the service opts in and gets an instance there. On phones each row becomes a card
 * with labelled ticks.
 */
export function EnvironmentMatrix({
    state,
    apply,
    groupId,
    readOnly = false,
}: {
    state: TreeState
    apply: Apply
    groupId: string
    readOnly?: boolean
}) {
    const [showAll, setShowAll] = useState(false)
    const envs = visibleEnvironments(state, groupId)
    // With one environment there is nothing to choose between: no matrix, no instance chips.
    if (envs.length < 2) return null

    const rows = servicesBelow(state, groupId)
        .map((service) => ({ service, path: pathOfNode(state, service.id) }))
        .sort((a, b) => a.path.localeCompare(b.path))
    const shown = showAll ? rows : rows.slice(0, CAP)
    const notChosen = rows.filter(
        (row) =>
            (instancesOf(state, row.service.id)[0]?.environment ?? null) ===
            null
    )
    const cols = `minmax(0,1.6fr) repeat(${String(envs.length)}, minmax(5.5rem,1fr)) minmax(11rem,auto)`

    function toggle(serviceId: string, name: string, on: boolean) {
        apply(
            (current) => {
                const visible = visibleEnvironments(current, serviceId).find(
                    (entry) => entry.name === name
                )
                if (visible === undefined) return current
                const now = current.serviceEnvironments[serviceId] ?? []
                const next = on
                    ? [...new Set([...now, ...visible.declarationIds])]
                    : now.filter((id) => !visible.declarationIds.includes(id))
                return setServiceEnvironments(current, serviceId, next)
            },
            on
                ? `Service now runs in ${name}`
                : `Service no longer runs in ${name}`
        )
    }

    function runInAll(serviceIds: string[]) {
        apply((current) => {
            let next = current
            for (const serviceId of serviceIds) {
                const ids = visibleEnvironments(next, serviceId).flatMap(
                    (entry) => entry.declarationIds
                )
                next = setServiceEnvironments(next, serviceId, [
                    ...new Set([
                        ...(next.serviceEnvironments[serviceId] ?? []),
                        ...ids,
                    ]),
                ])
            }
            return next
        }, 'Services now run in every environment')
    }

    return (
        <Panel
            title="Instances"
            meta={plural(rows.length, 'service', 'services')}
            description="Tick where each service runs. Each tick is one instance, named service@environment."
            actions={
                !readOnly && notChosen.length > 0 ? (
                    <Button
                        size="sm"
                        onClick={() => {
                            runInAll(notChosen.map((row) => row.service.id))
                        }}
                    >
                        {`Run ${plural(notChosen.length, 'unchosen service', 'unchosen services')} in all`}
                    </Button>
                ) : undefined
            }
        >
            {rows.length === 0 ? (
                <EmptyState
                    icon={Layers}
                    title="No services below yet"
                    hint="Add a service to this group, then choose the environments it runs in here."
                />
            ) : (
                <>
                    <div
                        aria-hidden
                        style={{ '--cols': cols } as CSSProperties}
                        className="text-muted-foreground border-border hidden gap-x-3 border-b px-4 py-2 text-xs sm:grid sm:[grid-template-columns:var(--cols)]"
                    >
                        <span>Service</span>
                        {envs.map((env) => {
                            const Glyph = TIER_GLYPH[env.tier]
                            return (
                                <span
                                    key={env.name}
                                    className="flex items-center justify-center gap-1"
                                >
                                    <Glyph className="size-3.5" />
                                    {env.name}
                                </span>
                            )
                        })}
                        <span>Result</span>
                    </div>
                    <ul className="divide-border divide-y">
                        {shown.map(({ service, path }) => {
                            const instances = instancesOf(state, service.id)
                            const shared = instances[0]?.environment === null
                            return (
                                <li
                                    key={service.id}
                                    style={{ '--cols': cols } as CSSProperties}
                                    className="grid gap-x-3 gap-y-2 px-4 py-3 sm:items-center sm:[grid-template-columns:var(--cols)]"
                                >
                                    <div className="min-w-0">
                                        <p className="truncate text-sm font-medium">
                                            {service.name}
                                        </p>
                                        <p className="text-muted-foreground truncate font-mono text-xs">
                                            {path}
                                        </p>
                                    </div>
                                    <div
                                        role="group"
                                        aria-label={`Environments for ${service.name}`}
                                        className="flex flex-wrap gap-2 sm:contents"
                                    >
                                        {envs.map((env) => {
                                            const own = visibleEnvironments(
                                                state,
                                                service.id
                                            ).find(
                                                (entry) =>
                                                    entry.name === env.name
                                            )
                                            const chosen =
                                                state.serviceEnvironments[
                                                    service.id
                                                ] ?? []
                                            const on = own?.declarationIds.some(
                                                (id) => chosen.includes(id)
                                            )
                                            return (
                                                <label
                                                    key={env.name}
                                                    className={cn(
                                                        'border-border has-[:focus-visible]:ring-primary flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm has-[:focus-visible]:ring-2 sm:justify-center sm:border-transparent sm:px-0',
                                                        readOnly
                                                            ? 'cursor-not-allowed opacity-60'
                                                            : 'cursor-pointer'
                                                    )}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        className="sr-only"
                                                        checked={on}
                                                        disabled={readOnly}
                                                        onChange={(event) => {
                                                            toggle(
                                                                service.id,
                                                                env.name,
                                                                event.target
                                                                    .checked
                                                            )
                                                        }}
                                                    />
                                                    <span
                                                        aria-hidden
                                                        className={cn(
                                                            'grid size-6 place-items-center rounded-md border',
                                                            on
                                                                ? 'border-primary bg-primary text-primary-foreground'
                                                                : 'border-input bg-card'
                                                        )}
                                                    >
                                                        {on ? (
                                                            <Check className="size-4" />
                                                        ) : null}
                                                    </span>
                                                    <span className="sm:sr-only">
                                                        {env.name}
                                                    </span>
                                                </label>
                                            )
                                        })}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                                        {shared ? (
                                            <>
                                                <Badge>Not chosen</Badge>
                                                <span className="text-muted-foreground">
                                                    One shared instance
                                                </span>
                                                {readOnly ? null : (
                                                    <Button
                                                        size="sm"
                                                        variant="quiet"
                                                        onClick={() => {
                                                            runInAll([
                                                                service.id,
                                                            ])
                                                        }}
                                                    >
                                                        Run in all
                                                    </Button>
                                                )}
                                            </>
                                        ) : (
                                            <span>
                                                {plural(
                                                    instances.length,
                                                    'instance',
                                                    'instances'
                                                )}
                                            </span>
                                        )}
                                    </div>
                                </li>
                            )
                        })}
                    </ul>
                    {rows.length > CAP ? (
                        <div className="border-border border-t px-4 py-2">
                            <Button
                                size="sm"
                                variant="quiet"
                                aria-expanded={showAll}
                                onClick={() => {
                                    setShowAll((now) => !now)
                                }}
                            >
                                {showAll
                                    ? 'Show fewer'
                                    : `Show all ${String(rows.length)}`}
                            </Button>
                        </div>
                    ) : null}
                </>
            )}
        </Panel>
    )
}
