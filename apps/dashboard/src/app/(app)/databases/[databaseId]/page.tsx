'use client'

import { useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useState } from 'react'

import {
    ActionMenu,
    Breadcrumbs,
    Button,
    ConfirmDialog,
    Missing,
    PageFrame,
    PageHeader,
    ReadError,
    SegmentedControl,
    SkeletonCard,
    StatusMark,
} from '@deployer/ui/dashboard'

import { DatabaseBranchPanel } from '@/domains/databases/components/database-branch-panel'
import {
    useDatabase,
    useRestartDatabase,
    useStartDatabase,
    useStopDatabase,
} from '@/domains/databases/hooks'
import { databaseStatus, engineLabel } from '@/domains/databases/model'
import { AppLink } from '@/lib/nav/app-link'
import { orpc } from '@/lib/orpc'
import { isNotFound } from '@/lib/errors/http-errors'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Databases } from '@/routes'

import { BackupsTab } from './_components/tabs/backups-tab'
import { ConnectionTab } from './_components/tabs/connection-tab'
import { HaTab } from './_components/tabs/ha-tab'
import { ImportDumpSheet } from './_components/import-dump-sheet'
import { LifecycleTab } from './_components/tabs/lifecycle-tab'
import { OverviewTab } from './_components/tabs/overview-tab'
import { PitrTab } from './_components/tabs/pitr-tab'

const TABS = [
    'overview',
    'lifecycle',
    'connection',
    'backups',
    'branches',
    'pitr',
    'ha',
] as const
const VIEW = { tab: param.oneOf(TABS, 'overview') }

type Action = 'start' | 'stop' | 'restart'

const COPY: Record<
    Action,
    { title: (name: string) => string; consequence: string; confirm: string }
> = {
    start: {
        title: (name) => `Start ${name}?`,
        consequence:
            'The runtime scales the database service to one task. Existing data on its volume is used; nothing is copied.',
        confirm: 'Start database',
    },
    stop: {
        title: (name) => `Stop ${name}?`,
        consequence:
            'The runtime scales the service to zero. Open connections drop and the database is unavailable until you start it again; the data volume is kept.',
        confirm: 'Stop database',
    },
    restart: {
        title: (name) => `Restart ${name}?`,
        consequence:
            'The runtime stops the service and starts the same one again. Open connections drop for a few seconds; the data volume is kept.',
        confirm: 'Restart database',
    },
}

export default function DatabasePage() {
    const params = useParams<{ databaseId: string }>()
    const databaseId = params.databaseId
    const queryClient = useQueryClient()
    const { state, set } = useUrlState(VIEW)
    const query = useDatabase(databaseId)
    const start = useStartDatabase()
    const stop = useStopDatabase()
    const restart = useRestartDatabase()
    const [action, setAction] = useState<Action | null>(null)
    const [importOpen, setImportOpen] = useState(false)
    const [refreshing, setRefreshing] = useState(false)

    const refresh = async (): Promise<void> => {
        setRefreshing(true)
        try {
            await queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        } finally {
            setRefreshing(false)
        }
    }

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader
                    title="Database"
                    breadcrumbs={
                        <Breadcrumbs
                            link={AppLink}
                            items={[
                                { label: 'Databases', href: Databases() },
                                { label: 'Database' },
                            ]}
                        />
                    }
                />
                <SkeletonCard lines={4} />
            </PageFrame>
        )
    }

    if (query.data === undefined) {
        return (
            <PageFrame>
                <PageHeader
                    title="Database"
                    breadcrumbs={
                        <Breadcrumbs
                            link={AppLink}
                            items={[
                                { label: 'Databases', href: Databases() },
                                { label: 'Database' },
                            ]}
                        />
                    }
                />
                {isNotFound(query.error) ? (
                    <Missing
                        what="managed database with this id"
                        hint="It was deleted, or the link is from before it existed. Open the databases list to see what is there."
                        action={{
                            label: 'Back to databases',
                            href: Databases(),
                        }}
                    />
                ) : (
                    <ReadError
                        what="this managed database"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                )}
            </PageFrame>
        )
    }

    const database = query.data
    const actionPending = start.pending || stop.pending || restart.pending
    const actionCopy = action === null ? null : COPY[action]

    const items = [
        {
            label: 'Start database',
            disabled:
                database.status !== 'stopped' && database.status !== 'failed',
            onSelect: () => {
                setAction('start')
            },
        },
        {
            label: 'Stop database',
            disabled: database.status !== 'running',
            onSelect: () => {
                setAction('stop')
            },
        },
        {
            label: 'Restart database',
            disabled: database.status !== 'running',
            onSelect: () => {
                setAction('restart')
            },
        },
        {
            label: 'Import dump…',
            disabled: database.status === 'removing',
            onSelect: () => {
                setImportOpen(true)
            },
        },
        {
            label: 'Delete database…',
            tone: 'danger' as const,
            separatorBefore: true,
            disabled: database.status === 'removing',
            onSelect: () => {
                // A delete needs the plan's one-shot token; the lifecycle tab
                // owns that flow, and no direct DELETE is routed from here.
                set({ tab: 'lifecycle' })
            },
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title={database.name}
                description={`${engineLabel(database.engine)} · ${database.image}`}
                meta={<StatusMark {...databaseStatus(database.status)} />}
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[
                            { label: 'Databases', href: Databases() },
                            { label: database.name },
                        ]}
                    />
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={refreshing}
                            onClick={() => {
                                void refresh()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <ActionMenu
                            items={items}
                            label={`Actions for ${database.name}`}
                            link={AppLink}
                        />
                    </>
                }
            />

            <SegmentedControl
                aria-label="Database section"
                value={state.tab}
                onValueChange={(tab) => {
                    set({
                        tab:
                            TABS.find((candidate) => candidate === tab) ??
                            'overview',
                    })
                }}
                options={[
                    { value: 'overview', label: 'Overview' },
                    { value: 'lifecycle', label: 'Lifecycle' },
                    { value: 'connection', label: 'Connection' },
                    { value: 'backups', label: 'Backup executions' },
                    { value: 'branches', label: 'Branches' },
                    { value: 'pitr', label: 'PITR' },
                    { value: 'ha', label: 'HA' },
                ]}
            />

            {state.tab === 'overview' ? (
                <OverviewTab database={database} />
            ) : null}
            {state.tab === 'lifecycle' ? (
                <LifecycleTab database={database} />
            ) : null}
            {state.tab === 'connection' ? (
                <ConnectionTab
                    databaseId={database.id}
                    databaseName={database.name}
                />
            ) : null}
            {state.tab === 'backups' ? (
                <BackupsTab database={database} />
            ) : null}
            {state.tab === 'branches' ? (
                <DatabaseBranchPanel database={database} />
            ) : null}
            {state.tab === 'pitr' ? <PitrTab database={database} /> : null}
            {state.tab === 'ha' ? <HaTab database={database} /> : null}

            <ImportDumpSheet
                database={database}
                open={importOpen}
                onOpenChange={setImportOpen}
            />

            {actionCopy === null ? null : (
                <ConfirmDialog
                    open={action !== null}
                    onOpenChange={(open) => {
                        if (!open) setAction(null)
                    }}
                    title={actionCopy.title(database.name)}
                    consequence={actionCopy.consequence}
                    confirmLabel={actionCopy.confirm}
                    destructive={false}
                    pending={actionPending}
                    onConfirm={async () => {
                        if (action === null) return
                        if (action === 'start') {
                            await start.mutateAsync(database.id)
                        } else if (action === 'stop') {
                            await stop.mutateAsync(database.id)
                        } else {
                            await restart.mutateAsync(database.id)
                        }
                        setAction(null)
                    }}
                />
            )}
        </PageFrame>
    )
}
