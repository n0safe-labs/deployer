'use client'

import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { PageSkeleton, StatusBadge } from '@/components/dashboard'
import {
    useProject,
    useProjectEnvironment,
    useProjectEnvironments,
    useUpdateProjectEnvironment,
} from '@/domains/project/hooks'
import { getErrorMessage, isDefinedORPCError } from '@/lib/orpc/typed-errors'
import {
    AuthDashboardProjectsProjectIdEnvironments,
    AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { PromoteEnvironmentDialog } from '../../../_components/environments/PromoteEnvironmentDialog'
import type { ProjectEnvironment } from '../../../_components/environments/types'
import { IdChip } from '../../../_components/workload/CopyButton'
import { RelativeTime } from '../../../_components/workload/RelativeTime'
import { InlineError } from '../../../_components/workload/WorkloadStates'

function Fact({
    label,
    children,
}: {
    label: string
    children: React.ReactNode
}) {
    return (
        <div>
            <dt className="mb-1 text-sm font-medium">{label}</dt>
            <dd className="text-muted-foreground text-sm">{children}</dd>
        </div>
    )
}

/** One environment: identity and rules (edited on the Environments page) plus pause/resume. */
export function DashboardProjectEnvironmentView() {
    const { projectId, environmentId } = useParams(
        AuthDashboardProjectsProjectIdEnvironmentsEnvironmentId
    )

    const projectQuery = useProject(projectId)
    const envQuery = useProjectEnvironment(projectId, environmentId)
    const envsQuery = useProjectEnvironments(projectId)
    const env = envQuery.data
    const updateEnvironment = useUpdateProjectEnvironment()
    const [promoteOpen, setPromoteOpen] = useState(false)

    const promoteTargets = (envsQuery.data?.environments ?? []).filter(
        (candidate) => candidate.id !== env?.id
    )

    const toggleActive = async (isActive: boolean) => {
        if (!env) return
        try {
            await updateEnvironment.mutateAsync({
                params: { id: projectId, environmentId: env.id },
                body: { isActive },
            })
            toast.success(
                isActive ? 'Environment resumed' : 'Environment paused',
                {
                    description: isActive
                        ? 'Deployments to this environment are allowed again.'
                        : 'Deploys stop; running services keep running.',
                }
            )
        } catch (err) {
            toast.error(
                isActive
                    ? 'Failed to resume environment'
                    : 'Failed to pause environment',
                {
                    description: isDefinedORPCError(err)
                        ? getErrorMessage(err)
                        : 'Unknown error',
                }
            )
        }
    }

    const promoteTo = async (target: ProjectEnvironment) => {
        if (!env) return
        try {
            await updateEnvironment.mutateAsync({
                params: { id: projectId, environmentId: target.id },
                body: { rules: env.rules },
            })
            toast.success(`Rules promoted to ${target.name}`, {
                description: `Copied from ${env.name}. Nothing was deployed.`,
            })
            setPromoteOpen(false)
        } catch (err) {
            toast.error('Failed to promote rules', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : 'Unknown error',
            })
        }
    }

    if (projectQuery.isLoading || envQuery.isLoading)
        return (
            <PageSkeleton
                blocks={2}
                withStrip={false}
                label="Loading environment"
            />
        )

    const error = projectQuery.error ?? envQuery.error
    if (error) {
        return (
            <InlineError
                title="Could not load the environment"
                error={error}
                onRetry={() => {
                    void projectQuery.refetch()
                    void envQuery.refetch()
                }}
                action={
                    <AuthDashboardProjectsProjectIdEnvironments.Link
                        projectId={projectId}
                    >
                        <Button variant="outline" size="sm">
                            Back to environments
                        </Button>
                    </AuthDashboardProjectsProjectIdEnvironments.Link>
                }
            />
        )
    }
    if (!env) {
        return (
            <InlineError
                title="Environment not found"
                error={
                    new Error('This environment does not exist or was deleted.')
                }
            />
        )
    }

    return (
        <div className="space-y-6">
            <AuthDashboardProjectsProjectIdEnvironments.Link
                projectId={projectId}
            >
                <Button variant="ghost" size="sm">
                    <ArrowLeft className="mr-2 size-4" />
                    Back to environments
                </Button>
            </AuthDashboardProjectsProjectIdEnvironments.Link>

            <Card>
                <CardHeader>
                    <div className="flex flex-wrap items-center gap-3">
                        <CardTitle>Environment: {env.name}</CardTitle>
                        <Badge variant="outline">{env.kind}</Badge>
                        <StatusBadge status={env.status} />
                    </div>
                    <CardDescription>
                        {env.description ?? 'No description.'} Identity and rules
                        are edited on{' '}
                        <AuthDashboardProjectsProjectIdEnvironments.Link
                            projectId={projectId}
                            className="underline underline-offset-2"
                        >
                            the project Environments page
                        </AuthDashboardProjectsProjectIdEnvironments.Link>
                        ; pause and resume work here.
                    </CardDescription>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        <AuthDashboardProjectsProjectIdEnvironments.Link
                            projectId={projectId}
                        >
                            <Button variant="outline" size="sm">
                                Edit in Environments
                            </Button>
                        </AuthDashboardProjectsProjectIdEnvironments.Link>
                        <Button
                            size="sm"
                            variant={env.isActive ? 'outline' : 'default'}
                            disabled={updateEnvironment.isPending}
                            onClick={() => {
                                void toggleActive(!env.isActive)
                            }}
                        >
                            {env.isActive ? 'Pause deployments' : 'Resume'}
                        </Button>
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={
                                envsQuery.isLoading ||
                                promoteTargets.length === 0 ||
                                updateEnvironment.isPending
                            }
                            title={
                                promoteTargets.length === 0
                                    ? 'Add another environment to promote these rules into'
                                    : 'Copy these rules onto another environment, with a dry-run diff first'
                            }
                            onClick={() => {
                                setPromoteOpen(true)
                            }}
                        >
                            Promote to…
                        </Button>
                    </div>
                    <p className="text-muted-foreground text-sm">
                        {env.isActive
                            ? 'Pausing stops new deploys; running services keep running.'
                            : 'Deployments are paused here. Running services keep running; resume to deploy again.'}
                    </p>
                </CardHeader>
                <CardContent>
                    <dl className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <Fact label="Environment ID">
                            <IdChip
                                id={env.id}
                                label="Copy environment ID"
                                chars={36}
                            />
                        </Fact>
                        <Fact label="Project">
                            {projectQuery.data?.name ?? '—'}
                        </Fact>
                        <Fact label="Slug">
                            <code className="font-mono">{env.slug}</code>
                        </Fact>
                        <Fact label="Legacy type">
                            {env.type ?? 'custom (none)'}
                        </Fact>
                        <Fact label="Active">
                            {env.isActive
                                ? 'Yes'
                                : 'No — deployments to it are paused'}
                        </Fact>
                        <Fact label="Last updated">
                            <RelativeTime value={env.updatedAt} />
                        </Fact>
                    </dl>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Rules</CardTitle>
                    <CardDescription>
                        How deployments behave in this environment.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <dl className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <Fact label="Auto-deploy">
                            {env.rules.autoDeployEnabled
                                ? 'Enabled'
                                : 'Disabled'}
                        </Fact>
                        <Fact label="Strategy">
                            {env.rules.deploymentStrategy}
                        </Fact>
                        <Fact label="Health gate">{env.rules.healthGate}</Fact>
                        <Fact label="Startup mode">
                            {env.rules.startupMode}
                        </Fact>
                        <Fact label="Replicas">
                            {String(env.rules.replicas.min)} –{' '}
                            {String(env.rules.replicas.max)}
                        </Fact>
                        <Fact label="Max error rate / latency">
                            {String(
                                env.rules.trafficPolicy.maxErrorRatePercent
                            )}
                            % / {String(env.rules.trafficPolicy.maxLatencyMs)}{' '}
                            ms
                        </Fact>
                    </dl>
                </CardContent>
            </Card>

            {promoteOpen ? (
                <PromoteEnvironmentDialog
                    source={env}
                    targets={promoteTargets}
                    pending={updateEnvironment.isPending}
                    onSubmit={promoteTo}
                    onClose={() => {
                        setPromoteOpen(false)
                    }}
                />
            ) : null}
        </div>
    )
}
