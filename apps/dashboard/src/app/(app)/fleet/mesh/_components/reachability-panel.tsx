'use client'

import { useState } from 'react'

import type {
    NetworkReachability,
    NetworkReachabilityPeer,
    NetworkPublicAccessPoint,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    InlineAlert,
    KeyValueList,
    NotChecked,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    TextInput,
    Time,
    type KeyValueItem,
    type Tone,
} from '@deployer/ui/dashboard'

import {
    useFleetReachability,
    useProbeFleetReachability,
    useSetReachabilityConfig,
} from '@/domains/fleet/hooks/mesh-hooks'

type AccessPoint = NetworkPublicAccessPoint

/** A configured access point that failed is a fault, not "not checked". */
function accessPointMark(point: AccessPoint): { tone: Tone; word: string } {
    if (!point.configured) return { tone: 'idle', word: 'Not configured' }
    if (point.reachable === null) return { tone: 'idle', word: 'Not checked' }
    return point.reachable
        ? { tone: 'live', word: 'Reachable' }
        : { tone: 'fault', word: 'Unreachable' }
}

const LINK_WORD: Record<
    NetworkReachabilityPeer['link']['path'],
    { tone: Tone; word: string }
> = {
    self: { tone: 'live', word: 'This node' },
    direct: { tone: 'live', word: 'Direct' },
    relay: { tone: 'fault', word: 'Relayed (degraded)' },
    trying: { tone: 'motion', word: 'Retrying' },
    passive: { tone: 'idle', word: 'Passive' },
}

function accessPointItems(point: AccessPoint): KeyValueItem[] {
    return [
        {
            label: 'State',
            value: <StatusMark {...accessPointMark(point)} />,
        },
        {
            label: 'Kind',
            value:
                point.kind === null
                    ? 'Not configured'
                    : point.kind === 'ip'
                      ? 'Public IP'
                      : point.kind === 'hostname'
                        ? 'Hostname'
                        : 'Tunnel',
        },
        { label: 'Address', value: point.address, mono: true },
        { label: 'Public URL', value: point.publicUrl, mono: true },
        {
            label: 'Provider',
            value: point.providerId,
            hidden: point.providerId === null,
        },
        {
            label: 'Tunnel',
            value: point.tunnelEnabled ? 'Enabled' : 'Not used',
        },
        {
            label: 'Latency',
            value:
                point.latencyMs === null
                    ? null
                    : `${String(point.latencyMs)} ms`,
            mono: true,
        },
        {
            label: 'HTTP status',
            value: point.statusCode === null ? null : String(point.statusCode),
            mono: true,
        },
        {
            label: 'Last checked',
            value:
                point.lastCheckedAt === null ? (
                    'Never'
                ) : (
                    <Time value={point.lastCheckedAt} />
                ),
        },
        {
            label: 'Last error',
            value: point.error,
            hidden: point.error === null,
        },
    ]
}

function AddressForm({ address }: { address: string | null }) {
    const save = useSetReachabilityConfig()
    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState(address ?? '')
    const [failure, setFailure] = useState<string | null>(null)

    if (!editing) {
        return (
            <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                    setDraft(address ?? '')
                    setFailure(null)
                    setEditing(true)
                }}
            >
                Change address
            </Button>
        )
    }

    async function submit(value: string | null) {
        setFailure(null)
        try {
            await save.mutateAsync({ publicAddress: value })
            setEditing(false)
        } catch (error) {
            setFailure(errorMessage(error))
        }
    }

    return (
        <div className="space-y-3">
            <Field
                label="Public address"
                hint="An IP or hostname that reaches this node. The fleet verifies it points here before storing it; clear it to let the access point fall back to the lanes."
            >
                <TextInput
                    value={draft}
                    mono
                    placeholder="203.0.113.10 or edge.example.com"
                    onChange={(event) => {
                        setDraft(event.target.value)
                    }}
                />
            </Field>
            {failure === null ? null : (
                <InlineAlert tone="warn" title="The address was not saved">
                    {failure}
                </InlineAlert>
            )}
            <div className="flex flex-wrap items-center gap-2">
                <Button
                    size="sm"
                    loading={save.isPending}
                    onClick={() => {
                        void submit(draft.trim() === '' ? null : draft.trim())
                    }}
                >
                    Save address
                </Button>
                <Button
                    size="sm"
                    variant="secondary"
                    disabled={save.isPending}
                    onClick={() => {
                        void submit(null)
                    }}
                >
                    Clear
                </Button>
                <Button
                    size="sm"
                    variant="quiet"
                    disabled={save.isPending}
                    onClick={() => {
                        setEditing(false)
                    }}
                >
                    Cancel
                </Button>
            </div>
        </div>
    )
}

/**
 * The reachability console: where this node is configured to be reachable, what
 * the live check saw, and the state of every mesh peer.
 *
 * Nothing here is inferred from emptiness. A block whose source did not answer
 * is named by the server in `notChecked`, and a peer with no published staleness
 * or last-seen time says "not reported" rather than claiming either.
 */
export function ReachabilityPanel() {
    const query = useFleetReachability()
    const probe = useProbeFleetReachability()
    const data: NetworkReachability | undefined = query.data

    return (
        <Panel
            title="Reachability"
            padded
            description="The address this node publishes, the live check of its public access point, and how each peer is reached."
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={probe.isPending || query.isFetching}
                    onClick={() => {
                        probe.mutate({})
                    }}
                >
                    Probe now
                </Button>
            }
        >
            {data === undefined ? (
                query.isError ? (
                    <ReadError
                        what="reachability"
                        onRetry={() => void query.refetch()}
                    />
                ) : (
                    <SkeletonRows rows={4} />
                )
            ) : (
                <div className="space-y-5">
                    {data.notChecked.length > 0 ? (
                        <NotChecked
                            sources={data.notChecked.map((source) =>
                                source === 'accessPoint'
                                    ? 'the public access point'
                                    : source === 'config'
                                      ? 'the address configuration'
                                      : 'the mesh peers'
                            )}
                            onRetry={() => void query.refetch()}
                        >
                            {data.detail ??
                                'The fleet did not answer for the named sources, so their blocks are missing rather than empty.'}
                        </NotChecked>
                    ) : null}

                    {data.mesh?.health === 'degraded' ? (
                        <InlineAlert
                            tone="warn"
                            title="The mesh reports itself degraded"
                        >
                            {data.mesh.lastError ??
                                'At least one member is stale or the overlay is not fully up. Peers below show their own state.'}
                        </InlineAlert>
                    ) : null}

                    <div className="grid gap-4 lg:grid-cols-2">
                        <div className="space-y-3">
                            <div className="flex items-center justify-between gap-3">
                                <h3 className="text-sm font-medium">
                                    Configured address
                                </h3>
                                <Badge>
                                    {data.config === null
                                        ? 'Not read'
                                        : data.config.publicAddress === null
                                          ? 'Not set'
                                          : (data.config.addressKind ??
                                            'Address')}
                                </Badge>
                            </div>
                            {data.config === null ? (
                                <p className="text-muted-foreground text-sm">
                                    The stored address could not be read.
                                </p>
                            ) : (
                                <>
                                    <KeyValueList
                                        items={[
                                            {
                                                label: 'Public address',
                                                value: data.config
                                                    .publicAddress,
                                                mono: true,
                                            },
                                            {
                                                label: 'Kind',
                                                value: data.config.addressKind,
                                            },
                                            {
                                                label: 'Updated',
                                                value: (
                                                    <Time
                                                        value={
                                                            data.config
                                                                .updatedAt
                                                        }
                                                    />
                                                ),
                                            },
                                        ]}
                                    />
                                    <AddressForm
                                        address={data.config.publicAddress}
                                    />
                                </>
                            )}
                        </div>
                        <div className="space-y-3">
                            <h3 className="text-sm font-medium">
                                Public access point
                            </h3>
                            {data.accessPoint === null ? (
                                <p className="text-muted-foreground text-sm">
                                    The live access point was not read. This is
                                    not the same as it being off.
                                </p>
                            ) : (
                                <KeyValueList
                                    items={accessPointItems(data.accessPoint)}
                                />
                            )}
                        </div>
                    </div>

                    <div className="space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-medium">Mesh peers</h3>
                            <Badge>{data.peers.length}</Badge>
                            {data.mesh === null ? null : (
                                <StatusMark
                                    tone={
                                        data.mesh.health === 'healthy'
                                            ? 'live'
                                            : data.mesh.health === 'degraded'
                                              ? 'fault'
                                              : 'idle'
                                    }
                                    word={
                                        data.mesh.health === 'healthy'
                                            ? 'Healthy'
                                            : data.mesh.health === 'degraded'
                                              ? 'Degraded'
                                              : 'Unavailable'
                                    }
                                />
                            )}
                        </div>
                        <DataTable
                            caption="Mesh peers as this node sees them"
                            rows={data.peers}
                            getRowId={(peer) => peer.memberId}
                            maxHeight="none"
                            minWidth={760}
                            columns={[
                                {
                                    id: 'name',
                                    header: 'Peer',
                                    primary: true,
                                    cell: (peer) => (
                                        <span className="flex flex-wrap items-center gap-2">
                                            <span>{peer.name}</span>
                                            {peer.self ? (
                                                <Badge>This node</Badge>
                                            ) : null}
                                            {peer.stale === true ? (
                                                <Badge>Stale</Badge>
                                            ) : null}
                                        </span>
                                    ),
                                },
                                {
                                    id: 'kind',
                                    header: 'Kind',
                                    cell: (peer) =>
                                        peer.kind === 'operator'
                                            ? 'Operator'
                                            : 'Node',
                                },
                                {
                                    id: 'address',
                                    header: 'Mesh address',
                                    cell: (peer) => (
                                        <span className="font-mono text-xs">
                                            {peer.address}
                                        </span>
                                    ),
                                },
                                {
                                    id: 'link',
                                    header: 'Path',
                                    cell: (peer) => {
                                        const mark = LINK_WORD[peer.link.path]
                                        return <StatusMark {...mark} />
                                    },
                                },
                                {
                                    id: 'endpoint',
                                    header: 'Endpoint',
                                    hideBelow: 'lg',
                                    cell: (peer) => (
                                        <span className="font-mono text-xs">
                                            {peer.link.endpoint ?? '—'}
                                        </span>
                                    ),
                                },
                                {
                                    id: 'seen',
                                    header: 'Last seen',
                                    hideBelow: 'sm',
                                    cell: (peer) =>
                                        peer.lastSeenAt === null ? (
                                            <span className="text-muted-foreground text-sm">
                                                Not reported
                                            </span>
                                        ) : (
                                            <Time value={peer.lastSeenAt} />
                                        ),
                                },
                                {
                                    id: 'handshake',
                                    header: 'Handshake',
                                    align: 'end',
                                    hideBelow: 'md',
                                    cell: (peer) =>
                                        peer.link.latestHandshakeAt === null ? (
                                            '—'
                                        ) : (
                                            <Time
                                                value={
                                                    peer.link.latestHandshakeAt
                                                }
                                            />
                                        ),
                                },
                            ]}
                            empty={
                                <EmptyState
                                    title={
                                        data.notChecked.includes('ingress')
                                            ? 'Peers not read'
                                            : 'No peers'
                                    }
                                    hint={
                                        data.notChecked.includes('ingress')
                                            ? 'The mesh agent did not answer, so this is not an empty mesh.'
                                            : 'The mesh reports no other members yet.'
                                    }
                                />
                            }
                        />
                    </div>
                </div>
            )}
        </Panel>
    )
}
