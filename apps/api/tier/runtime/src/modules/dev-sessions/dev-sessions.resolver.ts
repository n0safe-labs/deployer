import { Effect } from 'effect'

import type {
    DevSessionServiceResolverShape,
    ResolvedDevSessionService,
} from './dev-sessions.ports'

/**
 * The saved-service facts a dev-session start needs, read from
 * `DeploymentRepository` (the deployment module's own repository, injected
 * as a narrow structural lookup so specs can fake exactly these two reads).
 *
 * - Existence + project: `getServiceProjectId` answers `null` only when no
 *   service row matches (`services.project_id` is NOT NULL), which the
 *   resolver forwards as `null` so the service refuses `service_not_found`
 *   instead of inventing a project.
 * - Base image: the newest successful production deployment's
 *   `containerImage`. A digest suffix (`@sha256:…`) is stripped because the
 *   service derives the dev tag by suffixing the base (`<base>-dev-<suffix>`),
 *   which is not a valid image reference after a digest. No successful
 *   production image yet → `baseImageTag: null`, and the service falls back
 *   to its own derivation.
 */
export type DevSessionDeploymentLookup = {
    readonly getServiceProjectId: (serviceId: string) => Promise<string | null>
    readonly findLatestSuccessfulDeploymentForServiceEnvironment: (
        serviceId: string,
        environment: string
    ) => Promise<{ readonly containerImage?: string | null } | null>
}

const BASE_IMAGE_ENVIRONMENT = 'production'

function stripDigest(image: string): string {
    const at = image.indexOf('@')
    return at === -1 ? image : image.slice(0, at)
}

/** `DevSessionServiceResolverPort` backed by `DeploymentRepository`. */
export class DeploymentDevSessionServiceResolver implements DevSessionServiceResolverShape {
    constructor(private readonly deployments: DevSessionDeploymentLookup) {}

    resolveService(
        serviceId: string
    ): ReturnType<DevSessionServiceResolverShape['resolveService']> {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const projectId =
                    await this.deployments.getServiceProjectId(serviceId)
                signal.throwIfAborted()
                if (projectId === null) return null
                const deployment =
                    await this.deployments.findLatestSuccessfulDeploymentForServiceEnvironment(
                        serviceId,
                        BASE_IMAGE_ENVIRONMENT
                    )
                signal.throwIfAborted()
                const image = deployment?.containerImage ?? null
                const resolved: ResolvedDevSessionService = {
                    projectId,
                    baseImageTag:
                        image === null || image === ''
                            ? null
                            : stripDigest(image),
                }
                return resolved
            },
            catch: (cause) => cause,
        })
    }
}
