'use client'

import type { MeshPeer, MeshPeers } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    MonoId,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'
import type { DataTableColumn } from '@deployer/ui/dashboard'

import { LOCAL_BADGE, toPercent } from '@/domains/fleet/models/labels'
import { peerStateTone, peerStateWord } from '@/domains/fleet/models/mesh-model'
import { AppLink } from '@/lib/nav/app-link'
import { FleetMembership, FleetNodesNodeId } from '@/routes'

/** How the overlay reaches a member, as one word. A node with no link is not silently "direct". */
const LINK_WORDS: Record<NonNullable<MeshPeer['link']>, string> = {
    self: 'This node',
    direct: 'Direct',
    trying: 'Trying',
    relay: 'Relayed',
    passive: 'Passive',
}

function linkWord(link: MeshPeer['link']): string {
    return link === null ? 'Not reported' : LINK_WORDS[link]
}

function loadWord(load: number | null): string {
    if (load === null) return 'Idle'
    return `${String(toPercent(load) ?? 0)}%`
}

const COLUMNS: readonly DataTableColumn<MeshPeer>[] = [
    {
        id: 'member',
        header: 'Member',
        primary: true,
        cell: (peer) => (
            <span className="flex flex-wrap items-center gap-2">
                <AppLink
                    href={FleetNodesNodeId({ nodeId: peer.nodeId })}
                    className="hover:underline"
                >
                    <MonoId
                        value={peer.nodeId}
                        short={12}
                        copy={false}
                        label="node id"
                    />
                </AppLink>
                {peer.isSelf ? <Badge>{LOCAL_BADGE}</Badge> : null}
            </span>
        ),
    },
    {
        id: 'state',
        header: 'State',
        cell: (peer) => (
            <StatusMark
                tone={peerStateTone(peer.state)}
                word={peerStateWord(peer.state)}
            />
        ),
    },
    {
        id: 'link',
        header: 'Link',
        hideBelow: 'sm',
        cell: (peer) => linkWord(peer.link),
    },
    {
        id: 'replicas',
        header: 'Replicas',
        align: 'end',
        cell: (peer) => String(peer.replicas),
    },
    {
        id: 'load',
        header: 'Load',
        align: 'end',
        hideBelow: 'md',
        cell: (peer) => loadWord(peer.load),
    },
    {
        id: 'lastSeen',
        header: 'Last seen',
        align: 'end',
        hideBelow: 'lg',
        cell: (peer) =>
            peer.lastSeenAt === null ? (
                'Never'
            ) : (
                <Time value={peer.lastSeenAt} />
            ),
    },
]

/**
 * The peers the mesh agent reports. A failed read is a ReadError, never an empty table; an
 * agent that did not answer is its own warning rather than "no member is connected".
 */
export function PeerTable({
    data,
    pending,
    failed,
    onRetry,
}: {
    data: MeshPeers | undefined
    pending: boolean
    failed: boolean
    onRetry: () => void
}) {
    if (data === undefined) {
        return failed ? (
            <ReadError what="the mesh" onRetry={onRetry} />
        ) : (
            <DataTable
                caption="Mesh peers"
                rows={[]}
                getRowId={(peer) => peer.nodeId}
                columns={COLUMNS}
                loading={pending}
                link={AppLink}
            />
        )
    }

    const linksUnread = data.notChecked.includes('links')

    return (
        <div className="space-y-3">
            {failed ? (
                <InlineAlert
                    tone="warn"
                    title="Couldn’t refresh the mesh"
                    action={
                        <Button size="sm" variant="secondary" onClick={onRetry}>
                            Try again
                        </Button>
                    }
                >
                    Showing the peers from the last read; this is not the
                    current state.
                </InlineAlert>
            ) : null}

            {linksUnread ? (
                <InlineAlert
                    tone="warn"
                    title="The overlay links were not read"
                >
                    Relay paths and last-seen times could not be read, so the
                    Link and Last seen columns may be missing.
                </InlineAlert>
            ) : null}

            <DataTable
                caption="Mesh peers"
                rows={data.peers}
                getRowId={(peer) => peer.nodeId}
                columns={COLUMNS}
                pending={pending}
                error={
                    data.available ? undefined : (
                        <InlineAlert
                            tone="warn"
                            title="The mesh agent did not report the peers"
                            action={
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={onRetry}
                                >
                                    Try again
                                </Button>
                            }
                        >
                            {data.error ??
                                'This is not an empty swarm; the agent did not answer.'}
                        </InlineAlert>
                    )
                }
                empty={
                    <EmptyState
                        title="No member is connected"
                        hint="The mesh agent answered but knows no member yet. A node joins from Membership."
                        action={
                            <Button asChild variant="secondary">
                                <AppLink href={FleetMembership()}>
                                    Open Membership
                                </AppLink>
                            </Button>
                        }
                    />
                }
                link={AppLink}
            />
        </div>
    )
}
