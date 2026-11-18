'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { cn } from '@/lib/utils'

import {
    rulesDiff,
    type EnvironmentLinkRow,
    type ProjectEnvironment,
} from '../_utils/environments-model'

interface ServiceRow {
    id: string
    name: string
}

function linkState(
    links: readonly EnvironmentLinkRow[],
    serviceId: string,
    environmentId: string
): 'on' | 'off' | 'none' {
    const link = links.find(
        (entry) =>
            entry.serviceId === serviceId &&
            entry.environmentId === environmentId
    )
    if (!link) return 'none'
    return link.isEnabled ? 'on' : 'off'
}

const STATE_WORD = { on: 'on', off: 'off', none: 'not linked' } as const

/**
 * `?vs=` — the compare columns on the ledger (`wave-4/07 §3`).
 *
 * Rules and membership are the two diffable layers the API returns; a changed
 * value carries the one accent colour and a `≠` mark, so the difference is not
 * colour-only. The pair lives in the URL (`?env=`, `?vs=`), so a copied link
 * reproduces it.
 */
export function ComparePanel({
    base,
    target,
    links,
    services,
    onClear,
}: {
    base: ProjectEnvironment
    target: ProjectEnvironment
    links: readonly EnvironmentLinkRow[]
    services: readonly ServiceRow[]
    onClear: () => void
}) {
    const diff = rulesDiff(base.rules, target.rules)
    const changedRules = diff.filter((row) => row.changed)
    const membership = services.map((service) => ({
        service,
        base: linkState(links, service.id, base.id),
        target: linkState(links, service.id, target.id),
    }))
    const changedMembership = membership.filter(
        (row) => row.base !== row.target
    )

    return (
        <section
            aria-label={`Comparison of ${base.name} and ${target.name}`}
            className="border-border/60 space-y-4 border-t pt-4"
        >
            <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-sm">
                    <span className="font-medium">{base.name}</span> compared
                    with <span className="font-medium">{target.name}</span>
                    {' · '}
                    {String(changedRules.length)} of{' '}
                    {String(diff.length)} rules differ
                    {'. '}
                    {changedMembership.length === 0
                        ? 'Every service is linked the same way in both.'
                        : `${String(changedMembership.length)} service${changedMembership.length === 1 ? '' : 's'} differ.`}
                </p>
                <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0"
                    onClick={onClear}
                >
                    Stop comparing
                </Button>
            </div>

            {changedRules.length === 0 && changedMembership.length === 0 ? (
                <EmptyState
                    variant="filtered"
                    title="These two environments are identical"
                    reason="No rule or service link differs, so there is nothing to reconcile."
                    onClear={onClear}
                    compact
                />
            ) : (
                <>
                    {changedRules.length > 0 ? (
                        <div className="space-y-1">
                            <h3 className="text-xs font-medium tracking-[0.18em] uppercase">
                                Rules
                            </h3>
                            <table className="w-full text-sm">
                                <caption className="sr-only">
                                    Rules that differ between {base.name} and{' '}
                                    {target.name}
                                </caption>
                                <thead>
                                    <tr className="text-muted-foreground text-left text-xs">
                                        <th scope="col" className="py-1 font-medium">
                                            Rule
                                        </th>
                                        <th scope="col" className="py-1 font-medium">
                                            {base.name}
                                        </th>
                                        <th scope="col" className="py-1 font-medium">
                                            {target.name}
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {changedRules.map((row) => (
                                        <tr
                                            key={row.key}
                                            className="border-border/60 border-t"
                                        >
                                            <th
                                                scope="row"
                                                className="py-1 pr-3 text-left font-normal"
                                            >
                                                {row.label}
                                            </th>
                                            <td className="text-muted-foreground py-1 pr-3 tabular-nums">
                                                {row.base}
                                            </td>
                                            <td className="text-[var(--accent-text)] py-1 font-medium tabular-nums">
                                                <span aria-hidden>≠ </span>
                                                <span className="sr-only">
                                                    differs:{' '}
                                                </span>
                                                {row.target}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : null}

                    {changedMembership.length > 0 ? (
                        <div className="space-y-1">
                            <h3 className="text-xs font-medium tracking-[0.18em] uppercase">
                                Services
                            </h3>
                            <table className="w-full text-sm">
                                <caption className="sr-only">
                                    Services linked differently in {base.name}{' '}
                                    and {target.name}
                                </caption>
                                <thead>
                                    <tr className="text-muted-foreground text-left text-xs">
                                        <th scope="col" className="py-1 font-medium">
                                            Service
                                        </th>
                                        <th scope="col" className="py-1 font-medium">
                                            {base.name}
                                        </th>
                                        <th scope="col" className="py-1 font-medium">
                                            {target.name}
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {changedMembership.map((row) => (
                                        <tr
                                            key={row.service.id}
                                            className="border-border/60 border-t"
                                        >
                                            <th
                                                scope="row"
                                                className="py-1 pr-3 text-left font-normal"
                                            >
                                                {row.service.name}
                                            </th>
                                            <td className="text-muted-foreground py-1 pr-3">
                                                {STATE_WORD[row.base]}
                                            </td>
                                            <td
                                                className={cn(
                                                    'py-1',
                                                    row.target !== row.base &&
                                                        'text-[var(--accent-text)] font-medium'
                                                )}
                                            >
                                                <span aria-hidden>≠ </span>
                                                <span className="sr-only">
                                                    differs:{' '}
                                                </span>
                                                {STATE_WORD[row.target]}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : null}
                </>
            )}
        </section>
    )
}
