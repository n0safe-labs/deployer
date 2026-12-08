'use client'

import { useParams } from 'next/navigation'

import {
    EmptyState,
    Missing,
    PageFrame,
    PageHeader,
    ReadError,
    SkeletonCard,
} from '@deployer/ui/dashboard'

import {
    GithubAppIntegration,
    GitlabIntegration,
} from '@/domains/integrations/components/integration-overview'
import { useGitProviders } from '@/domains/integrations/hooks'
import { AppLink } from '@/lib/app-link'
import { isNotFound } from '@/lib/orpc'

/**
 * One git integration, in full: what it is, which accounts and repositories it reaches, and what
 * it can and cannot do. Reached from the name in the Git providers table.
 */
export default function GitIntegrationPage() {
    const params = useParams<{ id: string }>()
    const id = typeof params.id === 'string' ? params.id : ''
    const query = useGitProviders()
    const apps = query.data?.githubApps ?? []
    const accounts = query.data?.gitlabAccounts ?? []
    const app = apps.find((entry) => entry.id === id)
    const account = accounts.find((entry) => entry.id === id)

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader title="Integration" />
                <SkeletonCard lines={8} />
            </PageFrame>
        )
    }

    if (query.isError && query.data === undefined) {
        return (
            <PageFrame>
                <PageHeader title="Integration" />
                {isNotFound(query.error) ? (
                    <Missing
                        what="integration with this id"
                        hint="It was deleted, or the link is from before it existed."
                        action={{
                            label: 'Back to Git providers',
                            href: '/settings/integrations',
                        }}
                    />
                ) : (
                    <ReadError
                        what="this integration"
                        onRetry={() => void query.refetch()}
                    />
                )}
            </PageFrame>
        )
    }

    if (app === undefined && account === undefined) {
        return (
            <PageFrame>
                <PageHeader title="Integration" />
                <EmptyState
                    title="Nothing at this address"
                    hint="This integration was deleted, or the link is old."
                    action={
                        <AppLink
                            href="/settings/integrations"
                            className="underline underline-offset-2"
                        >
                            Back to Git providers
                        </AppLink>
                    }
                />
            </PageFrame>
        )
    }

    return (
        <PageFrame>
            <PageHeader
                title={app?.name ?? account?.name ?? 'Integration'}
                description={
                    app === undefined
                        ? 'A GitLab account the platform reads repositories with.'
                        : app.kind === 'app'
                          ? 'A GitHub App: repositories, branches and the events it receives.'
                          : 'A GitHub access token: the repositories it can read.'
                }
            />
            {app === undefined ? (
                account === undefined ? null : (
                    <GitlabIntegration account={account} />
                )
            ) : (
                <GithubAppIntegration app={app} />
            )}
        </PageFrame>
    )
}
