import { Effect } from 'effect'

import { EnvService } from '../../../config/env/env.module'

import { readNodePublicState } from '../mesh/services/node-record.client'
import {
    NodeSecretsProjectionReader,
    type NodeSecretsProjectionIdentity,
} from './node-secrets-projection'
import {
    PROJECTION_APP_ROLES,
    projectionAppRoleFromEnv,
    type ProjectionAppRole,
} from './projection-app-roles'

/** The agent's public identity, when it answers; the projection nodeId must match this node. */
const agentProjectionIdentity =
    (): Promise<NodeSecretsProjectionIdentity | null> =>
        Effect.runPromise(
            readNodePublicState().pipe(
                Effect.map((state) =>
                    state === null
                        ? null
                        : { agentId: state.agentId, nodeId: state.nodeId }
                )
            )
        )

/**
 * Resolves the per-app projection role from an explicit `NODE_CONFIG_PROJECTION_APP` only.
 * Legacy deployments keep SERVICE_NAME set with a single-file legacy projection, so a service-name
 * fallback would wrongly switch them into strict per-app mode. An explicit unknown role fails boot.
 */
const resolveProjectionAppRole = (): ProjectionAppRole | null => {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- deployment mount selector read once at boot
    const explicit = process.env.NODE_CONFIG_PROJECTION_APP
    if (typeof explicit !== 'string' || explicit.trim().length === 0) {
        return null
    }
    const role = projectionAppRoleFromEnv({
        NODE_CONFIG_PROJECTION_APP: explicit,
    })
    if (role === null) {
        throw new Error(
            `Invalid NODE_CONFIG_PROJECTION_APP: expected one of ${PROJECTION_APP_ROLES.join(', ')}`
        )
    }
    return role
}

export const nodeSecretsProjectionReaderProvider = {
    provide: NodeSecretsProjectionReader,
    useFactory: (env: EnvService) => {
        const source = env.get('NODE_CONFIG_SOURCE')
        const appRole = resolveProjectionAppRole()
        return new NodeSecretsProjectionReader({
            path: env.get('NODE_CONFIG_PROJECTION_PATH'),
            identity: agentProjectionIdentity,
            requireIdentity: source === 'projection',
            allowLegacyV1: source !== 'projection',
            allowLegacyV2: source !== 'projection' || appRole === null,
            app: appRole ?? undefined,
        })
    },
    inject: [EnvService],
}
