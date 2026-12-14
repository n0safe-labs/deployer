import { Context, Effect } from 'effect'

import {
    projectCloneManifestContract,
    type EnvironmentCloneManifestInput,
} from '@deployer/project-contracts/modules/project/environments/clone-manifest'

import { ServiceClients } from '@/clients/service-clients'

/**
 * Environment clone at the edge (E03-B).
 *
 * The project service owns the manifest — the include flags, the typed
 * refusals, and every copied/skipped count. This service only forwards the
 * caller's credentials onto the owner's procedure through the typed client
 * registry, exactly like the projects transfer service, and returns the
 * manifest untouched.
 */
class EnvironmentCloneServiceImpl {
    cloneManifest(
        projectId: string,
        environmentId: string,
        body: EnvironmentCloneManifestInput
    ) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor(
                'project',
                projectCloneManifestContract
            )
            return yield* project.cloneManifest({
                params: { id: projectId, environmentId },
                body,
            })
        })
    }
}

export type EnvironmentCloneServiceShape = EnvironmentCloneServiceImpl

export class EnvironmentCloneService extends Context.Service<
    EnvironmentCloneService,
    EnvironmentCloneServiceShape
>()('bff/EnvironmentCloneService') {
    static readonly live = EnvironmentCloneServiceImpl
}
