'use client'

import type {
    CdnConfiguration,
    CdnPurge,
} from '@deployer/bff-contracts/modules/cdn'
import {
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useCdnStatus, useCdnPurges } from '@/domains/cdn/hooks'
import {
    cdnConfigurationState,
    providerLabel,
    purgeLedgerText,
    purgeTargetsLabel,
} from '@/domains/cdn/model'

/**
 * The CDN ledger: the selected configuration's state fact and every purge
 * attempt, refusals included.
 */
export function CdnPurgeLedger({
    configurations,
    selectedId,
    onSelect,
}: {
    configurations: readonly CdnConfiguration[]
    selectedId: string | null
    onSelect: (id: string) => void
}) {
    const status = useCdnStatus()
    const selected =
        configurations.find((config) => config.id === selectedId) ??
        configurations[0] ??
        null
    const purges = useCdnPurges(selected?.id ?? null)

    if (selected === null) return null

    const providerConfigured = status.data?.providerConfigured ?? false
    const state = cdnConfigurationState(selected, providerConfigured)
    const rows = purges.data?.data ?? []

    const columns: DataTableColumn<CdnPurge>[] = [
        {
            id: 'target',
            header: 'Target',
            primary: true,
            cell: (row) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-mono text-sm">
                        {purgeTargetsLabel(row.kind, row.targets)}
                    </span>
                    <span className="text-muted-foreground text-xs">
                        {purgeLedgerText(row)}
                    </span>
                </span>
            ),
        },
        {
            id: 'outcome',
            header: 'Outcome',
            cell: (row) => (
                <StatusMark
                    tone={
                        row.outcome === 'purged'
                            ? 'live'
                            : row.outcome === 'refused'
                              ? 'idle'
                              : 'fault'
                    }
                    word={
                        row.outcome === 'purged'
                            ? 'Purged'
                            : row.outcome === 'refused'
                              ? 'Not sent'
                              : 'Failed'
                    }
                />
            ),
        },
        {
            id: 'when',
            header: 'When',
            align: 'end',
            cell: (row) => (
                <span className="text-muted-foreground text-sm">
                    <Time value={row.createdAt} />
                </span>
            ),
        },
    ]

    return (
        <Panel
            title="Purge ledger"
            description="Every attempt is recorded. A refusal is not a purge: the alert and the ledger both say “not sent”."
        >
            <div className="flex flex-col gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Configuration">
                        <Select
                            value={selected.id}
                            onValueChange={onSelect}
                            options={configurations.map((config) => ({
                                value: config.id,
                                label: config.host,
                                description: providerLabel(config.provider),
                            }))}
                        />
                    </Field>
                    <div className="flex flex-col justify-end gap-1 pb-1">
                        <StatusMark tone={state.tone} word={state.word} />
                        <span className="text-muted-foreground text-sm">
                            {state.detail}
                        </span>
                    </div>
                </div>

                {selected.hostPublished ? null : (
                    <InlineAlert tone="warn" title="Host not published">
                        No active ingress publication serves{' '}
                        <span className="font-mono">{selected.host}</span>. The
                        policy is stored, but it is declarative and a purge is
                        refused until ingress publishes the host.
                    </InlineAlert>
                )}

                {status.data?.publishedHostsKnown === false ? (
                    <InlineAlert tone="warn" title="Publication unknown">
                        The active ingress publications could not be read, so
                        the host list is not trustworthy and purges are refused
                        rather than guessed.
                    </InlineAlert>
                ) : null}

                <DataTable<CdnPurge>
                    caption={`Purges of ${selected.host}`}
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={columns}
                    pending={purges.isPending}
                    error={
                        purges.isError ? (
                            <InlineAlert tone="danger" title="Read failed">
                                The purge ledger could not be read.
                            </InlineAlert>
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No purge attempt yet"
                            hint="Purging records the provider's typed outcome, including a refusal when no provider is configured."
                        />
                    }
                    maxHeight="none"
                />
            </div>
        </Panel>
    )
}
