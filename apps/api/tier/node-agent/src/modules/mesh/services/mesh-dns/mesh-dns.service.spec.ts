import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { OVERLAY_SELF_SECRET } from '../../../../network/overlay/overlay'
import {
    MESH_DNS_SETTING_KEY,
    type MeshDnsSetting,
} from '../../rules/mesh-dns/mesh-dns'
import { meshFixture } from '../../testing/mesh.fixtures'

import { MeshDns } from './mesh-dns.service'

const SETTING: MeshDnsSetting = {
    memberDomain: 'mesh',
    domains: ['deployer.internal'],
    wildcard: ['10.88.0.9'],
    hosts: [{ name: 'api.deployer.internal', addresses: ['10.88.0.9'] }],
}

async function agentWithOverlay() {
    const mesh = meshFixture({ nodeId: 'node-a' })
    await Effect.runPromise(
        mesh.store.putSecret(
            OVERLAY_SELF_SECRET,
            JSON.stringify({
                wireguardKey: 'key-a',
                meshAddress: '10.88.0.1',
                endpoint: 'node-a:51820',
                listenPort: 51820,
            })
        )
    )
    await Effect.runPromise(
        mesh.store.putSetting(MESH_DNS_SETTING_KEY, JSON.stringify(SETTING))
    )
    await Effect.runPromise(
        mesh.store.putSecret('node.labels', JSON.stringify({}))
    )
    return mesh
}

describe('MeshDns', () => {
    it("publishes this node's name from its own overlay identity and the replicated setting", async () => {
        const mesh = await agentWithOverlay()
        const plan = await mesh.run(new MeshDns.live().plan())

        expect(plan.records).toContainEqual({
            name: 'node-a.mesh',
            kind: 'member',
            addresses: ['10.88.0.1'],
            nodeId: 'node-a',
        })
        expect(plan.records).toContainEqual({
            name: '*.deployer.internal',
            kind: 'wildcard',
            addresses: ['10.88.0.9'],
            nodeId: null,
        })
    })

    it('answers a lane name from the private plan and an unknown name with NXDOMAIN', async () => {
        const mesh = await agentWithOverlay()
        const dns = new MeshDns.live()

        expect(await mesh.run(dns.resolve('api.deployer.internal'))).toEqual({
            status: 'answer',
            name: 'api.deployer.internal',
            kind: 'host',
            addresses: ['10.88.0.9'],
            nodeId: null,
        })
        expect(await mesh.run(dns.resolve('gone.mesh'))).toEqual({
            status: 'nxdomain',
            name: 'gone.mesh',
        })
        expect(await mesh.run(dns.resolve('api.example.org'))).toEqual({
            status: 'refused',
            name: 'api.example.org',
        })
    })
})
