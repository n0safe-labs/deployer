'use client'

import { useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useParams, useRouter } from 'next/navigation'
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
    useDeleteDatabase,
    useRestartDatabase,
    useStartDatabase,
    useStopDatabase,
} from '@/domains/databases/hooks'
import { databaseStatus, engineLabel } from '@/domains/databases/model'
import { AppLink } from '@/lib/app-link'
import { isNotFound, orpc } from '@/lib/orpc'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import { BackupsTab } from './_components/backups-tab'
import { ConnectionTab } from './_components/connection-tab'
import { HaTab } from './_components/ha-tab'
import { ImportDumpSheet } from './_components/import-dump-sheet'
import { OverviewTab } from './_components/overview-tab'
import { PitrTab } from './_components/pitr-tab'

const TABS = [
    'overview',
    'connection',
    'backups',
    'branches',
    'pitr',
    'ha',
] as const
const VIEW = { tab: param.oneOf(TABS, 'overview') }

type Action = 'start' | 'stop' | 'restart' | 'delete'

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
    delete: {
        title: (name) => `Delete ${name}?`,
        consequence:
            'The runtime attempts to remove the database Swarm service; Docker removal errors are swallowed, so the service may remain. The data volume is kept, so this is not a data-destruction step; remove the volume yourself when you are sure. The project service entry that lists the database is left in place.',
        confirm: 'Delete database',
    },
}

export default function DatabasePage() {
    const params = useParams<{ databaseId: string }>()
    const databaseId = params.databaseId
    const router = useRouter()
    const queryClient = useQueryClient()
    const { state, set } = useUrlState(VIEW)
    const query = useDatabase(databaseId)
    const start = useStartDatabase()
    const stop = useStopDatabase()
    const restart = useRestartDatabase()
    const remove = useDeleteDatabase(() => {
        router.push('/databases')
    })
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
                                { label: 'Databases', href: '/databases' },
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
                                { label: 'Databases', href: '/databases' },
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
                            href: '/databases',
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
    const actionPending =
        start.pending || stop.pending || restart.pending || remove.pending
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
                setAction('delete')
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
                            { label: 'Databases', href: '/databases' },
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
                    consequence={
                        action === 'delete'
                            ? `${actionCopy.consequence} The volume is ${database.volumeName}.`
                            : actionCopy.consequence
                    }
                    confirmLabel={actionCopy.confirm}
                    destructive={action !== 'delete' ? false : undefined}
                    confirmPhrase={
                        action === 'delete' ? database.name : undefined
                    }
                    pending={actionPending}
                    onConfirm={async () => {
                        if (action === null) return
                        if (action === 'start') {
                            await start.mutateAsync(database.id)
                        } else if (action === 'stop') {
                            await stop.mutateAsync(database.id)
                        } else if (action === 'restart') {
                            await restart.mutateAsync(database.id)
                        } else {
                            await remove.mutateAsync(database.id)
                        }
                        setAction(null)
                    }}
                />
            )}
        </PageFrame>
    )
}
