'use client'

import {
    MoreHorizontal,
    Pause,
    Play,
    PlayCircle,
    RotateCcw,
    Square,
    Trash2,
    Zap,
} from 'lucide-react'
import { Fragment } from 'react'


import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

import { useCan } from '@/lib/access/permissions'
import { AuthDashboardDockerContainersContainerId } from '@/routes'

import {
    CONTAINER_ACTION_IDS,
    CONTAINER_ACTION_META,
} from '../_models/container-list.model'
import { actionTargets, isLive } from '../_utils/container-rows'

import type { ContainerAction, ContainerRow } from '../_models/container-list.model'

const OPENER_CLASS =
    'inline-flex h-7 items-center rounded border border-border/60 px-2 text-xs hover:bg-muted hover:no-underline'

const ICONS = {
    start: Play,
    stop: Square,
    restart: RotateCcw,
    pause: Pause,
    unpause: PlayCircle,
    kill: Zap,
    remove: Trash2,
} as const satisfies Record<ContainerAction, typeof Play>

const SEPARATOR_BEFORE = new Set<ContainerAction>(['kill', 'remove'])

/**
 * Per-row actions: Logs always, the command runner only while the container
 * runs and the caller may exec, and one menu whose seven items enable from the
 * shared registry (no Stop on a stopped container, no Resume on a running one).
 */
export function ContainerRowActions({
    row,
    onAction,
    disabled,
}: {
    row: ContainerRow
    onAction: (action: ContainerAction, rows: ContainerRow[]) => void
    disabled: boolean
}) {
    const live = isLive(row)
    const canWrite = useCan('container:write')
    const canExec = useCan('container:exec')

    return (
        <div className="flex items-center gap-1.5">
            <AuthDashboardDockerContainersContainerId.Link
                containerId={row.id}
                search={{ tab: 'logs' }}
                className={OPENER_CLASS}
            >
                Logs
            </AuthDashboardDockerContainersContainerId.Link>
            {live && canExec ? (
                <AuthDashboardDockerContainersContainerId.Link
                    containerId={row.id}
                    search={{ tab: 'exec' }}
                    className={OPENER_CLASS}
                >
                    Command
                </AuthDashboardDockerContainersContainerId.Link>
            ) : null}
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`More actions for ${row.name}`}
                        title={
                            canWrite
                                ? undefined
                                : 'Requires maintainer — lifecycle actions are hidden'
                        }
                        disabled={disabled || !canWrite}
                    >
                        <MoreHorizontal aria-hidden />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    {CONTAINER_ACTION_IDS.map((action) => {
                        const meta = CONTAINER_ACTION_META[action]
                        const Icon = ICONS[action]
                        const applies =
                            actionTargets(action, [row]).length > 0
                        return (
                            <Fragment key={action}>
                                {SEPARATOR_BEFORE.has(action) ? (
                                    <DropdownMenuSeparator />
                                ) : null}
                                <DropdownMenuItem
                                    disabled={!applies}
                                    variant={
                                        meta.destructive
                                            ? 'destructive'
                                            : undefined
                                    }
                                    onSelect={() => {
                                        onAction(action, [row])
                                    }}
                                >
                                    <Icon aria-hidden className="size-4" />{' '}
                                    {meta.label}
                                </DropdownMenuItem>
                            </Fragment>
                        )
                    })}
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    )
}
