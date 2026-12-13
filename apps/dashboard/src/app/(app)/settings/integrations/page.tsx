'use client'

import { useState } from 'react'

import type {
    IntegrationGithubApp,
    IntegrationGitlabAccount,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    NotChecked,
    Panel,
    ReadError,
    SearchInput,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    AddGithubAppSheet,
    AddGithubTokenSheet,
    AddGitlabSheet,
    EditGithubAppSheet,
} from '@/domains/integrations/components/git-sheets'
import { InstallationCell } from '@/domains/integrations/components/github-installation'
import {
    useDeleteGithubApp,
    useDeleteGitlabAccount,
    useGitProviders,
    useStartGithubManifest,
} from '@/domains/integrations/hooks'
import {
    githubCallbackUrl,
    isAccessDenied,
    matchesActiveWord,
} from '@/domains/integrations/model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { SettingsIntegrationsAppsId } from '@/routes'
import { usePush } from '@/routes/hooks'

/** Hand the manifest to GitHub: its create-app page takes it as a form post. */
function postManifest(target: string, manifest: string) {
    const form = document.createElement('form')
    form.method = 'POST'
    form.action = target
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = 'manifest'
    input.value = manifest
    form.appendChild(input)
    document.body.appendChild(form)
    form.submit()
}

function ActiveMark({ active }: { active: boolean }) {
    return (
        <StatusMark
            tone={active ? 'live' : 'idle'}
            word={active ? 'Active' : 'Inactive'}
        />
    )
}

/** Each panel searches its own loaded rows; the providers read is not paginated. */
const SEARCH = {
    github: param.string(),
    gitlab: param.string(),
}

export default function GitProvidersPage() {
    const pushIntegrationApp = usePush(SettingsIntegrationsAppsId)
    const { state, set } = useUrlState(SEARCH)
    const query = useGitProviders()
    const data = query.data
    const retry = () => void query.refetch()
    const wholeFailure = query.isError && !data
    const wholeDenied = wholeFailure && isAccessDenied(query.error)
    const githubDenied = data?.denied.includes('github') ?? false
    const gitlabDenied = data?.denied.includes('gitlab') ?? false
    // A refusal is already named as such; it is not "not checked".
    const githubUnread =
        Boolean(data?.notChecked.includes('github')) && !githubDenied
    const gitlabUnread =
        Boolean(data?.notChecked.includes('gitlab')) && !gitlabDenied

    const [addApp, setAddApp] = useState(false)
    const [addToken, setAddToken] = useState(false)
    const [addGitlab, setAddGitlab] = useState(false)
    const [editing, setEditing] = useState<IntegrationGithubApp | null>(null)
    const [deletingApp, setDeletingApp] = useState<IntegrationGithubApp | null>(
        null
    )
    const [deletingGitlab, setDeletingGitlab] =
        useState<IntegrationGitlabAccount | null>(null)

    const startManifest = useStartGithubManifest()
    const deleteApp = useDeleteGithubApp()
    const deleteGitlab = useDeleteGitlabAccount()

    const createWithGithub = () => {
        startManifest.mutate(
            { redirectUrl: githubCallbackUrl(window.location.origin) },
            {
                onSuccess: (started) => {
                    postManifest(started.target, started.manifest)
                },
            }
        )
    }

    const apps = data?.githubApps ?? []
    const accounts = data?.gitlabAccounts ?? []

    const githubNeedle = state.github.trim().toLowerCase()
    const githubRows = apps.filter(
        (app) =>
            githubNeedle === '' ||
            app.name.toLowerCase().includes(githubNeedle) ||
            (app.appId ?? '').toLowerCase().includes(githubNeedle) ||
            (app.kind === 'app' ? 'app' : 'access token').includes(githubNeedle)
    )
    const gitlabNeedle = state.gitlab.trim().toLowerCase()
    const gitlabRows = accounts.filter(
        (account) =>
            gitlabNeedle === '' ||
            account.name.toLowerCase().includes(gitlabNeedle) ||
            account.url.toLowerCase().includes(gitlabNeedle) ||
            matchesActiveWord(account.isActive, gitlabNeedle)
    )

    if (wholeDenied) {
        return (
            <InlineAlert title="Not available to your role">
                Your role cannot read the git providers. Ask someone who
                administers the platform if you need them.
            </InlineAlert>
        )
    }

    return (
        <>
            <Panel
                title="GitHub"
                description="Apps and tokens the platform uses to read repositories and receive push events."
                meta={
                    wholeFailure || githubUnread
                        ? undefined
                        : String(apps.length)
                }
                actions={
                    <div className="flex flex-wrap gap-2">
                        <Button
                            variant="primary"
                            loading={startManifest.pending}
                            onClick={createWithGithub}
                        >
                            Create GitHub app
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setAddApp(true)
                            }}
                        >
                            Add existing app
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setAddToken(true)
                            }}
                        >
                            Add access token
                        </Button>
                    </div>
                }
            >
                {githubDenied ? (
                    <InlineAlert title="Not available to your role">
                        Your role cannot read the GitHub apps. The list is not
                        empty; it is refused.
                    </InlineAlert>
                ) : null}
                <DataTable<IntegrationGithubApp>
                    caption="GitHub apps and tokens"
                    rows={githubRows}
                    getRowId={(app) => app.id}
                    toolbar={
                        <div className="flex flex-wrap items-center gap-3">
                            <SearchInput
                                className="max-w-xs"
                                aria-label="Search GitHub apps"
                                placeholder="Search name or app id"
                                value={state.github}
                                onValueChange={(github) => {
                                    set({ github })
                                }}
                                debounceMs={250}
                            />
                        </div>
                    }
                    columns={[
                        {
                            id: 'name',
                            header: 'Name',
                            primary: true,
                            cell: (app) => (
                                <AppLink
                                    href={SettingsIntegrationsAppsId({
                                        id: app.id,
                                    })}
                                    className="font-medium underline-offset-2 hover:underline"
                                >
                                    {app.name}
                                </AppLink>
                            ),
                        },
                        {
                            id: 'kind',
                            header: 'Type',
                            cell: (app) => (
                                <Badge>
                                    {app.kind === 'app'
                                        ? 'App'
                                        : 'Access token'}
                                </Badge>
                            ),
                        },
                        {
                            id: 'appId',
                            header: 'App id',
                            hideBelow: 'md',
                            cell: (app) =>
                                app.appId === null ? (
                                    <span className="text-muted-foreground">
                                        —
                                    </span>
                                ) : (
                                    <span className="font-mono text-sm">
                                        {app.appId}
                                    </span>
                                ),
                        },
                        {
                            id: 'status',
                            header: 'Status',
                            cell: (app) => <ActiveMark active={app.isActive} />,
                        },
                        {
                            id: 'installation',
                            header: 'Installation',
                            cell: (app) => (
                                <InstallationCell
                                    appId={app.id}
                                    appName={app.name}
                                />
                            ),
                        },
                        {
                            id: 'added',
                            header: 'Added',
                            align: 'end',
                            hideBelow: 'lg',
                            cell: (app) => <Time value={app.createdAt} />,
                        },
                    ]}
                    onRowClick={(app) => {
                        pushIntegrationApp({ id: app.id })
                    }}
                    rowActions={(app) => [
                        {
                            label: 'Edit',
                            onSelect: () => {
                                setEditing(app)
                            },
                        },
                        {
                            label: 'Delete GitHub app',
                            tone: 'danger',
                            separatorBefore: true,
                            onSelect: () => {
                                setDeletingApp(app)
                            },
                        },
                    ]}
                    rowActionsLabel={(app) => `Actions for ${app.name}`}
                    link={AppLink}
                    loading={query.isPending}
                    error={
                        wholeFailure ? (
                            <ReadError what="the GitHub apps" onRetry={retry} />
                        ) : undefined
                    }
                    notChecked={
                        githubUnread ? (
                            <NotChecked
                                sources={['GitHub apps']}
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    empty={
                        githubNeedle === '' || apps.length === 0 ? (
                            <EmptyState
                                title="No GitHub app is connected"
                                hint="Connect one to deploy from private repositories and to receive push events."
                                action={
                                    <Button
                                        variant="primary"
                                        loading={startManifest.pending}
                                        onClick={createWithGithub}
                                    >
                                        Create GitHub app
                                    </Button>
                                }
                            />
                        ) : (
                            <EmptyState
                                title="No GitHub app matches"
                                hint="Search the name, app id or type, or clear the search to see every app and token."
                                action={
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            set({ github: '' })
                                        }}
                                    >
                                        Clear search
                                    </Button>
                                }
                            />
                        )
                    }
                    footer={
                        apps.length === 0 ? undefined : (
                            <p className="text-muted-foreground px-4 py-3 text-sm">
                                Showing {githubRows.length} of {apps.length}{' '}
                                GitHub apps and tokens. This read is not
                                paginated.
                            </p>
                        )
                    }
                    maxHeight="none"
                />
            </Panel>

            <Panel
                title="GitLab"
                description="Accounts the platform uses to read GitLab repositories."
                meta={
                    wholeFailure || gitlabUnread
                        ? undefined
                        : String(accounts.length)
                }
                actions={
                    <Button
                        variant="secondary"
                        onClick={() => {
                            setAddGitlab(true)
                        }}
                    >
                        Add GitLab account
                    </Button>
                }
            >
                {gitlabDenied ? (
                    <InlineAlert title="Not available to your role">
                        Your role cannot read the GitLab accounts. The list is
                        not empty; it is refused.
                    </InlineAlert>
                ) : null}
                <DataTable<IntegrationGitlabAccount>
                    caption="GitLab accounts"
                    rows={gitlabRows}
                    getRowId={(account) => account.id}
                    toolbar={
                        <div className="flex flex-wrap items-center gap-3">
                            <SearchInput
                                className="max-w-xs"
                                aria-label="Search GitLab accounts"
                                placeholder="Search name or address"
                                value={state.gitlab}
                                onValueChange={(gitlab) => {
                                    set({ gitlab })
                                }}
                                debounceMs={250}
                            />
                        </div>
                    }
                    columns={[
                        {
                            id: 'name',
                            header: 'Name',
                            primary: true,
                            cell: (account) => (
                                <AppLink
                                    href={SettingsIntegrationsAppsId({
                                        id: account.id,
                                    })}
                                    className="font-medium underline-offset-2 hover:underline"
                                >
                                    {account.name}
                                </AppLink>
                            ),
                        },
                        {
                            id: 'url',
                            header: 'Address',
                            cell: (account) => (
                                <span className="font-mono text-sm">
                                    {account.url}
                                </span>
                            ),
                        },
                        {
                            id: 'status',
                            header: 'Status',
                            cell: (account) => (
                                <ActiveMark active={account.isActive} />
                            ),
                        },
                        {
                            id: 'added',
                            header: 'Added',
                            align: 'end',
                            hideBelow: 'md',
                            cell: (account) => (
                                <Time value={account.createdAt} />
                            ),
                        },
                    ]}
                    onRowClick={(account) => {
                        pushIntegrationApp({ id: account.id })
                    }}
                    rowActions={(account) => [
                        {
                            label: 'Delete GitLab account',
                            tone: 'danger',
                            onSelect: () => {
                                setDeletingGitlab(account)
                            },
                        },
                    ]}
                    rowActionsLabel={(account) => `Actions for ${account.name}`}
                    link={AppLink}
                    loading={query.isPending}
                    error={
                        wholeFailure ? (
                            <ReadError
                                what="the GitLab accounts"
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    notChecked={
                        gitlabUnread ? (
                            <NotChecked
                                sources={['GitLab accounts']}
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    empty={
                        gitlabNeedle === '' || accounts.length === 0 ? (
                            <EmptyState
                                title="No GitLab account is connected"
                                hint="Add an instance address and an access token to deploy from GitLab."
                                action={
                                    <Button
                                        variant="primary"
                                        onClick={() => {
                                            setAddGitlab(true)
                                        }}
                                    >
                                        Add GitLab account
                                    </Button>
                                }
                            />
                        ) : (
                            <EmptyState
                                title="No GitLab account matches"
                                hint="Search the name or address, or clear the search to see every account."
                                action={
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            set({ gitlab: '' })
                                        }}
                                    >
                                        Clear search
                                    </Button>
                                }
                            />
                        )
                    }
                    footer={
                        accounts.length === 0 ? undefined : (
                            <p className="text-muted-foreground px-4 py-3 text-sm">
                                Showing {gitlabRows.length} of {accounts.length}{' '}
                                GitLab accounts. This read is not paginated.
                            </p>
                        )
                    }
                    maxHeight="none"
                />
            </Panel>

            <AddGithubAppSheet open={addApp} onOpenChange={setAddApp} />
            <AddGithubTokenSheet open={addToken} onOpenChange={setAddToken} />
            <AddGitlabSheet open={addGitlab} onOpenChange={setAddGitlab} />
            <EditGithubAppSheet
                key={editing?.id ?? 'none'}
                app={editing}
                onOpenChange={(open) => {
                    if (!open) setEditing(null)
                }}
            />

            <ConfirmDialog
                open={deletingApp !== null}
                onOpenChange={(open) => {
                    if (!open) setDeletingApp(null)
                }}
                title={`Delete GitHub app ${deletingApp?.name ?? ''}?`}
                consequence="Services that deploy through it stop receiving push events and cannot fetch new commits. This cannot be undone."
                confirmLabel="Delete GitHub app"
                destructive
                pending={deleteApp.pending}
                onConfirm={() =>
                    deletingApp === null
                        ? undefined
                        : deleteApp.mutateAsync({
                              params: { id: deletingApp.id },
                          })
                }
            />
            <ConfirmDialog
                open={deletingGitlab !== null}
                onOpenChange={(open) => {
                    if (!open) setDeletingGitlab(null)
                }}
                title={`Delete GitLab account ${deletingGitlab?.name ?? ''}?`}
                consequence="Services that deploy from it cannot fetch new commits. This cannot be undone."
                confirmLabel="Delete GitLab account"
                destructive
                pending={deleteGitlab.pending}
                onConfirm={() =>
                    deletingGitlab === null
                        ? undefined
                        : deleteGitlab.mutateAsync({
                              params: { id: deletingGitlab.id },
                          })
                }
            />
        </>
    )
}
