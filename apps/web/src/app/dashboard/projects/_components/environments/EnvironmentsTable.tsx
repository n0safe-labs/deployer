'use client'

import {
    Copy,
    Layers,
    Pause,
    Pencil,
    Play,
    RefreshCw,
    Trash2,
} from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import {
    PAUSED_ENVIRONMENT,
    isEnvironmentPaused,
} from '@/app/dashboard/projects/_utils/environment-deployability'
import { EmptyState, StatusBadge } from '@/components/dashboard'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'

import { kindBadgeVariant, type ProjectEnvironment } from './types'

/** Environments list. One `⋯`-free action column; status is badge text + icon. */
export function EnvironmentsTable({
    environments,
    statusById,
    refreshing,
    onRefreshStatus,
    onToggleActive,
    pausingId,
    onEdit,
    onClone,
    onDelete,
    onCreate,
}: {
    environments: readonly ProjectEnvironment[]
    statusById: ReadonlyMap<string, string>
    refreshing: boolean
    onRefreshStatus: (env: ProjectEnvironment) => void
    onToggleActive: (env: ProjectEnvironment, isActive: boolean) => void
    /** Id of the environment whose pause/resume is in flight. */
    pausingId: string | null
    onEdit: (env: ProjectEnvironment) => void
    onClone: (env: ProjectEnvironment) => void
    onDelete: (env: ProjectEnvironment) => void
    onCreate: () => void
}) {
    const columns: readonly DataTableColumn<ProjectEnvironment>[] = [
        {
            id: 'name',
            header: 'Name',
            priority: 1,
            cell: (env) => (
                <span className="inline-flex flex-wrap items-center gap-1.5 font-medium">
                    {env.name}
                    {isEnvironmentPaused(env) ? (
                        <Badge
                            variant="secondary"
                            className="text-[10px]"
                            title={PAUSED_ENVIRONMENT.reason}
                        >
                            {PAUSED_ENVIRONMENT.badge}
                        </Badge>
                    ) : null}
                </span>
            ),
        },
        {
            id: 'status',
            header: 'Status',
            priority: 2,
            cell: (env) => (
                <div className="flex items-center gap-1.5">
                    <StatusBadge status={statusById.get(env.id) ?? env.status} />
                    <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        title="Refresh status"
                        aria-label={`Refresh status of ${env.name}`}
                        disabled={refreshing}
                        onClick={() => {
                            onRefreshStatus(env)
                        }}
                    >
                        <RefreshCw aria-hidden className="size-4" />
                    </Button>
                </div>
            ),
        },
        {
            id: 'kind',
            header: 'Kind',
            priority: 3,
            cell: (env) => (
                <Badge variant={kindBadgeVariant(env.kind)}>{env.kind}</Badge>
            ),
        },
        {
            id: 'type',
            header: 'Type',
            priority: 4,
            cell: (env) => (
                <Badge variant="outline">{env.type ?? '—'}</Badge>
            ),
        },
    ]

    return (
        <DataTableShell
            label="Environments"
            caption="Environments of this project, with their kind, type and whether deployments are paused."
            rows={environments}
            columns={columns}
            rowKey={(env) => env.id}
            mobileFamily="A"
            rowActionsHeader={null}
            empty={
                <EmptyState
                    icon={Layers}
                    title="No environments yet"
                    description="A project deploys into environments (production, staging, a preview per branch). Create the first one, then choose which services run in it."
                    action={{ label: 'Create environment', onClick: onCreate }}
                />
            }
            rowActions={(env) => (
                <>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        disabled={pausingId === env.id}
                        onClick={() => {
                            onToggleActive(env, !env.isActive)
                        }}
                        title={
                            env.isActive
                                ? 'Pause deployments — deploys stop; running services keep running'
                                : 'Resume deployments'
                        }
                        aria-label={
                            env.isActive
                                ? `Pause ${env.name}`
                                : `Resume ${env.name}`
                        }
                    >
                        {env.isActive ? (
                            <Pause aria-hidden className="size-4" />
                        ) : (
                            <Play aria-hidden className="size-4" />
                        )}
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        onClick={() => {
                            onEdit(env)
                        }}
                        title="Edit"
                        aria-label={`Edit ${env.name}`}
                    >
                        <Pencil aria-hidden className="size-4" />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        onClick={() => {
                            onClone(env)
                        }}
                        title="Clone"
                        aria-label={`Clone ${env.name}`}
                    >
                        <Copy aria-hidden className="size-4" />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        onClick={() => {
                            onDelete(env)
                        }}
                        title="Delete"
                        aria-label={`Delete ${env.name}`}
                    >
                        <Trash2 aria-hidden className="size-4" />
                    </Button>
                </>
            )}
        />
    )
}
