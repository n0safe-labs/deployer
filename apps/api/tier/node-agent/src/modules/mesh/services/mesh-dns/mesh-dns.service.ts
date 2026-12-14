import { Context, Effect } from 'effect'

import {
    AgentStore,
    type AgentStoreError,
} from '../../../../local/agent-store/agent-store'
import {
    OVERLAY_SELF_SECRET,
    parseOverlaySelf,
} from '../../../../network/overlay/overlay'
import { NodeLabels } from '../../../node/services/node-labels/node-labels.service'
import {
    MESH_DNS_SETTING_KEY,
    lookupMeshDns,
    parseMeshDnsSetting,
    planMeshDns,
} from '../../rules/mesh-dns/mesh-dns'

import { NodeAgents } from '../node-agents/node-agents.service'
import { NodeIdentity } from '../node-identity.service'

import type {
    MeshDnsLookup,
    MeshDnsPlan,
    MeshDnsSetting,
} from '../../rules/mesh-dns/mesh-dns'

export type MeshDnsShape = {
    /** The names this agent answers, from the roster and the last `dns.records` setting it received. */
    readonly plan: () => Effect.Effect<
        MeshDnsPlan,
        AgentStoreError,
        AgentStore | NodeAgents | NodeIdentity | NodeLabels
    >
    /** One lookup. A name outside the mesh zones is refused; it is never resolved through public DNS. */
    readonly resolve: (
        name: string
    ) => Effect.Effect<
        MeshDnsLookup,
        AgentStoreError,
        AgentStore | NodeAgents | NodeIdentity | NodeLabels
    >
}

/** A setting nobody wrote (or one that fails validation) is an empty plan, not an error: a node still knows its members. */
const emptySetting = (): MeshDnsSetting => ({
    memberDomain: 'mesh',
    domains: [],
    wildcard: [],
    hosts: [],
})

/**
 * The mesh resolver's data side: the roster's members, this node's own record, and the replicated `dns.records` setting.
 *
 * Nothing is persisted here. The roster is rebuilt from the store at boot, and the setting arrives through gossip, so a
 * partitioned member keeps answering from the last plan it held.
 */
export class MeshDns extends Context.Service<MeshDns, MeshDnsShape>()(
    'node-agent/MeshDns'
) {
    static readonly live = class MeshDnsImpl implements MeshDnsShape {
        plan() {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                const agents = yield* NodeAgents
                const identity = yield* NodeIdentity
                const labels = yield* NodeLabels

                const setting =
                    parseMeshDnsSetting(
                        yield* store.setting(MESH_DNS_SETTING_KEY)
                    ).setting ?? emptySetting()
                const self = parseOverlaySelf(
                    yield* store.secret(OVERLAY_SELF_SECRET)
                )
                const known = yield* agents.known()

                return planMeshDns(
                    [
                        {
                            nodeId: identity.nodeId,
                            labels: yield* labels.read(),
                            overlay: self,
                        },
                        ...known.map((agent) => ({
                            nodeId: agent.nodeId,
                            labels: agent.labels,
                            overlay: agent.overlay,
                        })),
                    ],
                    setting
                )
            })
        }

        resolve(name: string) {
            return Effect.map(this.plan(), (plan) => lookupMeshDns(plan, name))
        }
    }
}
