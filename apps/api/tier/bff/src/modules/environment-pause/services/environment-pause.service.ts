import { Context, Effect } from 'effect'

import { projectEnvironmentPauseContract } from '@deployer/project-contracts/modules/project/environments/pause'

import { ServiceClients } from '@/clients/service-clients'

/**
 * Environment pause/resume at the edge (E03).
 *
 * The project tier owns the persisted stamp (`is_active` plus
 * `paused_at`/`paused_by`/`paused_status`), the typed state conflicts
 * (`environment_already_paused` / `environment_not_paused`, carried in the
 * refusal message) and the audit (config revision + activity). This service
 * holds no rule of its own: it forwards the caller's claim onto the project
 * tier's pause router through the global service clients, the
 * `projects-transfer` precedent.
 */
class BffEnvironmentPauseServiceImpl {
    pause(projectId: string, environmentId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor(
                'project',
                projectEnvironmentPauseContract
            )
            return yield* project.pause({
                params: { id: projectId, environmentId },
            })
        })
    }

    resume(projectId: string, environmentId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor(
                'project',
                projectEnvironmentPauseContract
            )
            return yield* project.resume({
                params: { id: projectId, environmentId },
            })
        })
    }

    getState(projectId: string, environmentId: string) {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* ServiceClients
            const project = clients.effectFor(
                'project',
                projectEnvironmentPauseContract
            )
            return yield* project.getState({
                params: { id: projectId, environmentId },
            })
        })
    }
}

export type BffEnvironmentPauseServiceShape = BffEnvironmentPauseServiceImpl

export class BffEnvironmentPauseService extends Context.Service<
    BffEnvironmentPauseService,
    BffEnvironmentPauseServiceShape
>()('bff/EnvironmentPauseService') {
    static readonly live = BffEnvironmentPauseServiceImpl
}
