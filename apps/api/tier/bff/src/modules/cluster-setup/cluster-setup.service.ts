import { Context, Effect } from 'effect'

import {
    clusterSetupContract,
    type ClusterSpecRevision,
    type GetSpecQuery,
    type IssueJoinCodeInput,
    type IssuedJoinCode,
    type JoinCodeCapabilitySummary,
    type JoinCodePreview,
    type ListRevisionsQuery,
    type PreviewJoinCodeInput,
    type RedeemJoinCodeInput,
    type RedeemJoinCodeResult,
    type ReviseSpecInput,
    type RevokeJoinCodeInput,
} from '@deployer/fleet-contracts/modules/cluster-setup/contract'

import { ClusterSetupClientsPort } from './cluster-setup.clients.port'

export type ClusterSetupServiceShape = {
    readonly getSpec: (
        query: GetSpecQuery
    ) => Effect.Effect<ClusterSpecRevision, unknown, ClusterSetupClientsPort>
    readonly reviseSpec: (
        input: ReviseSpecInput
    ) => Effect.Effect<ClusterSpecRevision, unknown, ClusterSetupClientsPort>
    readonly listRevisions: (
        query: ListRevisionsQuery
    ) => Effect.Effect<ClusterSpecRevision[], unknown, ClusterSetupClientsPort>
    readonly issueJoinCode: (
        input: IssueJoinCodeInput
    ) => Effect.Effect<IssuedJoinCode, unknown, ClusterSetupClientsPort>
    readonly previewJoinCode: (
        input: PreviewJoinCodeInput
    ) => Effect.Effect<JoinCodePreview, unknown, ClusterSetupClientsPort>
    readonly redeemJoinCode: (
        input: RedeemJoinCodeInput
    ) => Effect.Effect<RedeemJoinCodeResult, unknown, ClusterSetupClientsPort>
    readonly revokeJoinCode: (
        input: RevokeJoinCodeInput
    ) => Effect.Effect<
        JoinCodeCapabilitySummary,
        unknown,
        ClusterSetupClientsPort
    >
}

function fleetClient() {
    return Effect.gen(function* () {
        const clients = yield* ClusterSetupClientsPort
        return clients.effectFor('fleet', clusterSetupContract)
    })
}

class ClusterSetupServiceImpl implements ClusterSetupServiceShape {
    getSpec(
        query: GetSpecQuery
    ): ReturnType<ClusterSetupServiceShape['getSpec']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.getSpec({ query })
        })
    }

    reviseSpec(
        input: ReviseSpecInput
    ): ReturnType<ClusterSetupServiceShape['reviseSpec']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.reviseSpec(input)
        })
    }

    listRevisions(
        query: ListRevisionsQuery
    ): ReturnType<ClusterSetupServiceShape['listRevisions']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.listRevisions({ query })
        })
    }

    issueJoinCode(
        input: IssueJoinCodeInput
    ): ReturnType<ClusterSetupServiceShape['issueJoinCode']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.issueJoinCode(input)
        })
    }

    previewJoinCode(
        input: PreviewJoinCodeInput
    ): ReturnType<ClusterSetupServiceShape['previewJoinCode']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.previewJoinCode(input)
        })
    }

    redeemJoinCode(
        input: RedeemJoinCodeInput
    ): ReturnType<ClusterSetupServiceShape['redeemJoinCode']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.redeemJoinCode(input)
        })
    }

    revokeJoinCode(
        input: RevokeJoinCodeInput
    ): ReturnType<ClusterSetupServiceShape['revokeJoinCode']> {
        return Effect.gen(function* () {
            const fleet = yield* fleetClient()
            return yield* fleet.revokeJoinCode(input)
        })
    }
}

export class ClusterSetupService extends Context.Service<
    ClusterSetupService,
    ClusterSetupServiceShape
>()('bff/ClusterSetupService') {
    static readonly live = ClusterSetupServiceImpl
}
