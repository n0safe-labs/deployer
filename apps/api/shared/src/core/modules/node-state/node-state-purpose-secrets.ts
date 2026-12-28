import { Effect } from 'effect'

import type { NodeConfigRepositoryShape } from '@deployer/node-state'

import { deriveColumnKeyRing } from '../../../config/drizzle/sealing'

import {
    projectionPurposeRing,
    type NodeSecretsProjectionReader,
} from './node-secrets-projection'
import {
    derivePurposeKeyRing,
    legacyPurposeKeyRing,
    type PurposeKeyRing,
    type PurposeName,
} from './purpose-keys'
import type { PurposeSecretsShape } from './purpose-secrets'

/**
 * `PurposeSecrets` over the configured node-config source:
 *
 * - `off`: the root ring from `nodeConfig.platformSecretRing()`. `column` derives the validated
 *   column ring; `ingress`, `workload` and `sso-legacy` derive their purpose rings (so mixed
 *   legacy/projection deployments agree on those keys); `session`, `claim`, `backup` and `sso`
 *   keep the raw root ring for legacy compatibility.
 * - `prefer`: projection first; a missing projection falls back to the same legacy root rings,
 *   while an unreadable/invalid projection fails closed to no key (never falls back).
 * - `projection`: projection only; missing or unreadable fails closed to no key.
 */
export class NodeStatePurposeSecrets implements PurposeSecretsShape {
    constructor(
        private readonly nodeConfig: NodeConfigRepositoryShape,
        private readonly projection: NodeSecretsProjectionReader,
        private readonly mode: 'off' | 'prefer' | 'projection'
    ) {}

    private legacyRing(
        purpose: PurposeName
    ): Effect.Effect<PurposeKeyRing | null> {
        return this.nodeConfig.platformSecretRing().pipe(
            Effect.map((root) => {
                if (root === null) return null
                if (purpose === 'column') return deriveColumnKeyRing(root)
                if (
                    purpose === 'ingress' ||
                    purpose === 'workload' ||
                    purpose === 'sso-legacy'
                ) {
                    return derivePurposeKeyRing(root, purpose)
                }
                return legacyPurposeKeyRing(root)
            }),
            Effect.catch(() => Effect.succeed(null))
        )
    }

    ring(purpose: PurposeName): Effect.Effect<PurposeKeyRing | null> {
        if (this.mode === 'off') return this.legacyRing(purpose)

        if (this.mode === 'projection') {
            return this.projection.read().pipe(
                Effect.map((result) =>
                    result.kind === 'found'
                        ? projectionPurposeRing(result.projection, purpose)
                        : null
                ),
                Effect.catch(() => Effect.succeed(null))
            )
        }

        return this.projection.read().pipe(
            Effect.catch(() => Effect.succeed(null)),
            Effect.flatMap((result) => {
                if (result === null) return Effect.succeed(null)
                if (result.kind === 'found') {
                    return Effect.succeed(
                        projectionPurposeRing(result.projection, purpose)
                    )
                }
                return this.legacyRing(purpose)
            })
        )
    }

    get(purpose: PurposeName): Effect.Effect<string | null> {
        return this.ring(purpose).pipe(
            Effect.map((ring) => ring?.current ?? null)
        )
    }

    accepted(purpose: PurposeName): Effect.Effect<readonly string[]> {
        return this.ring(purpose).pipe(
            Effect.map((ring) =>
                ring === null
                    ? []
                    : [ring.current, ...ring.previous.map((entry) => entry.key)]
            )
        )
    }
}
