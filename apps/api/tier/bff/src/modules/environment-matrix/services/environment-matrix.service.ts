import { Context, Effect } from 'effect'

import {
    projectEnvironmentMatrixContract,
    type EnvironmentMatrixClearOverrideInput,
    type EnvironmentMatrixSetDefaultInput,
    type EnvironmentMatrixSetOverrideInput,
} from '@deployer/project-contracts/modules/project/environments/matrix'

import { ServiceClients } from '@/clients/service-clients'

/**
 * The environment override matrix at the edge (E03-C).
 *
 * The project service owns the matrix rules — environment ownership, key
 * inheritance, replica ranges, secret masking, and every access decision.
 * This service forwards the caller's credentials onto the owner's
 * procedures through the one typed client registry and returns the
 * refreshed view untouched. It holds no rule of its own and logs nothing:
 * a matrix body may carry a new secret value, and no value may reach a log
 * line from this module.
 */
class EnvironmentMatrixServiceImpl {
    getMatrix(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor(
                'project',
                projectEnvironmentMatrixContract
            )
            return yield* project.getEnvironmentMatrix({
                params: { id: projectId },
            })
        })
    }

    setDefault(projectId: string, body: EnvironmentMatrixSetDefaultInput) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor(
                'project',
                projectEnvironmentMatrixContract
            )
            return yield* project.setEnvironmentMatrixDefault({
                params: { id: projectId },
                body,
            })
        })
    }

    setOverride(projectId: string, body: EnvironmentMatrixSetOverrideInput) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor(
                'project',
                projectEnvironmentMatrixContract
            )
            return yield* project.setEnvironmentMatrixOverride({
                params: { id: projectId },
                body,
            })
        })
    }

    clearOverride(
        projectId: string,
        body: EnvironmentMatrixClearOverrideInput
    ) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor(
                'project',
                projectEnvironmentMatrixContract
            )
            return yield* project.clearEnvironmentMatrixOverride({
                params: { id: projectId },
                body,
            })
        })
    }
}

export type EnvironmentMatrixServiceShape = EnvironmentMatrixServiceImpl

export class EnvironmentMatrixService extends Context.Service<
    EnvironmentMatrixService,
    EnvironmentMatrixServiceShape
>()('bff/EnvironmentMatrixService') {
    static readonly live = EnvironmentMatrixServiceImpl
}
