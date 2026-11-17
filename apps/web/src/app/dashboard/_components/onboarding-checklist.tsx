'use client'

import { Check, Circle } from 'lucide-react'
import * as React from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { useDeploymentList } from '@/domains/deployment/hooks'
import { useGitHubApps } from '@/domains/github-apps/hooks'
import { useProjectList } from '@/domains/project/hooks'
import { useIngress } from '@/domains/reachability/hooks'
import { cn } from '@/lib/utils'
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

import { Panel } from './panel'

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
        <Panel>
            <div className="border-border/50 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2.5">
                <div className="min-w-0">
                    <h2 className="font-display text-sm font-semibold">
                        Finish setting up
                    </h2>
                    <p className="text-muted-foreground text-xs">
                        {String(done)} of {String(steps.length)} done — steps
                        tick from real resources, not from clicks.
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    <div
                        className="hidden items-center gap-1 sm:flex"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={steps.length}
                        aria-valuenow={done}
                        aria-label="Setup progress"
                    >
                        {steps.map((step) => (
                            <span
                                key={step.id}
                                className={cn(
                                    'h-1 w-6 rounded-full transition-colors',
                                    step.done ? 'bg-primary' : 'bg-muted'
                                )}
                            />
                        ))}
                    </div>
                    <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={dismiss}
                    >
                        Dismiss
                    </Button>
                </div>
            </div>
            <ol className="divide-border/40 divide-y">
                {steps.map((step) => (
                    <li
                        key={step.id}
                        className="flex items-start gap-3 px-4 py-2.5"
                    >
                        {step.done ? (
                            <Check className="text-status-live mt-0.5 size-4 shrink-0" />
                        ) : (
                            <Circle className="text-muted-foreground/60 mt-0.5 size-4 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                            <p
                                className={cn(
                                    'text-sm',
                                    step.done
                                        ? 'text-muted-foreground line-through'
                                        : 'font-medium'
                                )}
                            >
                                {step.title}
                            </p>
                            <p className="text-muted-foreground text-xs">
                                {step.description}
                            </p>
                        </div>
                        <div className="shrink-0 self-center">
                            <StepLink step={step} />
                        </div>
                    </li>
                ))}
            </ol>
        </Panel>
    )
}
