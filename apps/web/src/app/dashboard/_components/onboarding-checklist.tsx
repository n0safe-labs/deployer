'use client'

import { Check, Circle } from 'lucide-react'
import * as React from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { useDeploymentList } from '@/domains/deployment/hooks'
import { useGitHubApps } from '@/domains/github-apps/hooks'
import { useProjectList } from '@/domains/project/hooks'
import { useIngress } from '@/domains/reachability/hooks'
import {
    AuthDashboardAdminProvidersCodeGithub,
    AuthDashboardNetworkDomains,
    AuthDashboardProjects,
} from '@/routes'

import {
    ONBOARDING_DISMISSED_KEY,
    deriveOnboardingSteps,
    onboardingComplete,
    type OnboardingStep,
} from '../_utils/onboarding'

const ONBOARDING_EVENT = 'onboarding-checklist-dismissed'

function readDismissed(): boolean {
    try {
        return window.localStorage.getItem(ONBOARDING_DISMISSED_KEY) === '1'
    } catch {
        return false
    }
}

/** Re-render when this tab or another one changes the dismissal flag. */
function subscribeDismissed(onChange: () => void): () => void {
    window.addEventListener('storage', onChange)
    window.addEventListener(ONBOARDING_EVENT, onChange)
    return () => {
        window.removeEventListener('storage', onChange)
        window.removeEventListener(ONBOARDING_EVENT, onChange)
    }
}

function StepLink({ step }: { step: OnboardingStep }) {
    if (step.done) return null
    if (step.id === 'git') {
        return (
            <AuthDashboardAdminProvidersCodeGithub.Link className="text-primary text-xs font-medium hover:underline">
                Connect GitHub
            </AuthDashboardAdminProvidersCodeGithub.Link>
        )
    }
    if (step.id === 'domain') {
        return (
            <AuthDashboardNetworkDomains.Link className="text-primary text-xs font-medium hover:underline">
                Open domains
            </AuthDashboardNetworkDomains.Link>
        )
    }
    return (
        <AuthDashboardProjects.Link className="text-primary text-xs font-medium hover:underline">
            {step.id === 'deploy' ? 'Open projects' : 'New project'}
        </AuthDashboardProjects.Link>
    )
}

/**
 * Onboarding checklist (WEB-028).
 *
 * Every step is computed from a query the command center already makes (plus the
 * GitHub provider list), so nothing is stored except the dismissal. It renders
 * once per install until dismissed, and disappears on its own once all four
 * steps are true.
 */
export function OnboardingChecklist() {
    const dismissed = React.useSyncExternalStore(
        subscribeDismissed,
        readDismissed,
        () => false
    )

    const github = useGitHubApps()
    const projects = useProjectList({ query: { limit: 100, offset: 0 } })
    const ingress = useIngress()
    const deployments = useDeploymentList({
        query: { limit: 50, offset: 0 },
    })

    const loading =
        github.isLoading ||
        projects.isLoading ||
        ingress.isLoading ||
        deployments.isLoading
    if (loading || dismissed) return null

    const steps = deriveOnboardingSteps({
        gitConnected: (github.data?.apps ?? []).length > 0,
        projectCount: projects.data?.data.length ?? 0,
        publicLaneConfigured: Boolean(ingress.data?.lanes.public),
        deploymentCount: deployments.data?.data.length ?? 0,
    })
    if (onboardingComplete(steps)) return null

    const done = steps.filter((step) => step.done).length

    const dismiss = () => {
        try {
            window.localStorage.setItem(ONBOARDING_DISMISSED_KEY, '1')
        } catch {
            /* storage unavailable: the checklist may show again */
        }
        window.dispatchEvent(new Event(ONBOARDING_EVENT))
    }

    return (
        <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                <div>
                    <CardTitle>Finish setting up</CardTitle>
                    <CardDescription>
                        {String(done)} of {String(steps.length)} done. Steps tick
                        from real resources, not from clicks.
                    </CardDescription>
                </div>
                <Button size="sm" variant="ghost" onClick={dismiss}>
                    Dismiss
                </Button>
            </CardHeader>
            <CardContent>
                <ol className="space-y-2">
                    {steps.map((step) => (
                        <li
                            key={step.id}
                            className="flex items-start gap-2 text-sm"
                        >
                            {step.done ? (
                                <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                            ) : (
                                <Circle className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                            )}
                            <div className="min-w-0 space-y-0.5">
                                <p
                                    className={
                                        step.done
                                            ? 'text-muted-foreground line-through'
                                            : 'font-medium'
                                    }
                                >
                                    {step.title}
                                </p>
                                <p className="text-muted-foreground text-xs">
                                    {step.description}
                                </p>
                                <StepLink step={step} />
                            </div>
                        </li>
                    ))}
                </ol>
            </CardContent>
        </Card>
    )
}
