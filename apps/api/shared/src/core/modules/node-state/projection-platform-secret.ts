import { Effect } from 'effect'

import type { LocalDatabaseError } from '@deployer/node-state'

import type { PlatformSecretShape } from '../auth/orpc/secrets'

import {
    projectionPurposeRing,
    type NodeSecretsProjectionReader,
} from './node-secrets-projection'

/**
 * The platform-secret compatibility view of the projection file: read on access so rotation is
 * observed in-process.
 *
 * In projection v2/v3 the legacy `PlatformSecret` maps to the `claim` purpose (the raw root does
 * not leave the agent); in v1 it keeps reading the raw root ring.
 */
export class ProjectionPlatformSecret implements PlatformSecretShape {
    constructor(private readonly reader: NodeSecretsProjectionReader) {}

    private unavailable(error: LocalDatabaseError): Effect.Effect<void> {
        return Effect.logWarning(
            `Node secrets projection is unavailable: ${error.reason}`
        )
    }

    get(): Effect.Effect<string | null> {
        return this.reader.read().pipe(
            Effect.map((result) =>
                result.kind === 'found'
                    ? (projectionPurposeRing(result.projection, 'claim')
                          ?.current ?? null)
                    : null
            ),
            Effect.catch((error: LocalDatabaseError) =>
                this.unavailable(error).pipe(Effect.as(null))
            )
        )
    }

    accepted(): Effect.Effect<readonly string[]> {
        return this.reader.read().pipe(
            Effect.map((result) => {
                if (result.kind !== 'found') return []
                const ring = projectionPurposeRing(result.projection, 'claim')
                return ring === null
                    ? []
                    : [ring.current, ...ring.previous.map((entry) => entry.key)]
            }),
            Effect.catch((error: LocalDatabaseError) =>
                this.unavailable(error).pipe(Effect.as([]))
            )
        )
    }
}
