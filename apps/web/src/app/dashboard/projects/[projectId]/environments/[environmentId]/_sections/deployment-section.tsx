'use client'

import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import type { Deployment } from '@deployer/contracts-entities'

import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import { useUpdateProjectEnvironment } from '@/domains/project/hooks'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardDeployments } from '@/routes'

import { EditorSection } from '../_components/section'

import type { ProjectEnvironment } from '../../_utils/environments-model'


/**
 * Deployment: the two switches that change what a deploy does here (approval,
 * pause) and the last run recorded under this environment's name.
 *
 * There is no environment-level "deploy" verb in the contracts — deploys are
 * per service — so this section links to the filtered run ledger instead of
 * offering a button the API cannot serve.
 */
export function DeploymentSection({
    projectId,
    environment,
    lastDeploy,
    canWrite,
}: {
    projectId: string
    environment: ProjectEnvironment
    lastDeploy: Deployment | null
    canWrite: boolean
}) {
    const update = useUpdateProjectEnvironment()

    const write = (
        body: { requireApproval: boolean } | { isActive: boolean },
        success: string,
        description: string
    ) => {
        void update
            .mutateAsync({
                params: { id: projectId, environmentId: environment.id },
                body,
            })
            .then(() => {
                toast.success(success, { description })
            })
            .catch((err: unknown) => {
                toast.error('Could not update the environment', {
                    description: isDefinedORPCError(err)
                        ? getErrorMessage(err)
                        : UNKNOWN_ORPC_ERROR_MESSAGE,
                })
            })
    }

    return (
        <EditorSection
            id="deployment"
            title="Deployment"
            description="What a deploy into this environment requires, and whether it is allowed at all."
        >
            <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                    <p className="text-sm font-medium">Requires approval</p>
                    <p className="text-muted-foreground max-w-prose text-sm">
                        When on, a deploy here waits for a
                        <code className="font-mono"> deployment:create</code>{' '}
                        approval before anything is queued — for every service,
                        whatever this environment is called.
                    </p>
                </div>
                <Switch
                    checked={environment.requireApproval}
                    disabled={!canWrite || update.isPending}
                    aria-label="Requires approval before deploying"
                    onCheckedChange={(checked) => {
                        write(
                            { requireApproval: checked },
                            checked
                                ? 'Approvals now required'
                                : 'Approvals no longer required',
                            checked
                                ? `Every deploy to ${environment.name} waits for an approval.`
                                : `Deploys to ${environment.name} run as soon as they are requested.`
                        )
                    }}
                />
            </div>

            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                    <p className="text-sm font-medium">
                        {environment.isActive
                            ? 'Deployments allowed'
                            : 'Deployments paused'}
                    </p>
                    <p className="text-muted-foreground max-w-prose text-sm">
                        {environment.isActive
                            ? 'Pausing stops new deploys here. Running services keep running.'
                            : 'Resume to allow new deploys. Running services keep running either way.'}
                    </p>
                </div>
                {canWrite ? (
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={update.isPending}
                        onClick={() => {
                            write(
                                { isActive: !environment.isActive },
                                environment.isActive
                                    ? 'Environment paused'
                                    : 'Environment resumed',
                                environment.isActive
                                    ? `No new deploys to ${environment.name}.`
                                    : `New deploys to ${environment.name} are allowed again.`
                            )
                        }}
                    >
                        {environment.isActive ? 'Pause deployments' : 'Resume'}
                    </Button>
                ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-1">
                    <p className="text-sm font-medium">Last deploy</p>
                    <p className="text-muted-foreground text-sm">
                        {lastDeploy ? (
                            <span className="flex flex-wrap items-center gap-1.5">
                                <Time iso={lastDeploy.createdAt} />
                                <span aria-hidden>·</span>
                                <Status
                                    model="deployment"
                                    value={lastDeploy.status}
                                    form="inline"
                                    size="sm"
                                />
                            </span>
                        ) : (
                            '— (never) No deployment was recorded under this name.'
                        )}
                    </p>
                </div>
                <AuthDashboardDeployments.Link
                    search={{
                        project: projectId,
                        environment: environment.name,
                    }}
                    className="text-sm underline-offset-4 hover:underline"
                >
                    Deployment history
                </AuthDashboardDeployments.Link>
            </div>
        </EditorSection>
    )
}
