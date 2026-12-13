'use client'

import type { SettingMeshAgent } from '@deployer/bff-contracts'
import {
    Badge,
    DataTable,
    EmptyState,
    InlineAlert,
    MonoId,
    Panel,
} from '@deployer/ui/dashboard'

import { LOCAL_BADGE } from '@/domains/fleet/models/labels'

/** This console node's mesh agent: whether it answers, and the nodes it can see. */
export function AgentPanel({ agent }: { agent: SettingMeshAgent }) {
    return (
        <Panel
            title="Mesh agent"
            meta={`${String(agent.members.length)} ${agent.members.length === 1 ? 'node' : 'nodes'}, ${String(agent.replicas)} ${agent.replicas === 1 ? 'replica' : 'replicas'}`}
            description="The agent that carries this console node's service calls and keeps the mesh membership."
        >
            {agent.available ? null : (
                <div className="border-border border-b p-4">
                    <InlineAlert tone="warn" title="The agent did not answer">
                        {agent.error ?? 'No reason was reported.'} The list
                        below is what it last reported and may be out of date.
                    </InlineAlert>
                </div>
            )}
            <DataTable
                caption="Nodes the mesh agent sees"
                rows={agent.members}
                getRowId={(row) => row.nodeId}
                columns={[
                    {
                        id: 'node',
                        header: 'Node',
                        primary: true,
                        cell: (row) => (
                            <span className="flex flex-wrap items-center gap-2">
                                <MonoId value={row.nodeId} short />
                                {row.local ? (
                                    <Badge>{LOCAL_BADGE}</Badge>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'address',
                        header: 'Overlay address',
                        cell: (row) =>
                            row.address === ''
                                ? 'No agent address'
                                : row.address,
                    },
                    {
                        id: 'version',
                        header: 'Agent version',
                        hideBelow: 'sm',
                        align: 'end',
                        cell: (row) => row.version ?? 'Not reported',
                    },
                ]}
                empty={
                    <EmptyState
                        title="No nodes reported"
                        hint="A node with no agent is a mesh of one. Join tokens and admissions live under Fleet."
                    />
                }
                maxHeight="none"
            />
        </Panel>
    )
}
