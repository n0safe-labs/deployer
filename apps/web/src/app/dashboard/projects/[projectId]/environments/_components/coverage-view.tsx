'use client'

import { useMemo, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Checkbox } from '@n0safe-labs/ui/components/shadcn/checkbox'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { EmptyState } from '@/components/dashboard/EmptyState'
import {
    AuthDashboardProjectsProjectIdEnvironments,
    AuthDashboardServices,
} from '@/routes'

import {
    type EnvironmentLinkRow,
    type ProjectEnvironment,
} from '../_utils/environments-model'

interface ServiceRow {
    id: string
    name: string
}

const cellLabel = (state: 'on' | 'off' | 'none') =>
    state === 'on' ? 'on' : state === 'off' ? 'off' : '—'

/**
 * `?view=coverage` — the service × environment matrix as a view of the same
 * route (`wave-4/07 §3`).
 *
 * Cells are tri-state (no link row / off / on) and read-only; the write is the
 * bulk `Enable in <env>` action, which states how many cells it will place
 * before it runs.
 */
export function CoverageView({
    projectId,
    environments,
    services,
    links,
    canWrite,
    pending,
    onSetLinks,
}: {
    projectId: string
    environments: readonly ProjectEnvironment[]
    services: readonly ServiceRow[]
    links: readonly EnvironmentLinkRow[]
    canWrite: boolean
    pending: boolean
    onSetLinks: (
        serviceIds: readonly string[],
        environmentId: string,
        enabled: boolean
    ) => void
}) {
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    const [environmentId, setEnvironmentId] = useState(
        environments[0]?.id ?? ''
    )

    const stateOf = useMemo(
        () =>
            (serviceId: string, envId: string): 'on' | 'off' | 'none' => {
                const link = links.find(
                    (entry) =>
                        entry.serviceId === serviceId &&
                        entry.environmentId === envId
                )
                if (!link) return 'none'
                return link.isEnabled ? 'on' : 'off'
            },
        [links]
    )

    const target =
        environments.find((entry) => entry.id === environmentId) ??
        environments[0]
    const selectedIds = [...selected]
    const onCount = target
        ? selectedIds.filter((id) => stateOf(id, target.id) === 'on').length
        : 0
    const toEnable = selectedIds.length - onCount
    const toDisable = onCount

    if (services.length === 0) {
        return (
            <EmptyState
                variant="zero"
                title="This project has no services yet"
                reason="Coverage shows which service runs in which environment. A service starts switched off in every environment."
                action={{
                    label: 'Go to services',
                    href: `${AuthDashboardServices()}?project=${projectId}`,
                }}
            />
        )
    }

    if (environments.length === 0) {
        return (
            <EmptyState
                variant="zero"
                title="No environments to cover"
                reason="Coverage is measured against environments, and this project has none."
                action={{
                    label: 'Open environments',
                    href: AuthDashboardProjectsProjectIdEnvironments({
                        projectId,
                    }),
                }}
            />
        )
    }

    const allSelected = selected.size === services.length
    const toggleAll = (checked: boolean) => {
        setSelected(checked ? new Set(services.map((s) => s.id)) : new Set())
    }
    const toggle = (id: string, checked: boolean) => {
        setSelected((prev) => {
            const next = new Set(prev)
            if (checked) next.add(id)
            else next.delete(id)
            return next
        })
    }

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
                <label className="text-muted-foreground flex items-center gap-2 text-sm">
                    Apply to
                    <Select
                        value={target?.id ?? ''}
                        onValueChange={(value) => {
                            setEnvironmentId(value)
                        }}
                    >
                        <SelectTrigger className="w-48" aria-label="Environment">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {environments.map((entry) => (
                                <SelectItem key={entry.id} value={entry.id}>
                                    {entry.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </label>
                {canWrite && target ? (
                    <>
                        <Button
                            type="button"
                            size="sm"
                            disabled={pending || toEnable === 0}
                            onClick={() => {
                                onSetLinks(selectedIds, target.id, true)
                            }}
                        >
                            Enable in {target.name} ({String(toEnable)})
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={pending || toDisable === 0}
                            onClick={() => {
                                onSetLinks(selectedIds, target.id, false)
                            }}
                        >
                            Disable ({String(toDisable)})
                        </Button>
                    </>
                ) : null}
                <p className="text-muted-foreground text-xs">
                    {selected.size === 0
                        ? 'Select services to change their coverage.'
                        : `${String(selected.size)} selected · ${String(toEnable)} would be placed in ${target?.name ?? 'the environment'}`}
                </p>
            </div>

            <div
                role="region"
                aria-label="Service coverage by environment (scrolls horizontally)"
                tabIndex={0}
                className="focus-visible:outline-ring max-w-full overflow-auto rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2"
            >
                <table className="w-full text-sm">
                    <caption className="text-muted-foreground px-1 py-2 text-left text-sm">
                        {String(services.length)} services ·{' '}
                        {String(environments.length)} environments. “—” means no
                        link row exists yet; “off” means the service is linked
                        and disabled.
                    </caption>
                    <thead>
                        <tr className="border-border/60 border-b">
                            <th scope="col" className="w-8 py-2">
                                <Checkbox
                                    aria-label="Select all services"
                                    checked={
                                        allSelected
                                            ? true
                                            : selected.size > 0
                                              ? 'indeterminate'
                                              : false
                                    }
                                    onCheckedChange={(value) => {
                                        toggleAll(value === true)
                                    }}
                                />
                            </th>
                            <th
                                scope="col"
                                className="text-muted-foreground py-2 pr-3 text-left font-medium"
                            >
                                Service
                            </th>
                            {environments.map((environment) => (
                                <th
                                    key={environment.id}
                                    scope="col"
                                    className="text-muted-foreground px-2 py-2 text-left font-medium whitespace-nowrap"
                                >
                                    {environment.name}
                                    {environment.isActive ? null : (
                                        <span className="text-muted-foreground ml-1 text-xs">
                                            (paused)
                                        </span>
                                    )}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {services.map((service) => (
                            <tr
                                key={service.id}
                                data-state={
                                    selected.has(service.id)
                                        ? 'selected'
                                        : undefined
                                }
                                className="border-border/40 border-b last:border-0"
                            >
                                <td className="py-1.5">
                                    <Checkbox
                                        aria-label={`Select ${service.name}`}
                                        checked={selected.has(service.id)}
                                        onCheckedChange={(value) => {
                                            toggle(service.id, value === true)
                                        }}
                                    />
                                </td>
                                <th
                                    scope="row"
                                    className="py-1.5 pr-3 text-left font-normal whitespace-nowrap"
                                >
                                    {service.name}
                                </th>
                                {environments.map((environment) => {
                                    const state = stateOf(
                                        service.id,
                                        environment.id
                                    )
                                    return (
                                        <td
                                            key={environment.id}
                                            className="text-muted-foreground px-2 py-1.5 tabular-nums"
                                            title={`${service.name} in ${environment.name}: ${state === 'on' ? 'enabled' : state === 'off' ? 'linked, switched off' : 'no link row'}`}
                                        >
                                            {cellLabel(state)}
                                        </td>
                                    )
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    )
}
