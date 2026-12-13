'use client'

import { RefreshCw } from 'lucide-react'

import type { MeshLocal } from '@deployer/bff-contracts'
import {
    Button,
    InlineAlert,
    KeyValueList,
    MonoId,
    PageFrame,
    PageHeader,
    Panel,
    SkeletonCard,
    StatusMark,
    Time,
    errorMessage,
    type KeyValueItem,
    type Tone,
} from '@deployer/ui/dashboard'

import {
    useMeshLocal,
    useMeshPeers,
    useMeshTopology,
} from '@/domains/fleet/hooks/mesh-hooks'

import { FleetTabs } from '../_components/fleet-tabs'

import { LookupPanel } from './_components/lookup-panel'
import { MeshTopologyPanel } from './_components/mesh-topology'
import { PeerTable } from './_components/peer-table'
import { ReachabilityPanel } from './_components/reachability-panel'

type MeshSlice = NonNullable<MeshLocal['mesh']>

function healthMark(health: MeshSlice['health']): { tone: Tone; word: string } {
    switch (health) {
        case 'healthy':
            return { tone: 'live', word: 'Healthy' }
        case 'degraded':
            return { tone: 'fault', word: 'Degraded' }
        case 'unavailable':
            return { tone: 'fault', word: 'Unavailable' }
        case null:
            return { tone: 'idle', word: 'Not reported' }
    }
}

/** The facts this console node knows about itself, without turning "not read" into "off". */
function localItems(data: MeshLocal): KeyValueItem[] {
    const overlay = data.overlay
    const mesh = data.mesh
    const items: KeyValueItem[] = [
        {
            label: 'Node',
            value: (
                <MonoId value={data.node.nodeId} short={12} label="node id" />
            ),
        },
        {
            label: 'Address',
            value: data.node.address === '' ? null : data.node.address,
            mono: true,
        },
        {
            label: 'Agent version',
            value: data.node.version ?? null,
            hidden: data.node.version === undefined || data.node.version === '',
        },
    ]

    if (overlay === null) {
        items.push({ label: 'Overlay', value: 'No overlay admission yet' })
    } else {
        items.push(
            { label: 'Overlay address', value: overlay.address, mono: true },
            { label: 'Overlay salt', value: String(overlay.salt) },
            {
                label: 'Admission attempts',
                value: String(overlay.attempts),
            },
            {
                label: 'Admission',
                value: (
                    <StatusMark
                        tone={overlay.admitted ? 'live' : 'fault'}
                        word={overlay.admitted ? 'Admitted' : 'Contested'}
                    />
                ),
            }
        )
    }

    if (mesh === null) return items

    items.push(
        { label: 'Health', value: <StatusMark {...healthMark(mesh.health)} /> },
        {
            label: 'Interface',
            value: (
                <StatusMark
                    tone={mesh.interfaceUp ? 'live' : 'idle'}
                    word={mesh.interfaceUp ? 'Up' : 'Down'}
                />
            ),
        },
        {
            label: 'Mesh address',
            value: mesh.address,
            mono: true,
        },
        {
            label: 'Listen port',
            value: mesh.listenPort === null ? null : String(mesh.listenPort),
        },
        {
            label: 'Last gossip',
            value:
                mesh.lastGossipAt === null ? null : (
                    <Time value={mesh.lastGossipAt} />
                ),
        },
        {
            label: 'Last error',
            value: mesh.lastError,
            hidden: mesh.lastError === null,
        }
    )

    return items
}

export default function FleetMeshPage() {
    const peers = useMeshPeers()
    const local = useMeshLocal()
    const topology = useMeshTopology()
    const localData = local.data

    const refresh = () => {
        void peers.refetch()
        void local.refetch()
    }

    return (
        <PageFrame>
            <PageHeader
                title="Mesh"
                description="The peers this mesh can reach, the live topology, this node’s overlay state, and where a service lookup would land."
                actions={
                    <Button
                        variant="secondary"
                        loading={peers.isFetching || local.isFetching}
                        onClick={refresh}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />
            <FleetTabs />

            <ReachabilityPanel />

            <PeerTable
                data={peers.data}
                pending={peers.isFetching}
                failed={peers.isError}
                onRetry={refresh}
            />

            <MeshTopologyPanel
                snapshot={topology.snapshot}
                streaming={topology.streaming}
                failed={topology.failed}
            />

            <Panel
                title="This node"
                description="Who this console node is on the overlay, and what its mesh agent reports."
                padded
            >
                {localData === undefined ? (
                    local.isError ? (
                        <InlineAlert
                            tone="warn"
                            title="The mesh did not report this node"
                        >
                            {errorMessage(local.error)}
                        </InlineAlert>
                    ) : (
                        <div role="status" aria-live="polite">
                            <SkeletonCard lines={5} />
                            <span className="sr-only">Reading this node</span>
                        </div>
                    )
                ) : (
                    <div className="space-y-3">
                        <KeyValueList items={localItems(localData)} />
                        {localData.mesh === null ? (
                            <InlineAlert
                                tone="warn"
                                title="The mesh slice was not read"
                            >
                                {localData.meshError ??
                                    'The agent did not say why.'}
                            </InlineAlert>
                        ) : null}
                    </div>
                )}
            </Panel>

            <LookupPanel />
        </PageFrame>
    )
}
