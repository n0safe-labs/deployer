'use client'

import { DataTable, EmptyState, StatusMark, type ActionMenuItem, type DataTableColumn } from '@deployer/ui/dashboard'

import { HealthMark, PinnedBadge } from './parts'
import { chosenByWords, connectedTo, serviceName, sortedWiring, targetKind, TARGET_WORD } from './wiring-model'

import type { PreviewDeployment, PreviewState, Wiring } from '../types'

/**
 * The wiring of one deployment: for each dependency, what it is connected to in words, who chose
 * that (a rule, the default, a fallback or a person) and whether it is healthy. With `explain`
 * the full reason sits under each row.
 */
export function WiringTable({
    state,
    deployment,
    explain = false,
    onRepoint,
    onUnpin,
}: {
    state: PreviewState
    deployment: PreviewDeployment
    explain?: boolean
    onRepoint?: (wiring: Wiring) => void
    onUnpin?: (wiring: Wiring) => void
}) {
    const rows = sortedWiring(state, deployment)
    const owner = serviceName(state, deployment.serviceId)

    const columns: DataTableColumn<Wiring>[] = [
        {
            id: 'dependency',
            header: 'Dependency',
            primary: true,
            cell: (row) => <span className="font-medium">{serviceName(state, row.dependencyId)}</span>,
        },
        {
            id: 'target',
            header: 'Connected to',
            cell: (row) => {
                const kind = targetKind(state, deployment, row.resolved)
                return (
                    <div className="min-w-0 space-y-0.5">
                        <p>{connectedTo(row.resolved, state)}</p>
                        <p className="text-muted-foreground text-xs">{TARGET_WORD[kind]}</p>
                        {kind === 'production' ? <StatusMark tone="fault" word="Reaches production" /> : null}
                        {explain ? <p className="text-muted-foreground max-w-prose text-sm">{row.reason}</p> : null}
                    </div>
                )
            },
        },
        {
            id: 'chosen',
            header: 'Chosen by',
            hideBelow: 'sm',
            cell: (row) => {
                const words = chosenByWords(row)
                return (
                    <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{words.label}</span>
                            {row.pinned ? <PinnedBadge /> : null}
                        </div>
                        {words.detail === null ? null : <p className="text-muted-foreground max-w-xs text-sm">{words.detail}</p>}
                    </div>
                )
            },
        },
        {
            id: 'health',
            header: 'Health',
            cell: (row) => <HealthMark health={row.health} />,
        },
    ]

    const rowActions =
        onRepoint === undefined
            ? undefined
            : (row: Wiring): ActionMenuItem[] => [
                  { label: 'Repoint…', onSelect: () => onRepoint(row) },
                  ...(row.pinned && onUnpin !== undefined ? [{ label: 'Unpin and let the rules decide', onSelect: () => onUnpin(row) }] : []),
              ]

    return (
        <DataTable
            caption={`Wiring of the ${owner} preview`}
            rows={rows}
            getRowId={(row) => row.dependencyId}
            columns={columns}
            minWidth={520}
            maxHeight="none"
            rowActions={rowActions}
            rowActionsLabel={(row) => `Actions for ${serviceName(state, row.dependencyId)} in the ${owner} preview`}
            empty={<EmptyState title="Nothing to wire" hint={`${owner} does not depend on another service, so this preview has nothing to connect.`} />}
        />
    )
}
