import { Effect } from 'effect'

import {
    projectionPurposeRing,
    type NodeSecretsProjectionReader,
} from './node-secrets-projection'
import type { PurposeKeyRing, PurposeName } from './purpose-keys'
import type { PurposeSecretsShape } from './purpose-secrets'

export class ProjectionPurposeSecrets implements PurposeSecretsShape {
    constructor(private readonly reader: NodeSecretsProjectionReader) {}

    ring(purpose: PurposeName): Effect.Effect<PurposeKeyRing | null> {
        return this.reader.read().pipe(
            Effect.map((result) =>
                result.kind === 'found'
                    ? projectionPurposeRing(result.projection, purpose)
                    : null
            ),
            Effect.catch(() => Effect.succeed(null))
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
