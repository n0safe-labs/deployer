import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, Forbidden, procedure } from '@deployer/nest-effect'
import { projectWorkloadConfigContract } from '@deployer/project-contracts'
import { requireWorkloadScope } from '@deployer/shared/core/modules/workload-auth/index'

import { EnvironmentVariableService } from '../services/environment-variable/environment-variable.service'

/**
 * A workload's own resolved configuration snapshot.
 *
 * The signed workload bearer token decides who the caller is (`config.read`
 * scope, project, service and environment); the request carries no identity.
 * The service resolves the project's organization from the project row and
 * reuses the existing environment graph resolution, and secrets never leave
 * with their plaintext.
 */
const SCOPE_REASON =
    'the workload bearer token is verified with the config.read scope by the workload scope middleware, and project, service and environment come only from the verified token principal'

@Controller()
export class WorkloadConfigController {
    @Implement(projectWorkloadConfigContract)
    config() {
        return procedure(projectWorkloadConfigContract)
            .use(requireWorkloadScope('config.read'))
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ context }) {
                const workload = context.workload
                if (workload.projectId === '') {
                    return yield* Effect.fail(
                        new Forbidden({
                            reason: 'Workload token does not identify a project.',
                        })
                    )
                }
                const variables = yield* EnvironmentVariableService
                const resolution = yield* variables.resolveForWorkload({
                    projectId: workload.projectId,
                    serviceId: workload.serviceId,
                    environment: workload.environment,
                })
                return {
                    deploymentId: workload.deploymentId,
                    serviceId: workload.serviceId,
                    projectId: workload.projectId,
                    environment: workload.environment,
                    environmentId: resolution.environment.id,
                    environmentName: resolution.environment.name,
                    environmentKind: resolution.environment.kind,
                    variables: resolution.entries
                        .filter(
                            (entry) =>
                                entry.scope === 'runtime' ||
                                entry.scope === 'both'
                        )
                        .map((entry) => ({
                            key: entry.key,
                            source: entry.source,
                            scope: entry.scope,
                            secret: entry.isSecret,
                            // Belt and braces: the service already nulls a
                            // secret, and the controller must never emit one.
                            value: entry.isSecret ? null : entry.value,
                        })),
                    generatedAt: new Date().toISOString(),
                }
            })
    }
}
