'use client'

import { useMemo, useState } from 'react'

import type {
    IntegrationBitbucketAccount,
    IntegrationChannel,
    IntegrationGiteaAccount,
    IntegrationGithubApp,
    IntegrationGithubRepo,
    IntegrationGitlabAccount,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    InlineAlert,
    KeyValueList,
    Panel,
    SkeletonCard,
    Stack,
    StatusMark,
    TextInput,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import { useFleetImages } from '@/domains/fleet/hooks'
import {
    typeLabel,
    type Registry,
    type RegistryProbe,
} from '@/domains/registries/model'
import { AppLink } from '@/lib/nav/app-link'
import {
    SettingsIntegrationsDeliveries,
    SettingsIntegrationsWebhooks,
    SettingsRegistries,
} from '@/routes'

import {
    bitbucketCapabilities,
    channelCapabilities,
    giteaCapabilities,
    gitlabCapabilities,
    githubCapabilities,
    registryCapabilities,
    STATE_TONE,
    STATE_WORD,
    type Capability,
    type GithubAccount,
} from '../capabilities'
import { useDeliveries, useGithubAppCheck, useGithubRepos } from '../hooks'

/**
 * The detail panel of one integration: what it is, what it can do, and the facts behind each
 * claim. The same blocks serve every kind, so a GitHub App, a GitLab account, a registry and a
 * notification channel cannot drift into three different ideas of "connected".
 */

function CapabilitiesBlock({
    what,
    capabilities,
}: {
    what: string
    capabilities: readonly Capability[]
}) {
    return (
        <Panel title="What this can do" description={what} padded>
            <ul className="divide-border divide-y">
                {capabilities.map((capability) => (
                    <li
                        key={capability.id}
                        className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
                    >
                        <div className="min-w-0">
                            <p className="font-medium">{capability.label}</p>
                            <p className="text-muted-foreground text-sm">
                                {capability.description}
                            </p>
                            {capability.detail === undefined ? null : (
                                <p className="text-muted-foreground mt-1 text-xs">
                                    {capability.detail}
                                </p>
                            )}
                        </div>
                        <StatusMark
                            tone={STATE_TONE[capability.state]}
                            word={STATE_WORD[capability.state]}
                        />
                    </li>
                ))}
            </ul>
        </Panel>
    )
}

/** Every repository the installation reaches, searchable, with what each one offers. */
function RepositoriesBlock({
    repos,
    pending,
    failed = false,
    message = null,
    onRetry,
}: {
    repos: readonly IntegrationGithubRepo[]
    pending: boolean
    failed?: boolean
    message?: string | null
    onRetry?: () => void
}) {
    const [query, setQuery] = useState('')
    const shown = useMemo(() => {
        const needle = query.trim().toLowerCase()
        const filtered =
            needle === ''
                ? repos
                : repos.filter(
                      (repo) =>
                          repo.fullName.toLowerCase().includes(needle) ||
                          (repo.language ?? '').toLowerCase().includes(needle)
                  )
        return [...filtered].sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt)
        )
    }, [repos, query])

    return (
        <Panel
            title="Repositories it can read"
            description="Everything the installation reaches, across every account. Private repositories are marked."
            meta={pending ? undefined : String(repos.length)}
            padded
        >
            {pending ? (
                <SkeletonCard lines={6} />
            ) : failed ? (
                <InlineAlert
                    tone="danger"
                    title="Couldn’t read the repositories"
                    action={
                        onRetry === undefined ? undefined : (
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={onRetry}
                            >
                                Try again
                            </Button>
                        )
                    }
                >
                    The installation may exist; this read failed. That is not
                    the same as an installation with no repositories.
                </InlineAlert>
            ) : repos.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    {message ??
                        'No repository was listed for this integration.'}
                </p>
            ) : (
                <>
                    {message === null ? null : (
                        <InlineAlert tone="warn" title="GitHub’s answer">
                            {message}
                        </InlineAlert>
                    )}
                    <TextInput
                        value={query}
                        onChange={(event) => {
                            setQuery(event.target.value)
                        }}
                        placeholder="Filter by name or language"
                        aria-label="Filter repositories"
                    />
                    <p className="text-muted-foreground mt-2 text-xs">
                        {shown.length} of {repos.length}
                    </p>
                    <ul className="divide-border mt-2 max-h-96 divide-y overflow-y-auto">
                        {shown.map((repo) => (
                            <li
                                key={repo.fullName}
                                className="flex flex-wrap items-center justify-between gap-2 py-2"
                            >
                                <a
                                    href={repo.htmlUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="min-w-0 font-mono text-sm underline-offset-2 hover:underline"
                                >
                                    {repo.fullName}
                                </a>
                                <span className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                                    {repo.private ? (
                                        <Badge>Private</Badge>
                                    ) : null}
                                    {repo.language === null ? null : (
                                        <span>{repo.language}</span>
                                    )}
                                    <span className="font-mono">
                                        {repo.defaultBranch}
                                    </span>
                                    <Time value={repo.updatedAt} />
                                </span>
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </Panel>
    )
}

/** The images this node holds for a registry, so the count in the table has a list behind it. */
function ImagesBlock({ host }: { host: string }) {
    const images = useFleetImages({ q: '', limit: 200, offset: 0 })
    const rows = useMemo(() => {
        const items = images.data?.items ?? []
        const dockerHub =
            host === 'registry-1.docker.io' || host === 'docker.io'
        return items
            .filter((image) => {
                const first = image.name.split('/')[0] ?? ''
                const bareName = !first.includes('.') && !first.includes(':')
                // Docker Hub images carry no host, so a bare name belongs to it.
                if (dockerHub) return bareName
                try {
                    return new URL(`https://${image.name}`).host === host
                } catch {
                    return false
                }
            })
            .slice(0, 50)
    }, [images.data, host])

    return (
        <Panel
            title="Images on this node"
            description={`Images whose host is ${host}. The registry itself is not queried for its catalogue.`}
            meta={images.isPending ? undefined : String(rows.length)}
            padded
        >
            {images.isPending ? (
                <SkeletonCard lines={4} />
            ) : rows.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No image on this node names this registry.
                </p>
            ) : (
                <ul className="divide-border max-h-72 divide-y overflow-y-auto">
                    {rows.map((image) => (
                        <li
                            key={image.id}
                            className="flex items-center justify-between gap-3 py-2"
                        >
                            <span className="min-w-0 font-mono text-xs break-all">
                                {image.name}
                            </span>
                            <span className="text-muted-foreground shrink-0 text-xs">
                                {image.tag ?? '—'}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}

/** The newest deliveries of one channel: the evidence behind "it works". */
function DeliveriesBlock({ channelId }: { channelId: string }) {
    const query = useDeliveries({ channelId })
    const rows = (query.data?.pages ?? [])
        .flatMap((page) => page.deliveries)
        .slice(0, 10)
    return (
        <Panel
            title="Recent deliveries"
            description="The newest attempts the platform made to this channel."
            meta={query.isPending ? undefined : String(rows.length)}
            padded
        >
            {query.isPending ? (
                <SkeletonCard lines={4} />
            ) : rows.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    Nothing has been sent yet.
                </p>
            ) : (
                <ul className="divide-border divide-y">
                    {rows.map((delivery) => (
                        <li
                            key={delivery.id}
                            className="flex items-center justify-between gap-3 py-2"
                        >
                            <span className="min-w-0">
                                <span className="block text-sm">
                                    {delivery.eventLabel ??
                                        delivery.eventType ??
                                        'Test'}
                                </span>
                                <span className="text-muted-foreground block text-xs">
                                    <Time value={delivery.createdAt} />
                                    {delivery.statusCode === null
                                        ? ''
                                        : ` · HTTP ${String(delivery.statusCode)}`}
                                    {delivery.error === null
                                        ? ''
                                        : ` · ${delivery.error}`}
                                </span>
                            </span>
                            <StatusMark
                                tone={
                                    delivery.status === 'delivered'
                                        ? 'live'
                                        : delivery.status === 'failed'
                                          ? 'fault'
                                          : 'idle'
                                }
                                word={delivery.status}
                            />
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}

function AccountsBlock({
    accounts,
    installed,
    pending,
}: {
    accounts: readonly GithubAccount[]
    installed: boolean | null
    pending: boolean
}) {
    if (pending) return <SkeletonCard lines={3} />
    return (
        <Panel
            title="Accounts it is installed on"
            description="A GitHub App is installed once per account, so your personal account and every organisation is its own installation with its own repositories."
            padded
        >
            {installed === false ? (
                <p className="text-muted-foreground text-sm">
                    The app is not installed on any account yet.
                </p>
            ) : accounts.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    {installed === null
                        ? 'Not checked with GitHub yet.'
                        : 'Installed, but no repository was listed.'}
                </p>
            ) : (
                <ul className="divide-border divide-y">
                    {accounts.map((account) => (
                        <li
                            key={account.login}
                            className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0"
                        >
                            <span className="font-mono text-sm">
                                {account.login}
                            </span>
                            <span className="text-muted-foreground text-sm">
                                {String(account.repos)}{' '}
                                {account.repos === 1
                                    ? 'repository'
                                    : 'repositories'}
                                {account.privateRepos > 0
                                    ? ` · ${String(account.privateRepos)} private`
                                    : ''}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    )
}

function GithubAppOverview({ app }: { app: IntegrationGithubApp }) {
    const check = useGithubAppCheck(app.id, true)
    const repos = useGithubRepos(app.id, app.kind === 'app')

    const accounts = useMemo<GithubAccount[]>(() => {
        const byOwner = new Map<string, GithubAccount>()
        for (const repo of repos.data?.repos ?? []) {
            const entry = byOwner.get(repo.owner) ?? {
                login: repo.owner,
                repos: 0,
                privateRepos: 0,
            }
            entry.repos += 1
            if (repo.private) entry.privateRepos += 1
            byOwner.set(repo.owner, entry)
        }
        return [...byOwner.values()].sort((a, b) => b.repos - a.repos)
    }, [repos.data])

    const facts = check.data
    const capabilities = githubCapabilities({
        installed: facts?.installed ?? null,
        repoCount: facts?.repoCount ?? repos.data?.repos.length ?? null,
        accounts,
        active: app.isActive,
        token: app.kind === 'token',
    })

    const identity: KeyValueItem[] = [
        {
            label: 'Type',
            value: app.kind === 'app' ? 'GitHub App' : 'Access token',
        },
        ...(app.appId === null
            ? []
            : [{ label: 'App id', value: app.appId, mono: true }]),
        {
            label: 'Status',
            value: app.isActive ? 'Active' : 'Inactive',
        },
        { label: 'Added', value: <Time value={app.createdAt} /> },
        { label: 'Last changed', value: <Time value={app.updatedAt} /> },
        ...(facts === undefined
            ? []
            : [
                  {
                      label: 'Last checked with GitHub',
                      value: <Time value={facts.checkedAt} />,
                  },
              ]),
    ]

    return (
        <Stack gap={6}>
            <Panel
                title="Integration"
                meta={<Badge>{app.kind === 'app' ? 'App' : 'Token'}</Badge>}
                padded
            >
                <KeyValueList items={identity} />
            </Panel>

            {check.isError ? (
                <InlineAlert
                    tone="danger"
                    title="Couldn’t check the installation"
                    action={
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={check.isFetching}
                            onClick={() => void check.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    GitHub did not answer. Nothing is claimed about the
                    installation until it does.
                </InlineAlert>
            ) : null}

            {facts?.checked === false ? (
                <InlineAlert
                    tone="warn"
                    title="GitHub did not answer the check"
                    action={
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={check.isFetching}
                            onClick={() => void check.refetch()}
                        >
                            Check again
                        </Button>
                    }
                >
                    {facts.reason ??
                        'Nothing is claimed about the installation until GitHub answers.'}
                </InlineAlert>
            ) : null}

            {app.kind === 'app' ? (
                <AccountsBlock
                    accounts={accounts}
                    installed={facts?.installed ?? null}
                    pending={repos.isPending}
                />
            ) : null}

            <RepositoriesBlock
                repos={repos.data?.repos ?? []}
                pending={repos.isPending}
                failed={repos.isError}
                message={repos.data?.message ?? null}
                onRetry={() => void repos.refetch()}
            />

            <CapabilitiesBlock
                what={
                    app.kind === 'app'
                        ? 'Granted by the installation and the app’s permissions.'
                        : 'Granted by the token’s scope. Tokens cannot receive events.'
                }
                capabilities={capabilities}
            />

            <Panel
                title="Where to look next"
                description="The pages that hold the rest of the story."
                padded
            >
                <ul className="space-y-2 text-sm">
                    <li>
                        <AppLink
                            href={SettingsIntegrationsDeliveries()}
                            className="underline underline-offset-2"
                        >
                            Webhook deliveries
                        </AppLink>{' '}
                        — every event GitHub sent and what the platform did with
                        it.
                    </li>
                    <li>
                        <AppLink
                            href={SettingsIntegrationsWebhooks()}
                            className="underline underline-offset-2"
                        >
                            Webhook endpoints
                        </AppLink>{' '}
                        — the addresses and their subscriptions.
                    </li>
                    <li>
                        <AppLink
                            href={SettingsRegistries()}
                            className="underline underline-offset-2"
                        >
                            Registries
                        </AppLink>{' '}
                        — where the images built from these repositories are
                        stored.
                    </li>
                </ul>
            </Panel>

            {facts?.message === undefined || facts.message === null ? null : (
                <Panel title="GitHub’s answer" padded>
                    <p className="text-muted-foreground text-sm">
                        {facts.message}
                    </p>
                </Panel>
            )}
        </Stack>
    )
}

function GitlabAccountOverview({
    account,
}: {
    account: IntegrationGitlabAccount
}) {
    const identity: KeyValueItem[] = [
        { label: 'Type', value: 'GitLab account' },
        { label: 'Address', value: account.url, mono: true },
        { label: 'Status', value: account.isActive ? 'Active' : 'Inactive' },
        {
            label: 'Webhook URL',
            value: account.webhookUrl ?? 'No public address configured',
            mono: account.webhookUrl !== null,
        },
        {
            label: 'Webhook secret',
            value: account.webhookConfigured ? 'Configured' : 'Not configured',
        },
        {
            label: 'Last delivery',
            value:
                account.lastDelivery === null ? (
                    'None yet'
                ) : (
                    <span>
                        {account.lastDelivery.event} ·{' '}
                        <Time value={account.lastDelivery.receivedAt} />
                    </span>
                ),
        },
        {
            label: 'Last preview',
            value:
                account.lastPreviewUrl === null ? (
                    'None yet'
                ) : (
                    <AppLink href={account.lastPreviewUrl} target="_blank">
                        {account.lastPreviewUrl}
                    </AppLink>
                ),
        },
        { label: 'Added', value: <Time value={account.createdAt} /> },
        { label: 'Last changed', value: <Time value={account.updatedAt} /> },
    ]
    return (
        <Stack gap={6}>
            <Panel title="Integration" meta={<Badge>GitLab</Badge>} padded>
                <KeyValueList items={identity} />
            </Panel>
            <CapabilitiesBlock
                what="What this account does for the platform."
                capabilities={gitlabCapabilities({
                    url: account.url,
                    active: account.isActive,
                    webhookConfigured: account.webhookConfigured,
                    lastDelivery: account.lastDelivery !== null,
                })}
            />
        </Stack>
    )
}

function GiteaAccountOverview({
    account,
}: {
    account: IntegrationGiteaAccount
}) {
    const identity: KeyValueItem[] = [
        { label: 'Type', value: 'Gitea account' },
        { label: 'Address', value: account.url, mono: true },
        {
            label: 'User',
            value: account.username ?? 'Not reported',
            mono: account.username !== null,
        },
        { label: 'Status', value: account.isActive ? 'Active' : 'Inactive' },
        {
            label: 'Webhook URL',
            value: account.webhookUrl ?? 'No public address configured',
            mono: account.webhookUrl !== null,
        },
        {
            label: 'Webhook secret',
            value: account.webhookConfigured ? 'Configured' : 'Not configured',
        },
        {
            label: 'Last delivery',
            value:
                account.lastDelivery === null ? (
                    'None yet'
                ) : (
                    <span>
                        {account.lastDelivery.event} ·{' '}
                        <Time value={account.lastDelivery.receivedAt} />
                    </span>
                ),
        },
        {
            label: 'Last preview',
            value:
                account.lastPreviewUrl === null ? (
                    'None yet'
                ) : (
                    <AppLink href={account.lastPreviewUrl} target="_blank">
                        {account.lastPreviewUrl}
                    </AppLink>
                ),
        },
        { label: 'Added', value: <Time value={account.createdAt} /> },
        { label: 'Last changed', value: <Time value={account.updatedAt} /> },
    ]
    return (
        <Stack gap={6}>
            <Panel title="Integration" meta={<Badge>Gitea</Badge>} padded>
                <KeyValueList items={identity} />
            </Panel>
            <CapabilitiesBlock
                what="What this account does for the platform."
                capabilities={giteaCapabilities({
                    url: account.url,
                    active: account.isActive,
                    webhookConfigured: account.webhookConfigured,
                    lastDelivery: account.lastDelivery !== null,
                })}
            />
        </Stack>
    )
}

function BitbucketAccountOverview({
    account,
}: {
    account: IntegrationBitbucketAccount
}) {
    const identity: KeyValueItem[] = [
        { label: 'Type', value: 'Bitbucket Cloud account' },
        { label: 'Workspace', value: account.workspace, mono: true },
        {
            label: 'Auth type',
            value:
                account.authType === 'app_password'
                    ? 'Username and app password'
                    : 'Access token',
        },
        {
            label: 'User',
            value: account.username ?? 'Not reported',
            mono: account.username !== null,
        },
        {
            label: 'Status',
            value:
                account.status === 'ready'
                    ? 'Ready'
                    : account.status === 'webhook_missing'
                      ? 'Ready, webhook secret missing'
                      : 'Disabled',
        },
        {
            label: 'Webhook URL',
            value: account.webhookUrl ?? 'No public address configured',
            mono: account.webhookUrl !== null,
        },
        {
            label: 'Webhook secret',
            value: account.webhookConfigured ? 'Configured' : 'Not configured',
        },
        {
            label: 'Last delivery',
            value:
                account.lastDelivery === null ? (
                    'None yet'
                ) : (
                    <span>
                        {account.lastDelivery.event} ·{' '}
                        <Time value={account.lastDelivery.receivedAt} />
                    </span>
                ),
        },
        {
            label: 'Last preview',
            value:
                account.lastPreviewUrl === null ? (
                    'None yet'
                ) : (
                    <AppLink href={account.lastPreviewUrl} target="_blank">
                        {account.lastPreviewUrl}
                    </AppLink>
                ),
        },
        { label: 'Added', value: <Time value={account.createdAt} /> },
        { label: 'Last changed', value: <Time value={account.updatedAt} /> },
    ]
    return (
        <Stack gap={6}>
            <Panel title="Integration" meta={<Badge>Bitbucket</Badge>} padded>
                <KeyValueList items={identity} />
            </Panel>
            <CapabilitiesBlock
                what="What this account does for the platform."
                capabilities={bitbucketCapabilities({
                    url: `https://bitbucket.org/${account.workspace}`,
                    active: account.isActive,
                    webhookConfigured: account.webhookConfigured,
                    lastDelivery: account.lastDelivery !== null,
                })}
            />
        </Stack>
    )
}

function ChannelOverview({ channel }: { channel: IntegrationChannel }) {
    const identity: KeyValueItem[] = [
        { label: 'Type', value: channel.kind },
        { label: 'Target', value: channel.maskedTarget ?? '—', mono: true },
        { label: 'Status', value: channel.enabled ? 'On' : 'Off' },
        {
            label: 'Receives',
            value: channel.allEvents
                ? 'Every event'
                : channel.receives.join(', '),
        },
        { label: 'Added', value: <Time value={channel.createdAt} /> },
    ]
    return (
        <Stack gap={6}>
            <Panel
                title="Integration"
                meta={<Badge>{channel.kind}</Badge>}
                padded
            >
                <KeyValueList items={identity} />
            </Panel>
            <CapabilitiesBlock
                what="What this channel does when something happens."
                capabilities={channelCapabilities({
                    kind: channel.kind,
                    enabled: channel.enabled,
                    lastAttempt: channel.lastAttempt?.status ?? null,
                })}
            />
            <DeliveriesBlock channelId={channel.id} />

            {channel.lastAttempt?.status === 'failed' ? (
                <Panel title="The last attempt failed" padded>
                    <p className="text-muted-foreground text-sm">
                        {channel.lastAttempt.error ?? 'No reason was recorded.'}
                    </p>
                </Panel>
            ) : null}
        </Stack>
    )
}

export function GithubAppIntegration({ app }: { app: IntegrationGithubApp }) {
    return <GithubAppOverview app={app} />
}

export function GitlabIntegration({
    account,
}: {
    account: IntegrationGitlabAccount
}) {
    return <GitlabAccountOverview account={account} />
}

export function GiteaIntegration({
    account,
}: {
    account: IntegrationGiteaAccount
}) {
    return <GiteaAccountOverview account={account} />
}

export function BitbucketIntegration({
    account,
}: {
    account: IntegrationBitbucketAccount
}) {
    return <BitbucketAccountOverview account={account} />
}

export function ChannelIntegration({
    channel,
}: {
    channel: IntegrationChannel
}) {
    return <ChannelOverview channel={channel} />
}

/** The saved credential's facts, a live probe when one ran, and the images on this node. */
export function RegistryIntegrationPanel({
    registry,
    probe,
}: {
    registry: Registry
    /** The answer of the last probe in this session; `null` when none has run. */
    probe: RegistryProbe | null
}) {
    return (
        <Stack gap={6}>
            <Panel
                title="Integration"
                meta={<Badge>{typeLabel(registry.kind)}</Badge>}
                padded
            >
                <KeyValueList
                    items={[
                        { label: 'Address', value: registry.host, mono: true },
                        {
                            label: 'User',
                            value:
                                registry.username === ''
                                    ? '—'
                                    : registry.username,
                            mono: true,
                        },
                        {
                            label: 'State',
                            value: registry.isActive ? 'Enabled' : 'Disabled',
                        },
                        {
                            label: 'Last probe',
                            value:
                                probe === null ? (
                                    'Not checked'
                                ) : (
                                    <span className="flex flex-col gap-1">
                                        <StatusMark
                                            tone={
                                                probe.reachable
                                                    ? 'live'
                                                    : 'fault'
                                            }
                                            word={
                                                probe.reachable
                                                    ? 'Reachable'
                                                    : 'Refused'
                                            }
                                        />
                                        <span className="text-muted-foreground text-xs">
                                            {probe.status === null
                                                ? 'No HTTP answer'
                                                : `HTTP ${String(probe.status)}`}
                                            {' · '}
                                            <Time value={probe.checkedAt} />
                                        </span>
                                    </span>
                                ),
                        },
                        ...(probe?.detail === null ||
                        probe?.detail === undefined
                            ? []
                            : [
                                  {
                                      label: 'Probe detail',
                                      value: probe.detail,
                                  },
                              ]),
                        {
                            label: 'Added',
                            value: <Time value={registry.createdAt} />,
                        },
                        { label: 'Last used', value: 'Not reported' },
                    ]}
                />
            </Panel>
            <CapabilitiesBlock
                what="What this registry does for the platform."
                capabilities={registryCapabilities({
                    active: registry.isActive,
                    reachable: probe?.reachable ?? null,
                })}
            />

            <ImagesBlock host={registry.host} />
            <Panel title="Stored on the platform" padded>
                <p className="text-muted-foreground text-sm">
                    The token is encrypted at rest and never returned by the
                    API. Every deployment that pulls an image from this host
                    authenticates with it.
                </p>
            </Panel>
        </Stack>
    )
}
