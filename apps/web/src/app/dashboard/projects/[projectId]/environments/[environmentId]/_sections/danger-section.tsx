'use client'

import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import {
    useDeleteProjectEnvironment,
    useProjectServiceEnvironmentLinks,
} from '@/domains/project/hooks'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'

import { DeleteEnvironmentDialog } from '../../_components/delete-environment-dialog'
import { useEnvironmentVariables } from '../../_hooks/use-environment-variables'
import { EditorSection } from '../_components/section'

import type { ProjectEnvironment } from '../../_utils/environments-model'

/**
 * Danger: deleting the environment, naming the links and variables that go with
 * it. The typed confirm is the contract for an act that removes rows another
 * team may depend on.
 */
export function DangerSection({
    projectId,
    environment,
    canDelete,
    onDeleted,
}: {
    projectId: string
    environment: ProjectEnvironment
    canDelete: boolean
    onDeleted: () => void
}) {
    const remove = useDeleteProjectEnvironment()
    const linksQuery = useProjectServiceEnvironmentLinks(projectId)
    const variablesQuery = useEnvironmentVariables(
        projectId,
        environment.id
    )
    const [open, setOpen] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const linksCount = (linksQuery.data?.links ?? []).filter(
        (link) => link.environmentId === environment.id
    ).length
    const variablesCount = variablesQuery.data?.variables.length ?? 0

    return (
        <EditorSection
            id="danger"
            title="Danger"
            description="Removing this environment removes the rows that only make sense inside it. Deployments already recorded keep their history."
        >
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted-foreground max-w-prose text-sm">
                    {String(linksCount)} service link
                    {linksCount === 1 ? '' : 's'} and{' '}
                    {variablesQuery.data
                        ? `${String(variablesCount)} variable${variablesCount === 1 ? '' : 's'}`
                        : 'its variables'}{' '}
                    belong to this environment.
                </p>
                <Button
                    variant="destructive"
                    size="sm"
                    disabled={!canDelete}
                    title={
                        canDelete
                            ? undefined
                            : 'Deleting an environment needs the project:delete capability'
                    }
                    onClick={() => {
                        setOpen(true)
                    }}
                >
                    Delete environment
                </Button>
            </div>

            {open ? (
                <DeleteEnvironmentDialog
                    environment={environment}
                    linksCount={linksCount}
                    variablesCount={
                        variablesQuery.data
                            ? variablesQuery.data.variables.length
                            : null
                    }
                    pending={remove.isPending}
                    error={error}
                    onClose={() => {
                        setOpen(false)
                        setError(null)
                    }}
                    onConfirm={async () => {
                        setError(null)
                        await remove
                            .mutateAsync({
                                params: {
                                    id: projectId,
                                    environmentId: environment.id,
                                },
                            })
                            .then(() => {
                                toast.success('Environment deleted', {
                                    description: environment.name,
                                })
                                onDeleted()
                            })
                            .catch((err: unknown) => {
                                setError(
                                    isDefinedORPCError(err)
                                        ? getErrorMessage(err)
                                        : UNKNOWN_ORPC_ERROR_MESSAGE
                                )
                                throw err
                            })
                    }}
                />
            ) : null}
        </EditorSection>
    )
}
