'use client'

import {
    ArrowRightLeft,
    Copy,
    MoreHorizontal,
    Pause,
    Play,
    Trash2,
} from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

import { AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId } from '@/routes'

import type { ProjectEnvironment } from '../_utils/environments-model'

/**
 * One row menu instead of five permanent icon buttons (`wave-4/07 §3, §5 #6`):
 * Open first, then the decisions that change this row.
 *
 * "Edit identity…" is not here: identity is edited on the environment's route,
 * which is what Open is for, and a form in a dialog is not a surface this tree
 * keeps (`wave-3/REWORK §4.9`).
 */
export function EnvironmentRowActions({
    environment,
    canWrite,
    canDelete,
    canCopyRules,
    pending,
    onClone,
    onCopyRules,
    onToggleActive,
    onDelete,
}: {
    environment: ProjectEnvironment
    canWrite: boolean
    canDelete: boolean
    canCopyRules: boolean
    pending: boolean
    onClone: () => void
    onCopyRules: () => void
    onToggleActive: () => void
    onDelete: () => void
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Actions for ${environment.name}`}
                >
                    <MoreHorizontal className="size-4" aria-hidden />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem asChild>
                    <AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.Link
                        projectId={environment.projectId}
                        environmentId={environment.id}
                    >
                        Open
                    </AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId.Link>
                </DropdownMenuItem>
                {canWrite ? (
                    <>
                        <DropdownMenuItem
                            disabled={pending}
                            onSelect={onClone}
                        >
                            <Copy className="size-4" aria-hidden />
                            Clone…
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            disabled={pending || !canCopyRules}
                            onSelect={onCopyRules}
                        >
                            <ArrowRightLeft className="size-4" aria-hidden />
                            Copy rules to…
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            disabled={pending}
                            onSelect={onToggleActive}
                        >
                            {environment.isActive ? (
                                <Pause className="size-4" aria-hidden />
                            ) : (
                                <Play className="size-4" aria-hidden />
                            )}
                            {environment.isActive ? 'Pause' : 'Resume'}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            variant="destructive"
                            disabled={pending || !canDelete}
                            title={
                                canDelete
                                    ? undefined
                                    : 'Deleting an environment needs the project:delete capability'
                            }
                            onSelect={onDelete}
                        >
                            <Trash2 className="size-4" aria-hidden />
                            Delete…
                        </DropdownMenuItem>
                    </>
                ) : null}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
