import { Effect } from 'effect'

import {
    imageRegistryHost,
    normalizeRegistryHost,
    type RegistryCredential,
} from '@deployer/docker'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'

/**
 * C05 — per-PROJECT registry credentials, as consumed by the builder.
 *
 * The registry bundle (W2) owns the store and exports:
 *
 *   projectRegistryCredentialsForService(serviceId)
 *   projectRegistryCredentialForImage(serviceId, image)
 *
 * both as Effects requiring `DatabasePort`. This module is
 * the builder's one seam to them. It is loaded LAZILY via a literal dynamic
 * import so `bun build --compile` bundles the real module: a failed load is a
 * typed "no project credentials" answer (`[]` / `null`), never a broken build,
 * and a present module is called directly with no adaptation.
 *
 * Merge rule: a project credential WINS for its host, because a project's own
 * pull/push secret is the narrower scope. Platform credentials fill the hosts
 * the project did not cover.
 */

type ProjectRegistryCredentialModule = {
    readonly projectRegistryCredentialsForService?: (
        serviceId: string,
        peer?: PeerReads
    ) => Effect.Effect<
        readonly RegistryCredential[],
        unknown,
        DatabasePort
    >
    readonly projectRegistryCredentialForImage?: (
        serviceId: string,
        image: string,
        peer?: PeerReads
    ) => Effect.Effect<
        RegistryCredential | null,
        unknown,
        DatabasePort
    >
}

// From `modules/deployment/builders/project-registry-credentials/` the
// registry bundle is three levels up:
// `modules/registry/project-registry-credentials/project-registry-credentials`.
// The specifier is a literal so `bun build --compile` bundles the module.
let cached: ProjectRegistryCredentialModule | null | undefined

async function loadModule(): Promise<ProjectRegistryCredentialModule | null> {
    if (cached !== undefined) return cached
    try {
        const imported =
            (await import('../../../registry/project-registry-credentials/project-registry-credentials')) as ProjectRegistryCredentialModule
        cached =
            typeof imported.projectRegistryCredentialsForService ===
                'function' ||
            typeof imported.projectRegistryCredentialForImage === 'function'
                ? imported
                : null
    } catch {
        cached = null
    }
    return cached
}

/** Project credentials win their host; platform credentials fill the rest. */
export function mergeRegistryCredentials(
    project: readonly RegistryCredential[],
    platform: readonly RegistryCredential[]
): RegistryCredential[] {
    const merged: RegistryCredential[] = []
    for (const credential of project) {
        if (
            merged.some(
                (kept) =>
                    normalizeRegistryHost(kept.host) ===
                    normalizeRegistryHost(credential.host)
            )
        ) {
            continue
        }
        merged.push(credential)
    }
    for (const credential of platform) {
        if (
            merged.some(
                (kept) =>
                    normalizeRegistryHost(kept.host) ===
                    normalizeRegistryHost(credential.host)
            )
        ) {
            continue
        }
        merged.push(credential)
    }
    return merged
}

/** Every project credential usable for this service; `[]` when the registry bundle is absent. */
export function projectRegistryCredentialsForServiceFromModule(
    serviceId: string,
    peer?: PeerReads
): Effect.Effect<
    readonly RegistryCredential[],
    never,
    DatabasePort
> {
    return Effect.gen(function* () {
        const loaded = yield* Effect.promise(() => loadModule())
        const load = loaded?.projectRegistryCredentialsForService
        if (load === undefined) return []
        return yield* load(serviceId, peer).pipe(
            Effect.catchCause((cause) =>
                Effect.logWarning(
                    `Project registry credentials for service '${serviceId}' could not be read (${String(cause)}); using platform credentials only`
                ).pipe(Effect.as([] as readonly RegistryCredential[]))
            )
        )
    })
}

/** The project credential serving `image`, or null when the project has none. */
export function projectRegistryCredentialForImageFromModule(
    serviceId: string,
    image: string,
    peer?: PeerReads
): Effect.Effect<
    RegistryCredential | null,
    never,
    DatabasePort
> {
    return Effect.gen(function* () {
        const loaded = yield* Effect.promise(() => loadModule())
        const load = loaded?.projectRegistryCredentialForImage
        if (load === undefined) return null
        return yield* load(serviceId, image, peer).pipe(
            Effect.catchCause((cause) =>
                Effect.logWarning(
                    `The project registry credential for ${imageRegistryHost(image)} could not be read (${String(cause)}); falling back to the platform credential`
                ).pipe(Effect.as(null))
            )
        )
    })
}

/** Spec seam: forget the lazily-resolved module. */
export function resetProjectRegistryCredentialModule(): void {
    cached = undefined
}
