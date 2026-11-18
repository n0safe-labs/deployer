'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { ConfirmDestructive } from '@/components/forms'
import {
    useDeleteProject,
    useSetProjectArchived,
} from '@/domains/project/hooks'
import {
    useProjectCan,
    useProjectRole,
} from '@/lib/access/project-permissions'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardProjects } from '@/routes'

import { Rows, SectionHead } from './rows'

const describe = (error: unknown): string =>
    isDefinedORPCError(error)
        ? getErrorMessage(error)
        : UNKNOWN_ORPC_ERROR_MESSAGE

/**
 * Danger — archive (reversible) and delete (typed name).
 *
 * Delete is the owner's alone on the API (`assertCanDelete`), so the dialog is
 * blocked with that reason rather than refused after the click. The blast radius
 * comes from the project's own `_count`, never from a loaded window.
 */
export function DangerSection({
    projectId,
    project,
}: {
    projectId: string
    project: {
        name: string
        _count: { services: number; environments: number; members: number }
    }
}) {
    const router = useRouter()
    const archive = useSetProjectArchived()
    const remove = useDeleteProject()
    const canArchive = useProjectCan(projectId, 'project:write')
    const isOwner = useProjectRole(projectId) === 'owner'

    // `archivedAt` is not on the project read yet, so the surface knows the state
    // only after it wrote it. A reload re-offers Archive; the API is idempotent.
    const [archivedHere, setArchivedHere] = useState(false)
    const [confirmingDelete, setConfirmingDelete] = useState(false)

    async function setArchived(archived: boolean) {
        try {
            await archive.mutateAsync({
                id: projectId,
                archivedAt: archived ? new Date().toISOString() : null,
            })
            setArchivedHere(archived)
            if (archived) {
                toast.success('Project archived', {
                    description:
                        'It is hidden from the projects list. Restore it here or from the Archived filter.',
                })
            } else {
                toast.success('Project restored')
            }
        } catch (error) {
            toast.error(
                archived
                    ? 'Could not archive the project'
                    : 'Could not restore the project',
                { description: describe(error) }
            )
        }
    }

    const services = project._count.services
    const environments = project._count.environments

    return (
        <section aria-labelledby="settings-danger" className="space-y-6">
            <SectionHead
                id="settings-danger"
                title="Danger"
                description="Both actions change who can reach this project. Archive is reversible; delete is not."
            />

            <Rows>
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-4">
                    <div className="min-w-0 space-y-1">
                        <p className="text-sm font-medium">
                            {archivedHere ? 'Restore project' : 'Archive project'}
                        </p>
                        <p className="text-muted-foreground text-sm">
                            {archivedHere
                                ? 'Put the project back in the projects list. Its services only run when deployed again.'
                                : 'Hide the project from the projects list. Its services, environments and deployments are kept.'}
                        </p>
                        {canArchive ? null : (
                            <p className="text-muted-foreground text-sm">
                                Archiving needs the <code>project:write</code>{' '}
                                capability.
                            </p>
                        )}
                    </div>
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={!canArchive || archive.isPending}
                        onClick={() => {
                            void setArchived(!archivedHere)
                        }}
                    >
                        {archive.isPending
                            ? 'Working…'
                            : archivedHere
                              ? 'Restore project'
                              : 'Archive project'}
                    </Button>
                </div>

                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-4">
                    <div className="min-w-0 space-y-1">
                        <p className="text-sm font-medium">Delete project</p>
                        <p className="text-muted-foreground text-sm">
                            Deletes {project.name}, its{' '}
                            {services === 1
                                ? '1 service'
                                : `${String(services)} services`}{' '}
                            and{' '}
                            {environments === 1
                                ? '1 environment'
                                : `${String(environments)} environments`}
                            . Deployment history goes with it. This cannot be
                            undone.
                        </p>
                        {isOwner ? null : (
                            <p className="text-muted-foreground text-sm">
                                Only the project owner can delete it.
                            </p>
                        )}
                    </div>
                    <Button
                        variant="destructive"
                        size="sm"
                        disabled={!isOwner}
                        onClick={() => {
                            setConfirmingDelete(true)
                        }}
                    >
                        Delete project
                    </Button>
                </div>
            </Rows>

            {confirmingDelete ? (
                <ConfirmDestructive
                    level="typed"
                    typedValue={project.name}
                    open
                    onOpenChange={(open) => {
                        if (!open) setConfirmingDelete(false)
                    }}
                    title="Delete project"
                    objectName={project.name}
                    consequence={`deletes the project with its ${String(services)} service${services === 1 ? '' : 's'} and ${String(environments)} environment${environments === 1 ? '' : 's'}. This cannot be undone.`}
                    confirmLabel={`Delete ${project.name}`}
                    pending={remove.isPending}
                    blockedReason={
                        isOwner
                            ? null
                            : 'Only the project owner can delete this project.'
                    }
                    onConfirm={async () => {
                        await remove.mutateAsync({ params: { id: projectId } })
                        router.push(AuthDashboardProjects())
                    }}
                />
            ) : null}
        </section>
    )
}
