'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    DataTable,
    EmptyState,
    Field,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    SkeletonRows,
    Time,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/runbooks/copy'
import { useRunbooks } from '@/domains/runbooks/hooks'
import {
    LIST_LIMIT_OPTIONS,
    listQueryOf,
    TRIGGER_FILTER_OPTIONS,
    triggerLabel,
} from '@/domains/runbooks/model'

import { isForbiddenError } from '@/lib/errors/http-errors'
import { AppLink } from '@/lib/nav/app-link'

import { DeniedPanel, RunbookStateMark, StaleNotice } from './runbook-bits'

import type { TriggerFilter } from '@/domains/runbooks/model'

export function RunbooksCatalogue() {
    const [triggerFilter, setTriggerFilter] = useState<TriggerFilter>('all')
    const [limit, setLimit] = useState(50)
    const query = useRunbooks(listQueryOf(triggerFilter, limit))
    const rows = query.data?.data ?? []
    const denied =
        query.isError &&
        query.data === undefined &&
        isForbiddenError(query.error)

    return (
        <PageFrame>
            <PageHeader
                title={copy.catalogue.title}
                description={copy.catalogue.description}
                actions={
                    <Button variant="primary" asChild>
                        <AppLink href="/runbooks/new">
                            <Plus aria-hidden />
                            {copy.common.create}
                        </AppLink>
                    </Button>
                }
            />

            {denied ? (
                <DeniedPanel message={copy.catalogue.deniedMessage} />
            ) : query.isError && query.data === undefined ? (
                <Panel padded>
                    <ReadError
                        what={copy.catalogue.what}
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                </Panel>
            ) : query.isPending && query.data === undefined ? (
                <Panel padded>
                    <SkeletonRows rows={4} />
                </Panel>
            ) : (
                <>
                    {query.isError && query.data !== undefined ? (
                        <StaleNotice />
                    ) : null}
                    <Panel
                        title={copy.catalogue.title}
                        meta={copy.catalogue.count(rows.length)}
                        description={copy.catalogue.createHint}
                        actions={
                            <Button
                                variant="secondary"
                                loading={query.isFetching}
                                onClick={() => {
                                    void query.refetch()
                                }}
                            >
                                <RefreshCw aria-hidden />
                                {copy.common.refresh}
                            </Button>
                        }
                    >
                        <DataTable
                            caption={copy.catalogue.caption}
                            rows={rows}
                            getRowId={(row) => row.id}
                            pending={query.isFetching}
                            toolbar={
                                <div className="flex flex-wrap items-end gap-3">
                                    <Field label={copy.catalogue.filterTrigger}>
                                        <Select
                                            value={triggerFilter}
                                            onValueChange={(value) => {
                                                setTriggerFilter(
                                                    value as TriggerFilter
                                                )
                                            }}
                                            options={TRIGGER_FILTER_OPTIONS}
                                            placeholder={
                                                copy.common.placeholder
                                            }
                                        />
                                    </Field>
                                    <Field label={copy.catalogue.filterLimit}>
                                        <Select
                                            value={String(limit)}
                                            onValueChange={(value) => {
                                                setLimit(Number(value) || 50)
                                            }}
                                            options={LIST_LIMIT_OPTIONS}
                                            placeholder={
                                                copy.common.placeholder
                                            }
                                        />
                                    </Field>
                                </div>
                            }
                            columns={[
                                {
                                    id: 'name',
                                    header: copy.catalogue.columns.name,
                                    primary: true,
                                    cell: (row) => (
                                        <span className="flex flex-col">
                                            <AppLink
                                                href={`/runbooks/${row.id}`}
                                                className="font-medium underline-offset-4 hover:underline"
                                                aria-label={copy.catalogue.openLabel(
                                                    row.name
                                                )}
                                            >
                                                {row.name}
                                            </AppLink>
                                            <span className="text-muted-foreground text-xs">
                                                {row.description}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'state',
                                    header: copy.catalogue.columns.state,
                                    cell: (row) => (
                                        <RunbookStateMark runbook={row} />
                                    ),
                                },
                                {
                                    id: 'trigger',
                                    header: copy.catalogue.columns.trigger,
                                    hideBelow: 'sm',
                                    cell: (row) =>
                                        triggerLabel(row.triggerKind),
                                },
                                {
                                    id: 'warning',
                                    header: copy.catalogue.columns.warning,
                                    hideBelow: 'md',
                                    cell: (row) =>
                                        row.warning === null ? (
                                            <span className="text-muted-foreground">
                                                {copy.catalogue.noWarning}
                                            </span>
                                        ) : (
                                            <span className="text-fault text-sm">
                                                {row.warning}
                                            </span>
                                        ),
                                },
                                {
                                    id: 'nextRun',
                                    header: copy.catalogue.columns.nextRun,
                                    hideBelow: 'lg',
                                    cell: (row) =>
                                        row.nextRunAt === null ? (
                                            <span className="text-muted-foreground">
                                                {copy.common.placeholder}
                                            </span>
                                        ) : (
                                            <Time value={row.nextRunAt} />
                                        ),
                                },
                                {
                                    id: 'updated',
                                    header: copy.catalogue.columns.updated,
                                    hideBelow: 'lg',
                                    cell: (row) => (
                                        <Time value={row.updatedAt} />
                                    ),
                                },
                            ]}
                            empty={
                                <EmptyState
                                    title={copy.catalogue.emptyTitle}
                                    hint={copy.catalogue.emptyHint}
                                    action={
                                        <Button variant="secondary" asChild>
                                            <AppLink href="/runbooks/new">
                                                {copy.common.create}
                                            </AppLink>
                                        </Button>
                                    }
                                />
                            }
                        />
                    </Panel>
                </>
            )}
        </PageFrame>
    )
}
