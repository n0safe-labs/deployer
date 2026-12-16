'use client'

import { useState } from 'react'

import type { GitProviderConnection } from '@deployer/bff-contracts/modules/previews'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    PageFrame,
    PageHeader,
    ReadError,
    StatusMark,
    Time,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    capabilityLabels,
    connectionStatusLabel,
    connectionStatusTone,
    providerLabel,
    authKindLabel,
    webhookState,
} from '@/domains/previews/git-connections/model'
import { ConnectionDetailSheet } from '@/domains/previews/git-connections/components/connection-detail-sheet'
import {
    useGitConnections,
    useProbeGitConnection,
    useRemoveGitConnection,
} from '@/domains/previews/git-connections/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { Previews } from '@/routes'

import { ConnectionSheet } from './_components/connection-sheet'
import { RepositoriesSheet } from './_components/repositories-sheet'
import { WebhookSheet } from './_components/webhook-sheet'

function accountOf(connection: GitProviderConnection): string {
    return connection.accountLogin ?? connection.username ?? '—'
}

export default function GitConnectionsPage() {
    const query = useGitConnections()
    const probe = useProbeGitConnection()
    const remove = useRemoveGitConnection()

    // `undefined` is closed, `null` adds a connection, a connection edits it.
    const [sheet, setSheet] = useState<
        GitProviderConnection | null | undefined
    >(undefined)
    const [repositories, setRepositories] =
        useState<GitProviderConnection | null>(null)
    const [webhook, setWebhook] = useState<GitProviderConnection | null>(null)
    const [detail, setDetail] = useState<GitProviderConnection | null>(null)
    const [doomed, setDoomed] = useState<GitProviderConnection | null>(null)

    const connections = query.data?.connections ?? []
    const unverified = connections.filter(
        (connection) => connection.status !== 'connected'
    )

    const columns: DataTableColumn<GitProviderConnection>[] = [
        {
            id: 'name',
            header: 'Connection',
            primary: true,
            cell: (connection) => (
                <div className="min-w-0">
                    <p className="truncate font-medium">{connection.name}</p>
                    <p className="text-muted-foreground truncate text-xs">
                        {providerLabel(connection.provider)}
                        {' · '}
                        {authKindLabel(connection.authKind)}
                    </p>
                </div>
            ),
        },
        {
            id: 'baseUrl',
            header: 'API address',
            hideBelow: 'md',
            cell: (connection) => (
                <span
                    className="block max-w-64 truncate font-mono text-xs"
                    title={connection.baseUrl}
                >
                    {connection.baseUrl}
                </span>
            ),
        },
        {
            id: 'account',
            header: 'Account',
            hideBelow: 'lg',
            cell: (connection) => (
                <div className="min-w-0">
                    <span className="block max-w-48 truncate font-mono text-xs">
                        {accountOf(connection)}
                    </span>
                    {connection.installationId === null ? null : (
                        <span className="text-muted-foreground block max-w-48 truncate text-xs">
                            {`Installation ${connection.installationId}`}
                        </span>
                    )}
                </div>
            ),
        },
        {
            id: 'status',
            header: 'Status',
            cell: (connection) => (
                <div className="min-w-0">
                    <StatusMark
                        tone={connectionStatusTone(connection.status)}
                        word={connectionStatusLabel(connection.status)}
                    />
                    <p className="text-muted-foreground text-xs">
                        {connection.lastProbedAt === null ? (
                            'Never probed'
                        ) : (
                            <>
                                {'Probed '}
                                <Time value={connection.lastProbedAt} />
                            </>
                        )}
                    </p>
                    {connection.statusDetail === null ? null : (
                        <p
                            className="text-muted-foreground mt-1 line-clamp-2 max-w-64 text-xs"
                            title={connection.statusDetail}
                        >
                            {connection.statusDetail}
                        </p>
                    )}
                </div>
            ),
        },
        {
            id: 'capabilities',
            header: 'Proved capabilities',
            hideBelow: 'lg',
            cell: (connection) => {
                const granted = capabilityLabels(
                    connection.capabilities
                ).filter((capability) => capability.granted)
                if (granted.length === 0) {
                    return (
                        <span className="text-muted-foreground text-sm">
                            None proved
                        </span>
                    )
                }
                return (
                    <span className="flex max-w-72 flex-wrap gap-1">
                        {granted.map((capability) => (
                            <Badge key={capability.key}>
                                {capability.label}
                            </Badge>
                        ))}
                    </span>
                )
            },
        },
        {
            id: 'webhook',
            header: 'Webhook',
            hideBelow: 'md',
            cell: (connection) => {
                const state = webhookState(connection)
                return (
                    <div className="min-w-0">
                        <StatusMark tone={state.tone} word={state.word} />
                        <p
                            className="text-muted-foreground max-w-64 truncate text-xs"
                            title={state.detail}
                        >
                            {state.detail}
                        </p>
                    </div>
                )
            },
        },
    ]

    const rowActions = (
        connection: GitProviderConnection
    ): ActionMenuItem[] => [
        {
            label: 'View details',
            onSelect: () => {
                setDetail(connection)
            },
        },
        {
            label: 'Probe now',
            onSelect: () => {
                probe.mutate({ params: { id: connection.id } })
            },
        },
        {
            label: 'Repositories and branches',
            onSelect: () => {
                setRepositories(connection)
            },
        },
        {
            label: 'Register webhook',
            onSelect: () => {
                setWebhook(connection)
            },
        },
        {
            label: 'Edit',
            onSelect: () => {
                setSheet(connection)
            },
        },
        {
            label: 'Disconnect',
            tone: 'danger',
            separatorBefore: true,
            onSelect: () => {
                setDoomed(connection)
            },
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Git connections"
                description="The provider accounts the platform pulls from, previews pull requests with and posts status checks through. A connection is one credential; every row is what the last probe actually proved."
                actions={
                    <>
                        <Button asChild variant="secondary">
                            <AppLink href={Previews()}>
                                Pull-request previews
                            </AppLink>
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setSheet(null)
                            }}
                        >
                            Add connection
                        </Button>
                    </>
                }
            />

            {query.isError && query.data !== undefined ? (
                <InlineAlert
                    tone="warn"
                    title="Showing the last successful read"
                    action={
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => {
                                void query.refetch()
                            }}
                        >
                            Try again
                        </Button>
                    }
                >
                    The refresh failed, so these rows may be out of date.
                </InlineAlert>
            ) : null}

            {unverified.map((connection) => (
                <InlineAlert
                    key={connection.id}
                    tone={connection.status === 'error' ? 'danger' : 'warn'}
                    title={`${connection.name} is ${connectionStatusLabel(connection.status).toLowerCase()}`}
                >
                    {connection.statusDetail ??
                        'The probe did not record a reason. Probe it again after checking the credential and the API address.'}
                </InlineAlert>
            ))}

            <DataTable
                caption="Git provider connections"
                rows={connections}
                getRowId={(connection) => connection.id}
                columns={columns}
                loading={query.isPending}
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what="the git connections"
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No git connections yet"
                        hint="Add one to pull private repositories, open pull-request previews and post status checks. The credential is probed before it is trusted."
                        action={
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setSheet(null)
                                }}
                            >
                                Add connection
                            </Button>
                        }
                    />
                }
                rowActions={rowActions}
                rowActionsLabel={(connection) =>
                    `Actions for ${connection.name}`
                }
            />

            {sheet !== undefined ? (
                <ConnectionSheet
                    key={sheet?.id ?? 'new'}
                    open
                    connection={sheet}
                    onClose={() => {
                        setSheet(undefined)
                    }}
                />
            ) : null}

            {detail === null ? null : (
                <ConnectionDetailSheet
                    connectionId={detail.id}
                    onClose={() => {
                        setDetail(null)
                    }}
                />
            )}

            {repositories === null ? null : (
                <RepositoriesSheet
                    connection={repositories}
                    open
                    onClose={() => {
                        setRepositories(null)
                    }}
                />
            )}

            {webhook === null ? null : (
                <WebhookSheet
                    connection={webhook}
                    open
                    onClose={() => {
                        setWebhook(null)
                    }}
                />
            )}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={`Disconnect ${doomed?.name ?? 'this connection'}?`}
                consequence="The stored credential and its webhook secret are deleted. Previews already running keep running, but new deliveries, builds and status checks cannot use this connection."
                confirmLabel="Disconnect"
                confirmPhrase={doomed?.name}
                pending={remove.pending}
                onConfirm={() =>
                    doomed === null
                        ? undefined
                        : remove
                              .mutateAsync({
                                  params: { id: doomed.id },
                                  body: { confirm: true },
                              })
                              .then(() => {
                                  setDoomed(null)
                              })
                }
            />
        </PageFrame>
    )
}
