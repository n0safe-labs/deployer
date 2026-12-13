'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'

import {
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
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import {
    useRevokeWorkloadIdentity,
    useWorkloadIdentities,
} from '@/domains/workload-identity/hooks'
import {
    identityMark,
    identityScopeLabel,
    ttlLabel,
    type WorkloadIdentity,
} from '@/domains/workload-identity/model'

import { IdentitySheet } from './_components/identity-sheet'

/**
 * Settings → Workload identity.
 *
 * Federated identities a workload exchanges for a capped platform token.
 * The rows carry issuer/subject/audience facts and the grant ceiling, so
 * they are administrator surface; the server stays the authority.
 */
export default function WorkloadIdentityPage() {
    const canAdmin = useCan('settings:manage')
    const query = useWorkloadIdentities()
    const revoke = useRevokeWorkloadIdentity()
    // `undefined` closed, `null` adds, an identity edits.
    const [sheet, setSheet] = useState<WorkloadIdentity | null | undefined>(
        undefined
    )
    const [doomed, setDoomed] = useState<WorkloadIdentity | null>(null)
    const rows: readonly WorkloadIdentity[] = query.data ?? []

    if (!canAdmin) {
        return (
            <PageFrame>
                <PageHeader
                    title="Workload identity"
                    description="Federated identities workloads exchange for a capped platform token."
                />
                <InlineAlert title="Not available to your role">
                    Workload identities name who may exchange a token and what
                    it may grant: only a platform administrator can read or
                    change them.
                </InlineAlert>
            </PageFrame>
        )
    }

    return (
        <PageFrame>
            <PageHeader
                title="Workload identity"
                description="Federated identities a workload proves to an issuer, exchanged for a token capped by the granted role, scopes and TTL on each row."
                actions={
                    <Button
                        variant="primary"
                        onClick={() => {
                            setSheet(null)
                        }}
                    >
                        <Plus aria-hidden />
                        Add identity
                    </Button>
                }
            />
            <DataTable<WorkloadIdentity>
                caption="Workload identities"
                rows={rows}
                getRowId={(row) => row.id}
                minWidth={1080}
                loading={query.isPending}
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what="the workload identities"
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : undefined
                }
                columns={[
                    {
                        id: 'name',
                        header: 'Identity',
                        primary: true,
                        cell: (row) => (
                            <span className="flex flex-col gap-0.5">
                                <span className="font-medium break-words">
                                    {row.name}
                                </span>
                                <span className="text-muted-foreground font-mono text-xs break-all">
                                    {row.issuer}
                                </span>
                            </span>
                        ),
                    },
                    {
                        id: 'subject',
                        header: 'Subject',
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="font-mono text-xs break-all">
                                {row.subject}
                            </span>
                        ),
                    },
                    {
                        id: 'audience',
                        header: 'Audience',
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="font-mono text-xs break-all">
                                {row.audience}
                            </span>
                        ),
                    },
                    {
                        id: 'scope',
                        header: 'Scope',
                        hideBelow: 'md',
                        cell: (row) => (
                            <span className="text-sm">
                                {identityScopeLabel(row)}
                            </span>
                        ),
                    },
                    {
                        id: 'role',
                        header: 'Granted role',
                        cell: (row) => (
                            <span className="font-mono text-xs">
                                {row.grantedRole}
                            </span>
                        ),
                    },
                    {
                        id: 'ttl',
                        header: 'Max TTL',
                        hideBelow: 'lg',
                        align: 'end',
                        cell: (row) => (
                            <span className="text-sm">
                                {ttlLabel(row.maxTtlSeconds)}
                            </span>
                        ),
                    },
                    {
                        id: 'state',
                        header: 'State',
                        cell: (row) => <StatusMark {...identityMark(row)} />,
                    },
                    {
                        id: 'exchanged',
                        header: 'Last exchanged',
                        hideBelow: 'md',
                        align: 'end',
                        cell: (row) =>
                            row.lastExchangedAt === null ? (
                                <span className="text-muted-foreground">
                                    Never
                                </span>
                            ) : (
                                <Time value={row.lastExchangedAt} />
                            ),
                    },
                    {
                        id: 'expires',
                        header: 'Expires',
                        hideBelow: 'lg',
                        align: 'end',
                        cell: (row) =>
                            row.expiresAt === null ? (
                                <span className="text-muted-foreground">
                                    Never
                                </span>
                            ) : (
                                <Time value={row.expiresAt} mode="absolute" />
                            ),
                    },
                ]}
                empty={
                    <EmptyState
                        title="No workload identity yet"
                        hint="Add one identity per workload: name its issuer, subject and audience, and cap what an exchange may grant."
                        action={
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setSheet(null)
                                }}
                            >
                                <Plus aria-hidden />
                                Add identity
                            </Button>
                        }
                    />
                }
                rowActions={(row) => [
                    {
                        label: 'Edit',
                        onSelect: () => {
                            setSheet(row)
                        },
                    },
                    {
                        label: 'Revoke',
                        tone: 'danger' as const,
                        separatorBefore: true,
                        disabled: row.status === 'revoked',
                        onSelect: () => {
                            setDoomed(row)
                        },
                    },
                ]}
                rowActionsLabel={(row) =>
                    `Actions for the identity ${row.name}`
                }
            />

            {sheet !== undefined ? (
                <IdentitySheet
                    key={sheet?.id ?? 'new'}
                    identity={sheet}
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
                title={`Revoke ${doomed?.name ?? 'this identity'}?`}
                consequence="The workload can no longer exchange a token under this identity. Tokens already issued keep working until their own TTL ends."
                confirmLabel="Revoke identity"
                destructive
                pending={revoke.pending}
                onConfirm={async () => {
                    if (doomed === null) return
                    await revoke.mutateAsync(doomed.id)
                    setDoomed(null)
                }}
            />
        </PageFrame>
    )
}
