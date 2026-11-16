/**
 * Onboarding checklist evidence (WEB-028).
 *
 * Derived, never stored: every step is a fact the dashboard can already read,
 * so a step ticks by itself the moment the underlying resource exists. The only
 * persisted bit is the operator's dismissal.
 */
export interface OnboardingSignals {
    /** A GitHub/GitLab provider installation or PAT exists. */
    gitConnected: boolean
    projectCount: number
    /** An ingress public lane is configured (the "domain" step's evidence). */
    publicLaneConfigured: boolean
    deploymentCount: number
}

export interface OnboardingStep {
    id: 'git' | 'project' | 'domain' | 'deploy'
    title: string
    description: string
    done: boolean
}

export const ONBOARDING_DISMISSED_KEY = 'onboarding-checklist-dismissed'

export function deriveOnboardingSteps(
    signals: OnboardingSignals
): OnboardingStep[] {
    return [
        {
            id: 'git',
            title: 'Connect a Git host',
            description: signals.gitConnected
                ? 'A Git provider is connected; services can deploy from a repository.'
                : 'Connect GitHub or GitLab. No provider? Paste a public repo URL when creating a service — it needs a public address, set one in Network.',
            done: signals.gitConnected,
        },
        {
            id: 'project',
            title: 'Create a project',
            description:
                'A project groups the services, environments and domains of one app.',
            done: signals.projectCount > 0,
        },
        {
            id: 'domain',
            title: 'Configure a public lane',
            description:
                'A public ingress lane gives deployed services a reachable hostname. Custom domains can be added per project afterwards.',
            done: signals.publicLaneConfigured,
        },
        {
            id: 'deploy',
            title: 'Deploy your first service',
            description:
                'Create a service in the project and deploy it; this step ticks when the first run exists.',
            done: signals.deploymentCount > 0,
        },
    ]
}

export function onboardingComplete(steps: readonly OnboardingStep[]): boolean {
    return steps.every((step) => step.done)
}
