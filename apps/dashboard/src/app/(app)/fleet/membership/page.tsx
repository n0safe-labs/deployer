'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { FleetGuest, FleetJoinToken } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    MonoId,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SearchInput,
    StatusMark,
    Time,
    shortId,
    type Tone,
} from '@deployer/ui/dashboard'

import {
    useFleetMembership,
    useRetryOverlay,
    useRevokeGuest,
    useRevokeJoinToken,
} from '@/domains/fleet/hooks'
import { LOCAL_BADGE } from '@/domains/fleet/models/labels'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { FleetNodesNodeId } from '@/routes'

import { FleetTabs } from '../_components/fleet-tabs'
import { IssueTokenButton } from '../_components/issue-token-button'

const SOURCE_WORDS: Record<string, string> = {
    members: 'the mesh members',
    overlay: 'this console node’s mesh address',
    guests: 'guest admissions',
    joinTokens: 'join tokens',
}

const TOKEN_STATUS: Record<
    FleetJoinToken['status'],
    { tone: Tone; word: string }
> = {
    active: { tone: 'live', word: 'Active' },
    expired: { tone: 'idle', word: 'Expired' },
    revoked: { tone: 'idle', word: 'Revoked' },
}

/** The admission trail is a running log; keep the most recent entries on the page. */
const TRAIL_LIMIT = 50

const LIST = { q: param.string() }

export default function FleetMembershipPage() {
    const { state, set } = useUrlState(LIST)
    const query = useFleetMembership()
    const data = query.data
    const retry = () => void query.refetch()
    const retryOverlay = useRetryOverlay()
    const revokeToken = useRevokeJoinToken()
    const revokeGuest = useRevokeGuest()
    const [token, setToken] = useState<FleetJoinToken | null>(null)
    const [guest, setGuest] = useState<FleetGuest | null>(null)
    const [retrying, setRetrying] = useState(false)

    const notChecked = data?.notChecked ?? []
    const unread = (source: string) => notChecked.includes(source as never)
    const wholeFailure = query.isError && !data

    const tokens = data?.joinTokens ?? []
    const needle = state.q.trim().toLowerCase()
    const tokenRows = tokens.filter(
        (row) =>
            needle === '' ||
            row.id.toLowerCase().includes(needle) ||
            TOKEN_STATUS[row.status].word.toLowerCase().includes(needle)
    )
    const guestEvents = data?.guestEvents ?? []
    const trail = guestEvents.slice(-TRAIL_LIMIT)

    return (
        <PageFrame>
            <PageHeader
                title="Membership"
                description="Who is connected to the mesh, how a new node joins, and the guests who are let in for a while."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <IssueTokenButton kind="node" variant="primary" />
                    </>
                }
            />
            <FleetTabs />

            {wholeFailure ? (
                <ReadError what="mesh membership" onRetry={retry} />
            ) : (
                <>
                    {data?.membersError ? (
                        <InlineAlert
                            tone="warn"
                            title="The mesh agent did not report the members"
                        >
                            {data.membersError}
                        </InlineAlert>
                    ) : null}

                    <DataTable
                        caption="Mesh members"
                        rows={data?.members ?? []}
                        getRowId={(member) => member.nodeId}
                        columns={[
                            {
                                id: 'name',
                                header: 'Member',
                                primary: true,
                                cell: (member) => (
                                    <span className="flex items-center gap-2">
                                        <AppLink
                                            href={FleetNodesNodeId({
                                                nodeId: member.nodeId,
                                            })}
                                            className="hover:underline"
                                        >
                                            {member.name}
                                        </AppLink>
                                        {member.local ? (
                                            <Badge>{LOCAL_BADGE}</Badge>
                                        ) : null}
                                    </span>
                                ),
                            },
                            {
                                id: 'address',
                                header: 'Mesh address',
                                hideBelow: 'sm',
                                cell: (member) =>
                                    member.address === null ? (
                                        <span className="text-muted-foreground">
                                            No agent
                                        </span>
                                    ) : (
                                        <span className="font-mono text-xs">
                                            {member.address}
                                        </span>
                                    ),
                            },
                            {
                                id: 'version',
                                header: 'Agent version',
                                hideBelow: 'md',
                                cell: (member) =>
                                    member.version ?? 'Not reported',
                            },
                            {
                                id: 'replicas',
                                header: 'Replicas',
                                align: 'end',
                                cell: (member) => String(member.replicas),
                            },
                        ]}
                        loading={query.isPending}
                        notChecked={
                            unread('members') &&
                            (data?.members.length ?? 0) === 0 ? (
                                <NotChecked
                                    sources={[
                                        SOURCE_WORDS.members ?? 'members',
                                    ]}
                                    onRetry={retry}
                                />
                            ) : undefined
                        }
                        empty={
                            <EmptyState
                                title="No member is connected"
                                hint="Issue a join token and run the join command on a new machine to add the first one."
                                action={
                                    <IssueTokenButton
                                        kind="node"
                                        variant="primary"
                                    />
                                }
                            />
                        }
                        link={AppLink}
                    />

                    <Panel
                        title="This console node’s mesh address"
                        description="Settled from a salt when the node joined. A collision means another member holds the same address."
                        padded
                        actions={
                            data?.overlay && !data.overlay.admitted ? (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                        setRetrying(true)
                                    }}
                                >
                                    Retry address
                                </Button>
                            ) : undefined
                        }
                    >
                        {unread('overlay') ? (
                            <NotChecked
                                sources={[SOURCE_WORDS.overlay ?? 'overlay']}
                                onRetry={retry}
                            />
                        ) : data?.overlay ? (
                            <div className="space-y-3">
                                <KeyValueList
                                    items={[
                                        {
                                            label: 'Address',
                                            value: data.overlay.address,
                                            mono: true,
                                        },
                                        {
                                            label: 'Salt',
                                            value: String(data.overlay.salt),
                                        },
                                        {
                                            label: 'Attempts',
                                            value: String(
                                                data.overlay.attempts
                                            ),
                                        },
                                        {
                                            label: 'State',
                                            value: (
                                                <StatusMark
                                                    tone={
                                                        data.overlay.admitted
                                                            ? 'live'
                                                            : 'fault'
                                                    }
                                                    word={
                                                        data.overlay.admitted
                                                            ? 'Admitted'
                                                            : 'Contested'
                                                    }
                                                />
                                            ),
                                        },
                                    ]}
                                />
                                {data.overlay.admitted ? null : (
                                    <InlineAlert
                                        tone="warn"
                                        title="Another member holds this address"
                                    >
                                        Every salt in the window is taken by a
                                        member with a lower id. Retry to settle
                                        on the next one.
                                    </InlineAlert>
                                )}
                            </div>
                        ) : (
                            <p className="text-muted-foreground text-sm">
                                This console node has no mesh agent, so it has
                                no mesh address.
                            </p>
                        )}
                    </Panel>

                    <DataTable<FleetJoinToken>
                        caption="Join tokens"
                        rows={tokenRows}
                        getRowId={(row) => row.id}
                        columns={[
                            {
                                id: 'id',
                                header: 'Token',
                                primary: true,
                                cell: (row) => (
                                    <MonoId
                                        value={row.id}
                                        short={12}
                                        label="join token id"
                                    />
                                ),
                            },
                            {
                                id: 'status',
                                header: 'Status',
                                cell: (row) => (
                                    <StatusMark {...TOKEN_STATUS[row.status]} />
                                ),
                            },
                            {
                                id: 'expires',
                                header: 'Expires',
                                align: 'end',
                                cell: (row) => <Time value={row.expiresAt} />,
                            },
                        ]}
                        toolbar={
                            <div className="flex flex-wrap items-center gap-3">
                                <SearchInput
                                    className="max-w-xs"
                                    aria-label="Search join tokens"
                                    placeholder="Search token id or state"
                                    value={state.q}
                                    onValueChange={(q) => {
                                        set({ q })
                                    }}
                                    debounceMs={250}
                                />
                            </div>
                        }
                        loading={query.isPending}
                        notChecked={
                            unread('joinTokens') ? (
                                <NotChecked
                                    sources={[
                                        SOURCE_WORDS.joinTokens ??
                                            'join tokens',
                                    ]}
                                    onRetry={retry}
                                />
                            ) : undefined
                        }
                        empty={
                            needle === '' || tokens.length === 0 ? (
                                <EmptyState
                                    title="No join token is open"
                                    hint="Tokens you issue for new nodes are listed here until they expire."
                                    action={<IssueTokenButton kind="node" />}
                                />
                            ) : (
                                <EmptyState
                                    title="No join token matches"
                                    hint="Search the token id or its state, or clear the search to see every token."
                                    action={
                                        <Button
                                            variant="secondary"
                                            onClick={() => {
                                                set({ q: '' })
                                            }}
                                        >
                                            Clear search
                                        </Button>
                                    }
                                />
                            )
                        }
                        footer={
                            tokens.length === 0 ? undefined : (
                                <p className="text-muted-foreground px-4 py-3 text-sm">
                                    Showing {tokenRows.length} of{' '}
                                    {tokens.length} join tokens. This read is
                                    not paginated. After a restart a token still
                                    expires on time, but it can no longer be
                                    listed or revoked here.
                                </p>
                            )
                        }
                        rowActions={(row) =>
                            row.status === 'active'
                                ? [
                                      {
                                          label: 'Revoke token',
                                          tone: 'danger' as const,
                                          onSelect: () => {
                                              setToken(row)
                                          },
                                      },
                                  ]
                                : []
                        }
                        rowActionsLabel={(row) =>
                            `Actions for token ${shortId(row.id, 8)}`
                        }
                    />

                    <DataTable<FleetGuest>
                        caption="Guest admissions"
                        rows={data?.guests ?? []}
                        getRowId={(row) => row.nodeId}
                        columns={[
                            {
                                id: 'node',
                                header: 'Guest',
                                primary: true,
                                cell: (row) => (
                                    <MonoId
                                        value={row.nodeId}
                                        short={12}
                                        label="guest id"
                                    />
                                ),
                            },
                            {
                                id: 'kind',
                                header: 'Kind',
                                hideBelow: 'sm',
                                cell: (row) =>
                                    row.kind === 'operator'
                                        ? 'Operator'
                                        : 'Node',
                            },
                            {
                                id: 'scope',
                                header: 'May reach',
                                hideBelow: 'md',
                                cell: (row) =>
                                    row.scope.length === 0
                                        ? 'Default scope'
                                        : row.scope.join(', '),
                            },
                            {
                                id: 'issuer',
                                header: 'Issued by',
                                hideBelow: 'lg',
                                cell: (row) => row.issuer,
                            },
                            {
                                id: 'expires',
                                header: 'Expires',
                                align: 'end',
                                cell: (row) =>
                                    row.expiresAt === null ? (
                                        'Never'
                                    ) : (
                                        <Time value={row.expiresAt} />
                                    ),
                            },
                        ]}
                        toolbar={<IssueTokenButton kind="guest" />}
                        loading={query.isPending}
                        notChecked={
                            unread('guests') ? (
                                <NotChecked
                                    sources={[SOURCE_WORDS.guests ?? 'guests']}
                                    onRetry={retry}
                                />
                            ) : undefined
                        }
                        empty={
                            <EmptyState
                                title="No guest is admitted"
                                hint="Let a contractor’s laptop in for up to an hour with a time-boxed admission."
                            />
                        }
                        rowActions={(row) => [
                            {
                                label: 'Revoke guest',
                                tone: 'danger' as const,
                                onSelect: () => {
                                    setGuest(row)
                                },
                            },
                        ]}
                        rowActionsLabel={(row) =>
                            `Actions for guest ${row.nodeId}`
                        }
                    />

                    <Panel
                        title="Admissions trail"
                        meta={String(data?.guestEvents.length ?? 0)}
                    >
                        {unread('guests') ? (
                            <NotChecked
                                sources={[SOURCE_WORDS.guests ?? 'guests']}
                                onRetry={retry}
                            />
                        ) : guestEvents.length === 0 ? (
                            <EmptyState
                                title="No admission event yet"
                                hint="Issuing, redeeming, expiring and revoking an admission is recorded here."
                            />
                        ) : (
                            <>
                                <ul className="divide-border divide-y">
                                    {trail.map((event, index) => (
                                        <li
                                            key={`${event.at}:${String(index)}`}
                                            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm"
                                        >
                                            <span>
                                                <span className="font-medium capitalize">
                                                    {event.action}
                                                </span>{' '}
                                                <span className="font-mono text-xs">
                                                    {event.subject}
                                                </span>
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {event.actor}{' '}
                                                <Time value={event.at} />
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                                {guestEvents.length > TRAIL_LIMIT ? (
                                    <p className="text-muted-foreground border-border border-t px-4 py-2 text-xs">
                                        Showing the latest {TRAIL_LIMIT} of{' '}
                                        {guestEvents.length} events.
                                    </p>
                                ) : null}
                            </>
                        )}
                    </Panel>
                </>
            )}

            <ConfirmDialog
                open={token !== null}
                onOpenChange={(open) => {
                    if (!open) setToken(null)
                }}
                title={`Revoke token ${token === null ? '' : shortId(token.id, 8)}?`}
                consequence="The agent refuses this token from now on. A node that has not redeemed it cannot join with it."
                confirmLabel="Revoke token"
                destructive
                pending={revokeToken.pending}
                onConfirm={() =>
                    token ? revokeToken.mutateAsync(token.id) : undefined
                }
            />
            <ConfirmDialog
                open={guest !== null}
                onOpenChange={(open) => {
                    if (!open) setGuest(null)
                }}
                title={`Revoke guest ${guest?.nodeId ?? ''}?`}
                consequence="The guest is blocked now and forgotten on every node that honours the replicated block."
                confirmLabel="Revoke guest"
                destructive
                pending={revokeGuest.pending}
                onConfirm={() =>
                    guest ? revokeGuest.mutateAsync(guest.nodeId) : undefined
                }
            />
            <ConfirmDialog
                open={retrying}
                onOpenChange={setRetrying}
                title="Retry this console node’s mesh address?"
                consequence="The node settles on the next salt. The agent applies it on its next overlay pass, and connections on the old address drop."
                confirmLabel="Retry address"
                pending={retryOverlay.pending}
                onConfirm={() => retryOverlay.mutateAsync()}
            />
        </PageFrame>
    )
}
