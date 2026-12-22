import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    clusterSetupContract,
    type GetSpecQuery,
    type IssueJoinCodeInput,
    type ListRevisionsQuery,
    type PreviewJoinCodeInput,
    type RedeemJoinCodeInput,
    type ReviseSpecInput,
    type RevokeJoinCodeInput,
} from '@deployer/fleet-contracts/modules/cluster-setup/contract'

import { ClusterSetupClientsPort } from './cluster-setup.clients.port'
import { ClusterSetupService } from './cluster-setup.service'

const CLUSTER_SPEC = {
    clusterId: 'cluster-1',
    name: 'prod',
    founderAddrs: ['10.0.0.1:7946'],
    databaseMode: 'managed',
    dashboardEnabled: true,
    rolePolicy: { allowManagerJoins: true },
}

const REVISION = {
    clusterId: 'cluster-1',
    revision: 3,
    spec: CLUSTER_SPEC,
    specHash: 'sha256:abc',
    signedAt: '2026-12-16T09:00:00.000Z',
    signature: 'sig',
}

const JOIN_PREVIEW = {
    valid: true,
    reasonCode: null,
    preview: {
        clusterId: 'cluster-1',
        clusterName: 'prod',
        specRevision: 3,
        founderAddrs: ['10.0.0.1:7946'],
        roleCap: 'worker',
        expiresAt: '2026-12-16T09:15:00.000Z',
        databaseMode: 'managed',
        dashboardEnabled: true,
    },
}

const ISSUED_JOIN_CODE = {
    code: 'v1.payload.sig',
    jti: 'jti-1',
    clusterId: 'cluster-1',
    specRevision: 3,
    roleCap: 'worker',
    expiresAt: '2026-12-16T09:15:00.000Z',
}

const REDEEM_RESULT = {
    clusterId: 'cluster-1',
    specRevision: 3,
    roleCap: 'worker',
    spec: CLUSTER_SPEC,
}

const CAPABILITY = {
    jti: 'jti-1',
    clusterId: 'cluster-1',
    specRevision: 3,
    roleCap: 'worker',
    status: 'issued',
    expiresAt: '2026-12-16T09:15:00.000Z',
    usedAt: null,
    usedByNodeId: null,
    issuedBy: 'actor-a',
    createdAt: '2026-12-16T09:00:00.000Z',
}

function makeService() {
    const fleet = {
        getSpec: vi.fn(() => Effect.succeed(REVISION)),
        reviseSpec: vi.fn(() => Effect.succeed(REVISION)),
        listRevisions: vi.fn(() => Effect.succeed([REVISION])),
        issueJoinCode: vi.fn(() => Effect.succeed(ISSUED_JOIN_CODE)),
        previewJoinCode: vi.fn(() => Effect.succeed(JOIN_PREVIEW)),
        redeemJoinCode: vi.fn(() => Effect.succeed(REDEEM_RESULT)),
        revokeJoinCode: vi.fn(() => Effect.succeed(CAPABILITY)),
    }
    const effectFor = vi.fn(() => fleet)
    const service = new ClusterSetupService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, ClusterSetupClientsPort>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ClusterSetupClientsPort, {
                    effectFor,
                } as never)
            )
        )
    return { service, effectFor, fleet, run }
}

describe('BFF ClusterSetupService forwarding', () => {
    it('forwards spec revision and join-code procedures to the fleet contract unchanged', async () => {
        const { service, effectFor, fleet, run } = makeService()

        const getSpecQuery: GetSpecQuery = { clusterId: 'cluster-1' }
        expect(await run(service.getSpec(getSpecQuery))).toEqual(REVISION)
        expect(fleet.getSpec).toHaveBeenCalledWith({ query: getSpecQuery })

        const reviseInput: ReviseSpecInput = {
            clusterId: 'cluster-1',
            expectedRevision: 3,
            name: 'prod',
            founderAddrs: ['10.0.0.1:7946'],
            databaseMode: 'managed',
            dashboardEnabled: true,
            rolePolicy: { allowManagerJoins: true },
        }
        expect(await run(service.reviseSpec(reviseInput))).toEqual(REVISION)
        expect(fleet.reviseSpec).toHaveBeenCalledWith(reviseInput)

        const listQuery: ListRevisionsQuery = { limit: 10 }
        expect(await run(service.listRevisions(listQuery))).toEqual([REVISION])
        expect(fleet.listRevisions).toHaveBeenCalledWith({ query: listQuery })

        const issueInput: IssueJoinCodeInput = {
            roleCap: 'worker',
            ttlMs: 900_000,
        }
        expect(await run(service.issueJoinCode(issueInput))).toEqual(
            ISSUED_JOIN_CODE
        )
        expect(fleet.issueJoinCode).toHaveBeenCalledWith(issueInput)

        const previewInput: PreviewJoinCodeInput = {
            code: 'v1.payload.sig',
        }
        expect(await run(service.previewJoinCode(previewInput))).toEqual(
            JOIN_PREVIEW
        )
        expect(fleet.previewJoinCode).toHaveBeenCalledWith(previewInput)

        const redeemInput: RedeemJoinCodeInput = {
            code: 'v1.payload.sig',
            nodeId: 'node-1',
        }
        expect(await run(service.redeemJoinCode(redeemInput))).toEqual(
            REDEEM_RESULT
        )
        expect(fleet.redeemJoinCode).toHaveBeenCalledWith(redeemInput)

        const revokeInput: RevokeJoinCodeInput = { jti: 'jti-1' }
        expect(await run(service.revokeJoinCode(revokeInput))).toEqual(
            CAPABILITY
        )
        expect(fleet.revokeJoinCode).toHaveBeenCalledWith(revokeInput)

        expect(effectFor).toHaveBeenCalledWith('fleet', clusterSetupContract)
    })
})
