'use client'

import { useId, useMemo } from 'react'

import type { MeshTopology } from '@deployer/bff-contracts'
import {
    EmptyState,
    InlineAlert,
    Panel,
    StatusMark,
    shortId,
} from '@deployer/ui/dashboard'

import { toPercent } from '@/domains/fleet/models/labels'
import {
    layoutMeshTopology,
    topologyState,
} from '@/domains/fleet/models/mesh-model'

function loadWord(load: number | null): string {
    return load === null ? 'Idle' : `${String(toPercent(load) ?? 0)}%`
}

/**
 * The live topology. It is a picture, not a control: the peers table above is the keyboard
 * path, and the SVG carries a title and a description with the same facts.
 */
export function MeshTopologyPanel({
    snapshot,
    streaming,
    failed,
}: {
    snapshot: MeshTopology | null
    streaming: boolean
    failed: boolean
}) {
    const titleId = useId()
    const descId = useId()
    const state = topologyState(snapshot)
    const layout = useMemo(
        () =>
            layoutMeshTopology({
                nodes: snapshot?.nodes ?? [],
                replicas: snapshot?.replicas ?? [],
            }),
        [snapshot]
    )

    const feed = failed
        ? { tone: 'idle' as const, word: 'Reconnecting' }
        : snapshot === null
          ? { tone: 'idle' as const, word: 'Connecting' }
          : streaming
            ? { tone: 'live' as const, word: 'Live' }
            : { tone: 'idle' as const, word: 'Waiting' }

    const members = snapshot?.nodes.length ?? 0
    const replicas = snapshot?.replicas.length ?? 0
    const selfId = snapshot?.nodes.find((node) => node.isSelf)?.nodeId ?? null
    const idleMembers =
        snapshot?.nodes.filter((node) => node.replicas === 0).length ?? 0

    const summary =
        snapshot === null
            ? 'No snapshot has arrived yet.'
            : `${String(members)} ${members === 1 ? 'member' : 'members'} and ${String(replicas)} ${replicas === 1 ? 'replica' : 'replicas'}. ${snapshot.nodes
                  .map(
                      (node) =>
                          `${shortId(node.nodeId)} runs ${String(node.replicas)} ${node.replicas === 1 ? 'replica' : 'replicas'} at ${loadWord(node.load)}`
                  )
                  .join(
                      '; '
                  )}.${selfId === null ? '' : ` ${shortId(selfId)} is this node.`}`

    return (
        <Panel
            title="Topology"
            description="Every member the answering agent can see, joined to the node that answered."
            meta={
                snapshot === null
                    ? undefined
                    : `${String(members)} ${members === 1 ? 'member' : 'members'} · ${String(replicas)} ${replicas === 1 ? 'replica' : 'replicas'}`
            }
            actions={<StatusMark {...feed} />}
        >
            {state === 'loading' ? (
                <div className="p-4">
                    <p className="text-muted-foreground text-sm">
                        Waiting for the mesh agent’s first snapshot.
                    </p>
                </div>
            ) : state === 'unavailable' ? (
                <div className="p-4">
                    <InlineAlert
                        tone="warn"
                        title="The mesh agent did not answer"
                    >
                        {snapshot?.error ??
                            'The topology could not be read, so this is not an empty swarm.'}
                    </InlineAlert>
                </div>
            ) : state === 'empty' ? (
                <EmptyState
                    title="No member is connected"
                    hint="The mesh agent answered but knows no member yet. A node joins from Membership."
                />
            ) : (
                <div className="space-y-3">
                    {state === 'degraded' ? (
                        <div className="px-4 pt-4">
                            <InlineAlert
                                tone="warn"
                                title="Some members run no replica"
                            >
                                {idleMembers === 1
                                    ? 'One member runs no replica'
                                    : `${String(idleMembers)} members run no replica`}{' '}
                                while the others do. Requests to those members
                                will not land on them.
                            </InlineAlert>
                        </div>
                    ) : null}
                    <p className="text-muted-foreground px-4 pt-4 text-sm">
                        The number in a member is its replicas; a rounded square
                        is this node. The peers table above is the keyboard
                        path.
                    </p>
                    <div className="overflow-x-auto px-4 pb-4">
                        <svg
                            role="img"
                            aria-labelledby={`${titleId} ${descId}`}
                            viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
                            className="w-full min-w-[640px]"
                        >
                            <title id={titleId}>Mesh topology</title>
                            <desc id={descId}>
                                {`${summary} Use the peers table above to inspect a member.`}
                            </desc>

                            {layout.edges.map((edge) => {
                                const from = layout.nodes.find(
                                    (node) => node.nodeId === edge.from
                                )
                                const to = layout.nodes.find(
                                    (node) => node.nodeId === edge.to
                                )
                                if (from === undefined || to === undefined)
                                    return null
                                return (
                                    <line
                                        key={`${edge.from}:${edge.to}`}
                                        x1={from.x}
                                        y1={from.y}
                                        x2={to.x}
                                        y2={to.y}
                                        className="stroke-muted-foreground"
                                        strokeWidth={1.5}
                                    />
                                )
                            })}

                            {layout.nodes.map((node) => {
                                const isSelf = node.nodeId === selfId
                                return (
                                    <g
                                        key={node.nodeId}
                                        transform={`translate(${String(node.x)} ${String(node.y)})`}
                                    >
                                        {isSelf ? (
                                            <rect
                                                x={-30}
                                                y={-30}
                                                width={60}
                                                height={60}
                                                rx={14}
                                                className="fill-card stroke-primary"
                                                strokeWidth={2.5}
                                            />
                                        ) : (
                                            <circle
                                                r={26}
                                                className="fill-card stroke-border"
                                                strokeWidth={1.5}
                                            />
                                        )}
                                        <text
                                            textAnchor="middle"
                                            y={5}
                                            className="fill-foreground text-[13px] font-semibold"
                                        >
                                            {node.replicas}
                                        </text>
                                        <text
                                            textAnchor="middle"
                                            y={isSelf ? 46 : 42}
                                            className="fill-foreground font-mono text-[11px]"
                                        >
                                            {shortId(node.nodeId)}
                                        </text>
                                        <text
                                            textAnchor="middle"
                                            y={isSelf ? 60 : 56}
                                            className="fill-muted-foreground text-[11px]"
                                        >
                                            {loadWord(node.load)}
                                        </text>
                                        {isSelf ? (
                                            <text
                                                textAnchor="middle"
                                                y={74}
                                                className="fill-muted-foreground text-[11px]"
                                            >
                                                This node
                                            </text>
                                        ) : null}
                                    </g>
                                )
                            })}
                        </svg>
                    </div>
                </div>
            )}
        </Panel>
    )
}
