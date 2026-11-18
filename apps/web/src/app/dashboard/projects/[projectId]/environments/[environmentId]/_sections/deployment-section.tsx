'use client'

import { toast } from 'sonner'


import type { Deployment } from '@deployer/contracts-entities'

import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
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
    return (
        <EditorSection
            id="deployment"
            title="Deployment"
            description="What a deploy into this environment requires, and whether it is allowed at all."
        >
            <div className="border-border/60 space-y-1 border-b pb-3">
                <p className="text-sm font-medium">
                    Approvals and pausing
                </p>
                <p className="text-muted-foreground max-w-prose text-sm">
                    {environment.isActive
                        ? 'Deployments are allowed.'
                        : 'Deployments are paused; running services keep running.'}{' '}
                    {environment.requireApproval
                        ? 'A deploy here waits for an approval before anything is queued.'
                        : 'A deploy here starts as soon as it is requested.'}{' '}
                    This API has no write for either switch yet, so they are
                    read-only here.
                </p>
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
