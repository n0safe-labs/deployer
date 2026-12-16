'use client'

import { Button, Panel, StatusMark } from '@deployer/ui/dashboard'

import { useGitProviders } from '@/domains/integrations/hooks'
import { useProjectGroups } from '@/domains/tree/hooks/use-project-groups'
import { AppLink } from '@/lib/nav/app-link'
import { Groups, SettingsIntegrations } from '@/routes'

type Known = boolean | null

interface Step {
    id: string
    title: string
    hint: string
    /** True, false, or null when the source did not answer (never ticked on a guess). */
    done: Known
    action:
        | { label: string; href: string }
        | { label: string; onSelect: () => void }
}

/**
 * First-run guidance that reads real state: a git provider connected, a project created, a
 * release shipped. Each step is ticked from what the platform reports; a step whose source did
 * not answer says "Not checked" instead of guessing. Hides itself once every step is done.
 */
export function SetupChecklist({
    releasesTotal,
    onStartRelease,
}: {
    /** Every release ever started, or null when the Board could not read releases. */
    releasesTotal: number | null
    onStartRelease: () => void
}) {
    const providers = useGitProviders()
    const projects = useProjectGroups()

    if (providers.isPending || !projects.ready) return null

    const providerData = providers.data
    const providerCount =
        providerData === undefined
            ? 0
            : providerData.githubApps.length +
              providerData.gitlabAccounts.length +
              providerData.giteaAccounts.length +
              providerData.bitbucketAccounts.length
    const providerUnread =
        providerData === undefined ||
        (providerCount === 0 && providerData.notChecked.length > 0)
    const projectTotal = projects.items.length

    const steps: Step[] = [
        {
            id: 'provider',
            title: 'Connect a git provider',
            hint: 'So services can build from a repository. Skip it if you only deploy container images.',
            done: providerUnread
                ? providerCount > 0
                    ? true
                    : null
                : providerCount > 0,
            action: {
                label: 'Open integrations',
                href: SettingsIntegrations(),
            },
        },
        {
            id: 'project',
            title: 'Create a group',
            hint: 'A group holds the services you ship together and their environments.',
            done: projectTotal > 0,
            action: { label: 'Open groups', href: Groups() },
        },
        {
            id: 'release',
            title: 'Ship a service',
            hint: 'Its deployment appears on this board while it builds and rolls out.',
            done: releasesTotal === null ? null : releasesTotal > 0,
            action: { label: 'New deployment', onSelect: onStartRelease },
        },
    ]

    if (steps.every((step) => step.done === true)) return null

    const finished = steps.filter((step) => step.done === true).length
    const next = steps.find((step) => step.done !== true)

    return (
        <Panel
            title="Get started"
            meta={`${String(finished)} of ${String(steps.length)} done`}
        >
            <ol className="divide-border divide-y">
                {steps.map((step, index) => {
                    const isNext = step === next
                    return (
                        <li
                            key={step.id}
                            className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-4"
                        >
                            <div className="min-w-0 flex-1 space-y-1">
                                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span
                                        className={
                                            step.done === true
                                                ? 'text-muted-foreground font-medium'
                                                : 'font-medium'
                                        }
                                    >
                                        {`${String(index + 1)}. ${step.title}`}
                                    </span>
                                    <StatusMark
                                        tone={
                                            step.done === true ? 'live' : 'idle'
                                        }
                                        word={
                                            step.done === true
                                                ? 'Done'
                                                : step.done === null
                                                  ? 'Not checked'
                                                  : 'To do'
                                        }
                                    />
                                </p>
                                <p className="text-muted-foreground text-sm">
                                    {step.hint}
                                </p>
                            </div>
                            {step.done === true ? null : 'href' in
                              step.action ? (
                                <Button
                                    asChild
                                    variant={isNext ? 'primary' : 'secondary'}
                                    size="sm"
                                >
                                    <AppLink href={step.action.href}>
                                        {step.action.label}
                                    </AppLink>
                                </Button>
                            ) : (
                                <Button
                                    variant={isNext ? 'primary' : 'secondary'}
                                    size="sm"
                                    onClick={step.action.onSelect}
                                >
                                    {step.action.label}
                                </Button>
                            )}
                        </li>
                    )
                })}
            </ol>
        </Panel>
    )
}
