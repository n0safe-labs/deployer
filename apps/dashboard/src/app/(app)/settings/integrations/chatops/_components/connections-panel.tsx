'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'

import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    StatusMark,
} from '@deployer/ui/dashboard'

import {
    useChatopsConnections,
    useDisableChatopsConnection,
} from '@/domains/chatops/hooks'
import {
    capabilitiesText,
    connectionMark,
    providerLabel,
    type ChatopsConnection,
} from '@/domains/chatops/model'

import { ConnectionSheet } from './connection-sheet'

function SecretBadge({
    label,
    configured,
}: {
    label: string
    configured: boolean
}) {
    return (
        <Badge>
            {label} {configured ? 'configured' : 'not set'}
        </Badge>
    )
}

/**
 * Settings → Integrations → ChatOps → Connections.
 *
 * Secrets show only as configured/not-set badges; the values are write-only
 * in the sheet and never read back here.
 */
export function ConnectionsPanel({ canAdmin }: { canAdmin: boolean }) {
    const query = useChatopsConnections()
    const disable = useDisableChatopsConnection()
    // `undefined` closed, `null` adds, a connection edits.
    const [sheet, setSheet] = useState<ChatopsConnection | null | undefined>(
        undefined
    )
    const [doomed, setDoomed] = useState<ChatopsConnection | null>(null)
    const rows: readonly ChatopsConnection[] = query.data ?? []

    return (
        <Panel
            title="Connections"
            description="Chat workspaces commands are accepted from. Disabling one keeps its configuration and stops it accepting commands."
            meta={
                query.data === undefined
                    ? undefined
                    : `${String(rows.length)} ${rows.length === 1 ? 'connection' : 'connections'}`
            }
            actions={
                canAdmin ? (
                    <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                            setSheet(null)
                        }}
                    >
                        <Plus aria-hidden />
                        Add connection
                    </Button>
                ) : undefined
            }
        >
            <DataTable<ChatopsConnection>
                caption="ChatOps connections"
                rows={rows}
                getRowId={(row) => row.id}
                minWidth={920}
                loading={query.isPending}
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what="the ChatOps connections"
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : undefined
                }
                columns={[
                    {
                        id: 'name',
                        header: 'Connection',
                        primary: true,
                        cell: (row) => (
                            <span className="flex flex-col gap-0.5">
                                <span className="font-medium">{row.name}</span>
                                <span className="text-muted-foreground text-xs">
                                    {providerLabel(row.provider)} ·{' '}
                                    <span className="font-mono">
                                        {row.workspaceId}
                                    </span>
                                </span>
                            </span>
                        ),
                    },
                    {
                        id: 'state',
                        header: 'State',
                        cell: (row) => <StatusMark {...connectionMark(row)} />,
                    },
                    {
                        id: 'secrets',
                        header: 'Secrets',
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="flex flex-wrap gap-1.5">
                                <SecretBadge
                                    label="Signing"
                                    configured={row.signingSecretConfigured}
                                />
                                <SecretBadge
                                    label="Bot token"
                                    configured={row.botTokenConfigured}
                                />
                                {row.publicKeyConfigured ? (
                                    <SecretBadge
                                        label="Public key"
                                        configured
                                    />
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'capabilities',
                        header: 'Capabilities',
                        hideBelow: 'md',
                        cell: (row) => (
                            <span className="text-muted-foreground text-sm">
                                {capabilitiesText(row.capabilities) === ''
                                    ? '—'
                                    : capabilitiesText(row.capabilities)}
                            </span>
                        ),
                    },
                    {
                        id: 'app',
                        header: 'App',
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="font-mono text-xs">
                                {row.appId ?? '—'}
                            </span>
                        ),
                    },
                ]}
                empty={
                    <EmptyState
                        title="No ChatOps connection yet"
                        hint={
                            canAdmin
                                ? 'Connect Slack, Discord or Teams to run platform commands from chat.'
                                : 'A platform administrator can connect a chat workspace.'
                        }
                        action={
                            canAdmin ? (
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        setSheet(null)
                                    }}
                                >
                                    <Plus aria-hidden />
                                    Add connection
                                </Button>
                            ) : undefined
                        }
                    />
                }
                rowActions={(row) =>
                    canAdmin
                        ? [
                              {
                                  label: 'Edit',
                                  onSelect: () => {
                                      setSheet(row)
                                  },
                              },
                              {
                                  label: 'Disable',
                                  tone: 'danger' as const,
                                  separatorBefore: true,
                                  disabled:
                                      row.status === 'disabled' ||
                                      disable.isPending,
                                  onSelect: () => {
                                      setDoomed(row)
                                  },
                              },
                          ]
                        : []
                }
                rowActionsLabel={(row) =>
                    `Actions for the connection ${row.name}`
                }
            />

            {sheet !== undefined ? (
                <ConnectionSheet
                    key={sheet?.id ?? 'new'}
                    connection={sheet}
                    onClose={() => {
                        setSheet(undefined)
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={`Disable ${doomed?.name ?? 'this connection'}?`}
                consequence="The workspace stops accepting commands immediately. Its configuration, secrets and invocation history are kept, and it can be re-enabled by editing it."
                confirmLabel="Disable connection"
                destructive
                pending={disable.pending}
                onConfirm={async () => {
                    if (doomed === null) return
                    await disable.mutateAsync(doomed.id)
                    setDoomed(null)
                }}
            />
        </Panel>
    )
}
