'use client'

import { AlertTriangle, RotateCcw, ScrollText } from 'lucide-react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { AuthDashboardProjectsProjectIdDeployments } from '@/routes'

import {
    STUCK_COPY,
    type StuckAfterSuccessState,
} from '../../../../../_utils/stuck-after-success'

/**
 * WEB-044: the run is `success` but the route has nothing to serve it. Shows the
 * evidence the console has, the next actions, and what is NOT reported (no
 * route probe exists), so the panel is a diagnosis, not a claim of a 502.
 */
export function DeploymentStuckPanel({
    state,
    projectId,
    environment,
}: {
    state: StuckAfterSuccessState
    projectId: string
    environment: string
}) {
    if (!state.stuck) return null
    const cause = STUCK_COPY[state.reason as keyof typeof STUCK_COPY]

    return (
        <Alert className="border-status-pending/50 bg-status-pending/5">
            <AlertTriangle className="text-status-pending size-4" />
            <AlertTitle>Stuck after success</AlertTitle>
            <AlertDescription>
                <p>{cause}</p>
                <p className="mt-1">
                    Nothing here is an HTTP probe: this page reads the
                    deployment record and the containers listed for{' '}
                    {environment}.
                </p>

                <ul className="mt-2 list-disc space-y-0.5 pl-4">
                    {state.evidence.map((fact) => (
                        <li key={fact}>{fact}</li>
                    ))}
                </ul>

                <details className="mt-2">
                    <summary className="cursor-pointer font-medium">
                        What this page cannot see
                    </summary>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {state.notReported.map((fact) => (
                            <li key={fact}>{fact}</li>
                        ))}
                    </ul>
                </details>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button asChild variant="outline" size="sm">
                        <a href="#deployment-logs">
                            <ScrollText className="size-3.5" />
                            Open this run’s logs
                        </a>
                    </Button>
                    <Button asChild variant="outline" size="sm">
                        <AuthDashboardProjectsProjectIdDeployments.Link
                            projectId={projectId}
                        >
                            <RotateCcw className="size-3.5" />
                            Roll back
                        </AuthDashboardProjectsProjectIdDeployments.Link>
                    </Button>
                    <span className="text-xs">
                        Rollback picks the newest earlier successful run of this
                        service on the project’s deployments page.
                    </span>
                </div>
            </AlertDescription>
        </Alert>
    )
}
