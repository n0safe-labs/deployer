import { Effect } from 'effect'

import type { ProjectRole } from '@deployer/auth'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import type { ProjectAccessRepositoryShape } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import type { ProjectAccessShape } from '@deployer/shared/core/modules/project/services/project-access.service'

import { DevSessionRefused } from './dev-sessions.errors'

import type {
    DevSessionAccessAction,
    DevSessionAccessShape,
} from './dev-sessions.ports'
import type { DevSessionDeploymentLookup } from './dev-sessions.resolver'

/**
 * `DevSessionAccessPort` backed by `ProjectAccessService.assertProjectAccess`,
 * with the same role sets the schedules service uses
 * (`modules/schedules/services/service-schedule/service-schedule.service.ts`):
 * reads allow members, writes do not.
 *
 * The service's project is resolved from the saved service
 * (`DeploymentRepository.getServiceProjectId`, the same lookup the resolver
 * uses); an unknown service refuses `service_not_found` before any role
 * check, mirroring the schedules `assertAccess` ordering. Role denials
 * propagate as `ProjectAccessService`'s own typed errors
 * (`ProjectAccessDenied` / `ProjectNotFound` / `ProjectAccessQueryFailed`),
 * never as dev-session refusal codes.
 *
 * The three dependencies are constructor-injected (the Nest wiring supplies
 * the `DeploymentRepository`, `ProjectAccessService` and
 * `ProjectAccessRepository` instances `ProjectCoreModule` /
 * `DeploymentDomainModule` already provide); `assertProjectAccess` yields
 * `ProjectAccessRepository` from the Effect context, so it is provided here
 * from the injected repository instance.
 */
export const DEV_SESSION_READ_ROLES = [
    'owner',
    'maintainer',
    'deployer',
    'member',
] as const satisfies readonly ProjectRole[]
export const DEV_SESSION_WRITE_ROLES = [
    'owner',
    'maintainer',
    'deployer',
] as const satisfies readonly ProjectRole[]

export type DevSessionProjectLookup = Pick<
    DevSessionDeploymentLookup,
    'getServiceProjectId'
>

export class ProjectAccessDevSessionAccess implements DevSessionAccessShape {
    constructor(
        private readonly deployments: DevSessionProjectLookup,
        private readonly projectAccess: ProjectAccessShape,
        private readonly projectAccessRepository: ProjectAccessRepositoryShape
    ) {}

    assertAccess(
        serviceId: string,
        actor: string,
        action: DevSessionAccessAction
    ): ReturnType<DevSessionAccessShape['assertAccess']> {
        const roles =
            action === 'read' ? DEV_SESSION_READ_ROLES : DEV_SESSION_WRITE_ROLES
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const found =
                        await this.deployments.getServiceProjectId(serviceId)
                    signal.throwIfAborted()
                    return found
                },
                catch: (cause) => cause,
            })
            if (projectId === null) {
                return yield* Effect.fail(
                    new DevSessionRefused({
                        code: 'service_not_found',
                        reason: `Service '${serviceId}' was not found; dev-session access cannot be checked for a service the runtime does not know.`,
                    })
                )
            }
            yield* Effect.provideService(
                this.projectAccess.assertProjectAccess(projectId, actor, roles),
                ProjectAccessRepository,
                this.projectAccessRepository
            )
        })
    }
}
