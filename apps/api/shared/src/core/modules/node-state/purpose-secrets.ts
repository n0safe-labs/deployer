import { Context, type Effect } from 'effect'

import type { PurposeKeyRing, PurposeName } from './purpose-keys'

/**
 * Per-purpose keys derived from the node's platform-secret ring (projection v2).
 *
 * A caller asks for only the purpose it needs: `session`, `column`, `claim`, `ingress`,
 * `workload`, `backup`, `sso` or the compatibility-only `sso-legacy`. Legacy sources (`off` /
 * `prefer` fallback / projection v1) map the raw root ring as the key values for compatibility
 * purposes, derive the validated `column` ring and derive `ingress`, `workload` and `sso-legacy`,
 * preserving pre-v2 behavior until every reader uses the projection.
 */
export type PurposeSecretsShape = {
    readonly get: (purpose: PurposeName) => Effect.Effect<string | null>
    readonly accepted: (
        purpose: PurposeName
    ) => Effect.Effect<readonly string[]>
    readonly ring: (
        purpose: PurposeName
    ) => Effect.Effect<PurposeKeyRing | null>
}

export class PurposeSecrets extends Context.Service<
    PurposeSecrets,
    PurposeSecretsShape
>()('node-state/PurposeSecrets') {}
