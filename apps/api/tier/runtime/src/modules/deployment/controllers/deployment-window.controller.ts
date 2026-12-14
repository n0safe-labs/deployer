import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import type { PlatformRole } from '@deployer/auth'
import { accessDeferred, procedure } from '@deployer/nest-effect'
import { deploymentContract } from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { DeploymentService } from '../services/deployment/deployment.service'
import { DeploymentWindowService } from '../services/deployment-window/deployment-window.service'

import { callerId, platformRoleOf } from './requester'

/**
 * The window names a project or a service list, and the deployment service proves
 * membership for every id it reads (`SEC-010`, `AUTHZ-012`). This controller declares
 * only that the decision is made there.
 */
const READ_SCOPE_REASON =
    'the deployment service requires project membership for the project/service this window names'

/**
 * The read-only platform role whose `platform-read` bundle holds identity's
 * `analytics:read` (and therefore the series this window annotates).
 */
const READ_ONLY_PLATFORM_ROLE = 'viewer'

/**
 * E09 — `GET /deployments/window-summary`.
 *
 * Registered BEFORE `DeploymentController` in `deployment.module.ts`:
 * `/window-summary` is a literal sibling of `GET /deployments/:id`, and the param
 * route would otherwise capture it as a deployment id.
 */
@Controller()
export class DeploymentWindowController {
    private static resolvePlatformRole(context: unknown): PlatformRole | null {
        return platformRoleOf(context)
    }

    @Implement(deploymentContract.windowSummary)
    windowSummary() {
        return procedure(deploymentContract.windowSummary)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const deployments = yield* DeploymentService
                const role =
                    DeploymentWindowController.resolvePlatformRole(context)
                // ── WHY THE VIEWER ROLE IS ALLOWED WITHOUT A SCOPE ──────────
                // The series this window annotates comes from identity's deployment
                // metrics, gated by `analytics:read`. That capability is in the
                // `platform-read` bundle, which the `viewer` role holds while it is NOT
                // one of the deployment mutation roles `assertReadAccess` treats as
                // platform-wide. Leaving the viewer out would 403 the marker lane for
                // the one role that can already read the bars, and the screen would
                // report "runtime did not answer" for a request it refused. Every other
                // caller must name a project or service scope, checked id by id below.
                if (role !== READ_ONLY_PLATFORM_ROLE) {
                    yield* deployments.assertReadAccess(
                        {
                            projectId: input.query.projectId,
                            serviceIds: input.query.serviceIds,
                        },
                        callerId(context),
                        role
                    )
                }
                const windows = yield* DeploymentWindowService
                return yield* windows.summary(input.query)
            })
    }
}
