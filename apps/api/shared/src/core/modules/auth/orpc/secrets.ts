import { Context, type Effect } from 'effect'

/** Where a secret comes from. A service, so a spec supplies one with a Layer and a node can source it from its own store. */
export type SecretShape = { readonly get: () => Effect.Effect<string | null> }

/**
 * Legacy platform secret surface, kept for un-migrated consumers. In projection v2 this service maps to the `claim`
 * purpose (system-actor signing/verification) for compatibility: new consumers that need the `session`, `column`,
 * `ingress` or `workload` purpose should request `PurposeSecrets` with that purpose instead. No raw root is exposed in
 * projection v2; legacy modes return the root ring.
 */
export type PlatformSecretShape = SecretShape & {
    /**
     * Every value that may still be presented, the current one first: what a VERIFIER tries (system-actor claims, the ingress
     * token). A rotation keeps the earlier generations here until an operator retires them, so nothing signed just before it
     * stops working. A signer uses `get()`.
     */
    readonly accepted: () => Effect.Effect<readonly string[]>
}

export class PlatformSecret extends Context.Service<
    PlatformSecret,
    PlatformSecretShape
>()('auth/PlatformSecret') {}
