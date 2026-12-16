'use client'

import { useParams } from 'next/navigation'

import type { IntegrationGitProviderDetail } from '@deployer/bff-contracts'
import {
    InlineAlert,
    Missing,
    NotChecked,
    PageFrame,
    PageHeader,
    ReadError,
    SkeletonCard,
} from '@deployer/ui/dashboard'

import {
    BitbucketIntegration,
    GiteaIntegration,
    GithubAppIntegration,
    GitlabIntegration,
} from '@/domains/integrations/components/integration-overview'
import { useGitProvider } from '@/domains/integrations/hooks'
import { isAccessDenied } from '@/domains/integrations/model'
import { AppLink } from '@/lib/nav/app-link'
import { isNotFound } from '@/lib/errors/http-errors'
import { SettingsIntegrations } from '@/routes'

const SOURCE_LABEL = {
    github: 'GitHub',
    gitlab: 'GitLab',
    gitea: 'Gitea',
    bitbucket: 'Bitbucket',
} as const

function BackLink() {
    return (
        <AppLink
            href={SettingsIntegrations()}
            className="underline underline-offset-2"
        >
            Back to Git providers
        </AppLink>
    )
}

/**
 * One git integration, in full: what it is, which accounts and repositories it reaches, and what
 * it can and cannot do.
 *
 * The id is resolved by its own read, so an unknown one is a real 404 instead
 * of a soft-empty 200 found by scanning the list. A source that did not answer
 * is "not checked", never "deleted"; a refusal is "not available to your role".
 */
export default function GitIntegrationPage() {
    const params = useParams<{ id: string }>()
    const id = typeof params.id === 'string' ? params.id : ''
    const query = useGitProvider(id)
    const detail: IntegrationGitProviderDetail | undefined = query.data

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader title="Integration" />
                <SkeletonCard lines={8} />
            </PageFrame>
        )
    }

    if (query.isError) {
        if (isNotFound(query.error)) {
            return (
                <PageFrame>
                    <PageHeader title="Integration" />
                    <Missing
                        what="integration with this id"
                        hint="It was deleted, or the link is from before it existed."
                        action={{
                            label: 'Back to Git providers',
                            href: SettingsIntegrations(),
                        }}
                    />
                </PageFrame>
            )
        }
        if (isAccessDenied(query.error)) {
            return (
                <PageFrame>
                    <PageHeader title="Integration" />
                    <InlineAlert title="Not available to your role">
                        Your role cannot read this git provider. Ask someone who
                        administers the platform if you need it.
                    </InlineAlert>
                </PageFrame>
            )
        }
        return (
            <PageFrame>
                <PageHeader title="Integration" />
                <ReadError
                    what="this integration"
                    onRetry={() => void query.refetch()}
                />
            </PageFrame>
        )
    }

    if (detail === undefined) {
        return (
            <PageFrame>
                <PageHeader title="Integration" />
                <SkeletonCard lines={8} />
            </PageFrame>
        )
    }

    if (
        detail.githubApp === null &&
        detail.gitlabAccount === null &&
        detail.giteaAccount === null &&
        detail.bitbucketAccount === null
    ) {
        if (detail.denied.length > 0) {
            return (
                <PageFrame>
                    <PageHeader title="Integration" />
                    <InlineAlert title="Not available to your role">
                        Your role cannot read{' '}
                        {detail.denied
                            .map((source) => SOURCE_LABEL[source])
                            .join(', ')}
                        . The integration may exist; this page cannot confirm
                        it.
                    </InlineAlert>
                </PageFrame>
            )
        }
        if (detail.notChecked.length > 0) {
            return (
                <PageFrame>
                    <PageHeader title="Integration" />
                    <NotChecked
                        sources={detail.notChecked.map(
                            (source) => SOURCE_LABEL[source]
                        )}
                        onRetry={() => void query.refetch()}
                    />
                </PageFrame>
            )
        }
        return (
            <PageFrame>
                <PageHeader title="Integration" />
                <Missing
                    what="integration with this id"
                    hint="It was deleted, or the link is from before it existed."
                    action={{
                        label: 'Back to Git providers',
                        href: SettingsIntegrations(),
                    }}
                />
            </PageFrame>
        )
    }

    const name =
        detail.githubApp?.name ??
        detail.gitlabAccount?.name ??
        detail.giteaAccount?.name ??
        detail.bitbucketAccount?.name ??
        'Integration'

    return (
        <PageFrame>
            <PageHeader
                title={name}
                description={
                    detail.gitlabAccount !== null
                        ? 'A GitLab account the platform reads repositories with.'
                        : detail.giteaAccount !== null
                          ? 'A Gitea account the platform reads repositories with.'
                          : detail.bitbucketAccount !== null
                            ? 'A Bitbucket Cloud account the platform reads repositories with.'
                            : detail.githubApp?.kind === 'app'
                              ? 'A GitHub App: repositories, branches and the events it receives.'
                              : 'A GitHub access token: the repositories it can read.'
                }
                actions={<BackLink />}
            />
            {detail.githubApp === null ? (
                detail.gitlabAccount !== null ? (
                    <GitlabIntegration account={detail.gitlabAccount} />
                ) : detail.giteaAccount !== null ? (
                    <GiteaIntegration account={detail.giteaAccount} />
                ) : detail.bitbucketAccount !== null ? (
                    <BitbucketIntegration account={detail.bitbucketAccount} />
                ) : null
            ) : (
                <GithubAppIntegration app={detail.githubApp} />
            )}
            {detail.denied.length > 0 ? (
                <InlineAlert tone="warn" title="Partly not readable">
                    Your role cannot read{' '}
                    {detail.denied
                        .map((source) => SOURCE_LABEL[source])
                        .join(', ')}
                    , so this page cannot rule out another account with the same
                    id.
                </InlineAlert>
            ) : null}
            {detail.notChecked.length > 0 ? (
                <NotChecked
                    sources={detail.notChecked.map(
                        (source) => SOURCE_LABEL[source]
                    )}
                    onRetry={() => void query.refetch()}
                />
            ) : null}
        </PageFrame>
    )
}
