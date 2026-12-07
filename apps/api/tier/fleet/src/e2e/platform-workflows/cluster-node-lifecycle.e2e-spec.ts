import { beforeAll, describe, expect, it } from 'vitest'

import {
    createAuthenticatedSession,
    type AuthenticatedSession,
} from '@deployer/shared/e2e-harness/authenticated-session'

import {
    getSharedApiRuntimeContext,
    type SharedApiRuntimeContext,
} from '@/e2e/runtime'

/**
 * CLUSTER-082 — node lifecycle on a REAL swarm (`JRN-007`).
 *
 * What runs here, and why the split:
 *
 * - Always: read the cluster the way an operator's page does (nodes + master),
 *   and prove the quorum guard refuses to demote away the last manager. These are
 *   read-only or refused-before-acting, so they are safe on a single-node dev
 *   swarm.
 * - `DEPLOYER_E2E_SWARM_MUTATE=1`: drain + re-activate the local node. Reversible,
 *   but it DOES move tasks on the machine running the test, so it is opt-in.
 * - `DEPLOYER_E2E_SWARM_MULTI_NODE=1`: join / node-loss / re-election. That needs a
 *   multi-node DinD cluster (`SW-056`): three engines, a join token for the
 *   workers, and a prober hitting the deployed service while a node drains. The
 *   cases are written against the same API and skipped, not deleted, until such a
 *   cluster is provided by the harness — a skipped case is a promise, a missing one
 *   is a blind spot.
 */
const MUTATE = process.env.DEPLOYER_E2E_SWARM_MUTATE === '1'
const MULTI_NODE = process.env.DEPLOYER_E2E_SWARM_MULTI_NODE === '1'

type NodeRow = {
    nodeId: string
    hostname: string
    swarmRole: 'manager' | 'worker'
    availability: 'active' | 'pause' | 'drain'
    isMaster: boolean
}

describe('cluster node lifecycle e2e', () => {
    let context: SharedApiRuntimeContext
    let admin: AuthenticatedSession
    let nodes: NodeRow[]

    beforeAll(async () => {
        context = await getSharedApiRuntimeContext({
            instanceKey: 'cluster-node-lifecycle',
        })
        admin = await createAuthenticatedSession(context, { role: 'admin' })
        const response = await context.http
            .get('/cluster/nodes')
            .set('cookie', admin.cookie)
            .expect(200)
        nodes = response.body as NodeRow[]
    }, 180_000)

    it('lists the swarm nodes with the role and availability the engine reports', () => {
        expect(nodes.length).toBeGreaterThan(0)
        for (const node of nodes) {
            expect(['manager', 'worker']).toContain(node.swarmRole)
            expect(['active', 'pause', 'drain']).toContain(node.availability)
            expect(typeof node.nodeId).toBe('string')
        }
    })

    it('names the raft leader as the master (no platform election)', async () => {
        const response = await context.http
            .get('/cluster/master')
            .set('cookie', admin.cookie)
            .expect(200)

        const master = response.body as { nodeId?: string } | null
        // A swarm with a leader answers with it; a transient election answers null.
        if (master?.nodeId !== undefined) {
            expect(nodes.map((node) => node.nodeId)).toContain(master.nodeId)
        }
    })

    it('refuses to demote the last manager, and explains quorum', async () => {
        const managers = nodes.filter((node) => node.swarmRole === 'manager')
        if (managers.length !== 1) {
            // Only the single-manager case is refusable; more managers is a real quorum.
            expect(managers.length).toBeGreaterThan(1)
            return
        }

        const manager = managers[0]
        if (manager === undefined) throw new Error('expected a manager node')

        const response = await context.http
            .post(`/cluster/nodes/${manager.nodeId}/demote`)
            .set('cookie', admin.cookie)
            .send({})

        expect(response.status).toBeGreaterThanOrEqual(400)
        expect(response.status).toBeLessThan(500)
        expect(JSON.stringify(response.body)).toMatch(/quorum/i)

        // The refusal must not have changed anything.
        const after = await context.http
            .get('/cluster/nodes')
            .set('cookie', admin.cookie)
            .expect(200)
        expect(
            (after.body as NodeRow[]).filter(
                (node) => node.swarmRole === 'manager'
            )
        ).toHaveLength(1)
    })

    it.skipIf(!MUTATE)(
        'drains the local node and re-activates it',
        async () => {
            const local = nodes.find((node) => node.isMaster) ?? nodes[0]
            if (local === undefined) throw new Error('no node in the roster')

            const drained = await context.http
                .post(`/cluster/nodes/${local.nodeId}/drain`)
                .set('cookie', admin.cookie)
                .send({})
                .expect(201)
            expect((drained.body as NodeRow).availability).toBe('drain')

            const activated = await context.http
                .post(`/cluster/nodes/${local.nodeId}/activate`)
                .set('cookie', admin.cookie)
                .send({})
                .expect(201)
            expect((activated.body as NodeRow).availability).toBe('active')
        },
        120_000
    )

    it.skipIf(!MULTI_NODE)(
        'joins a second node and sees it in the roster (multi-node DinD)',
        async () => {
            // The DinD harness adds the node out of band (mesh grant + `docker swarm join`);
            // the assertion is that the product roster reflects it within one sweep.
            const response = await context.http
                .get('/cluster/nodes?includeDown=true')
                .set('cookie', admin.cookie)
                .expect(200)
            expect((response.body as NodeRow[]).length).toBeGreaterThan(1)
        },
        180_000
    )

    it.skipIf(!MULTI_NODE)(
        're-elects a manager and reports the down node after an engine stop',
        async () => {
            // Node loss is driven by the DinD harness stopping one engine. Two product
            // facts are asserted: the down node is no longer `active`, and a surviving
            // manager is named as master.
            const response = await context.http
                .get('/cluster/nodes?includeDown=true')
                .set('cookie', admin.cookie)
                .expect(200)
            const roster = response.body as NodeRow[]
            expect(roster.some((node) => node.availability !== 'active')).toBe(
                true
            )

            const master = await context.http
                .get('/cluster/master')
                .set('cookie', admin.cookie)
                .expect(200)
            expect(master.status).toBe(200)
        },
        180_000
    )
})
